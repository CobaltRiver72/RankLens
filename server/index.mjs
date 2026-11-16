// ---------------------------------------------------------------------------
// RankLens hosted server — THE Hostinger entry file.
//
// Set this path as the Node.js app's "Application startup file". It is plain
// ESM against node:* only, so the platform never has to build it; the only
// build artefact is dist/.
//
// ONE process, by platform constraint: Hostinger runs a single entry file per
// app. So this serves the built SPA, answers the /__vault routes, and (in
// Ship 2) proxies the companion — all same-origin, which is also what removes
// the mixed-content problem that made the hosted app unable to reach anything.
//
// WHAT IS DELIBERATELY GATED BEHIND THE PASSWORD: everything, including the SPA
// shell and its assets. It costs nothing when one process serves both, and it
// removes the need to re-reason about which asset leaks what every time a
// feature lands.
//
// Required env (hPanel → Node app → Environment variables):
//   RANKLENS_PASSWORD_HASH   scrypt$N$salt$hash — `npm run hash-password`
//   RANKLENS_SESSION_SECRET  64 hex chars — `openssl rand -hex 32`
//   PUBLIC_BASE_URL          https://your-host        (no trailing slash)
// Optional:
//   RANKLENS_SESSION_EPOCH   default 1 — bump to revoke every session (so do a new password and "Sign out every device", signins.mjs)
//   RANKLENS_VAULT_DIR       default <RANKLENS_STATE_DIR>/vault
//   RANKLENS_STATE_DIR       default ~/ranklens-data  — MUST live outside the
//                            deploy tree, or every deploy wipes the vault
//   RANKLENS_VAULT_READONLY  1 to refuse all writes (migration shield)
//   RANKLENS_TRUSTED_PROXIES default 0 — how many proxies sit in front of this
//                            process. 0 keys the throttle on the socket peer,
//                            which cannot be forged. Set it ONLY to a number
//                            you have verified; see server/clientIp.mjs.
//   RANKLENS_MAX_PUT_BYTES   default 67108864 — bytes received per vault save
//   RANKLENS_MAX_INFLATED_BYTES default 1073741824 — what a gzipped save may
//                            inflate to (the cap above bounds only the wire)
//   RANKLENS_ALLOW_PRIVATE_FETCH 1 lets page checks fetch private/loopback
//                            addresses — off by default; see companion/net.mjs
//   RANKLENS_GSC_INGEST      default 1 — 0 stops the server fetching Search
//                            Console into the lifetime store (reads still work)
//   PORT                     default 3000 (Hostinger injects this)
// ---------------------------------------------------------------------------

import http from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";
import crypto from "node:crypto";
import { gzipSync } from "node:zlib";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVaultRoutes } from "./vaultCore.mjs";
import { activityFilesIn } from "./activityLog.mjs";
import { createOwnerSettings, createOwnerSettingsApi } from "./ownerSettings.mjs";
import { clientIp as ipOf } from "./clientIp.mjs";
import { createStatic } from "./static.mjs";
import { CSP_HEADER } from "./csp.mjs";
import { reportOwnerSession } from "./reportOwnerSession.mjs";
import { createCompanionMount } from "./companionMount.mjs";
import { createPaidConfirm, isQuoteRequest } from "./paidConfirm.mjs";
import { createInFlightCap } from "./inFlight.mjs";
import { withDfsContext } from "./dfsClient.mjs";
import { openGscStore } from "./gscStore.mjs";
import { createGscIngest } from "./gscIngest.mjs";
import { createGscApi } from "./gscApi.mjs";
import { createBacklinkApi } from "./backlinkApi.mjs";
import { createGscReader } from "./gscReader.mjs";
import { historyOf } from "./gscHistory.mjs";
import { createGscWriter } from "./gscWriter.mjs";
import { backupPaced, prunePurgeCopies } from "./gscBackup.mjs";
import { createSelfTestRunner } from "./gscSelfTestRunner.mjs";
import { openPlacesStore } from "./placesStore.mjs";
import { createPlacesApi } from "./placesApi.mjs";
import { createOffsiteBackup, r2ConfigFromEnv } from "./offsiteBackup.mjs";
import { createRestoreDrill } from "./restoreDrill.mjs";
import { createSizeWatch } from "./sizeWatch.mjs";
import { createClientArchiver } from "./clientArchive.mjs";
import { retireTrackAll } from "./gscTrackAllRetire.mjs";
import { createAutoSync } from "./gscAutoSync.mjs";
import { openGa4Store } from "./ga4Store.mjs";
import { createGa4Ingest } from "./ga4Ingest.mjs";
import { createGa4Api } from "./ga4Api.mjs";
import { createGa4Reader, createGa4Writer } from "./ga4Workers.mjs";
import { createFilesStore } from "./filesStore.mjs";
import { createFilesApi } from "./filesApi.mjs";
import { createLinkCheckApi } from "./linkCheckApi.mjs";
import { startedDay } from "../src/lib/report/startDate.ts";
import { storedReportTitle, withHtmlTitle } from "../src/lib/reports/fileName.ts";
import {
  clearCookie,
  clearLoginFailures,
  isAuthed,
  issueCookie,
  issueDeviceCookie,
  knownDevice,
  loginPage,
  loginThrottled,
  reserveLoginAttempt,
  safeNext,
  sameSiteWrite,
  verifyPassword,
} from "./auth.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DIST = path.join(ROOT, "dist");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
const PASSWORD_HASH = process.env.RANKLENS_PASSWORD_HASH || "";
const SESSION_SECRET = process.env.RANKLENS_SESSION_SECRET || "";
const SESSION_EPOCH = process.env.RANKLENS_SESSION_EPOCH || "1";

// State lives OUTSIDE the deploy tree. On a platform that replaces the app
// directory on every deploy, a vault inside it is a vault deleted on every
// deploy — the single most expensive mistake available here.
const STATE_DIR = process.env.RANKLENS_STATE_DIR || path.join(os.homedir(), "ranklens-data");
const VAULT_DIR = process.env.RANKLENS_VAULT_DIR || path.join(STATE_DIR, "vault");
/** The answer of fn, kept for ms (one call at a time); a failure is not kept. */
function memoFor(ms, fn) {
  let at = 0;
  let pending = null;
  let value;
  return () => {
    if (value !== undefined && Date.now() - at < ms) return Promise.resolve(value);
    pending ??= fn().then(
      (v) => ((value = v), (at = Date.now()), (pending = null), v),
      (e) => ((pending = null), Promise.reject(e)),
    );
    return pending;
  };
}
/** A positive number from the environment, or the default — never NaN, never a silent "no limit". */
function envBytes(name, dflt) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return dflt;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  console.warn(`[ranklens] ${name}=${JSON.stringify(raw)} is not a positive number — using ${dflt}`);
  return dflt;
}
// 64 MB on the wire (gzip). Raised to 192 MB on 2026-10-27 so a refused browser save could land; it did, and then every
// accepted ~800 MB save ran the 4 GB Hostinger plan out of memory (restart loop). Back to 64 MB until the backlink and
// entity tables leave the vault (docs/ARCHITECTURE-PLAN.md): a refusal is cheap, the data from that save is on the server.
const MAX_PUT_BYTES = envBytes("RANKLENS_MAX_PUT_BYTES", 64 * 1024 * 1024);
const MAX_INFLATED_BYTES = envBytes("RANKLENS_MAX_INFLATED_BYTES", 1024 * 1024 * 1024);

// Injected into every proxied companion call after the cookie check, so the
// browser never holds it. Random when unset, which means a restart invalidates
// nothing (nobody else has it) but also means it must be set in hPanel for the
// value to be stable across the restarts Hostinger performs on its own.
const COMPANION_TOKEN = process.env.RANKLENS_COMPANION_TOKEN || crypto.randomUUID();
process.env.RANKLENS_COMPANION_TOKEN = COMPANION_TOKEN; // the imported companion reads this
process.env.RANKLENS_DATA_DIR = process.env.RANKLENS_DATA_DIR || path.join(STATE_DIR, "companion");

const STARTED_AT = Date.now();
/** Event-loop delay for /healthz: the worst and 99th-percentile pause since the last reset (reset about once a minute). */
const loopHist = monitorEventLoopDelay({ resolution: 20 });
loopHist.enable();
let loopLast = { max: 0, p99: 0 };
setInterval(() => { loopLast = { max: Math.round(loopHist.max / 1e6), p99: Math.round(loopHist.percentile(99) / 1e6) }; loopHist.reset(); }, 60_000).unref();
const loopLag = () => ({ lastMinute: loopLast, now: { max: Math.round(loopHist.max / 1e6) || 0, p99: Math.round(loopHist.percentile(99) / 1e6) || 0 } });

// --- startup validation ---------------------------------------------------
// Fail loudly at boot rather than serving something subtly wrong. A missing
// password hash that defaulted to "open" would publish every client's data.
const fatal = [];
if (!PASSWORD_HASH) fatal.push("RANKLENS_PASSWORD_HASH is not set — refusing to serve without a password.");
if (!SESSION_SECRET || SESSION_SECRET.length < 32) fatal.push("RANKLENS_SESSION_SECRET must be at least 32 chars.");
if (fatal.length) {
  for (const f of fatal) console.error(`[ranklens] FATAL: ${f}`);
  console.error("[ranklens] Set them in hPanel → Node.js app → Environment variables, then Restart.");
  process.exit(1);
}
if (!PUBLIC_BASE_URL) {
  console.warn("[ranklens] PUBLIC_BASE_URL is not set — CSRF origin checks fall back to Sec-Fetch-Site only.");
}

// Emergency, once (2026-10-27): the link tables (~800 MB) leave the vault file before anything reads it (server/vaultSplit.mjs).
try {
  const { splitBigTables } = await import("./vaultSplit.mjs");
  const r = await splitBigTables({ vaultFile: path.join(VAULT_DIR, "ranklens-vault.json"), outDir: path.join(VAULT_DIR, "..", "vault-split") });
  if (!r.done && r.reason !== "vault small" && r.reason !== "already split") console.warn(`[vault] split skipped: ${r.reason}`);
} catch (e) {
  console.error(`[vault] split FAILED, vault left as it was: ${e?.message || e}`);
}

const vault = createVaultRoutes({
  dataDir: VAULT_DIR,
  gzipBackups: true,
  requirePrecondition: true,
  refuseShrink: true,
  sentinelGate: true,
  readOnly: () => process.env.RANKLENS_VAULT_READONLY === "1",
  maxPutBytes: MAX_PUT_BYTES,
  maxInflatedBytes: MAX_INFLATED_BYTES,
  // The issue history (historyStore.mjs): the vault hands over the issue rows a save changed. The recorder starts after listen(); until then nothing is recorded.
  onIssueRows: (change) => issueRecorder?.onIssueRows(change),
  // Where the backlink rows are (backlinkMigrate.mjs): until they are in the backlink store a save without them waits; once they are, a save that carries them is refused.
  backlinkMove: () => backlinkMigration?.move() ?? null,
});
const statics = createStatic(DIST);
// API keys saved in the app (apiKeys.mjs) go into process.env BEFORE anything reads it.
const { createApiKeys, createApiKeysApi, redactSecrets } = await import("./apiKeys.mjs");
const apiKeys = createApiKeys({ dir: path.join(STATE_DIR, "secrets") });
await apiKeys.load();
const apiKeysApi = createApiKeysApi({ keys: apiKeys, sendJson: json });
// Sign-ins (signins.mjs): the log of who signed in or tried, and the epoch every session cookie must match (the hPanel epoch, the
// "Sign out every device" counter, and the password's fingerprint, so a new password signs every old browser out).
const { createSignins, createSigninsApi } = await import("./signins.mjs");
const signins = createSignins({ dir: path.join(STATE_DIR, "secrets"), envEpoch: SESSION_EPOCH, passwordHash: PASSWORD_HASH });
await signins.load();
const signinsApi = createSigninsApi({ signins, sendJson: json, freshCookie: () => issueCookie(SESSION_SECRET, signins.epoch()) });
// The owner's settings (the time zone every time is shown in), kept once on the server beside the vault. A change is logged as the owner's (activityLog.mjs).
const ownerSettings = createOwnerSettings({
  dir: VAULT_DIR,
  onChange: ({ before, after, at }) =>
    vault.activity.appendPerson([{ uid: `tz|${at}`, at, table: "ownerSetting", key: "timeZone", projectId: null, status: "updated", title: "Time zone", before: { timeZone: before }, after: { timeZone: after } }]),
});
const ownerSettingsApi = createOwnerSettingsApi({ settings: ownerSettings, sendJson: json });
const {createClientPackages,createClientPackagesApi}=await import('./clientPackages.mjs');
const {readJsonBody:readPackageBody}=await import('./v1Api.mjs');
const packageVault=(await import('./placementMonitor.mjs')).createInProcessVault(vault.handle,'packages');
const clientPackages=createClientPackages({dir:VAULT_DIR,vault:packageVault,zone:()=>ownerSettings.timeZone()});
await clientPackages.load();
(await import('./vaultGuards.mjs')).setPackageBudgetGuard((prev,next)=>clientPackages.guard(prev,next));
const clientPackagesApi=createClientPackagesApi({packages:clientPackages,sendJson:json,readBody:readPackageBody});

/** The DataForSEO balance last read (GET /api/dataforseo/balance), kept a minute. */
let dfsBalance = null;
/** The balance, from DataForSEO's free user_data call: kept a minute (`fresh` asks again, at most every 10 s). Read for the SERP pages and by the spend ledger. */
async function dfsBalanceNow(fresh = false) {
  const t = Date.now();
  if (!dfsBalance || t - dfsBalance.at > (fresh ? 10_000 : 60_000)) {
    const r = await apiKeys.test("dataforseo").catch((e) => ({ ok: false, message: String(e?.message || e) }));
    dfsBalance = { at: t, ok: !!r.ok, balanceUsd: r.ok ? (r.details?.balance ?? null) : null, message: r.ok ? null : r.message };
  }
  return { ok: dfsBalance.ok, balanceUsd: dfsBalance.balanceUsd, at: new Date(dfsBalance.at).toISOString(), ...(dfsBalance.message ? { message: dfsBalance.message } : {}) };
}
// Integration tokens (integrationTokens.mjs): how LinkMap reaches /api/v1/* with no one signed in (docs/LINKMAP-API-CONTRACT.md).
const { createIntegrationTokens, createIntegrationTokensApi } = await import("./integrationTokens.mjs");
const { createV1Api } = await import("./v1Api.mjs");
const integrationTokens = createIntegrationTokens({ dir: path.join(STATE_DIR, "secrets") });
await integrationTokens.load();
const integrationTokensApi = createIntegrationTokensApi({ tokens: integrationTokens, sendJson: json });
const v1Api = createV1Api({ tokens: integrationTokens, sendJson: json });
v1Api.add({ method: "GET", path: /^\/api\/v1\/me$/, scope: null, handler: ({ res, token }) => json(res, 200, { ok: true, schemaVersion: 1, token: { name: token.name, scopes: token.scopes } }) });

// The confirm token for paid actions asked for by Claude's MCP tools (paidConfirm.mjs). Keyed on the session secret, so a restart keeps tokens valid.
const paid = createPaidConfirm({ secret: SESSION_SECRET || crypto.randomBytes(32) });
const companion = createCompanionMount({ token: COMPANION_TOKEN, stateDir: STATE_DIR, sendJson: json, paid });

// The lifetime Search Console store. Opened in main() because opening is
// async; until then (and on a runtime without node:sqlite) /api/gsc answers
// 503 and nothing else is affected.
const GSC_DIR = path.join(STATE_DIR, "gsc");
let gscApi = null;
// The backlink rows' own store (backlinkStore.mjs), its routes and the one-time move of the vault's rows into it (backlinkMigrate.mjs).
let backlinkStoreRef = null;
let backlinkApi = null;
let backlinkMigration = null;
let placesApi = null;
let gscStoreOpen = false;
// Google Analytics (GA4): its own lifetime store, ga4/ga4.sqlite (ga4Store.mjs). Same rule as GSC: until it is open /api/ga4 answers 503.
const GA4_DIR = path.join(STATE_DIR, "ga4");
let ga4Api = null;

// The file store: its own R2 bucket, ranklens-files, capped at 4 GB.
const files = createFilesStore();
const filesApi = createFilesApi({ files, sendJson: json });
const linkCheckApi = createLinkCheckApi({ sendJson: json });

// The weekly re-check of live links and PR placements (placementMonitor.mjs).
// Loaded after listen() and never at the top: it imports TypeScript by Node's
// type stripping, and if that cannot load here the rest of the app must still boot.
let placementApi = null;
// The market store and the rank schedule (marketStore.mjs, rankScheduler.mjs): set up after listen().
let marketApi = null;
// Competitor research (researchApi.mjs): keyword gap, top pages, authority over time, broken backlinks. Up with the market store (its tables live in that database).
let researchApi = null;
let researchScheduler = null;
// Business Profile extras on Local (gbpExtrasApi.mjs): spam listings, the review race, posts and photos, the profile checklist, reviews from other sites. Paid reads show their price first.
let gbpExtrasApi = null;
let gbpExtrasScheduler = null;
/** "starting" until the market store and its API are up; "on" once they are; "unavailable" if they failed (the host's start-up broke it once, 2026-10-06). Shown on /healthz. */
let marketState = "starting";
// The LinkMap job queue's app routes (lmApi.mjs), set up with the market store.
let lmApi = null;
// The Planning workspace (lmWorkspace.mjs): requests for checks, edited articles, page patches. Its store lives in the market database.
let lmWorkspace = null;
let wsStoreRef = null;
// The read API (v1Read.mjs), kept so the workspace routes build on its helpers.
let v1ReadRef = null;
// The AI visibility tracker's app routes (aiApi.mjs), set up after the market store.
let aiApi = null;
// Work marked done by evidence (evidence.mjs): its timer and the "check now" route.
let evidence = null;
// Stored client reports (reportStore.mjs, reportService.mjs): drafts, approval, private links.
let reportStore = null;
let reportsApi = null;
const rShareCap = createInFlightCap(8); // public /r/<token> pages being looked up at once
// The page watch's routes (pageWatch.mjs), set up after listen().
let watchApi = null;
// The issue history (historyStore.mjs): its store, the recorder the vault's save hook calls, and its routes.
let historyStore = null;
let issueRecorder = null;
let historyApi = null;
let watchStoreRef = null;
let learnApiHandle = null;
let learnDataRef = null;
// The cost ledger and the daily spend log (costStore.mjs, costApi.mjs), and the stores its measured costs are read from.
let costStore = null;
let costApi = null;
let spendLedger = null;
let apiUseLog = null;
// For the top bar's activity circle (server/activityApi.mjs): the rank scheduler and the change Log, once they are up.
let rankSchedulerRef = null;
let depthAdapter = null;
let changeLogRef = null;
let activityApi = null;
let spendApi = null;
let marketStoreRef = null;
let serpJobsRef = null;
let aiStoreRef = null;
// "Is tracking ready?" (onboardingStatus.mjs, onboardingApi.mjs): built on first use from the stores that are up.
let onboardingApiHandle = null;

// The daily off-server copy to RankLens's own Cloudflare R2 bucket
// (offsiteBackup.mjs). Off until the RANKLENS_R2_* variables are set; capped
// so the bucket stays inside R2's free tier.
const OFFSITE_DIR = path.join(STATE_DIR, "offsite");
const MARKET_FILE = path.join(STATE_DIR, "market", "market.sqlite");
const AI_FILE = path.join(STATE_DIR, "ai", "ai.sqlite");
const PLACES_FILE = process.env.RANKLENS_PLACES_FILE || path.join(HERE, "data", "places.sqlite");
const REPORTS_FILE = path.join(STATE_DIR, "reports", "reports.sqlite");
const WATCH_FILE = path.join(STATE_DIR, "watch", "watch.sqlite");
const COSTS_FILE = path.join(STATE_DIR, "costs", "costs.sqlite");
const SLACK_FILE = path.join(STATE_DIR, "slack", "slack.sqlite");
const HISTORY_FILE = path.join(STATE_DIR, "history", "history.sqlite");
const GSC_FILE = path.join(GSC_DIR, "gsc.sqlite");
const BACKLINKS_FILE = path.join(STATE_DIR, "backlinks", "backlinks.sqlite");
const GA4_FILE = path.join(GA4_DIR, "ga4.sqlite");
const offsite = createOffsiteBackup({
  config: r2ConfigFromEnv(),
  stateFile: path.join(OFFSITE_DIR, "state.json"),
  readMBps: Number(process.env.RANKLENS_R2_READ_MBPS) || 5,
  // Each client's start day (project.startedOn, set in the app): the set of that day is kept for good.
  startDays: async () => {
    const M = await import("./placementMonitor.mjs");
    const snap = await M.createInProcessVault(vault.handle, "offsite").read(["project"]);
    return (snap?.tables.project ?? []).filter((p) => p && !p.trashedAt && !p.deletedAt && startedDay(p)).map((p) => ({ name: p.name, startedOn: startedDay(p) }));
  },
  sources: async () => {
    const today = new Date().toISOString().slice(0, 10);
    const gsc = path.join(GSC_DIR, "backups", `gsc-${today}.sqlite`);
    const gscReady = await fs.stat(gsc).then(() => true, () => false);
    // The GSC store is copied from today's verified local backup, never read live; while that is still being made, wait (and copy nothing else yet).
    if (gscStoreOpen && !gscReady) return { waiting: "today's local GSC backup is not made yet", files: [] };
    const problems = [];
    // The GSC store failed to open: its file still holds the history, but no local copy is made, so it was left out of the set saying nothing.
    if (!gscStoreOpen && !gscReady && (await fs.stat(GSC_FILE).then(() => true, () => false))) problems.push("gsc.sqlite is not in this set: the Search Console store did not open on this server");
    // The stored client reports (approved ones can't be rebuilt the same): a verified copy taken from the live store, one file kept per day.
    let reports = null;
    if (reportStore) {
      try {
        const dir = path.join(STATE_DIR, "reports", "backups");
        reports = path.join(dir, `reports-${today}.sqlite`);
        reportStore.backupTo(reports);
        for (const f of await fs.readdir(dir)) if (/^reports-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f) && f < `reports-${today}.sqlite`) await fs.rm(path.join(dir, f), { force: true });
      } catch (e) {
        reports = null;
        console.warn(`[offsite] could not copy the reports store: ${e?.message || e}`);
        problems.push(`reports.sqlite could not be copied (${e?.message || e})`);
      }
    }
    // The cost ledger and the daily spend log (costStore.mjs): the same, a verified copy from the live store, one file kept per day.
    let costs = null;
    if (costStore) {
      try {
        const dir = path.join(STATE_DIR, "costs", "backups");
        costs = path.join(dir, `costs-${today}.sqlite`);
        costStore.backupTo(costs);
        for (const f of await fs.readdir(dir)) if (/^costs-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f) && f < `costs-${today}.sqlite`) await fs.rm(path.join(dir, f), { force: true });
      } catch (e) {
        costs = null;
        console.warn(`[offsite] could not copy the costs store: ${e?.message || e}`);
        problems.push(`costs.sqlite could not be copied (${e?.message || e})`);
      }
    }
    // The issue history (historyStore.mjs): the same, a verified copy from the live store, one file kept per day. Kept for good in the set.
    let history = null;
    if (historyStore) {
      try {
        const dir = path.join(STATE_DIR, "history", "backups");
        history = path.join(dir, `history-${today}.sqlite`);
        historyStore.backupTo(history);
        for (const f of await fs.readdir(dir)) if (/^history-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f) && f < `history-${today}.sqlite`) await fs.rm(path.join(dir, f), { force: true });
      } catch (e) {
        history = null;
        console.warn(`[offsite] could not copy the issue history: ${e?.message || e}`);
        problems.push(`history.sqlite could not be copied (${e?.message || e})`);
      }
    }
    // The market, AI and places databases (docs/DATA-PLAN.md §3.1): SQLite's online backup on a worker thread, paced to a quarter of the disk,
    // and checked with a full integrity_check, into a staging folder; the set uploads from there.
    const stage = path.join(OFFSITE_DIR, "stage");
    await fs.mkdir(stage, { recursive: true });
    const staged = [];
    for (const [name, file] of [["market.sqlite", MARKET_FILE], ["ai.sqlite", AI_FILE], ["places.sqlite", PLACES_FILE], ["watch.sqlite", WATCH_FILE], ["ga4.sqlite", GA4_FILE], ["backlinks.sqlite", BACKLINKS_FILE], ["slack.sqlite", SLACK_FILE]]) {
      if (!(await fs.stat(file).then(() => true, () => false))) continue;
      try {
        const dest = path.join(stage, name);
        await backupPaced(file, dest, { targetMBps: Number(process.env.RANKLENS_GSC_BACKUP_MBPS) || 5, check: "integrity" });
        staged.push({ name, path: dest, sqlite: true });
      } catch (e) {
        console.warn(`[offsite] could not copy ${name}: ${e?.message || e}`);
        problems.push(`${name} could not be copied (${e?.message || e})`);
      }
    }
    // The list of what is in the files bucket: the files are already in R2, but without the list a lost vault would not say which is which.
    let fileKeys = null;
    try {
      const keys = await files.keyList();
      if (keys) {
        fileKeys = path.join(stage, "files-keys.json");
        await fs.writeFile(fileKeys, JSON.stringify({ at: new Date().toISOString(), bucket: files.bucket, count: keys.length, keys }));
      }
    } catch (e) {
      problems.push(`the list of stored files could not be read (${e?.message || e})`);
    }
    return {
      problems,
      files: [
        ...(gscReady ? [{ name: "gsc.sqlite", path: gsc, sqlite: true }] : []),
        ...(reports ? [{ name: "reports.sqlite", path: reports, sqlite: true }] : []),
        ...(costs ? [{ name: "costs.sqlite", path: costs, sqlite: true }] : []),
        ...(history ? [{ name: "history.sqlite", path: history, sqlite: true }] : []),
        ...staged,
        { name: "vault.json", path: path.join(VAULT_DIR, "ranklens-vault.json") },
        // The live file, the previous one and every archive: history is kept for good, so none of it may be left out of the set.
        ...activityFilesIn(VAULT_DIR).map((f) => ({ name: path.basename(f), path: f })),
        { name: "clients.json", path: path.join(process.env.RANKLENS_DATA_DIR, "clients.json") },
        // The owner's settings (the time zone): one small file, kept with the rest.
        ...((await fs.stat(ownerSettings.file).then(() => true, () => false)) ? [{ name: "owner-settings.json", path: ownerSettings.file }] : []),
        ...((await fs.stat(clientPackages.file).then(()=>true,()=>false))?[{name:"client-packages.json",path:clientPackages.file}]:[]),
        ...(fileKeys ? [{ name: "files-keys.json", path: fileKeys }] : []),
      ],
    };
  },
});
// The monthly restore test (restoreDrill.mjs), the monthly size check (sizeWatch.mjs) and the archive made before a client is deleted for good (clientArchive.mjs).
const liveStoreFiles = () => ({ "gsc.sqlite": GSC_FILE, "ga4.sqlite": GA4_FILE, "reports.sqlite": REPORTS_FILE, "costs.sqlite": COSTS_FILE, "history.sqlite": HISTORY_FILE, "market.sqlite": MARKET_FILE, "ai.sqlite": AI_FILE, "places.sqlite": PLACES_FILE, "watch.sqlite": WATCH_FILE, "backlinks.sqlite": BACKLINKS_FILE, "slack.sqlite": SLACK_FILE });
const restoreDrill = createRestoreDrill({ offsite, scratchRoot: path.join(OFFSITE_DIR, "scratch"), live: liveStoreFiles, busy: () => offsite.status().running });
const sizeWatch = createSizeWatch({ offsite, dirs: [STATE_DIR, VAULT_DIR], stores: liveStoreFiles });
const clientArchiver = createClientArchiver({
  offsite,
  scratchRoot: path.join(OFFSITE_DIR, "scratch"),
  stores: () => ({ gsc: GSC_FILE, market: MARKET_FILE, ai: AI_FILE, reports: REPORTS_FILE, watch: WATCH_FILE, history: HISTORY_FILE, backlinks: BACKLINKS_FILE }),
  activityFiles: () => activityFilesIn(VAULT_DIR),
  backlinksFile: (clientId) => path.join(process.env.RANKLENS_DATA_DIR, "backlinks", `${clientId}.json`),
  // Every vault table's rows for one project (the project row itself for the table "project"), a few tables at a time.
  vaultRows: async (projectId) => {
    const M = await import("./placementMonitor.mjs");
    const v = M.createInProcessVault(vault.handle, "client-archive");
    const names = (await v.tableNames()).filter((n) => /^[A-Za-z][A-Za-z0-9_]*$/.test(n));
    const out = {};
    for (let i = 0; i < names.length; i += 6) {
      const snap = await v.read(names.slice(i, i + 6));
      for (const [table, rows] of Object.entries(snap?.tables ?? {})) {
        const mine = (rows ?? []).filter((r) => r && (r.projectId === projectId || (table === "project" && r.id === projectId)));
        if (mine.length) out[table] = mine;
      }
    }
    return out;
  },
});

// --- rate limiting --------------------------------------------------------
// Fixed windows, in-process. One process per app means this is a real ceiling,
// not a per-worker suggestion.
//
// Returns 0 when the request may proceed, otherwise the whole seconds until the
// window resets — which goes out as Retry-After, so a caller can wait exactly
// that long instead of guessing.
const buckets = new Map();
// The server's own calls to itself (the read API reuses the MCP tools' functions through a loopback request) carry this per-boot
// secret and are not counted in the per-address buckets, so a worker's reads cannot use up the limits a browser and the MCP share.
const INTERNAL_SECRET = crypto.randomBytes(24).toString("hex");
function isInternal(req) {
  const h = String(req.headers["x-ranklens-internal"] ?? "");
  const a = Buffer.from(h);
  const b = Buffer.from(INTERNAL_SECRET);
  const addr = req.socket?.remoteAddress ?? "";
  return a.length === b.length && crypto.timingSafeEqual(a, b) && (addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1");
}

function overLimitRaw(key, max, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.start > windowMs) {
    buckets.set(key, { start: now, n: 1 });
    return 0;
  }
  b.n += 1;
  return b.n > max ? Math.max(1, Math.ceil((b.start + windowMs - now) / 1000)) : 0;
}

// The body carries `error` and `retryAfterMs` as well: the browser's companion
// client reads exactly those two (the companion's own errors use them), so a
// body with only `code`/`retryAfterS` classified as "not retryable" and a bulk
// run marked every batch past the tenth in a minute as permanently failed.
function rateLimited(res, retryS) {
  res.setHeader("Retry-After", String(retryS));
  return json(res, 429, {
    ok: false,
    code: "rate-limited",
    error: `Too many requests — retry in ${retryS}s`,
    retryAfterS: retryS,
    retryAfterMs: retryS * 1000,
  });
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now - b.start > 10 * 60 * 1000) buckets.delete(k);
}, 5 * 60 * 1000).unref();

/**
 * How many proxies sit between the internet and this process.
 *
 * ZERO BY DEFAULT, and that default is the security property — see
 * server/clientIp.mjs for why a wrong number here is worse than none. Set it
 * only once the hosting topology is actually known.
 */
const TRUSTED_PROXIES = Math.max(0, Number(process.env.RANKLENS_TRUSTED_PROXIES ?? 0) || 0);

const clientIp = (req) => ipOf(req, TRUSTED_PROXIES);

// A large answer (a stored report page is ~400 KB, its data more) goes out gzipped when the browser accepts it: the same bytes in a fraction of the time.
const GZIP_OVER = 16 * 1024;
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (body.length > GZIP_OVER && /\bgzip\b/.test(String(res.req?.headers?.["accept-encoding"] ?? ""))) {
    const packed = gzipSync(body, { level: 4 });
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Content-Length", packed.length);
    return void res.end(packed);
  }
  res.end(body);
}

function securityHeaders(res) {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  // No other site gets a window handle on this one, and nothing here needs the
  // camera, the microphone or location.
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  // Hostinger's CDN swaps this header for its own; the same policy also rides in the HTML as a meta tag (csp.mjs).
  res.setHeader("Content-Security-Policy", CSP_HEADER);
}

async function readForm(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > 64 * 1024) throw new Error("form too large");
    chunks.push(c);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Last line of defence for a single-process app with no supervisor of its own.
 *
 * One unhandled rejection anywhere — a stream abandoned by a browser that
 * cancelled a download, a provider module rejecting off the request path —
 * terminates Node, and on this deployment that is not one failed request: it is
 * every route 503ing at once, including the /v1/jobs polls holding results
 * Ahrefs has already charged for. Those results live only in this process's
 * memory, so the crash converts a transient error into money spent for nothing.
 *
 * Staying up and logging loudly is the lesser risk here. The usual objection to
 * swallowing uncaughtException — that the process may be in an undefined state
 * and should be restarted by a supervisor — assumes a supervisor that restarts
 * promptly and loses nothing. Neither holds: the restart is the platform's, and
 * whatever was in flight is gone either way.
 *
 * But a process that keeps throwing is in a state nobody chose: both are
 * counted (shown on /healthz), and after CRASH_LIMIT uncaught exceptions inside
 * CRASH_WINDOW_MS the process exits, so the host starts it again clean.
 */
const CRASH_LIMIT = 5;
const CRASH_WINDOW_MS = 10 * 60_000;
const crashes = { uncaught: 0, rejections: 0, recent: [] };
process.on("unhandledRejection", (err) => {
  crashes.rejections++;
  console.error("[ranklens] unhandled rejection (kept alive):", err);
});
process.on("uncaughtException", (err) => {
  crashes.uncaught++;
  const at = Date.now();
  crashes.recent = [...crashes.recent.filter((t) => at - t < CRASH_WINDOW_MS), at];
  if (crashes.recent.length >= CRASH_LIMIT) {
    console.error(`[ranklens] uncaught exception, the ${CRASH_LIMIT}th in ${CRASH_WINDOW_MS / 60_000} minutes: exiting so the host restarts the process clean:`, err);
    process.exit(1);
  }
  console.error("[ranklens] uncaught exception (kept alive):", err);
});

/**
 * Who is asking, for the DataForSEO spend ledger: Claude's MCP tools say so (x-ranklens-source + x-ranklens-tool, set by mcp/vaultSource.mjs), LinkMap
 * comes in through /api/v1 (optionally naming its job in x-linkmap-job-id), and anything else is a person in the app. Only a label: it grants nothing.
 */
function askedBy(req) {
  const h = (k) => String(req.headers?.[k] ?? "").trim();
  const clean = (v) => (/^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v : undefined);
  if (/^\/api\/v1\//.test(String(req.url || ""))) return { source: "linkmap-request", sourceDetail: clean(h("x-linkmap-job-id")) };
  if (h("x-ranklens-source") === "claude-mcp") return { source: "claude-mcp", sourceDetail: clean(h("x-ranklens-tool")) };
  return { source: "person" };
}

/** The whole app: every route. Also called in-process by the read API (inProcessFetch.mjs). */
function handleRequest(req, res) {
  return withDfsContext(askedBy(req), () => handleRequestInner(req, res));
}
async function handleRequestInner(req, res) {
  try {
    securityHeaders(res);
    const url = new URL(req.url || "/", PUBLIC_BASE_URL || `http://localhost:${PORT}`);
    const pathname = url.pathname;
    const ip = clientIp(req);
    const internal = isInternal(req);
    const overLimit = (key, max, windowMs) => (internal ? 0 : overLimitRaw(key, max, windowMs));

    // --- unauthenticated surface (deliberately tiny) ---------------------

    // Liveness. No token oracle, no capability list — just enough to tell a
    // monitor the process is up and when it last restarted, which is how an
    // unexplained platform recycle gets noticed.
    if (pathname === "/healthz") {
      // `market`: the market store ("starting", "on", "unavailable"). `up`: which other optional parts came up (booleans only, no detail), so a deploy
      // can be checked from outside: a part that failed to start (a missing package) used to leave only a log line.
      // `errors`: uncaught exceptions and unhandled rejections since start (the process exits after 5 exceptions in 10 minutes).
      // `loopLagMs`: how long the one Node thread was busy and could answer nobody, over the last minute or so (worst, and the 99th percentile).
      // A big number here is why the app and the Slack bot feel slow: some job held the thread.
      return json(res, 200, { app: "ranklens", startedAt: STARTED_AT, uptimeS: Math.round((Date.now() - STARTED_AT) / 1000), market: marketState, up: { ...marketUp }, errors: { uncaught: crashes.uncaught, rejections: crashes.rejections }, loopLagMs: loopLag() });
    }

    if (pathname === "/auth/me") {
      return json(res, 200, { authed: isAuthed(req, SESSION_SECRET, signins.epoch()) });
    }

    if (pathname === "/login" && req.method === "GET") {
      if (isAuthed(req, SESSION_SECRET, signins.epoch())) {
        res.statusCode = 302;
        res.setHeader("Location", "/");
        return res.end();
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.end(loginPage({ next: url.searchParams.get("next") || "/" }));
    }

    if (pathname === "/auth/login" && req.method === "POST") {
      if (!sameSiteWrite(req, PUBLIC_BASE_URL)) return json(res, 403, { ok: false, code: "cross-site" });
      // A browser that has signed in before is throttled on its own signed
      // device id, so a stranger burning the shared bucket cannot lock it out.
      const device = knownDevice(req, SESSION_SECRET);
      const throttleKey = device ? `device:${device}` : ip;
      const throttledPage = () => {
        res.statusCode = 429;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        return res.end(loginPage({ error: "Too many attempts. Try again in 15 minutes." }));
      };
      // Early refusal saves reading a body we would throw away. It is NOT the
      // gate — see reserveLoginAttempt, taken after the body is in hand.
      if (loginThrottled(throttleKey)) {
        signins.record(req, "throttled", { device });
        return throttledPage();
      }
      let form;
      try {
        form = await readForm(req);
      } catch {
        return json(res, 413, { ok: false, code: "too-large" });
      }
      const password = form.get("password") || "";
      const next = safeNext(form.get("next") || "/");
      // The gate: count the attempt synchronously, before anything awaits, so
      // concurrent requests cannot all slip past a check that has not yet seen
      // the failures of the others.
      if (!reserveLoginAttempt(throttleKey)) {
        signins.record(req, "throttled", { device });
        return throttledPage();
      }
      if (!(await verifyPassword(password, PASSWORD_HASH))) {
        signins.record(req, "wrong-password", { device });
        res.statusCode = 401;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        return res.end(loginPage({ error: "Wrong password.", next }));
      }
      clearLoginFailures(throttleKey);
      signins.record(req, "ok", { device });
      res.statusCode = 302;
      res.setHeader("Set-Cookie", [issueCookie(SESSION_SECRET, signins.epoch()), issueDeviceCookie(SESSION_SECRET, device)]);
      res.setHeader("Location", next);
      return res.end();
    }

    if (pathname === "/auth/logout" && req.method === "POST") {
      if (!sameSiteWrite(req, PUBLIC_BASE_URL)) return json(res, 403, { ok: false, code: "cross-site" });
      res.statusCode = 302;
      res.setHeader("Set-Cookie", clearCookie());
      res.setHeader("Location", "/login");
      return res.end();
    }

    // Slack's Events API (slackBot.mjs): public, because Slack cannot sign in. It is checked against the app's signing secret over the raw body and the
    // timestamp on EVERY request, or refused. A wide per-address limit keeps a flood from doing work; a wrong signature costs one HMAC.
    if (["/api/slack/events", "/api/slack/interactivity"].includes(pathname)) {
      if (!slackBot) return json(res, 503, { ok: false, code: "slack-starting" });
      const retryS = overLimit(`${ip}:slack`, 600, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      await (pathname.endsWith("/interactivity") ? slackBot.handleInteraction(req,res) : slackBot.handle(req,res));
      return;
    }

    // /api/v1/*: the direct API for other apps. Bearer token only, never a session cookie, so it sits BEFORE the
    // session gate. Failed attempts are limited per address; a valid token has its own limit (120 a minute).
    if (pathname.startsWith("/api/v1/")) {
      return void (await v1Api.handle(req, res, url, { onAuthFail: () => overLimit(`${ip}:v1fail`, 30, 60 * 1000) }));
    }

    // /r/<token>: an APPROVED client report by its private link, for the person the owner shared it with (no sign-in; the token is the key).
    // Only an approved report with that exact token, of a client that exists and isn't in the trash, is served; anything else is the same
    // plain 404. Never indexed, never cached.
    if (pathname.startsWith("/r/") && req.method === "GET") {
      const retryS = overLimit(`${ip}:rshare`, 60, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      // At most a few at once, whoever they are: the page is a stored report, and a burst of links must not pile up in memory. Beyond it, 503 and try again.
      const rShareDone = rShareCap.enter();
      if (!rShareDone) {
        res.statusCode = 503;
        res.setHeader("Retry-After", "2");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return void res.end("Busy, try again in a moment");
      }
      let token = pathname.slice(3);
      try {
        token = decodeURIComponent(token).trim();
      } catch {
        token = "";
      }
      let hit;
      try {
        hit = reportsApi?.shared ? await reportsApi.shared(token).catch(() => null) : reportStore?.byToken(token);
      } finally {
        rShareDone();
      }
      // Through the report service: a deleted or trashed client's links stop working (a restored client's work again). A build without
      // shared() (session C's side not merged yet) reads the store as before.
      if (!hit) {
        res.statusCode = 404;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return void res.end("Not found");
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.setHeader("Referrer-Policy", "no-referrer");
      // The page's title is the file name the print dialog proposes for a PDF ("NVS-Customs-October-2026-SEO-Report").
      const fileTitle = storedReportTitle(hit);
      return void res.end(fileTitle ? withHtmlTitle(hit.html, fileTitle) : hit.html);
    }

    // --- everything below requires a session -----------------------------

    const authed = isAuthed(req, SESSION_SECRET, signins.epoch());

    // Google's OAuth redirect: gated by the single-use 10-minute `state`, not by
    // the cookie. SameSite=Lax does forward the cookie on a top-level GET, but a
    // browser that withholds it would strand the user mid-connect on a 401 with
    // nothing to act on. An attacker cannot guess the state, and it is consumed.
    const isOauthCallback = pathname === "/api/companion/v1/gsc/callback" && req.method === "GET";

    if (!authed && !isOauthCallback) {
      // API routes get JSON with a real status code — never HTML, never a 302
      // to /login. The client's vault code classifies on status, and an HTML
      // body or a redirect-to-a-200 is exactly what makes a failure look like
      // a success.
      if (pathname.startsWith("/__vault/") || pathname.startsWith("/api/")) {
        return json(res, 401, { ok: false, code: "unauthenticated" });
      }
      res.statusCode = 302;
      // The query too: a screen's address ("/?client=…&screen=…") opened in a new tab comes back to that screen after signing in.
      res.setHeader("Location", `/login?next=${encodeURIComponent(pathname + url.search)}`);
      return res.end();
    }

    if (!sameSiteWrite(req, PUBLIC_BASE_URL) && req.method !== "GET" && req.method !== "HEAD") {
      return json(res, 403, { ok: false, code: "cross-site" });
    }

    if (pathname.startsWith("/__vault/")) {
      // THREE BUCKETS, NOT TWO. /meta used to share the read bucket with
      // /snapshot at 10/min — but every open tab polls /meta every 4 s
      // (vault.ts POLL_MS), which is 15/min from ONE tab. The browser was
      // always over its own ceiling, and anything else on the same IP — the
      // MCP server reading the snapshot from the same laptop — got a 429 for
      // the rest of the minute. /meta is a stat() and a tiny JSON body; it
      // gets room for several tabs. The snapshot is the whole database and
      // keeps the tight ceiling.
      //
      // /tables and /patch are the record-level routes a non-browser writer
      // (the MCP) uses: a few small tables per call, never the whole vault,
      // so they get their own buckets rather than eating the snapshot's 10.
      const isPut = req.method === "PUT";
      const isMeta = req.method === "GET" && pathname === "/__vault/meta";
      const isTables = req.method === "GET" && (pathname === "/__vault/tables" || pathname === "/__vault/activity");
      const isPatch = (req.method === "POST" && pathname === "/__vault/patch") || (req.method === "POST" && pathname === "/__vault/activity");
      // The MCP's reads and patches have their own buckets; RANKLENS_VAULT_API_LIMIT_SCALE multiplies them (the tests that drive dozens of edits a minute set it).
      const scale = Math.max(1, Number(process.env.RANKLENS_VAULT_API_LIMIT_SCALE) || 1);
      const [bucket, max] = isPut
        ? ["vput", 30]
        : isMeta
          ? ["vmeta", 120 * scale]
          : isTables
            ? ["vtables", 120 * scale]
            : isPatch
              ? ["vpatch", 60 * scale]
              : ["vget", 10];
      const retryS = overLimit(`${ip}:${bucket}`, max, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      return void (await vault.handle(req, res, pathname + url.search));
    }

    // Which providers are configured server-side. Booleans only — never values.
    if (pathname === "/api/providers") {
      return json(res, 200, {
        ahrefs: !!process.env.AHREFS_API_KEY,
        linkdetective: !!process.env.LINKDETECTIVE_TOKEN,
        dataforseo: !!(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD),
        serper: !!process.env.SERPER_API_KEY,
        gsc: !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET),
      });
    }

    if (pathname.startsWith("/api/companion/")) {
      const isJob = req.method === "POST" && pathname.includes("/v1/jobs") && !isQuoteRequest(req);
      // LinkDetective has its own bucket. It shared one with the Ahrefs usage
      // probe at 10/min, and a bulk pricing run is ~250 lookups of 100 domains
      // each — so every run spent most of its life waiting out 429s the
      // browser could not even read as retryable.
      const isLinkDetective = req.method === "POST" && pathname.includes("/linkdetective");
      const isAhrefsProbe = req.method === "POST" && pathname.includes("/ahrefs");
      const retryS =
        (isJob && overLimit(`${ip}:jobs`, 10, 60 * 1000)) ||
        (isLinkDetective && overLimit(`${ip}:linkdetective`, 30, 60 * 1000)) ||
        (isAhrefsProbe && overLimit(`${ip}:ahrefs`, 10, 60 * 1000));
      if (retryS) return rateLimited(res, retryS);
      if (await companion.handle(req, res, pathname, url.search)) return;
      return json(res, 404, { ok: false, code: "not-found" });
    }

    if (pathname.startsWith("/api/ga4/")) {
      if (req.method === "POST" && overLimit(`${ip}:ga4post`, 10, 60 * 1000)) return rateLimited(res, 60);
      if (ga4Api && (await ga4Api.handle(req, res, url))) return;
      return json(res, 503, { ok: false, code: "ga4-store-starting" });
    }

    // A client's backlink rows (backlinkApi.mjs): the browser's imports write chunks here, every reader pages or streams from here.
    if (pathname.startsWith("/api/backlinks/")) {
      // An import is many chunks of 2,000 rows: room for the biggest export; a move of the vault's rows is one at a time.
      if (req.method === "POST") {
        const retryS = pathname.startsWith("/api/backlinks/migrate") ? overLimit(`${ip}:blmove`, 60, 60 * 1000) : overLimit(`${ip}:blupload`, 1200, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (backlinkApi && (await backlinkApi.handle(req, res, url))) return;
      return json(res, 503, { ok: false, code: "backlink-store-starting" });
    }

    if (pathname.startsWith("/api/gsc/")) {
      if (req.method === "POST" && overLimit(`${ip}:gscrefresh`, 10, 60 * 1000)) return rateLimited(res, 60);
      // A delete takes a whole-store copy first: a few per 10 minutes is plenty.
      if (req.method === "DELETE" && overLimit(`${ip}:gscdelete`, 5, 10 * 60 * 1000)) return rateLimited(res, 600);
      if (gscApi && (await gscApi.handle(req, res, url))) return;
      return json(res, 503, { ok: false, code: "gsc-store-starting" });
    }

    if (pathname === "/api/places") {
      if (placesApi && (await placesApi(req, res, url))) return;
      return json(res, 503, { ok: false, code: "places-store-starting" });
    }

    // Files for placement kits and PR releases (filesStore.mjs): never the vault.
    if (pathname === "/api/files" || pathname.startsWith("/api/files/")) {
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:files`, 60, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await filesApi(req, res, url)) return;
    }

    // "Does this link's target answer?" for the editor's links panel (linkCheckApi.mjs): a free HEAD request per URL, public hosts only.
    if (pathname === "/api/links/check") {
      const retryS = overLimit(`${ip}:linkcheck`, 20, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      if (await linkCheckApi(req, res, url)) return;
    }

    // Placement alerts and the weekly re-check (placementMonitor.mjs).
    if (pathname.startsWith("/api/placement/")) {
      if (!placementApi) return json(res, 503, { ok: false, code: "placement-monitor-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:placement`, 30, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await placementApi(req, res, url)) return;
    }

    // API keys saved in the app (apiKeys.mjs): status, save, remove, test. Never returns a key.
    if (pathname === "/api/settings/api-keys" || pathname === "/api/settings/api-keys/test") {
      if (req.method !== "GET") {
        const retryS = overLimit(`${ip}:apikeys`, 20, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await apiKeysApi(req, res, url)) return;
    }

    // The Slack bot's own screens: Requests, Settings → Slack and Team (slackApi.mjs). Signed in only.
    if (pathname.startsWith("/api/slack/") || pathname.startsWith("/api/requests")) {
      if (!slackApi) return json(res, 503, { ok: false, code: "slack-starting" });
      if (req.method !== "GET") {
        const retryS = overLimit(`${ip}:slackapi`, 60, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await slackApi(req, res, url)) return;
    }

    if(pathname.startsWith('/api/packages')||pathname.startsWith('/api/client-package')){if(await clientPackagesApi(req,res,url))return;}

    // The owner's settings: the time zone (ownerSettings.mjs).
    if (pathname === "/api/settings/owner") {
      if (req.method !== "GET") {
        const retryS = overLimit(`${ip}:ownersettings`, 20, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await ownerSettingsApi(req, res, url)) return;
    }

    // AI visibility: settings, overview, the prompts matrix, an answer's drawer, suggested prompts, run now.
    if (pathname.startsWith("/api/ai/")) {
      if (!aiApi) return json(res, 503, { ok: false, code: "ai-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:ai`, 30, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await aiApi.handle(req, res, url)) return;
    }

    // Client reports: the monthly drafts, the Ready-for-review list, Approve, private links.
    if (pathname.startsWith("/api/reports")) {
      if (!reportsApi) return json(res, 503, { ok: false, code: "reports-starting", ...(optionalStartErrors.has("client reports")?{diagnostic:optionalStartErrors.get("client reports")}: {}) });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:reports`, Number(process.env.RANKLENS_REPORTS_POST_LIMIT) || 120, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await reportsApi.handle(req, res, url)) return;
    }

    // Costs: the ledger, the daily spend log, each client's share and what was saved against other tools. Signed in only.
    if (pathname.startsWith("/api/costs")) {
      if (!costApi) return json(res, 503, { ok: false, code: "costs-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:costs`, 60, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await costApi.handle(req, res, url)) return;
    }

    // Work done, proved by evidence: run the check for one client now (free; it only writes what the evidence says).
    if (pathname === "/api/evidence/run" && req.method === "POST") {
      if (!evidence) return json(res, 503, { ok: false, code: "evidence-starting" });
      const retryS = overLimit(`${ip}:evidence`, 20, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      const client = url.searchParams.get("client");
      if (!client) return json(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required" });
      try {
        return json(res, 200, { ok: true, run: await evidence.run({ clientId: client }) });
      } catch (e) {
        return json(res, 500, { ok: false, code: "evidence", message: String(e?.message || e) });
      }
    }

    // The LinkMap queue for the app: its panel, results, manual jobs, cancel / retry, scan now.
    if (pathname.startsWith("/api/linkmap/")) {
      if (!lmApi) return json(res, 503, { ok: false, code: "linkmap-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:linkmap`, 60, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (lmWorkspace && (await lmWorkspace.handleApp(req, res, url))) return;
      if (await lmApi.handleApp(req, res, url)) return;
    }

    // Sign-ins: the log, and "Sign out every device" (browser-only).
    if (pathname === "/api/settings/signins" || pathname === "/api/settings/signins/sign-out-everywhere") {
      if (req.method !== "GET") {
        const retryS = overLimit(`${ip}:signins`, 10, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await signinsApi(req, res, url)) return;
    }

    // Integration tokens: list, make, revoke (making and revoking are browser-only).
    if (pathname === "/api/settings/integration-tokens") {
      if (req.method !== "GET") {
        const retryS = overLimit(`${ip}:inttokens`, 20, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await integrationTokensApi(req, res, url)) return;
    }

    // Business Profile extras: every paid read is shown with its price first and confirmed (gbpExtrasApi.mjs).
    if (pathname.startsWith("/api/gbpx/")) {
      if (!gbpExtrasApi) return json(res, 503, { ok: false, code: "gbpx-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:gbpx`, 30, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await gbpExtrasApi(req, res, url)) return;
    }

    // A second opinion on one Google ranking from Mangools SERPChecker (server/mangoolsSerp.mjs): uses a SERP lookup of the Mangools plan, stores nothing.
    if (req.method === "POST" && pathname === "/api/research/mangools-serp") {
      const retryS = overLimit(`${ip}:mangools-serp`, 20, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      const q = (k) => url.searchParams.get(k) ?? "";
      if (!q("keyword") || !q("location")) return json(res, 400, { ok: false, code: "keyword-and-location-required" });
      try {
        const { mangoolsSerp } = await import("./mangoolsSerp.mjs");
        return json(res, 200, { ok: true, ...(await mangoolsSerp({ keyword: q("keyword"), location: q("location"), device: q("device") || "desktop", domain: q("domain") })) });
      } catch (e) {
        return json(res, 502, { ok: false, code: "mangools-failed", message: redactSecrets(String(e?.message || e)) });
      }
    }

    // Competitor research: every read is paid, shown with its price first and confirmed (researchApi.mjs).
    if (pathname.startsWith("/api/research/")) {
      if (!researchApi) return json(res, 503, { ok: false, code: "research-starting" });
      if (req.method === "POST" && pathname === "/api/research/pull") {
        const retryS = overLimit(`${ip}:research`, 10, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await researchApi(req, res, url)) return;
    }

    // SERP check history, competitors' positions and the rank schedule (marketApi.mjs).
    if (pathname.startsWith("/api/market/")) {
      if (!marketApi) return json(res, 503, { ok: false, code: "market-starting" });
      if (req.method === "POST") {
        // A run spends: 10 a minute. A backlinks upload is many small chunks: room for a big export.
        // A quote request (x-ranklens-quote, paidConfirm.mjs) never runs anything, so it does not use up the spend bucket.
        const isRun = (pathname === "/api/market/run" || pathname === "/api/market/backlinks/pull" || pathname === "/api/market/serp-jobs/start") && !isQuoteRequest(req);
        const retryS = isRun ? overLimit(`${ip}:market`, 10, 60 * 1000) : overLimit(`${ip}:market-upload`, 600, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await marketApi(req, res, url)) return;
    }

    // The off-server backup: its state, a run now, a read-back check, the restore test, the size check, the cap.
    if (pathname === "/api/backup/offsite" && req.method === "GET") {
      // The files bucket's use sits beside the backups' (R2's free 10 GB is for both).
      const filesBucket = await files.usage().catch(() => null);
      return json(res, 200, { ok: true, ...offsite.status(), filesBucket, restoreRunning: restoreDrill.running() });
    }
    if (pathname.startsWith("/api/backup/offsite/") && req.method === "POST") {
      const retryS = overLimit(`${ip}:offsite`, 30, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      if (pathname === "/api/backup/offsite/run") {
        if (url.searchParams.get("confirm") !== "run") return json(res, 400, { ok: false, code: "confirm-required" });
        if (!offsite.configured) return json(res, 409, { ok: false, code: "not-configured", message: offsite.status().reason });
        // Minutes for a large store: started here, followed on GET.
        void offsite.runOnce({ force: true });
        return json(res, 202, { ok: true, started: true });
      }
      if (pathname === "/api/backup/offsite/verify") {
        const r = await offsite.verify(url.searchParams.get("date") || "latest");
        return json(res, r.ok ? 200 : r.code === "not-configured" ? 409 : r.code === "no-such-set" || r.code === "bad-date" ? 404 : 500, r);
      }
      if (pathname === "/api/backup/offsite/restore-test") {
        if (url.searchParams.get("confirm") !== "run") return json(res, 400, { ok: false, code: "confirm-required" });
        if (!offsite.configured) return json(res, 409, { ok: false, code: "not-configured", message: offsite.status().reason });
        const date = url.searchParams.get("date") || undefined;
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(res, 400, { ok: false, code: "bad-date" });
        if (restoreDrill.running()) return json(res, 409, { ok: false, code: "already-running" });
        // Minutes, paced: started here, followed on GET (restoreTest in the state).
        void restoreDrill.runOnce({ date });
        return json(res, 202, { ok: true, started: true });
      }
      if (pathname === "/api/backup/offsite/size-check") {
        if (url.searchParams.get("confirm") !== "run") return json(res, 400, { ok: false, code: "confirm-required" });
        if (!offsite.configured) return json(res, 409, { ok: false, code: "not-configured", message: offsite.status().reason });
        return json(res, 200, { ok: true, ...(await sizeWatch.runOnce()) });
      }
      // The cap is the owner's to change, here and nowhere else: no MCP tool and no code path raises it.
      if (pathname === "/api/backup/offsite/cap") {
        if (url.searchParams.get("confirm") !== "cap") return json(res, 400, { ok: false, code: "confirm-required" });
        try {
          const cap = await offsite.setCapBytes(Number(url.searchParams.get("gb")) * 1e9);
          return json(res, 200, { ok: true, capBytes: cap });
        } catch (e) {
          return json(res, 400, { ok: false, code: e?.code || "bad-cap", message: String(e?.message || e) });
        }
      }
      return json(res, 404, { ok: false, code: "not-found" });
    }
    // Before a client is deleted for good, its data from every store is written to R2 (clientArchive.mjs) and read back.
    // The caller deletes nothing unless this answers ok.
    if (pathname === "/api/backup/archive" && req.method === "POST") {
      const retryS = overLimit(`${ip}:archive`, 5, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      const projectId = url.searchParams.get("project") || "";
      if (!projectId || url.searchParams.get("confirm") !== projectId) return json(res, 400, { ok: false, code: "confirm-required" });
      const M = await import("./placementMonitor.mjs");
      const snap = await M.createInProcessVault(vault.handle, "client-archive").read(["project"]);
      const project = (snap?.tables.project ?? []).find((p) => p && p.id === projectId);
      if (!project) return json(res, 404, { ok: false, code: "no-such-project", message: "that project is not in the server's vault, so there is nothing to archive" });
      // The SERVER's copy decides, not the caller's: a device opened with a stale copy (the client restored since on another one) would
      // otherwise archive it, delete its history, and win the next sync with its own delete. The client must be in the trash here, and past
      // its purge date unless this is the explicit "Delete permanently now" (now=1). Checked before anything else, so it holds on a server
      // with no off-server backup too.
      if (!project.trashedAt) return json(res, 409, { ok: false, code: "not-trashed", message: "the server's copy of this client is not in the trash (it may have been restored on another device), so nothing was deleted" });
      if (url.searchParams.get("now") !== "1" && !(Number(project.purgeAt) > 0 && Number(project.purgeAt) <= Date.now())) {
        return json(res, 409, { ok: false, code: "not-due", message: "the server's copy of this client is not due to be deleted yet (it may have been restored and trashed again on another device), so nothing was deleted" });
      }
      if (!offsite.configured) return json(res, 409, { ok: false, code: "not-configured", message: offsite.status().reason });
      // A property another client also uses is not deleted with this client, so it is not archived with it either.
      const shared = (snap.tables.project ?? []).some((p) => p && p.id !== projectId && !p.trashedAt && !p.deletedAt && project.gscProperty && p.gscProperty === project.gscProperty);
      const r = await clientArchiver.archive({ project, gscSite: project.gscProperty && !shared ? project.gscProperty : null });
      return json(res, r.ok ? 200 : r.code === "not-configured" ? 409 : r.code === "over-cap" ? 507 : 500, r);
    }

    // The page watch: weekly reads of each client's tracked pages and what changed on them (pageWatch.mjs).
    if (pathname.startsWith("/api/watch/")) {
      if (!watchApi) return json(res, 503, { ok: false, code: "watch-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:watch`, 10, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await watchApi(req, res, url)) return;
    }

    // The issue history: every change to an issue, dated and kept (historyStore.mjs).
    if (pathname.startsWith("/api/history/")) {
      if (!historyApi) return json(res, 503, { ok: false, code: "history-starting" });
      if (req.method === "POST") {
        const retryS = overLimit(`${ip}:history`, 10, 60 * 1000);
        if (retryS) return rateLimited(res, retryS);
      }
      if (await historyApi(req, res, url)) return;
    }

    // What is going on right now, for the top bar's activity circle (activityApi.mjs): checks being collected, open paid runs, Claude's
    // last 30 minutes for the client. Polled by the app, so it shares the learn routes' rate limit.
    if (pathname === "/api/activity/now") {
      const retryS = overLimit(`${ip}:learn`, 240, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      if (!activityApi) {
        const { createActivityApi } = await import("./activityApi.mjs");
        const M = await import("./placementMonitor.mjs");
        activityApi = createActivityApi({
          ledger: () => spendLedger,
          serpJobs: () => serpJobsRef,
          scheduler: () => rankSchedulerRef,
          changeLog: async () => {
            learnApiHandle ??= await buildLearnApi();
            return changeLogRef;
          },
          // Client names change rarely: read once a minute, not on every poll of every open tab (each read went through the vault).
          names: memoFor(60_000, async () => new Map((((await M.createInProcessVault(vault.handle, "activity").read(["project"]))?.tables.project) ?? []).map((p) => [p.id, p.name]))),
          sendJson: json,
        });
      }
      if (await activityApi.handle(req, res, url)) return;
    }

    // Is tracking ready for a client (the "tracking first" lock): the 14 items, from what is stored (onboardingStatus.mjs). Read-only.
    if (pathname.startsWith("/api/onboarding/")) {
      const retryS = overLimit(`${ip}:onboarding`, 240, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      onboardingApiHandle ??= await buildOnboardingApi();
      if (await onboardingApiHandle(req, res, url)) return;
    }

    // What a client's timeline and its outcomes read: events, daily series, what worked (learnApi.mjs, learnData.mjs).
    if (pathname.startsWith("/api/learn/")) {
      const retryS = overLimit(`${ip}:learn`, 240, 60 * 1000);
      if (retryS) return rateLimited(res, retryS);
      learnApiHandle ??= await buildLearnApi();
      if (await learnApiHandle(req, res, url)) return;
    }

    // What today's provider spend looks like against the ceilings.
    if (pathname === "/api/spend") return json(res, 200, await companion.spend.status());
    // Settings → Daily limits. today: raise one limit for this Pacific day only (?key=&value=, or ?key=&reset=1); the first form
    // ?dataforseoUsd= still works. usual: change a limit's everyday ceiling (?key=&value=, or ?key=&reset=1: back to the server's setting).
    if ((pathname === "/api/spend/today" || pathname === "/api/spend/usual") && req.method === "POST") {
      const p = url.searchParams;
      const key = p.get("key") ?? (p.has("dataforseoUsd") ? "dataforseoUsd" : null);
      const value = p.get("reset") === "1" ? null : Number(p.get("value") ?? p.get("dataforseoUsd"));
      try {
        if (!key) return json(res, 400, { ok: false, message: "?key= is required" });
        const r = pathname === "/api/spend/today" ? await companion.spend.setToday(key, value) : await companion.spend.setUsual(key, value);
        console.log(`[ranklens] spend guard: ${pathname.endsWith("today") ? "today's" : "the usual"} ${key} limit ${value == null ? "reset" : `set to ${value}`} (${r.day})`);
        return json(res, 200, { ok: true, ...r });
      } catch (e) {
        return json(res, e?.status || 500, { ok: false, message: String(e?.message || e) });
      }
    }

    // The DataForSEO account's balance, from its free user_data call: kept a minute (?fresh=1 asks again, at most every 10 s),
    // so the SERP pages can show it and the balance before and after a check.
    if (pathname === "/api/dataforseo/balance" && req.method === "GET") {
      return json(res, 200, await dfsBalanceNow(url.searchParams.get("fresh") === "1"));
    }

    if (await statics.handle(req, res, pathname)) return;

    return json(res, 404, { ok: false, code: "not-found" });
  } catch (e) {
    console.error("[ranklens] unhandled:", e);
    // The detail goes to the log, not the response: an exception message
    // carries file paths and internals, and this handler also serves callers
    // who have not signed in.
    if (!res.headersSent) json(res, 500, { ok: false, code: "internal" });
    else res.end();
  }
}
const server = http.createServer(handleRequest);

// Long enough for a 24 MB uncompressed snapshot on a slow uplink; the platform
// proxy may still impose its own shorter limit, which Ship 1 measures.
server.requestTimeout = 5 * 60 * 1000;
server.headersTimeout = 60 * 1000;

/**
 * Weekly re-check of every live paid link and PR placement. ON by default from
 * 2026-10-01 (signed off after the Session D re-review: see the Progress log in
 * docs/START-HERE-NEW-LAPTOP.md). RANKLENS_PLACEMENT_MONITOR=0 (or false/off/no) turns it off
 * without a deploy (hPanel env + restart); the old opt-in value "1" still works.
 */
async function startPlacementMonitor() {
  if (/^(0|false|off|no)$/i.test((process.env.RANKLENS_PLACEMENT_MONITOR ?? "").trim())) return console.log(`[ranklens] placement  re-check off (RANKLENS_PLACEMENT_MONITOR=${process.env.RANKLENS_PLACEMENT_MONITOR})`);
  try {
    const M = await import("./placementMonitor.mjs");
    const monitor = M.createPlacementMonitor({
      vault: M.createInProcessVault(vault.handle),
      files,
      indexer: M.createIndexer({ spend: companion.spend }),
      stateFile: path.join(STATE_DIR, "placement", "monitor.json"),
      // How long after a first miss the confirming re-fetch runs (4 h); tests set it to 0.
      ...(process.env.RANKLENS_PLACEMENT_CONFIRM_GAP_MS ? { confirmGapMs: Number(process.env.RANKLENS_PLACEMENT_CONFIRM_GAP_MS) } : {}),
    });
    placementApi = M.createPlacementApi({ monitor, sendJson: json });
    monitor.start();
    console.log("[ranklens] placement  weekly re-check of live links and PR placements on");
  } catch (e) {
    console.error("[ranklens] placement monitor failed to start:", e);
  }
}

/**
 * The market store (every SERP check, by hand or scheduled) and the rank
 * schedule. The store always opens; the timer is ON unless
 * RANKLENS_RANK_SCHEDULER=0 (or false/off/no) — and even on, it spends only for
 * clients whose schedule someone switched on (docs/COMPETITOR-PLAN.md).
 */
/**
 * The read API's routes (v1Read.mjs). Its two reads that need the app's own reconciliation and spam rules reuse the MCP
 * tools' functions, which reach the server through an in-process transport: a loopback request carrying a session cookie
 * minted here, never a password. Nothing it serves spends or writes.
 */
/** The GSC store as the LinkMap read API uses it ({ read, info }); set by openGsc once the store is open, null until then or without one. */
let gscAccess = null;
/** What the URL Inspection timer needs from the GSC store (the store and the "Google is connected" check); set by openGsc. */
let gscInspection = null;
/** The read API's page facts (Search Console clicks, backlinks), for the site plan's safety checks; set by mountV1Read. */
let pageFactsFn = null;

async function mountV1Read(store) {
  const { createV1Read } = await import("./v1Read.mjs");
  const { setTransport } = await import("../mcp/vaultSource.mjs");
  const M = await import("./placementMonitor.mjs");
  // In-process, never a socket: on Hostinger a request to 127.0.0.1 from inside the app is refused (2026-10-08, every
  // /api/v1 read that needed the vault answered 500 live). See inProcessFetch.mjs.
  const { createInProcessFetch } = await import("./inProcessFetch.mjs");
  setTransport(createInProcessFetch(handleRequest, () => ({ cookie: issueCookie(SESSION_SECRET, signins.epoch()).split(";")[0], "x-ranklens-internal": INTERNAL_SECRET })));
  const read = createV1Read({ vault: M.createInProcessVault(vault.handle, "linkmap-api"), store, sendJson: json, gsc: () => gscAccess });
  v1Api.add(...read.routes);
  v1ReadRef = read;
  // The reads LinkMap asked for in contract §13 (work results, reviews, competitor links, indexing), built on the same helpers.
  const { createV1MoreReads } = await import("./v1MoreReads.mjs");
  v1Api.add(...createV1MoreReads({ base: read, store, sendJson: json, gsc: () => gscAccess, learn: () => getLearnData() }).routes);
  // The Market overview for LinkMap and Jev (docs/MARKET-PLAN.md): the same shape as the app's, read-only.
  const { createV1Market } = await import("./v1Market.mjs");
  v1Api.add(...createV1Market({ base: read, overview: () => getMarketOverview(), sendJson: json }).routes);
  pageFactsFn = { backlinkFacts: read.backlinkFacts, usableGsc: read.usableGsc };
}

/**
 * The LinkMap job queue (lmQueue.mjs, lmApi.mjs): its tables live in the market store's database. Workers reach it through
 * /api/v1/jobs/* (a token with the jobs scope); the app through /api/linkmap/*. A scanner reads the records of clients whose
 * "Send to LinkMap" switch is ON and queues the jobs their changes call for, every 5 minutes. Nothing is queued for a client
 * that is off, and enqueuing never spends. RANKLENS_LINKMAP_SCAN=0 turns the timer off.
 */
async function mountLinkmapQueue(store) {
  const { createLmQueue } = await import("./lmQueue.mjs");
  const { createLmApi } = await import("./lmApi.mjs");
  const M = await import("./placementMonitor.mjs");
  const queue = createLmQueue({ db: store.db });
  const lmVault = M.createInProcessVault(vault.handle, "linkmap-api");
  // The site plan (sitePlan.mjs): cards, the red check from RankLens's own Search Console and link data, redirect verification.
  const { createSitePlan } = await import("./sitePlan.mjs");
  const { createObservationStore, createObservations } = await import("./observations.mjs");
  const obsStore = createObservationStore(store.db);
  const sitePlan = createSitePlan({ queue, db: store.db, vault: lmVault, obs: obsStore, facts: { gsc: () => gscAccess, backlinkFacts: (p, keys) => (pageFactsFn ? pageFactsFn.backlinkFacts(p, keys) : Promise.resolve(new Map())) } });
  // LinkMap's crawl findings into the Issues register (findings.mjs): the issue history's store keeps the crawls and each issue's pages, and opens a moment later.
  const { createFindings } = await import("./findings.mjs");
  // The business-profile gap of each main keyword becomes a gbp_decide job when it changes (contract §14.3). An optional part: if it can't load, the rest of the queue still runs.
  let gbpGaps = null;
  try {
    const G = await import("./gbpTracker.mjs");
    gbpGaps = async (p, tables) => G.gapJobs(store, p, G.keywordsOf(p, tables.trackedKeyword), { servicePages: (tables.servicePage || []).filter((x) => x && x.projectId === p.id && x.url).map((x) => ({ name: String(x.name ?? ""), url: x.url })) });
  } catch (e) {
    console.warn(`[ranklens] linkmap: the business-profile gap jobs are off: ${e?.message || e}`);
  }
  // RankLens's own scheduled work, read-only, for LinkMap's Jobs page (§15.5). Each store is read when asked: they open after this does.
  const { createSchedulesRead } = await import("./lmSchedules.mjs");
  const schedules = createSchedulesRead({ vault: lmVault, store, ai: () => aiStoreRef, pageWatch: () => watchStoreRef, inspection: () => gscInspection, reports: () => reportStore });
  lmApi = createLmApi({ queue, vault: lmVault, sendJson: json, sitePlan, observations: createObservations({ obs: obsStore, sitePlan, vault: lmVault }), findings: createFindings({ vault: lmVault, history: () => historyStore }), gbpGaps, schedules });
  v1Api.add(...lmApi.v1Routes);
  // The Planning workspace (contract §15): its tables sit in the market database; it builds on the read API's helpers, so it needs that up.
  if (v1ReadRef) {
    const { createWorkspaceStore } = await import("./lmWorkspaceStore.mjs");
    const { createLmWorkspace } = await import("./lmWorkspace.mjs");
    wsStoreRef = createWorkspaceStore({ db: store.db });
    lmWorkspace = createLmWorkspace({ base: v1ReadRef, store, ws: wsStoreRef, vault: lmVault, sendJson: json, learn: () => getLearnData() });
    v1Api.add(...lmWorkspace.v1Routes);
  }
  if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_LINKMAP_SCAN ?? "").trim())) {
    const tick = () => void lmApi.scan().catch((e) => console.warn(`[ranklens] linkmap scan: ${e?.message || e}`));
    setTimeout(tick, 4 * 60_000).unref?.();
    setInterval(tick, 5 * 60_000).unref?.();
  }
}

/** One optional part of the market's start-up: a failure is logged and skipped, never taking the rest down with it. Returns whether it started. */
const optionalStartErrors = new Map();
async function optionalStart(name, fn) {
  try {
    await fn();
    return true;
  } catch (e) {
    optionalStartErrors.set(name,{code:e?.code??e?.name,message:String(e?.message??e)});
    console.error(`[ranklens] ${name} failed to start (the rest of the market runs without it):`, e);
    return false;
  }
}
/**
 * The Slack bot (slackBot.mjs, slackApi.mjs, slackStore.mjs; docs/SLACK-BOT.md): its own SQLite file (requests, team, settings), the public Slack
 * endpoint, and the signed-in routes behind the Requests screen and Settings → Slack. It reads RankLens's data in-process (the MCP's read functions
 * through the in-process transport), never through our own address. Starts with the server; it answers nothing until the Slack keys and the OpenAI
 * key are saved (Settings → Keys and tokens).
 */
let slackBot = null;
let slackApi = null;
let slackStore = null;
async function startSlack() {
  const { openSlackStore } = await import("./slackStore.mjs");
  const opened = await openSlackStore(SLACK_FILE);
  if (!opened.ok) throw new Error(`the Slack store did not open: ${opened.reason}`);
  slackStore = opened.store;
  const { createSlackBot } = await import("./slackBot.mjs");
  const { createSlackTools, captureMcpReads } = await import("./slackTools.mjs");
  const { createSlackApi } = await import("./slackApi.mjs");
  const kit = await import("../mcp/toolkit.mjs");
  const { authedFetch } = await import("../mcp/vaultSource.mjs");
  const live = async () => (await kit.allProjects()).filter((p) => !p.trashedAt && !p.deletedAt);
  const { projectDomain } = await import("../src/lib/projectDomain.ts");
  const {createSlackWorkflow,documentHtml} = await import("./slackWorkflow.mjs");
  const {createSlackData,quoteSlackFresh} = await import("./slackData.mjs");
  // Every client, each with its status (project.reportingClassification through reportEligibility): the bot picks only active ones by itself.
  const {clientStatus} = await import("./clientStatus.mjs");
  const listClients = async () => (await live()).map(p => ({id:p.id,name:p.name,domain:projectDomain(p) ?? null,status:clientStatus(p)}));
  const get = async path => {
    const r = await authedFetch(path);
    const b = await r.json().catch(() => null);
    if (!r.ok || !b?.ok) throw new Error("Stored read unavailable");
    return b;
  };
  const readReport = async (client,month) => {
    if (!reportStore) throw new Error("Reports are starting up");
    return reportStore.get(client,month,{body:true});
  };
  let reads;
  // The issue table is read ONCE and kept half a minute, grouped by client: the 15-minute watch reads every client in a row, and used to copy the
  // whole table again for each of them.
  let issuesAt = 0, issuesByClient = null;
  const readIssues = async id => {
    if (!issuesByClient || Date.now() - issuesAt > 30_000) {
      const {readTables}=await import("../mcp/vaultWrite.mjs");
      const next = new Map();
      for (const i of (await readTables(["issue"])).tables.issue??[]) next.get(i.projectId)?.push(i) ?? next.set(i.projectId,[i]);
      issuesByClient = next; issuesAt = Date.now();
    }
    return issuesByClient.get(id) ?? [];
  };
  const readClient = createSlackData({get,readIssues, reads:async()=>reads ??= await captureMcpReads(),readReport});
  const workflow = createSlackWorkflow({store:slackStore,listClients,readClient,readReport,baseUrl:PUBLIC_BASE_URL,
    quoteFresh:(id,text,data)=>quoteSlackFresh(get,id,text,data),
    buildReport: async (clientId,month) => {
      if (!reportsApi) throw new Error("Reports are starting up");
      return reportsApi.build({clientId,month});
    },
    makePdf: async md => {
      const {reportPdf} = await import("./reportPdf.mjs");
      return reportPdf(documentHtml(md),{cli:process.platform !== 'darwin'});
    }
  });
  const {createSlackWork,createSlackWorkLog} = await import("./slackWork.mjs");
  const {createInProcessVault} = await import("./placementMonitor.mjs");
  const closeWork=createSlackWork({store:slackStore,vault:createInProcessVault(vault.handle,"slack-team-work")});
  // "Log <page> <work> today": DONE work written to the client's Work Log like the app and the MCP write it, behind the same tracking-first lock.
  const logWork=createSlackWorkLog({store:slackStore,vault:createInProcessVault(vault.handle,"slack-team-work"),assertAllowed:async(p,kinds)=>(await import("../mcp/onboardingLock.mjs")).assertWorkAllowed(p,kinds)});
  const tools = createSlackTools({listReports:async month=>{
      if (!reportsApi) throw new Error("Reports are starting up");
      const names=new Set((await listClients()).map(c=>c.id));
      return (await reportsApi.list(month)).filter(r=>names.has(r.client));
    },closeWork,logWork,handlers:async()=>reads ??= await captureMcpReads(),store:slackStore,workflow,baseUrl:PUBLIC_BASE_URL,listClients,readReport,
    // Report PDFs are jobs (jobs.mjs): the report service owns the job list, and starts after the bot, so it is handed over as a function.
    jobs:()=>reportsApi?.jobs ?? null
  });
  const {createSlackScheduler} = await import("./slackScheduler.mjs");
  const scheduler = createSlackScheduler({store:slackStore,listClients,workflow,spend:companion.spend});
  const {createSlackCycle} = await import("./slackCycle.mjs");
  const cycle = createSlackCycle({store:slackStore,readReport,
    listReports:async month=>{
      if (!reportsApi || !reportStore) throw new Error("Reports are starting up");
      return reportsApi.list(month);
    },
    listApprovedReports:async since=>{
      if (!reportStore) throw new Error("Reports are starting up");
      const rows=reportStore.approvedSince(since).filter(r=>!slackStore.hasDelivery(`approved-handoff:${r.client}:${r.month}:${r.approvedAt}`));
      if (!rows.length) return [];
      const names=new Map((await listClients()).map(c=>[c.id,c.name]));
      return rows.filter(r=>names.has(r.client)).map(r=>({...r,name:names.get(r.client)}));
    },
    buildReport:(clientId,month)=>reportsApi.build({clientId,month}),
    reportPdf:(client,month)=>reportsApi.pdfFor({client,month}),
    approveReport:(client,month,expectedBuiltAt)=>reportsApi.approveMonthly({client,month,expectedBuiltAt})
  });
  slackBot = createSlackBot({ cycle, scheduler, store: slackStore, spend: companion.spend, tools, workflow, sendJson: json, publicUrl: PUBLIC_BASE_URL });
  slackApi = createSlackApi({ store: slackStore, bot: slackBot, sendJson: json });
  slackBot.start();
  console.log("[ranklens] slack      bot ready (answers once the Slack and OpenAI keys are saved)");
}

/** What came up, for /healthz. */
const marketUp = { slack: false, linkmapRead: false, linkmapQueue: false, ai: false, evidence: false, reports: false, costs: false, research: false, gbpExtras: false };

/**
 * The AI visibility tracker (aiStore.mjs, aiScheduler.mjs, aiApi.mjs): its own SQLite file, a scheduler that posts and reads runs for
 * clients whose "AI tracking" switch is ON (nothing spends for any other), and the app's routes. The market store (when there is
 * one) supplies the business names of competitors for matching answers. RANKLENS_AI=0 turns the timer off.
 */
async function startAi(marketStore) {
  try {
    const { openAiStore } = await import("./aiStore.mjs");
    const { createAiScheduler } = await import("./aiScheduler.mjs");
    const { createAiApi } = await import("./aiApi.mjs");
    const M = await import("./placementMonitor.mjs");
    const opened = await openAiStore(path.join(STATE_DIR, "ai", "ai.sqlite"));
    if (!opened.ok) {
      console.warn(`[ranklens] ai         store unavailable: ${opened.reason}`);
      return;
    }
    aiStoreRef = opened.store;
    const vaultReader = M.createInProcessVault(vault.handle, "ai-visibility");
    const names = (projectId) => {
      const out = new Map();
      try {
        const rows = marketStore?.latest(projectId, { items: 20, kind: "maps" }) ?? [];
        for (const c of rows) for (const it of c.items) if (it.domain && it.title && !out.has(it.domain)) out.set(it.domain, it.title);
      } catch {
        /* no map data: competitors are matched by domain */
      }
      return out;
    };
    const scheduler = createAiScheduler({ vault: vaultReader, store: opened.store, spend: companion.spend, competitorNames: names });
    aiApi = createAiApi({ store: opened.store, scheduler, vault: vaultReader, sendJson: json, marketStore, competitorNames: names, paid });
    v1Api.add(...aiApi.v1Routes);
    marketUp.ai = true;
    if (/^(0|false|off|no)$/i.test((process.env.RANKLENS_AI ?? "").trim())) console.log("[ranklens] ai         store on; runs off (RANKLENS_AI=0)");
    else {
      scheduler.start();
      (await import("./trackingHealth.mjs")).setAiScheduler(scheduler); // the tracking health check watches that it keeps ticking (not when RANKLENS_AI=0 turned it off)
      console.log("[ranklens] ai         store on; runs on (only clients whose AI tracking is switched on)");
    }
  } catch (e) {
    console.error("[ranklens] ai failed to start:", e);
  }
}

/**
 * The page watch (pageWatch.mjs, pageWatchStore.mjs): its own SQLite file, a weekly free read of each client's target pages and top
 * pages, and /api/watch. Optional like the rest: if it cannot start the app runs without it. RANKLENS_PAGE_WATCH=0 turns the timer off.
 */
async function startPageWatch() {
  await optionalStart("page watch", async () => {
    const { openPageWatchStore } = await import("./pageWatchStore.mjs");
    const { createPageWatch, createPageWatchApi, hostOfProject } = await import("./pageWatch.mjs");
    const opened = await openPageWatchStore(WATCH_FILE);
    if (!opened.ok) throw new Error(opened.reason);
    const M = await import("./placementMonitor.mjs");
    const reader = M.createInProcessVault(vault.handle, "page-watch");
    const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
    const watch = createPageWatch({
      store: opened.store,
      projects: async () => {
        const snap = await reader.read(["project", "trackedKeyword"]);
        if (!snap) return [];
        const kws = snap.tables.trackedKeyword ?? [];
        return (snap.tables.project ?? [])
          .filter((p) => p && !p.trashedAt && !p.deletedAt)
          .map((p) => ({
            id: p.id,
            name: p.name,
            host: hostOfProject(p),
            targetPages: kws.filter((k) => k.projectId === p.id && k.status !== "retired" && k.pageUrl).map((k) => k.pageUrl),
            // Top pages by Search Console clicks over the last settled four weeks, when the client's property is synced.
            topPages: async () => {
              if (!gscAccess || !p.gscProperty || !gscAccess.info(p.gscProperty).tracked) return [];
              const end = Date.now() - 3 * 86_400_000;
              const r = await gscAccess.read("pages", p.gscProperty, dayOf(end - 27 * 86_400_000), dayOf(end), { limit: 15, order: "clicks" });
              return (r?.rows ?? []).map((x) => x.page);
            },
          }))
          .filter((p) => p.host);
      },
    });
    watchStoreRef = opened.store;
    watchApi = createPageWatchApi({ watch, store: opened.store, sendJson: json });
    if (/^(0|false|off|no)$/i.test((process.env.RANKLENS_PAGE_WATCH ?? "").trim())) console.log("[ranklens] page watch store on; weekly reads off (RANKLENS_PAGE_WATCH=0)");
    else {
      watch.start();
      console.log("[ranklens] page watch store on; weekly reads on (each client's target pages and top pages, free)");
    }
  });
}

/**
 * The issue history (historyStore.mjs): its own SQLite file, the recorder the vault's save hook calls, /api/history, and the one-time backfill
 * (today's issues, then the daily backups), which runs a minute and a half after start. Optional like the rest: if it cannot start the app
 * runs without it, and nothing is recorded meanwhile.
 */
async function startHistory() {
  await optionalStart("issue history", async () => {
    const { openHistoryStore, createIssueRecorder, createHistoryApi, createHistoryBackfill } = await import("./historyStore.mjs");
    const opened = await openHistoryStore(HISTORY_FILE);
    if (!opened.ok) throw new Error(opened.reason);
    historyStore = opened.store;
    const M = await import("./placementMonitor.mjs");
    const reader = M.createInProcessVault(vault.handle, "history");
    const backfill = createHistoryBackfill({
      store: historyStore,
      current: async () => ((await reader.read(["issue"]))?.tables.issue ?? []).filter((i) => i && typeof i.id === "string"),
      backupsDir: vault.paths.backupsDir,
      offsite,
      scratchDir: path.join(OFFSITE_DIR, "scratch"),
    });
    historyApi = createHistoryApi({ store: historyStore, vault: reader, backfill, sendJson: json });
    issueRecorder = createIssueRecorder({ store: historyStore });
    const st = historyStore.stats();
    console.log(`[ranklens] history    issue history on (${st.events} events kept)`);
    if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_HISTORY_BACKFILL ?? "").trim())) {
      setTimeout(() => void backfill.run().catch((e) => console.warn(`[history] backfill failed: ${e?.message || e}`)), 90_000).unref();
    }
  });
}

/**
 * The cost ledger (costStore.mjs), the costs measured from the other stores (costMeasured.mjs) and the app's routes (costApi.mjs). It does not depend on the
 * market store: the ledger works without it, and a month's measured part says what it could not read. The spend guard's days are kept from here on, and the
 * earlier day files it already has on disk are brought in once.
 */
async function startCosts() {
  marketUp.costs = await optionalStart("costs", async () => {
    const { openCostStore } = await import("./costStore.mjs");
    const { createCostMeasurer } = await import("./costMeasured.mjs");
    const { createCostApi } = await import("./costApi.mjs");
    const { openSpendLedger } = await import("./spendLedger.mjs");
    const { createSpendApi } = await import("./spendApi.mjs");
    const M = await import("./placementMonitor.mjs");
    const opened = await openCostStore(COSTS_FILE);
    if (!opened.ok) throw new Error(opened.reason);
    costStore = opened.store;
    const reader = M.createInProcessVault(vault.handle, "costs");
    // The DataForSEO spend ledger (spendLedger.mjs): every paid call, what DataForSEO charged, and the balance before and after each run. It keeps its
    // tables in the cost store's file (so the daily backup holds them) and plugs into the one DataForSEO wrapper (dfsClient.mjs). The balance is DataForSEO's
    // free user_data call: nothing here is a paid call.
    spendLedger = openSpendLedger(costStore.db, {
      readBalance: async () => {
        const r = await apiKeys.test("dataforseo").catch(() => null);
        return r?.ok ? (r.details?.balance ?? null) : null;
      },
    });
    spendLedger.install();
    spendLedger.startSnapshots();
    // What Ahrefs, Mangools and Semrush were used for, per client (apiUse.mjs): the same file; every spender writes to it through apiUseSink.mjs.
    const { openApiUse } = await import("./apiUse.mjs");
    const { setApiUse } = await import("./apiUseSink.mjs");
    apiUseLog = openApiUse(costStore.db);
    setApiUse(apiUseLog);
    const measurer = createCostMeasurer({ market: () => marketStoreRef, ai: () => aiStoreRef, slack: () => slackStore, vault: reader, spend: spendLedger });
    spendApi = createSpendApi({ ledger: spendLedger, vault: reader, balance: () => dfsBalanceNow(false), measurer, market: () => marketStoreRef, sendJson: json });
    v1Api.add(...spendApi.v1Routes);
    costApi = createCostApi({ store: costStore, measurer, vault: reader, sendJson: json, spend: () => spendApi, usage: () => apiUseLog });
    const earlier = await costApi.importSpendFiles(companion.spend.dir);
    await companion.spend.attachLog((day, rec) => costStore.recordDay(day, rec));
    console.log(`[ranklens] costs      ledger on; daily spend log on (${earlier} earlier days brought in)`);
  });
}

/** The onboarding routes, built on first use; a store that is not up yet is read as having nothing (and looked at again next time). */
async function buildOnboardingApi() {
  const { createOnboardingStatus } = await import("./onboardingStatus.mjs");
  const { createOnboardingApi } = await import("./onboardingApi.mjs");
  const M = await import("./placementMonitor.mjs");
  const onboarding = createOnboardingStatus({
    vault: M.createInProcessVault(vault.handle, "onboarding"),
    market: () => marketStoreRef,
    ai: () => aiStoreRef,
    gsc: () => gscAccess,
    reports: () => reportStore,
  });
  // Kalraj's onboarding profiles live in the cost store's settings (a file the daily backup already holds); not up yet: the shipped defaults.
  const settings = {
    get: () => (costStore ? costStore.setting("onboardingProfiles", null) : null),
    set: (v) => {
      if (!costStore) throw new Error("The cost store is not up yet.");
      costStore.setSetting("onboardingProfiles", v);
    },
  };
  return createOnboardingApi({ onboarding, sendJson: json, settings });
}

/** The learn routes, built on first use from whatever is up (a store that is not up is simply not read). */
async function buildLearnApi() {
  const { createLearnData } = await import("./learnData.mjs");
  const { createLearnApi } = await import("./learnApi.mjs");
  const M = await import("./placementMonitor.mjs");
  const reader = M.createInProcessVault(vault.handle, "learn");
  const learn = createLearnData({
    vault: reader,
    // The stores may still be starting: read through getters, and look again next time rather than caching an absence.
    get market() {
      return marketStoreRef;
    },
    get ai() {
      return aiStoreRef;
    },
    get watch() {
      return watchStoreRef;
    },
    get history() {
      return historyStore;
    },
    // The page patches LinkMap handed over (lmWorkspaceStore.mjs): dated changes on the timeline.
    get patches() {
      return wsStoreRef;
    },
    gsc: { read: async (fn, ...args) => (gscAccess ? gscAccess.read(fn, ...args) : []), tracked: (site) => !!gscAccess && !!gscAccess.info(site).tracked, firstDay: (site) => (gscAccess ? (gscAccess.info(site).history?.from ?? null) : null) },
  });
  learnDataRef = learn;
  // The change Log (changeLog.mjs): the stores above plus the vault's activity log and the spend ledger, read as they are up.
  const { createChangeLog } = await import("./changeLog.mjs");
  const changeLog = (changeLogRef = createChangeLog({
    learn,
    activity: vault.activity,
    market: () => marketStoreRef,
    watch: () => watchStoreRef,
    patches: () => wsStoreRef,
    spend: () => spendLedger,
    serpJobs: () => serpJobsRef,
    zone: () => ownerSettings.timeZone(),
  }));
  return createLearnApi({ learn, sendJson: json, changeLog });
}

/** The learn data, built on first use (the reports ask for the playbook table without a request). */
async function getLearnData() {
  learnApiHandle ??= await buildLearnApi();
  return learnDataRef;
}

/**
 * The Market overview (marketOverview.mjs): built on first use, from the market store, the AI store, the vault and the learn data. It reads the
 * backlink gap and the GBP gap through the same functions the MCP tools use. Nothing it does spends.
 */
let marketOverviewRef = null;
async function getMarketOverview() {
  if (marketOverviewRef) return marketOverviewRef;
  if (!marketStoreRef) return null;
  const { createMarketOverview } = await import("./marketOverview.mjs");
  const M0 = await import("./placementMonitor.mjs");
  const vaultRead = M0.createInProcessVault(vault.handle, "market-overview");
  let gapTools = null;
  try {
    const [bg, an, vw, gt] = await Promise.all([import("../mcp/tools/competitorBacklinks.mjs"), import("../mcp/anchors.mjs"), import("../mcp/vaultWrite.mjs"), import("./gbpTracker.mjs")]);
    gapTools = { computeBacklinkGap: bg.computeBacklinkGap, storeMarketData: bg.storeMarketData, linksWithQuarantine: an.linksWithQuarantine, anchorClassifier: an.anchorClassifier, clearTableCache: vw.clearTableCache, gbpGap: gt.gbpGap };
  } catch (e) {
    console.warn("[ranklens] market overview: the backlink and profile gaps are unavailable:", e?.message || e);
  }
  marketOverviewRef = createMarketOverview({
    store: marketStoreRef,
    ai: () => aiStoreRef,
    readTables: async (names) => (await vaultRead.read(names))?.tables ?? {},
    learn: () => getLearnData(),
    base: () => v1ReadRef,
    history: () => historyStore,
    costs: () => costStore,
    gapTools,
    // The last overview of each client on disk: a restart serves it at once while the fresh one builds.
    cacheDir: path.join(STATE_DIR, "cache", "market-overview-report-v2"),
    reportPrefs: (id) => reportStore?.custom.prefs(id)?.prefs,
    searchImpressions: async (p, at) => {
      if (!gscAccess) return [];
      const c = (await import("../companion/registry.mjs")).getClients().find((c) => c.projectId === p.id);
      if (!c?.gscProperty) return [];
      const end = new Date(at).toISOString().slice(0, 10);
      const start = end.slice(0, 7) + "-01";
      return (await gscAccess.read("queries", c.gscProperty, start, end, { limit: 100000 })).rows ?? [];
    },
  });
  return marketOverviewRef;
}

async function startMarket() {
  try {
    const { openMarketStore } = await import("./marketStore.mjs");
    const { createMarketApi } = await import("./marketApi.mjs");
    const opened = await openMarketStore(path.join(STATE_DIR, "market", "market.sqlite"));
    if (!opened.ok) {
      console.warn(`[ranklens] market     store unavailable: ${opened.reason}`);
      marketState = "unavailable";
      marketApi = createMarketApi({ store: null, scheduler: null, sendJson: json });
      marketUp.linkmapRead = await optionalStart("LinkMap read API", () => mountV1Read(null));
      void startAi(null);
      return;
    }
    marketStoreRef = opened.store;
    try {
      const n = opened.store.removeStrayChecks();
      if (n) console.log(`[ranklens] market     removed ${n} check(s) saved under the wrong client (one-time, src/lib/serp/strayChecks.ts)`);
    } catch (e) {
      console.warn("[ranklens] market     the one-time removal of stray checks failed:", e?.message || e);
    }
    // The LinkMap API is optional: if it can't load (2026-10-06: a package missing on the host), the rank schedule and
    // /api/market must still run.
    marketUp.linkmapRead = await optionalStart("LinkMap read API", () => mountV1Read(opened.store));
    marketUp.linkmapQueue = await optionalStart("LinkMap job queue", () => mountLinkmapQueue(opened.store));
    // Client reports: built on the 4th of each month as drafts, approved by the owner, never sent. RANKLENS_REPORTS=0 turns the timer off.
    // (After evidence below, which it asks to run before each report.)
    // Work marked done by evidence (a Work Log item is done when RankLens saw it happen). Free; RANKLENS_EVIDENCE=0 turns the timer off.
    marketUp.evidence = await optionalStart("evidence", async () => {
      const { createEvidence } = await import("./evidence.mjs");
      const M1 = await import("./placementMonitor.mjs");
      evidence = createEvidence({ vault: M1.createInProcessVault(vault.handle, "evidence"), store: opened.store, activity:vault.activity, zone:()=>ownerSettings.timeZone(), completionEvents:async p=>{const baseline=reportStore?.baseline(p.id);return baseline?[{id:`baseline:${baseline.id}`,projectId:p.id,action:"baseline-saved",at:baseline.takenAt,source:"baseline",actor:"RankLens",ownership:"agency",stage:"research",line:"Saved the dated starting measurements.",evidence:`baseline:${baseline.id}`}]:[];} });
      if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_EVIDENCE ?? "").trim())) evidence.start();
    });
    marketUp.reports = await optionalStart("client reports", async () => {
      const { openReportStore } = await import("./reportStore.mjs");
      const { createReportService } = await import("./reportService.mjs");
      const M2 = await import("./placementMonitor.mjs");
      const opened2 = await openReportStore(path.join(STATE_DIR, "reports", "reports.sqlite"));
      if (!opened2.ok) throw new Error(opened2.reason);
      reportStore = opened2.store;
      const {createGbpPerformance,createGbpPerformanceGoogle}=await import("./gbpPerformance.mjs");
      const gscConnection=await import("../companion/gsc.mjs");
      const performance=createGbpPerformance({db:reportStore.db,google:createGbpPerformanceGoogle({getToken:()=>gscConnection.getAccessToken(),hasScope:gscConnection.hasScope}),readProject:async id=>(await M2.createInProcessVault(vault.handle,"gbp-performance").read(["project"]))?.tables.project?.find(p=>p.id===id),sendJson:json});
      const {createOnboardingStatus}=await import("./onboardingStatus.mjs");
      const reportTrackingGate=createOnboardingStatus({vault:M2.createInProcessVault(vault.handle,"report-tracking-gate"),market:()=>marketStoreRef,ai:()=>aiStoreRef,gsc:()=>gscAccess,reports:()=>reportStore});
      const svc = createReportService({ ownerSession:req=>reportOwnerSession(req,SESSION_SECRET,signins.epoch(),PUBLIC_BASE_URL), packages:clientPackages, readScope:(snapshot,fn)=>vault.withReadSnapshot(snapshot,fn), workPlanGate:clientId=>reportTrackingGate.status(clientId), performance, zone:()=>ownerSettings.timeZone(), store: opened2.store, vault: M2.createInProcessVault(vault.handle, "reports"), evidence, costs: async () => (costApi ? await costApi.portfolioSection() : null), patterns: async () => (await (await getLearnData()).playbook({ client: "all" })).patterns, /* the playbook table (docs/DATA-PLAN.md §5.5): Year in review and the CEO portfolio */ /* Share of market snapshots (src/lib/market/share.ts): the overview as of a day, from what is stored */ overviewAt: async (clientId, at) => (await getMarketOverview()).overviewAt(clientId, at), sendJson: json });
      reportsApi = svc;
      // The job list exists now: let the Slack bot attach to it (its delivery, its notices, its answer kind) BEFORE the runner starts and looks at what a
      // restart left behind, so a re-queued answer or PDF finds its owner and its thread is told.
      slackBot?.attachJobs?.();
      if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_REPORTS ?? "").trim())) svc.start();
    });
    marketUp.research = await optionalStart("competitor research", async () => {
      const { createResearchStore } = await import("./researchStore.mjs");
      const { createResearch } = await import("./research.mjs");
      const { createResearchApi } = await import("./researchApi.mjs");
      const { createResearchScheduler } = await import("./researchScheduler.mjs");
      const M3 = await import("./placementMonitor.mjs");
      const rv = M3.createInProcessVault(vault.handle, "research");
      const readProject = async (id) => (((await rv.read(["project"]))?.tables.project) || []).find((p) => p.id === id && !p.trashedAt) ?? null;
      const readTables = async (names) => (await rv.read(names))?.tables ?? {};
      const rstore = createResearchStore(opened.store.db);
      const research = createResearch({ store: rstore, spend: companion.spend, readProject, readTables });
      researchScheduler = createResearchScheduler({ research, store: rstore, readProject });
      researchApi = createResearchApi({ research, store: rstore, scheduler: researchScheduler, sendJson: json, paid, latestChecks: async (client) => opened.store.latest(client, { items: 100 }) });
      // The monthly authority read: only for clients whose switch is on (none until the owner turns one on).
      if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_RESEARCH ?? "").trim())) researchScheduler.start();
    });
    // The Business Profile extras behind Local. Up with the market store (its tables live in that database); an optional part.
    marketUp.gbpExtras = await optionalStart("Business Profile extras", async () => {
      const { createGbpExtrasStore } = await import("./gbpExtrasStore.mjs");
      const { createGbpExtras, dataforseoExtras } = await import("./gbpExtras.mjs");
      const { createGbpExtrasApi } = await import("./gbpExtrasApi.mjs");
      const { createGbpExtrasScheduler } = await import("./gbpExtrasScheduler.mjs");
      const M4 = await import("./placementMonitor.mjs");
      const gv = M4.createInProcessVault(vault.handle, "gbp-extras");
      const readProject = async (id) => (((await gv.read(["project"]))?.tables.project) || []).find((p) => p.id === id && !p.trashedAt) ?? null;
      const readTables = async (names) => (await gv.read(names))?.tables ?? {};
      const xstore = createGbpExtrasStore(opened.store.db);
      const extras = createGbpExtras({ store: opened.store, xstore, spend: companion.spend, provider: dataforseoExtras(), readProject, readTables });
      gbpExtrasScheduler = createGbpExtrasScheduler({ extras, readProject });
      gbpExtrasApi = createGbpExtrasApi({ extras, xstore, sendJson: json, readProject, paid });
      // The two monthly switches: only for clients whose switch is on (none until the owner turns one on).
      if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_GBP_EXTRAS ?? "").trim())) gbpExtrasScheduler.start();
    });
    void startAi(opened.store);
    let scheduler = null;
    // Google Business Profile reads (phase L1, paid): only for clients whose "GBP tracking" switch is on. Made here so the
    // switch's own run-now route works even when the timer is off.
    const M0 = await import("./placementMonitor.mjs");
    // Each paid tracker is built on its own: if one fails to load, the rank schedule and /api/market still run without it
    // (the 2026-10-06 failure: one throw here took the whole market down). A missing tracker is passed on as null.
    let gbpTracker = null;
    let gridScanner = null;
    let areaTracker = null;
    let volumeTracker = null;
    await optionalStart("GBP tracking", async () => {
      const G = await import("./gbpTracker.mjs");
      gbpTracker = G.createGbpTracker({ store: opened.store, spend: companion.spend, provider: G.dataforseoGbp() });
    });
    // The local map grid (phase L2, paid per scan): started by a person, or weekly for keywords on the weekly switch.
    await optionalStart("map grid", async () => {
      const RS = await import("./rankScheduler.mjs");
      gridScanner = (await import("./gridScanner.mjs")).createGridScanner({ store: opened.store, spend: companion.spend, maps: RS.dataforseoMaps() });
    });
    await optionalStart("All shops nearby", async () => {
      const AS = await import("./areaShops.mjs");
      areaTracker = AS.createAreaTracker({ store: opened.store, spend: companion.spend, provider: AS.dataforseoArea() });
    });
    await optionalStart("keyword volumes", async () => {
      const V = await import("./volumes.mjs");
      volumeTracker = V.createVolumeTracker({ store: opened.store, spend: companion.spend, provider: V.dataforseoVolumes() });
    });
    let shotTracker = null;
    await optionalStart("report screenshots", async () => {
      const SH = await import("./shots.mjs");
      shotTracker = SH.createShotTracker({ store: opened.store, spend: companion.spend, files, provider: SH.dataforseoShots() });
    });
    // A scan left "running" by the last process is RESUMED, not failed: its open DataForSEO tasks (paid, retrievable for 30 days) are polled again.
    // The vault may not be readable yet at start-up, so it tries again a few times.
    if (gridScanner) {
      const readProjects = async () => {
        const snap = await M0.createInProcessVault(vault.handle, "grid-resume").read(["project"]);
        // An unreadable vault (nothing there yet) is not "no clients": it throws, so the retry tries again instead of failing every resumed scan.
        if (!snap) throw new Error("the vault could not be read yet");
        return snap.tables.project ?? [];
      };
      void (async () => {
        for (let attempt = 0; attempt < 8; attempt++) {
          try {
            const r = await gridScanner.resume(readProjects);
            if (r.resumed || r.finished || r.failed) console.log(`[ranklens] map grid  resumed ${r.resumed} scan(s) after the restart (${r.finished} closed, ${r.failed} failed)`);
            return;
          } catch (e) {
            await new Promise((res) => setTimeout(res, 15_000 * (attempt + 1)));
            if (attempt === 7) console.warn(`[ranklens] map grid  resume failed: ${e?.message || e}`);
          }
        }
      })();
    }
    // Each keyword's depth follows its ranking after checks are stored (src/lib/rank/adaptiveDepth.ts): one pass over the store, shared by the scheduler, Claude's jobs and the app's checks.
    await optionalStart("adaptive depth", async () => {
      const MD = await import("./placementMonitor.mjs");
      depthAdapter = (await import("./depthAdapter.mjs")).createDepthAdapter({ vault: MD.createInProcessVault(vault.handle, "depth-auto"), store: opened.store, stateFile: path.join(STATE_DIR, "market", "depth-auto.json") });
    });
    if (/^(0|false|off|no)$/i.test((process.env.RANKLENS_RANK_SCHEDULER ?? "").trim())) {
      console.log(`[ranklens] market     store on; rank schedule off (RANKLENS_RANK_SCHEDULER=${process.env.RANKLENS_RANK_SCHEDULER})`);
    } else {
      const R = await import("./rankScheduler.mjs");
      const M = await import("./placementMonitor.mjs");
      scheduler = R.createRankScheduler({
        adaptDepths: depthAdapter,
        vault: M.createInProcessVault(vault.handle, R.SCHEDULE_ACTOR),
        store: opened.store,
        spend: companion.spend,
        serp: R.dataforseoSerp(),
        maps: R.dataforseoMaps(),
        finder: R.dataforseoFinder(),
        shots: shotTracker,
        gbp: gbpTracker,
        grid: gridScanner,
        area: areaTracker,
        volumes: volumeTracker,
        // Monthly competitor backlink pulls (lib/market/pullSchedule.ts): off per client until switched on.
        pullCompetitor: async (o) => (await import("./backlinkPull.mjs")).pullCompetitorBacklinks({ store: opened.store, spend: companion.spend }, o),
        // Google checks paid for (the spend ledger's task ids), so a run cut off before storing them is read later, free.
        paidChecks: (since) => (spendLedger ? spendLedger.rows({ from: since, feature: "google-check", status: "ok", limit: 5000 }).rows.map((r) => ({ taskId: r.taskId, client: r.client, what: r.what, depth: r.depth, at: r.at, source: r.source, device: r.device })) : []),
        stateFile: path.join(STATE_DIR, "market", "schedule.json"),
      });
      scheduler.start();
      rankSchedulerRef = scheduler;
      console.log("[ranklens] market     store on; rank schedule on (only clients whose schedule is switched on)");
    }
    // Google check jobs for Claude's tools (run_serp_check, qualify_keywords): a state file and the market store keep every paid task id, so a restart reads
    // the answers by id instead of losing or re-buying them.
    let serpJobs = null;
    await optionalStart("Google check jobs", async () => {
      const R2 = await import("./rankScheduler.mjs");
      const M2 = await import("./placementMonitor.mjs");
      const SJ = await import("./serpJobs.mjs");
      serpJobs = SJ.createSerpJobs({ adaptDepths: depthAdapter, vault: M2.createInProcessVault(vault.handle, "serp-jobs"), store: opened.store, spend: companion.spend, serp: R2.dataforseoSerp(), stateFile: path.join(STATE_DIR, "market", "serp-jobs.json") });
      const { reviewCheckLocations } = await import("./checkLocations.mjs");
      const audit = await reviewCheckLocations({ store: opened.store, serpJobs, readTables: async names => (await M2.createInProcessVault(vault.handle, "check-locations").read(names))?.tables ?? {}, dryRun: false });
      console.log(`[ranklens] location audit: ${audit.setAside} checks set aside, ${audit.stopped} jobs stopped; history kept`);
      void serpJobs.resume().then((r) => r.resumed && console.log(`[ranklens] serp jobs  picked up ${r.resumed} job(s) after the restart`)).catch((e) => console.warn("[ranklens] serp jobs  resume failed:", e?.message || e));
      serpJobs.startSweep();
      serpJobsRef = serpJobs;
    });
    marketApi = createMarketApi({ store: opened.store, reportPrefs: (id) => reportStore?.custom.prefs(id)?.prefs, scheduler, adaptDepths: depthAdapter, sendJson: json, paid, serpJobs, overview: getMarketOverview, spend: companion.spend, gbp: gbpTracker, grid: gridScanner, area: areaTracker, volumes: volumeTracker, shots: shotTracker, readTables: async (names) => (await M0.createInProcessVault(vault.handle, "market-api").read(names))?.tables ?? {}, readProject: async (id) => (((await M0.createInProcessVault(vault.handle, "market-api").read(["project"]))?.tables.project) || []).find((p) => p.id === id && !p.trashedAt) ?? null, mapsLive: (await import("./rankScheduler.mjs")).dataforseoMapsLive() });
    marketState = "on";
  } catch (e) {
    marketState = "unavailable";
    console.error("[ranklens] market store failed to start:", e);
  }
}

async function main() {
  await fs.mkdir(VAULT_DIR, { recursive: true });
  await vault.sweepTmp();

  // First boot on an empty disk: mark the vault virgin so a browser is allowed
  // to seed it exactly once. After any real write the sentinel is removed, and
  // from then on a missing file means the DISK lost it — which must fail loudly
  // instead of inviting an empty seed over everything.
  const hasFile = await fs
    .stat(path.join(VAULT_DIR, "ranklens-vault.json"))
    .then(() => true)
    .catch(() => false);
  // Only on a disk that never held a vault: any restart with the file missing used to re-arm the sentinel, which let an empty
  // browser seed over everything and turned the shrink guard off. A vault backup or its counts beside it means the file was
  // lost, and that must stay loud.
  const everHadVault =
    (await fs.stat(path.join(VAULT_DIR, "vault-counts.json")).then(() => true, () => false)) ||
    (await fs.readdir(path.join(VAULT_DIR, "backups")).then((names) => names.some((n) => n.startsWith("ranklens-vault.")), () => false));
  if (!hasFile && !everHadVault) {
    await fs.writeFile(path.join(VAULT_DIR, "vault-virgin"), "", { flag: "a" }).catch(() => {});
  } else if (!hasFile) {
    console.error("[ranklens] the vault file is MISSING but this disk held one before (backups/counts are here): not treated as a first boot. Restore it from Imports → Backups.");
  }

  // One guaranteed snapshot a day, so a quiet day still leaves a checkpoint.
  //
  // Checked hourly rather than fired every 24 h: the platform restarts this
  // process on its own schedule, and a 24-hour timer that is reset by every
  // restart may simply never fire. The old version also read the whole vault
  // into memory to gzip it; vault.checkpoint() streams it from disk, takes the
  // write lock, and is a no-op when nothing has changed since the last backup.
  const daily = async () => {
    try {
      if (await vault.checkpoint()) console.log("[ranklens] daily checkpoint written");
    } catch (e) {
      console.warn("[ranklens] daily checkpoint failed:", e?.message || e);
    }
  };
  setTimeout(daily, 5 * 60 * 1000).unref();
  setInterval(daily, 60 * 60 * 1000).unref();

  // Never between the process and listen(): without the store the app still
  // serves everything else, so a failure here is logged and served as "store
  // unavailable" instead of leaving the site down.
  await openBacklinks().catch((e) => {
    console.error("[ranklens] backlink store failed to start:", e);
    backlinkApi = createBacklinkApi({ store: null, unavailableReason: `failed to start: ${e?.message || e}`, sendJson: json });
  });
  await openGsc().catch((e) => {
    console.error("[ranklens] GSC store failed to start:", e);
    const reason = `failed to start: ${e?.message || e}`;
    const getClients = async () => (await import("../companion/registry.mjs")).getClients();
    gscApi = createGscApi({ store: null, unavailableReason: reason, ingest: null, getClients, sendJson: json });
  });

  // Google Analytics: its own store, API and fetcher. A failure here never touches Search Console or anything else.
  await openGa4().catch((e) => {
    console.error("[ranklens] GA4 store failed to start:", e);
    ga4Api = createGa4Api({ store: null, unavailableReason: `failed to start: ${e?.message || e}`, readProjects: async () => [], sendJson: json });
  });

  // A checked-in build artifact (scripts/build-places-db.mjs), not runtime
  // state — read-only, so its own failure never affects the GSC store above.
  await openPlaces().catch((e) => {
    console.error("[ranklens] places store failed to start:", e);
    placesApi = createPlacesApi({ store: null, sendJson: json });
  });

  // After the GSC store's own daily backup has had its chance (10 min in):
  // hourly, a no-op once today's set is in R2.
  console.log(`[ranklens] files      ${files.configured ? `R2 bucket ${files.bucket}, capped at ${Math.round(files.capBytes / 1e9)} GB` : `off (${files.reason})`}`);
  if (offsite.configured) {
    const st = offsite.status();
    console.log(`[ranklens] offsite    R2 bucket ${st.bucket}, capped at ${Math.round(st.capBytes / 1e9)} GB (last set ${st.lastSetDate ?? "none yet"})`);
    const tick = () => void offsite.runOnce();
    setTimeout(tick, 20 * 60 * 1000).unref();
    setInterval(tick, 60 * 60 * 1000).unref();
    // The restore test on the 2nd of each month, and the size check once a month (both hourly-checked, like the set).
    restoreDrill.start();
    sizeWatch.start();
  } else {
    console.log(`[ranklens] offsite    off (${offsite.status().reason})`);
  }

  server.listen(PORT, () => {
    console.log(`[ranklens] listening on :${PORT}`);
    console.log(`[ranklens] vault dir  ${VAULT_DIR}`);
    console.log(`[ranklens] dist dir   ${DIST}`);
    console.log(`[ranklens] public url ${PUBLIC_BASE_URL || "(unset)"}`);
    if (process.env.RANKLENS_VAULT_READONLY === "1") console.log("[ranklens] VAULT IS READ-ONLY");
    // After listening, so a slow provider import delays nobody's first page load
    // — it only means the companion is ready before anyone asks it anything.
    companion.warm();
    void startPlacementMonitor();
    void startMarket();
    void startPageWatch();
    void startCosts();
    void optionalStart("slack bot", startSlack).then((up) => (marketUp.slack = up));
    void startHistory();
    void startUrlInspection();
  });
}

/**
 * Google's indexed pages (contract §13.7, urlInspection.mjs): URL Inspection for the known pages of clients the owner connected to
 * Search Console, weekly, paced, at most 2,000 a day per property. Free and read-only; nothing runs without a Google connection.
 * RANKLENS_URL_INSPECTION=0 turns it off.
 */
async function startUrlInspection() {
  if (!gscInspection) return;
  if (/^(0|false|off|no)$/i.test((process.env.RANKLENS_URL_INSPECTION ?? "").trim())) return console.log("[ranklens] indexing   URL Inspection off (RANKLENS_URL_INSPECTION=0)");
  try {
    const { createUrlInspector } = await import("./urlInspection.mjs");
    const M = await import("./placementMonitor.mjs");
    createUrlInspector({
      gsc: gscInspection.store,
      vault: M.createInProcessVault(vault.handle, "url-inspection"),
      canSync: gscInspection.canSync,
      inspect: async (site, url) => (await import("../companion/gsc.mjs")).inspectUrl(site, url),
    }).start();
    console.log("[ranklens] indexing   URL Inspection weekly for connected clients (free, paced, at most 2,000 a day per property)");
  } catch (e) {
    console.error("[ranklens] URL Inspection failed to start:", e);
  }
}

/**
 * Open the backlink store (backlinkStore.mjs), serve it at /api/backlinks, keep a daily copy (one file a day, the last two kept: the offsite set holds the
 * history), and move the vault's backlink rows into it once (backlinkMigrate.mjs): a minute after start, only when the vault still holds them. The move
 * is safe to repeat and leaves the vault alone when anything does not match; RANKLENS_BACKLINK_MIGRATE=0 turns the automatic start off (POST
 * /api/backlinks/migrate?confirm=1 runs it by hand).
 */
async function openBacklinks() {
  const { openBacklinkStore } = await import("./backlinkStore.mjs");
  const { createBacklinkMigration } = await import("./backlinkMigrate.mjs");
  const opened = await openBacklinkStore(BACKLINKS_FILE);
  if (!opened.ok) {
    console.warn(`[ranklens] backlinks  store unavailable: ${opened.reason}`);
    backlinkApi = createBacklinkApi({ store: null, unavailableReason: opened.reason, sendJson: json });
    return;
  }
  const store = opened.store;
  backlinkStoreRef = store;
  backlinkMigration = createBacklinkMigration({ vault, store, splitDir: path.join(VAULT_DIR, "..", "vault-split") });
  backlinkApi = createBacklinkApi({ store, migration: backlinkMigration, sendJson: json });
  // The read API and the other in-process readers reach a client's rows straight from the store (a fetch to ourselves would buffer the whole answer).
  const { setBacklinkRowSource } = await import("../mcp/linkRows.mjs");
  setBacklinkRowSource(
    async (projectId, importIds) => {
      const rows = [];
      for (const r of store.iterRows(projectId, { importIds })) {
        rows.push(r);
        if (rows.length % 2000 === 0) await new Promise((res) => setImmediate(res));
      }
      return rows;
    },
    (projectId) => store.rev(projectId),
  );
  console.log(`[ranklens] backlinks  ${store.file} (${store.totalRows()} rows, ${Math.round(store.sizeBytes() / 1e6)} MB)${backlinkMigration.moved() ? "" : ", the vault's rows are not moved yet"}`);

  // The daily local copy, paced and checked, off the main thread (the same copy the offsite set uses for its other databases).
  const backupDir = path.join(path.dirname(BACKLINKS_FILE), "backups");
  const dailyCopy = async () => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const dest = path.join(backupDir, `backlinks-${today}.sqlite`);
      if (await fs.stat(dest).then(() => true, () => false)) return;
      await backupPaced(BACKLINKS_FILE, dest, { targetMBps: Number(process.env.RANKLENS_GSC_BACKUP_MBPS) || 5, check: "integrity" });
      const kept = (await fs.readdir(backupDir)).filter((f) => /^backlinks-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
      for (const f of kept.slice(0, Math.max(0, kept.length - 2))) await fs.rm(path.join(backupDir, f), { force: true });
      console.log(`[ranklens] backlinks  daily copy ${path.basename(dest)}`);
    } catch (e) {
      console.warn(`[ranklens] backlinks  the daily copy failed: ${e?.message || e}`);
    }
  };
  setTimeout(() => void dailyCopy(), 15 * 60 * 1000).unref();
  setInterval(() => void dailyCopy(), 60 * 60 * 1000).unref();

  if (!/^(0|false|off|no)$/i.test((process.env.RANKLENS_BACKLINK_MIGRATE ?? "").trim()) && !backlinkMigration.moved()) {
    setTimeout(() => {
      backlinkMigration.run().catch((e) => console.warn(`[ranklens] backlinks  the move did not complete (${e?.code || "error"}): ${e?.message || e}`));
    }, 60_000).unref();
  }
}

/**
 * Open the lifetime GSC store, serve it at /api/gsc, and start the fetcher.
 *
 * The companion modules are imported here, not at the top, for the reason
 * companionMount gives: they read RANKLENS_DATA_DIR when they load, and it is
 * only set once this file's body has run.
 */
async function openGsc() {
  const opened = await openGscStore(path.join(GSC_DIR, "gsc.sqlite"));
  const getClients = memoFor(30_000,async()=>{
    const registry=(await import("../companion/registry.mjs")).getClients();
    const M=await import("./placementMonitor.mjs");const projects=(await M.createInProcessVault(vault.handle,"gsc-identity").read(["project"]))?.tables.project??[];
    return registry.map(c=>{const p=projects.find(p=>p.id===c.projectId);return p?{...c,rules:{...c.rules,identity:{name:p.name,domain:p.domain,brandTerms:p.brandTerms,aiAliases:p.aiAliases,identityExclusions:p.identityExclusions,identityNonBrand:p.identityNonBrand,business:p.business},...(p.brandTerms!==undefined?{brandTerms:p.brandTerms}:{})}}:c;});
  });
  if (!opened.ok) {
    console.warn(`[ranklens] GSC store unavailable: ${opened.reason}`);
    gscApi = createGscApi({ store: null, unavailableReason: opened.reason, ingest: null, getClients, sendJson: json });
    return;
  }
  const store = opened.store;
  gscStoreOpen = true;
  // "Track all" is gone: stop what it switched on (data kept), once.
  retireTrackAll(path.join(GSC_DIR, "track-all.json"), store);
  // Heavy writes (the fetcher's days, deletes, compaction) on a worker thread
  // with its own connection: Hostinger's throttled disk can make one write
  // wait seconds, and that wait must never be the event loop's.
  const writer = process.env.RANKLENS_GSC_WRITE_WORKER === "0" ? null : await createGscWriter(store);
  // HARD RULE: no Google connection (Imports), no sync — for the timer, a
  // refresh and the routes alike.
  const googleConnected = async () => {
    const st = (await import("../companion/gsc.mjs")).status();
    if (st.connected) return { ok: true };
    return { ok: false, reason: st.needsReconnect ? "Google Search Console needs reconnecting" : "Google Search Console is not connected" };
  };
  const ingest = createGscIngest({
    store,
    write: writer ? (...a) => writer.replaceDays(...a) : null,
    query: async (siteUrl, body) => (await import("../companion/gsc.mjs")).searchAnalyticsQuery(siteUrl, body),
    // Only tracked properties that a client still points at. A property is
    // tracked once the user has connected it (gscAutoSync.mjs), never before.
    listSites: async () => {
      const registered = new Set((await getClients()).map((c) => c.gscProperty).filter(Boolean));
      return store.trackedSites().filter((u) => registered.has(u));
    },
    stillWanted: (u) => store.trackedSites().includes(u),
    canSync: googleConnected,
  });
  // Range reads on a worker thread, so a big one never holds every other
  // request (audit item 12). Falls back to reading here if it cannot start.
  const reader = process.env.RANKLENS_GSC_READ_WORKER === "0" ? null : await createGscReader(store);
  gscAccess = {
    read: reader ? reader.read : async (fn, ...args) => store[fn](...args),
    info: (site) => ({ tracked: store.trackedSites().includes(site), history: historyOf(store, site) }),
    // What is really stored for a property: the first day with data (onboarding: "history stored").
    coverage: (site) => store.coverage(site),
    isTracked: (site) => store.trackedSites().includes(site),
    // Google's URL Inspection answers, newest per page (contract §13.7): small reads on this connection.
    inspections: (site) => store.latestInspections(site),
  };
  gscInspection = { store, canSync: googleConnected };
  const selfTest = createSelfTestRunner({ dir: path.join(STATE_DIR, "gsc-selftest") });
  gscApi = createGscApi({
    store,
    reader,
    writer,
    selfTest,
    ingest,
    getClients,
    sendJson: json,
    backupDir: path.join(GSC_DIR, "backups"),
    canSync: googleConnected,
    listGoogleProperties: async () => (await import("../companion/gsc.mjs")).listSites(),
    // The registry entry only; the MCP writes the project's gscProperty into
    // the vault itself, and the browser's next push carries the same value.
    setClientProperty: async (clientId, property) => {
      const reg = await import("../companion/registry.mjs");
      reg.saveClients(reg.getClients().map((c) => (c.clientId === clientId ? { ...c, gscProperty: property } : c)));
    },
  });
  console.log(`[ranklens] GSC store  ${store.file} (${Math.round(store.sizeBytes() / 1e6)} MB, reads ${reader?.status().running ? "on a worker thread" : "on the main thread"}, writes ${writer?.status().running ? "on a worker thread" : "on the main thread"})`);

  if (process.env.RANKLENS_GSC_INGEST !== "0") {
    ingest.start();
    // A client the user connected (Imports, or the MCP after asking) syncs in the background.
    createAutoSync({ store, getClients, canSync: googleConnected, ingest, writer }).start();
  }

  // A daily copy, seven kept. This store keeps days Google itself has deleted,
  // so the file on this disk is the only copy of them anywhere.
  //
  // Checked hourly, written when today's copy does not exist yet — not a 24 h
  // setInterval, which every platform restart resets (the vault's daily
  // checkpoint had the same problem): on a host that recycles the process more
  // often than daily, it would never have fired once.
  const dir = path.join(GSC_DIR, "backups");
  let backingUp = false;
  const dailyGscBackup = async () => {
    // A paced copy can take minutes: never two at once.
    if (backingUp) return;
    backingUp = true;
    try {
      const today = path.join(dir, `gsc-${new Date().toISOString().slice(0, 10)}.sqlite`);
      const exists = (f) => fs.stat(f).then(() => true, () => false);
      await fs.mkdir(dir, { recursive: true });
      // A copy with a -journal beside it was interrupted (written by a build
      // before backupTo wrote to a temporary name): it opens empty, so it is
      // not a backup. Drop it, so it neither holds one of the seven places nor
      // stops today's copy from being taken.
      for (const n of await fs.readdir(dir)) {
        if (!/^gsc-\d{4}-\d{2}-\d{2}\.sqlite-journal$/.test(n)) continue;
        const copy = path.join(dir, n.replace(/-journal$/, ""));
        await Promise.all([fs.unlink(copy).catch(() => {}), fs.unlink(path.join(dir, n)).catch(() => {})]);
        console.warn(`[ranklens] GSC backup ${path.basename(copy)} was interrupted; removed`);
      }
      await prunePurgeCopies(dir);
      if (await exists(today)) return;
      // Paced, on its own thread (gscBackup.mjs): the plan's disk does
      // 20 MB/s for every site on it, so the copy keeps to about a quarter.
      const b = await backupPaced(store.file, today, { targetMBps: Number(process.env.RANKLENS_GSC_BACKUP_MBPS) || 5 });
      console.log(`[ranklens] GSC backup ${path.basename(today)}: ${Math.round(b.bytes / 1e6)} MB in ${Math.round(b.ms / 1000)} s (${b.method})`);
      const names = (await fs.readdir(dir)).filter((n) => /^gsc-\d{4}-\d{2}-\d{2}\.sqlite$/.test(n)).sort();
      await Promise.all(names.slice(0, -7).map((n) => fs.unlink(path.join(dir, n)).catch(() => {})));
    } catch (e) {
      console.warn("[ranklens] GSC backup failed:", e?.message || e);
    } finally {
      backingUp = false;
    }
  };
  setTimeout(dailyGscBackup, 10 * 60 * 1000).unref();
  setInterval(dailyGscBackup, 60 * 60 * 1000).unref();
}

/**
 * Open the lifetime GA4 store, serve it at /api/ga4, and start the fetcher (server/ga4Ingest.mjs). Same rules as Search Console: the
 * owner connects a client's property (Imports, or Claude after their yes); nothing is fetched while Google is not connected with the
 * Analytics permission; RANKLENS_GA4_INGEST=0 stops the fetching. The client's property is read from the vault (project.ga4), so it syncs
 * with no browser tab open.
 */
async function openGa4() {
  const readProjects = async () => {
    const M = await import("./placementMonitor.mjs");
    return (await M.createInProcessVault(vault.handle, "ga4").read(["project"]))?.tables.project ?? [];
  };
  const opened = await openGa4Store(GA4_FILE);
  if (!opened.ok) {
    console.warn(`[ranklens] GA4 store unavailable: ${opened.reason}`);
    ga4Api = createGa4Api({ store: null, unavailableReason: opened.reason, readProjects, sendJson: json });
    return;
  }
  const store = opened.store;
  const writer = process.env.RANKLENS_GA4_WRITE_WORKER === "0" ? null : await createGa4Writer(store);
  const reader = process.env.RANKLENS_GA4_READ_WORKER === "0" ? null : await createGa4Reader(store);
  const gscCompanion = await import("../companion/gsc.mjs");
  const { createGa4Google } = await import("./ga4Google.mjs");
  const google = createGa4Google({ getToken: () => gscCompanion.getAccessToken(), hasAnalytics: () => gscCompanion.hasScope(gscCompanion.SCOPE_ANALYTICS) });
  // The Google login as the app shows it: connected, and whether the Analytics permission was granted.
  const googleStatus = () => {
    const st = gscCompanion.status();
    const granted = !!st.connected && gscCompanion.hasScope(gscCompanion.SCOPE_ANALYTICS);
    return { connected: !!st.connected, needsReconnect: !!st.needsReconnect, scopes: st.scopes ?? [], analytics: { granted }, reason: st.connected ? (granted ? null : "Analytics permission not granted: Reconnect Google") : st.needsReconnect ? "Google needs reconnecting" : "Google is not connected" };
  };
  // HARD RULE: no Google connection with the Analytics permission, no fetch: for the timer, a refresh and the routes alike.
  const canSync = async () => {
    const g = googleStatus();
    return g.analytics.granted ? { ok: true } : { ok: false, reason: g.reason };
  };
  const ingest = createGa4Ingest({
    store,
    google,
    write: writer ? (fn, ...a) => writer.call(fn, ...a) : null,
    listClients: async () =>
      (await readProjects())
        .filter((p) => p && !p.trashedAt && !p.deletedAt && p.ga4?.propertyId)
        .map((p) => ({ client: p.id, name: p.name, propertyId: String(p.ga4.propertyId), hosts: p.ga4.hosts ?? [], leadEvents: Array.isArray(p.ga4.leadEvents) ? p.ga4.leadEvents : null })),
    canSync,
  });
  // The client's own Business Profile website link, from the newest stored profile snapshot in the market store (null while it is starting or has none).
  const profileWebsite = async (project) => {
    if (!marketStoreRef) return null;
    const { projectDomain, normalizeDomain } = await import("../src/lib/projectDomain.ts");
    const profiles = marketStoreRef.latestProfiles(project.id);
    const own = (project.homePoint?.cid && profiles[project.homePoint.cid]) || Object.values(profiles).find((x) => x.profile?.website && normalizeDomain(x.profile.website) === projectDomain(project));
    return own?.profile?.website ?? null;
  };
  ga4Api = createGa4Api({ store, read: reader ? reader.read : null, ingest, google, googleStatus, readProjects, sendJson: json, writer, reader, profileWebsite });
  console.log(`[ranklens] GA4 store  ${store.file} (${Math.round(store.sizeBytes() / 1e6)} MB, reads ${reader?.status().running ? "on a worker thread" : "on the main thread"}, writes ${writer?.status().running ? "on a worker thread" : "on the main thread"})`);
  if (process.env.RANKLENS_GA4_INGEST !== "0") ingest.start();

  // A daily copy, seven kept (the offsite set takes its own verified copy as well). Checked hourly, written when today's does not exist.
  const dir = path.join(GA4_DIR, "backups");
  let backingUp = false;
  const dailyGa4Backup = async () => {
    if (backingUp) return;
    backingUp = true;
    try {
      const today = path.join(dir, `ga4-${new Date().toISOString().slice(0, 10)}.sqlite`);
      const exists = (f) => fs.stat(f).then(() => true, () => false);
      await fs.mkdir(dir, { recursive: true });
      if (await exists(today)) return;
      const b = await backupPaced(store.file, today, { targetMBps: Number(process.env.RANKLENS_GSC_BACKUP_MBPS) || 5, check: "integrity" });
      console.log(`[ranklens] GA4 backup ${path.basename(today)}: ${Math.round(b.bytes / 1e6)} MB in ${Math.round(b.ms / 1000)} s (${b.method})`);
      const names = (await fs.readdir(dir)).filter((n) => /^ga4-\d{4}-\d{2}-\d{2}\.sqlite$/.test(n)).sort();
      await Promise.all(names.slice(0, -7).map((n) => fs.unlink(path.join(dir, n)).catch(() => {})));
    } catch (e) {
      console.warn("[ranklens] GA4 backup failed:", e?.message || e);
    } finally {
      backingUp = false;
    }
  };
  setTimeout(dailyGa4Backup, Number(process.env.RANKLENS_GA4_BACKUP_DELAY_MS) || 12 * 60 * 1000).unref();
  setInterval(dailyGa4Backup, 60 * 60 * 1000).unref();
}

async function openPlaces() {
  const file = PLACES_FILE;
  const opened = await openPlacesStore(file);
  if (!opened.ok) {
    console.warn(`[ranklens] places store unavailable: ${opened.reason}`);
    placesApi = createPlacesApi({ store: null, sendJson: json });
    return;
  }
  placesApi = createPlacesApi({ store: opened, sendJson: json });
  console.log(`[ranklens] places store ${file}`);
}

void main();
