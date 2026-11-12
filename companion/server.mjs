#!/usr/bin/env node
// RankLens companion — a tiny, optional, localhost-only HTTP server that lets
// the RankLens browser app verify backlinks: fetch linking pages (live-check)
// and ask a SERP provider whether a page is indexed (index-check). The app
// works fine without it — verification just stays unavailable until it's running.
//
// Security model (all enforced below):
//   • binds 127.0.0.1 ONLY (never a public interface)
//   • every request must carry Authorization: Bearer <token>, printed on startup
//     (except GET /v1/health, which is unauthenticated but still Host/Origin checked)
//   • Host header must be localhost / 127.0.0.1 (DNS-rebinding defense)
//   • CORS is limited to an Origin allowlist (default the Vite dev server);
//     preflight answers Access-Control-Allow-Private-Network for the PNA spec
//   • request URLs / bodies (which may hold provider keys) are never logged

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";

import { runLiveCheck, traceRedirects, discoverSitePages, scanPageSchema } from "./checks.mjs";
import { resolvePlaces } from "./entities.mjs";
import * as dataforseo from "./providers/dataforseo.mjs";
import * as serper from "./providers/serper.mjs";
import * as ahrefs from "./providers/ahrefs.mjs";
import * as linkdetective from "./providers/linkdetective.mjs";
import * as gsc from "./gsc.mjs";
import * as registry from "./registry.mjs";
import { lockedGscPropertyIn } from "./gscPropertyLocks.mjs";
import { runScope } from "../server/dfsClient.mjs";
import { logApiUse } from "../server/apiUseSink.mjs";

const VERSION = "0.7.0";
const CAPABILITIES = [
  "live-check",
  "serp:dataforseo",
  "serp:serper",
  "collect:dataforseo",
  "domain-metrics:ahrefs",
  "gsc:oauth",
  "clients:registry",
  "backlinks:api",
  "gsc:performance-api",
  "changes-feed",
  "marketplace:linkdetective",
  "serp-tracker:dataforseo",
];

// --- CLI args ---------------------------------------------------------------

function parseArgs(argv) {
  let port = 7878;
  const origins = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") port = intOr(argv[++i], port);
    else if (a.startsWith("--port=")) port = intOr(a.slice(7), port);
    else if (a === "--origin") origins.push((argv[++i] || "").trim());
    else if (a.startsWith("--origin=")) origins.push(a.slice(9).trim());
  }
  return { port, origins: origins.filter(Boolean) };
}

function intOr(v, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : dflt;
}

const { port: PORT, origins: EXTRA_ORIGINS } = parseArgs(process.argv);
// Any localhost origin is allowed by default: Vite silently picks another port
// when 5173 is busy (5174, 4173 for `vite preview`, …), and a hardcoded port
// list made the app report "Companion unreachable" while the companion was
// running fine. Non-localhost origins still require an explicit --origin flag.
/**
 * Where the companion keeps its state: the Google refresh token, the client
 * registry, backlink caches.
 *
 * MUST be overridable. The default sits inside the checkout, and on a host that
 * replaces the app directory on every deploy that means every `git push`
 * silently destroys the Google connection and every cache.
 */
const DATA_DIR = process.env.RANKLENS_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "data");

const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const ALLOWED_ORIGINS = new Set(EXTRA_ORIGINS);
if (process.env.PUBLIC_BASE_URL) ALLOWED_ORIGINS.add(process.env.PUBLIC_BASE_URL.replace(/\/+$/, ""));

function isAllowedOrigin(origin) {
  return LOCAL_ORIGIN_RE.test(origin) || ALLOWED_ORIGINS.has(origin);
}

// --- session token ----------------------------------------------------------

// Hosted: the app server injects this on every proxied call, so it must be
// stable across the restarts Hostinger performs on its own schedule. Local: a
// fresh random token per start, as before.
const TOKEN = process.env.RANKLENS_COMPANION_TOKEN || (randomUUID && randomUUID()) || randomBytes(24).toString("hex");
const TOKEN_FROM_ENV = !!process.env.RANKLENS_COMPANION_TOKEN;
const TOKEN_BUF = Buffer.from(TOKEN);

// Also drop the current token to a local file (gitignored, loopback-only
// machine) so a Claude Code session running on this same machine can read it
// directly — `cat companion/data/current-token.txt` — instead of needing it
// pasted into chat. Anyone who can read this file already has the same local
// access the companion itself trusts (it only ever binds 127.0.0.1).
if (!TOKEN_FROM_ENV) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    // Owner-only: this token opens every route, including the paid ones.
    fs.writeFileSync(path.join(DATA_DIR, "current-token.txt"), TOKEN + "\n", { mode: 0o600 });
  } catch {
    /* best-effort — the printed token still works either way */
  }
}

/**
 * Fill provider credentials from the environment when the server holds them.
 *
 * env WINS rather than acting as a fallback, deliberately: a fallback lets a
 * stale key left in some browser's localStorage keep being used while the
 * operator believes the env var is live — and the failure only shows up as a
 * mystery 401 from a provider, or worse, spend against the wrong account.
 *
 * Returns a NEW object; the request body is never mutated.
 *
 * EACH KEY GOES ONLY TO ITS OWN PROVIDER. The Ahrefs key used to be written
 * into `apiKey` for every request, whatever it was for — and serper.mjs sends
 * `apiKey` to google.serper.dev as X-API-KEY. With AHREFS_API_KEY set and
 * SERPER_API_KEY not, every Serper index check shipped the agency's Ahrefs key
 * to a third party (and failed, having overwritten the Serper key the browser
 * sent). `kind` says which provider a job actually talks to.
 */
function withServerCreds(provider, kind) {
  const p = { ...(provider && typeof provider === "object" ? provider : {}) };
  const name = p.name;
  if (DOMAIN_JOB_KINDS.has(kind)) {
    if (process.env.AHREFS_API_KEY) p.apiKey = process.env.AHREFS_API_KEY;
    return p;
  }
  if (name === "dataforseo") {
    delete p.apiKey;
    if (process.env.DATAFORSEO_LOGIN) p.login = process.env.DATAFORSEO_LOGIN;
    if (process.env.DATAFORSEO_PASSWORD) p.password = process.env.DATAFORSEO_PASSWORD;
  }
  if (name === "serper" && process.env.SERPER_API_KEY) p.apiKey = process.env.SERPER_API_KEY;
  return p;
}

/** True when this process holds the credential itself, so a client need not send one. */
function serverHasAhrefs() {
  return !!process.env.AHREFS_API_KEY;
}
function serverHasLinkDetective() {
  return !!process.env.LINKDETECTIVE_TOKEN;
}

function bearerOk(req) {
  const header = req.headers.authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return false;
  const provided = Buffer.from(m[1].trim());
  if (provided.length !== TOKEN_BUF.length) return false;
  try {
    return timingSafeEqual(provided, TOKEN_BUF);
  } catch {
    return false;
  }
}

// --- host / origin guards ----------------------------------------------------

/**
 * Which Host headers this process will answer to.
 *
 * Loopback-only was the right default when the companion could ONLY be reached
 * from the same machine. Hosted, it sits behind the app server on the same box
 * and the Host header is the public domain, so RANKLENS_PUBLIC_HOST has to be
 * accepted — but ONLY that one, and only when set. This is deliberately not a
 * wildcard: loosening it without the app server's cookie gate in front would
 * publish the money-spending routes and the Google refresh token.
 */
/**
 * The OAuth redirect URI, in ONE place.
 *
 * Google compares this string exactly, and it is sent twice — once when building
 * the consent URL and again in the token exchange. Two independently-built
 * strings is how you get an intermittent redirect_uri_mismatch, so both callers
 * read this.
 *
 * Hosted, it must be the public HTTPS path THROUGH the app server
 * (/api/companion/v1/gsc/callback), because that is where the browser is
 * actually sent back to.
 */
function gscRedirectUri() {
  const base = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  if (base) return `${base}/api/companion/v1/gsc/callback`;
  return `http://127.0.0.1:${PORT}/v1/gsc/callback`;
}

/**
 * The public hostname this process may answer to.
 *
 * Derived from PUBLIC_BASE_URL when RANKLENS_PUBLIC_HOST is not set, because a
 * server that has been told its own base URL already knows its own host —
 * requiring a second variable that repeats it just invites the case where one is
 * set and the other is forgotten, which presents as every companion route
 * returning "Forbidden host" with nothing to point at.
 */
const PUBLIC_HOST = (process.env.RANKLENS_PUBLIC_HOST || process.env.PUBLIC_BASE_URL || "")
  .replace(/^https?:\/\//, "")
  .replace(/\/.*$/, "")
  .replace(/:\d+$/, "")
  .toLowerCase();

function hostOk(req) {
  const h = req.headers.host;
  if (!h) return false;
  const host = h.replace(/:\d+$/, "").toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1") return true;
  return !!PUBLIC_HOST && host === PUBLIC_HOST;
}

function originAllowed(origin) {
  if (!origin) return true;
  const ok = isAllowedOrigin(origin);
  if (!ok) {
    // Make the failure diagnosable from the companion's terminal instead of a
    // silent browser-side CORS block that reads as "Companion unreachable".
    console.error(
      `[companion] rejected Origin ${origin} — restart with: node companion/server.mjs --origin ${origin}`,
    );
  }
  return ok;
}

function applyCors(res, origin) {
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

// --- responses ---------------------------------------------------------------

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
}

/** The tab Google's redirect lands in after consent — closeable, no app chrome needed. */
function gscCallbackPage(ok, message) {
  const title = ok ? "Connected" : "Connection failed";
  const cleanMessage = (message || "unknown error").trim().replace(/\.+$/, "");
  const body = ok
    ? "Google Search Console is connected. You can close this tab and go back to RankLens."
    : `Something went wrong: ${escapeHtml(cleanMessage)}. Close this tab and try again from RankLens.`;
  const color = ok ? "#059669" : "#b91c1c";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title} — RankLens</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f8fafc">
<div style="max-width:28rem;padding:2rem;text-align:center">
<h1 style="color:${color};font-size:1.25rem;margin:0 0 0.5rem">${title}</h1>
<p style="color:#475569;font-size:0.95rem;line-height:1.5">${body}</p>
</div></body></html>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// --- client-scoped data routes: shared error shape ---------------------------
//
// Per the data-access spec: real HTTP status, never 200-with-error-body, and
// every error names the client+source so a caller polling several clients can
// tell which one failed without re-deriving it from the request it sent.

function sendClientError(res, status, { clientId, source, code, message, lastGoodSync }) {
  const body = { error: true, client_id: clientId ?? null, source, code, message };
  if (lastGoodSync !== undefined) body.last_good_sync = lastGoodSync;
  send(res, status, body);
}

const CLIENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$|^[a-z0-9]$/;

/** jobId-less rolling record of the last successful pull per client+source, purely informational (resets on restart). */
const lastGoodSyncAt = new Map(); // `${clientId}:${source}` -> ms epoch
function markGoodSync(clientId, source) {
  lastGoodSyncAt.set(`${clientId}:${source}`, Date.now());
}
function getLastGoodSync(clientId, source) {
  const ms = lastGoodSyncAt.get(`${clientId}:${source}`);
  return ms ? new Date(ms).toISOString() : null;
}

/** Classify a thrown Error's message into the spec's error `code` taxonomy. */
function classifyGscError(message) {
  const m = String(message || "");
  if (/not connected yet/i.test(m)) return { code: "NOT_CONNECTED", status: 401 };
  if (/token refresh failed/i.test(m)) return { code: "AUTH_EXPIRED", status: 401 };
  if (/rate.?limit|quota/i.test(m)) return { code: "RATE_LIMITED", status: 429 };
  return { code: "UPSTREAM_ERROR", status: 502 };
}

/** Round to 1 decimal place — GSC's raw `position` is a float with far more precision than is meaningful. */
function round1(n) {
  return typeof n === "number" ? Math.round(n * 10) / 10 : n;
}

const ALLOWED_DIMENSIONS = new Set(["date", "query", "page", "device", "country", "searchAppearance"]);

/** The request fields searchAnalytics.query accepts (Search Console API v3). */
const GSC_QUERY_FIELDS = [
  "startDate",
  "endDate",
  "dimensions",
  "type",
  "searchType",
  "dimensionFilterGroups",
  "aggregationType",
  "rowLimit",
  "startRow",
  "dataState",
];

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * Today's date as Search Console counts days — in Pacific time. toISOString()
 * is UTC, which from 4-5 pm Pacific onwards is already "tomorrow": the
 * partial-day flags then marked the wrong three days, and /v1/changes put a
 * day with no data at all at the end of every "after" window.
 */
const GSC_DAY_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function gscToday() {
  return GSC_DAY_FMT.format(new Date()); // en-CA formats as YYYY-MM-DD
}
function daysBetween(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86_400_000);
}
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}

/**
 * Pull one GSC dimension for two date windows and diff by that dimension's
 * value — the core of GET /v1/changes. Rows present in only one window are
 * flagged new/lost rather than silently treated as a zero baseline.
 */
async function diffByDimension(siteUrl, dimension, before, after, limit) {
  const [beforeRows, afterRows] = await Promise.all([
    gsc.searchAnalyticsQuery(siteUrl, { startDate: before.start, endDate: before.end, dimensions: [dimension], rowLimit: limit }),
    gsc.searchAnalyticsQuery(siteUrl, { startDate: after.start, endDate: after.end, dimensions: [dimension], rowLimit: limit }),
  ]);
  const b = new Map(beforeRows.map((r) => [r.keys?.[0] ?? "", r]));
  const a = new Map(afterRows.map((r) => [r.keys?.[0] ?? "", r]));
  const keys = new Set([...b.keys(), ...a.keys()]);
  const rows = [];
  for (const key of keys) {
    const bRow = b.get(key);
    const aRow = a.get(key);
    const clicksBefore = bRow?.clicks ?? 0;
    const clicksAfter = aRow?.clicks ?? 0;
    rows.push({
      [dimension]: key,
      clicks_before: clicksBefore,
      clicks_after: clicksAfter,
      clicks_delta: clicksAfter - clicksBefore,
      impressions_before: bRow?.impressions ?? 0,
      impressions_after: aRow?.impressions ?? 0,
      position_before: bRow ? round1(bRow.position) : null,
      position_after: aRow ? round1(aRow.position) : null,
      new: !bRow && !!aRow,
      lost: !!bRow && !aRow,
    });
  }
  rows.sort((x, y) => Math.abs(y.clicks_delta) - Math.abs(x.clicks_delta));
  return { rows, truncated: beforeRows.length >= limit || afterRows.length >= limit };
}

/**
 * Flag the single largest mover in a diffByDimension list when it's wildly
 * out of proportion to everything else — a disproportionate swing is more
 * often a data artifact (GSC reporting lag, a crawl glitch) or a spam/
 * negative-SEO signal than organic movement, and reporting it with a
 * straight face reads as a real win or a real collapse when it may be
 * neither. Only fires when the runner-up test AND an absolute floor both
 * clear, so a low-traffic property's normal noise (2 clicks vs 0) doesn't
 * trip it on every call.
 */
const ANOMALY_MIN_ABS_CLICKS = 5;
const ANOMALY_RATIO = 8;
function noteMagnitudeOutlier(rows, dimensionKey, label, notes) {
  if (rows.length < 1) return;
  const top = rows[0];
  const topAbs = Math.abs(top.clicks_delta);
  if (topAbs < ANOMALY_MIN_ABS_CLICKS) return;
  const secondAbs = rows.length > 1 ? Math.abs(rows[1].clicks_delta) : 0;
  if (topAbs < ANOMALY_RATIO * Math.max(secondAbs, 1)) return;
  const ratioText =
    secondAbs === 0
      ? "nothing else close"
      : `${Math.round(topAbs / secondAbs)}x the next-largest move ("${rows[1][dimensionKey]}": ${rows[1].clicks_delta > 0 ? "+" : ""}${rows[1].clicks_delta})`;
  notes.push(
    `${label} "${top[dimensionKey]}" moved ${top.clicks_delta > 0 ? "+" : ""}${top.clicks_delta} clicks — ${ratioText}. ` +
      "A swing this disproportionate is often a data artifact or a spam/negative-SEO signal rather than organic movement — worth a manual look before crediting or blaming any tactic for it.",
  );
}

/** GSC's own reporting lag — recent days are provisional and can rise substantially after this window closes. Google states up to 3 days; err toward over-flagging, not under. */
const GSC_LAG_DAYS = 3;
function isPartialDate(dateStr, todayStr) {
  return dateStr >= addDays(todayStr, -(GSC_LAG_DAYS - 1));
}

/** Accept ?client= (documented) or ?client_id= (what every response/error body actually calls the field) — indistinguishable friction otherwise. */
function getClientParam(url) {
  return url.searchParams.get("client") ?? url.searchParams.get("client_id");
}

function readBody(req, limitBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

// --- job store ---------------------------------------------------------------

/** jobId -> { kind, items, provider, settings, status, done, total, results, error } */
const jobs = new Map();

// Finished jobs used to stay in that Map forever. Nothing calls DELETE
// /v1/jobs/:id in practice, so every run's results stayed resident for the life
// of the process — survivable for a 50-domain check, not for a site inventory
// holding thousands of page rows, on a host where this shares one process with
// the app server. Swept on insert: no timer to leak, and the cost falls on the
// next caller rather than on a wakeup.
//
// A RUNNING job is never swept, however old. The TTL is measured from the
// finish so a crawl that took half an hour still has its full window to be read.
const JOB_TTL_MS = 30 * 60 * 1000;
const MAX_JOBS = 50;

function sweepJobs() {
  const now = Date.now();
  for (const [id, j] of jobs) {
    if (j.status === "running") continue;
    if (now - (j.finishedAt ?? j.createdAt ?? 0) > JOB_TTL_MS) jobs.delete(id);
  }
  // Backstop for what the TTL cannot reach: many jobs finishing inside one
  // window. Map keeps insertion order, so the front is the oldest.
  //
  // A RUNNING job is skipped here too. The TTL loop above already refuses to
  // evict one and this loop did not, so fifty jobs arriving during a long crawl
  // would delete the crawl the operator was still waiting on — its results gone
  // and its next poll a 404.
  for (const [id, j] of jobs) {
    if (jobs.size <= MAX_JOBS) break;
    if (j.status === "running") continue;
    jobs.delete(id);
  }
}

const COST_PER_QUERY = {
  "dataforseo:standard": 0.0006,
  "dataforseo:live": 0.002,
  serper: 0.001,
};

function estimate(kind, items, provider) {
  const n = items.length;
  if (kind === "live-check" || kind === "domain-dr-free") return { requests: n, usd: 0, units: 0 };
  if (kind === "domain-traffic") return { requests: n, usd: 0, units: n * ahrefs.UNITS_PER_TRAFFIC_CALL };
  let per = 0;
  if (provider?.name === "dataforseo") {
    per = provider.mode === "live" ? COST_PER_QUERY["dataforseo:live"] : COST_PER_QUERY["dataforseo:standard"];
  } else if (provider?.name === "serper") {
    per = COST_PER_QUERY.serper;
  }
  // DataForSEO bills a SERP per 10 results: a depth-100 keyword is ten of them.
  const requests = kind === "serp-check" ? items.reduce((sum, it) => sum + dataforseo.serpDepth(it.depth) / 10, 0) : n;
  return { requests, usd: +(requests * per).toFixed(4) };
}

/**
 * Run a job to completion — or until DELETE /v1/jobs/:id aborts it.
 *
 * The abort signal reaches every provider and check, and each of them looks at
 * it before starting the next paid (or fetched) item. DELETE used to forget
 * the job and nothing more: a 400-domain Ahrefs traffic sweep deleted after six
 * calls went on to make the other 394 — billed, with nobody left to read them.
 */
/**
 * A job is one RUN for the spend ledger (server/spendLedger.mjs): the account balance is read before its first paid call and after it. The
 * browser says whose it is and what the button was (`meta`: { client, action, label }); who asked (a person, Claude's MCP) is already in the
 * request's context.
 */
async function processJob(job) {
  const m = job.meta ?? {};
  return runScope({ client: m.client, action: m.action ?? (job.kind === "serp-check" ? "Check now" : job.kind), label: m.label ?? (job.kind === "serp-check" ? "Google checks" : `${job.kind} job`), source: "person" }, () => processJobInner(job));
}

async function processJobInner(job) {
  job.status = "running";
  const signal = job.abort.signal;
  const onResult = (r) => {
    job.results.push(r);
    job.done = job.results.length;
  };
  const settings = { ...(job.settings && typeof job.settings === "object" ? job.settings : {}), signal };
  try {
    if (job.kind === "live-check") {
      await runLiveCheck(job.items, settings, onResult);
    } else if (job.kind === "redirect-trace") {
      await traceRedirects(job.items, settings, onResult);
    } else if (job.kind === "site-inventory") {
      await discoverSitePages(job.items, settings, onResult);
    } else if (job.kind === "schema-scan") {
      await scanPageSchema(job.items, settings, onResult);
    } else if (job.kind === "entity-resolve") {
      await resolvePlaces(job.items, settings, onResult);
    } else if (job.kind === "index-check") {
      const p = job.provider;
      if (!p || !p.name) throw new Error("index-check requires a provider {name,...}");
      const opts = { ...p, location: settings.location, language: settings.language, signal };
      if (p.name === "dataforseo") await dataforseo.indexCheck(job.items, opts, onResult);
      else if (p.name === "serper") await serper.indexCheck(job.items, opts, onResult);
      else throw new Error(`Unknown provider: ${p.name}`);
    } else if (job.kind === "serp-check") {
      const p = job.provider;
      if (!p || !p.name) throw new Error("serp-check requires a provider {name,...}");
      if (p.name !== "dataforseo") throw new Error(`serp-check only supports the dataforseo provider, got: ${p.name}`);
      const opts = { ...p, language: settings.language, signal };
      // A ZIP check (2026-11-03) is asked by the code DataForSEO's free location list gives that ZIP; with no such ZIP it is asked by the city. City-only jobs are untouched.
      if (job.items.some((it) => it?.zip) && p.login && p.password) opts.locationBook = dataforseo.makeLocationBook({ login: p.login, password: p.password });
      await dataforseo.serpCheck(job.items, opts, onResult);
    } else if (job.kind === "domain-dr-free" || job.kind === "domain-traffic") {
      const apiKey = job.provider?.apiKey;
      if (!apiKey) throw new Error(`${job.kind} requires provider {apiKey}`);
      if (job.kind === "domain-dr-free") await ahrefs.domainRatingFree(job.items, apiKey, onResult, signal);
      else {
        await ahrefs.domainTraffic(job.items, apiKey, onResult, signal);
        // The usage log (server/apiUse.mjs): the units of the domains that were read (10 each), for the client the job is for (the marketplace's vendor checks have none).
        const read = job.results.filter((r) => !r.error);
        logApiUse({ source: "ahrefs", feature: "domain-traffic", units: read.reduce((n, r) => n + (r.unitsUsed || 0), 0), basis: "counted", what: `${read.length} domain${read.length === 1 ? "" : "s"}${read.length === 1 && read[0].domain ? `: ${read[0].domain}` : ""}` });
      }
    } else {
      throw new Error(`Unknown job kind: ${job.kind}`);
    }
    job.status = signal.aborted ? "cancelled" : "done";
  } catch (e) {
    job.status = signal.aborted ? "cancelled" : "error";
    job.error = String(e?.message || e);
  } finally {
    job.finishedAt = Date.now();
  }
}

// --- request handling --------------------------------------------------------

// redirect-trace takes the same {id,pageUrl} items as the other page kinds, so
// it needs no new item shape - and it costs nothing, being plain HTTP.
// site-inventory takes the same {id,pageUrl} items — the item IS the site root
// — so it needs no new item shape either, and it is likewise plain HTTP.
const PAGE_JOB_KINDS = new Set(["index-check", "live-check", "redirect-trace", "site-inventory", "schema-scan"]);
const DOMAIN_JOB_KINDS = new Set(["domain-dr-free", "domain-traffic"]);
// Places carry a name and a region rather than a URL, so they get their own
// item shape rather than being bent into the page one.
const PLACE_JOB_KINDS = new Set(["entity-resolve"]);
function normalizePlaceItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    if (!it || typeof it.id !== "string" || typeof it.name !== "string" || !it.name.trim()) continue;
    out.push({ id: it.id, name: it.name.trim(), region: typeof it.region === "string" ? it.region : "" });
  }
  return out;
}
const KEYWORD_JOB_KINDS = new Set(["serp-check"]);

function normalizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    if (!it || typeof it.id !== "string" || typeof it.pageUrl !== "string") continue;
    const item = { id: it.id, pageUrl: it.pageUrl };
    if (Array.isArray(it.targetUrls)) item.targetUrls = it.targetUrls.filter((u) => typeof u === "string");
    out.push(item);
  }
  return out;
}

function normalizeDomainItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    if (!it || typeof it.id !== "string" || typeof it.domain !== "string") continue;
    out.push({ id: it.id, domain: it.domain });
  }
  return out;
}

/** Who a job is for and what the button was, for the spend ledger: short plain strings, nothing else. */
function cleanMeta(m) {
  if (!m || typeof m !== "object") return undefined;
  const t = (v) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, 120) : undefined);
  const out = { client: t(m.client), action: t(m.action), label: t(m.label) };
  return Object.values(out).some(Boolean) ? out : undefined;
}

/** {id, keyword, locationCode?, locationName?, device?} — locationCode/Name
 *  mirror DataForSEO's own mutually-exclusive pair; we don't enforce "exactly
 *  one" here (the provider already falls back to a default location_name
 *  when neither is given), just type/shape validation. */
function normalizeKeywordItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    if (!it || typeof it.id !== "string" || typeof it.keyword !== "string" || !it.keyword.trim()) continue;
    const item = { id: it.id, keyword: it.keyword };
    if (typeof it.locationCode === "number") item.locationCode = it.locationCode;
    if (typeof it.locationName === "string" && it.locationName.trim()) item.locationName = it.locationName;
    // An exact point ("lat,lng,200"): the provider sends it INSTEAD of the code or name (one location field per task).
    if (typeof it.locationCoordinate === "string" && /^-?\d{1,3}(\.\d{1,7})?,-?\d{1,3}(\.\d{1,7})?,\d{1,6}$/.test(it.locationCoordinate.trim())) item.locationCoordinate = it.locationCoordinate.trim();
    if (it.device === "mobile") item.device = "mobile";
    if (typeof it.depth === "number") item.depth = dataforseo.serpDepth(it.depth);
    out.push(item);
  }
  return out;
}

/**
 * A client's keyword rules, as pushed by the browser: what counts as branded,
 * which cities and services it serves, and which URLs are excluded. The
 * server-side GSC store and the MCP classify keywords with these, so they need
 * them without ever reading the vault. Strings only, bounded, never trusted
 * further than that.
 */
function cleanRules(r) {
  if (!r || typeof r !== "object") return undefined;
  const list = (v) =>
    Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.length <= 500).slice(0, 2000) : undefined;
  return {
    brandTerms: list(r.brandTerms),
    cities: list(r.cities),
    services: list(r.services),
    excludedPages: list(r.excludedPages),
    excludedPatterns: list(r.excludedPatterns),
  };
}

async function handle(req, res) {
  const origin = req.headers.origin;
  const url = new URL(req.url || "/", "http://localhost");
  const path = url.pathname;
  const method = req.method || "GET";

  // DNS-rebinding defense: reject anything not addressed to localhost.
  if (!hostOk(req)) return send(res, 403, { error: "Forbidden host" });

  // CORS preflight (unauthenticated by spec — real request still enforces auth).
  if (method === "OPTIONS") {
    // Must use the SAME predicate as the real request — checking the raw
    // ALLOWED_ORIGINS set here (extras only) rejected every localhost preflight
    // and surfaced as a bare "Failed to fetch" in the app.
    if (origin && !isAllowedOrigin(origin)) {
      console.error(
        `[companion] rejected preflight Origin ${origin} — restart with: node companion/server.mjs --origin ${origin}`,
      );
      res.statusCode = 403;
      return res.end();
    }
    applyCors(res, origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Access-Control-Max-Age", "600");
    res.statusCode = 204;
    return res.end();
  }

  // Reject cross-origin requests from origins outside the allowlist.
  if (!originAllowed(origin)) return send(res, 403, { error: "Origin not allowed" });
  applyCors(res, origin);

  // GET /v1/health — unauthenticated (still host/origin checked above), so the
  // app can detect a running companion before a token is configured. When the
  // caller DOES send an Authorization header, report whether it matches, so
  // "Test connection" can validate the token instead of just reachability.
  if (method === "GET" && path === "/v1/health") {
    const payload = { app: "ranklens-companion", version: VERSION, capabilities: CAPABILITIES };
    if (req.headers.authorization) payload.tokenValid = bearerOk(req);
    return send(res, 200, payload);
  }

  // GET /v1/gsc/callback — Google's OAuth redirect lands here with NO
  // Authorization header (it's a browser navigation Google controls, not a
  // RankLens fetch()), so this must be reachable without the bearer token.
  // Still gated by hostOk() above (loopback only) and by its own random
  // `state` value (set when the connect link was issued, checked here) —
  // together those are the actual security boundary for this one route.
  if (method === "GET" && path === "/v1/gsc/callback") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const err = url.searchParams.get("error");
    const redirectUri = gscRedirectUri();
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (err) {
      res.statusCode = 200;
      return res.end(gscCallbackPage(false, `Google reported: ${err}`));
    }
    try {
      await gsc.handleCallback(code, state, redirectUri);
      res.statusCode = 200;
      return res.end(gscCallbackPage(true));
    } catch (e) {
      res.statusCode = 200;
      return res.end(gscCallbackPage(false, String(e?.message || e)));
    }
  }

  // Everything else requires the session token.
  if (!bearerOk(req)) return send(res, 401, { error: "Unauthorized" });

  // POST /v1/jobs
  if (method === "POST" && path === "/v1/jobs") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const kind = body?.kind;
    if (
      !PAGE_JOB_KINDS.has(kind) &&
      !DOMAIN_JOB_KINDS.has(kind) &&
      !KEYWORD_JOB_KINDS.has(kind) &&
      !PLACE_JOB_KINDS.has(kind)
    ) {
      return send(res, 400, {
        error:
          'kind must be one of "index-check", "live-check", "redirect-trace", "site-inventory", "domain-dr-free", "domain-traffic", "serp-check", "entity-resolve"',
      });
    }
    const isDomainKind = DOMAIN_JOB_KINDS.has(kind);
    const isKeywordKind = KEYWORD_JOB_KINDS.has(kind);
    const isPlaceKind = PLACE_JOB_KINDS.has(kind);
    const items = isDomainKind
      ? normalizeDomainItems(body?.items)
      : isKeywordKind
        ? normalizeKeywordItems(body?.items)
        : isPlaceKind
          ? normalizePlaceItems(body?.items)
          : normalizeItems(body?.items);
    if (items.length === 0) {
      return send(res, 400, {
        error: isDomainKind
          ? "items must be a non-empty array of {id,domain}"
          : isKeywordKind
            ? "items must be a non-empty array of {id,keyword}"
            : "items must be a non-empty array of {id,pageUrl}",
      });
    }
    if ((kind === "index-check" || kind === "serp-check") && !body?.provider?.name) {
      return send(res, 400, { error: `${kind} requires provider {name,...}` });
    }
    // Injected BEFORE validation: hosted, the browser sends no credential at
    // all, so validating the raw body would reject a request the server is
    // perfectly able to serve.
    const provider = withServerCreds(body?.provider, kind);
    if (isDomainKind && !provider.apiKey) {
      return send(res, 400, { error: `${kind} requires provider {apiKey}` });
    }

    const jobId = randomUUID();
    const job = {
      kind,
      items,
      provider,
      settings: body.settings || {},
      meta: cleanMeta(body.meta),
      status: "running",
      done: 0,
      total: items.length,
      results: [],
      error: undefined,
      createdAt: Date.now(),
      abort: new AbortController(),
    };
    sweepJobs();
    jobs.set(jobId, job);
    // Run in the background; POST returns immediately.
    processJob(job);

    return send(res, 200, { jobId, estimated: estimate(kind, items, body.provider) });
  }

  // POST /v1/collect — retrieve results the provider has ALREADY produced and
  // billed for, at zero additional cost. See collectReady() for the doc refs.
  // This is what makes a lost connection / page refresh / client-side timeout
  // recoverable instead of a wasted charge.
  if (method === "POST" && path === "/v1/collect") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const p = withServerCreds(body?.provider, "collect");
    if (p?.name !== "dataforseo") {
      return send(res, 400, { error: "collect currently supports provider dataforseo only" });
    }
    const jobId = randomUUID();
    const job = {
      kind: "collect",
      items: [],
      provider: p,
      settings: {},
      status: "running",
      done: 0,
      total: 0,
      results: [],
      error: undefined,
      createdAt: Date.now(),
      abort: new AbortController(),
    };
    sweepJobs();
    jobs.set(jobId, job);
    (async () => {
      try {
        const results = await dataforseo.collectReady(p);
        job.results = results;
        job.done = results.length;
        job.total = results.length;
        job.status = "done";
      } catch (e) {
        job.status = "error";
        job.error = String(e?.message || e);
      } finally {
        job.finishedAt = Date.now();
      }
    })();
    return send(res, 200, { jobId, estimated: { requests: 0, usd: 0 } });
  }

  // POST /v1/ahrefs/usage — pass-through to Ahrefs' free subscription-info
  // endpoint, so the app can show real remaining-budget numbers before a paid
  // domain-traffic check runs. Synchronous (no job queue): it's a single fast
  // free call, not something that needs progress polling.
  if (method === "POST" && path === "/v1/ahrefs/usage") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const apiKey = process.env.AHREFS_API_KEY || body?.apiKey;
    if (!apiKey) return send(res, 400, { error: "apiKey is required" });
    try {
      const usage = await ahrefs.usageInfo(apiKey);
      return send(res, 200, usage);
    } catch (e) {
      return send(res, 502, { error: String(e?.message || e) });
    }
  }

  // POST /v1/linkdetective/lookup — batch domain lookup (price/DR/traffic/
  // seller contacts). Single synchronous call, no job queue — LinkDetective's
  // own API is synchronous per batch, unlike Ahrefs' checks.
  if (method === "POST" && path === "/v1/linkdetective/lookup") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const token = process.env.LINKDETECTIVE_TOKEN || body?.token;
    const domains = Array.isArray(body?.domains) ? body.domains.filter((d) => typeof d === "string" && d) : [];
    const version = body?.version === "v1" ? "v1" : "v2";
    if (!token) return send(res, 400, { error: "token is required" });
    if (domains.length === 0) return send(res, 400, { error: "domains must be a non-empty array of strings" });
    // ONE request ⇒ ONE upstream call, enforced on this side too.
    //
    // lookupDomainsV2 still loops, and that loop is the original bug's home: it
    // discards every batch it has already accumulated when a later one throws,
    // so a 25,000-domain request could be billed for thousands of domains and
    // return none of them, under a client timeout long enough to hide it for an
    // hour. The browser now chunks to exactly MAX_DOMAINS_PER_CALL, but a client
    // that forgets to would silently re-open that window. Refusing the request
    // costs nothing; serving it can cost the user real money.
    if (domains.length > linkdetective.MAX_DOMAINS_PER_CALL) {
      return send(res, 400, {
        error: `Too many domains in one request (${domains.length}). Send at most ${linkdetective.MAX_DOMAINS_PER_CALL} — one request must map to exactly one upstream call, so a failure can never discard results that were already charged for.`,
      });
    }
    // Stop spending quota the moment the browser stops listening. A client that
    // times out or closes its tab used to leave this route running every
    // remaining upstream call — real money spent on results with no consumer,
    // and no way to stop it but killing the process.
    //
    // The listener is on `res`, NOT `req`, and that is the whole fix. By this
    // point `await readBody(req)` has consumed the request stream, so `req` is
    // already destroyed and readableEnded — it emitted and discarded its own
    // 'close' before we could subscribe, and a `req.on("close")` handler here
    // never fired at all (verified on Node 22: req.destroyed === true here).
    // `res` stays open until the response is written or the socket dies, so its
    // 'close' is the event that actually means "the client is gone".
    const upstream = new AbortController();
    let settled = false;
    // 'close' also fires on a NORMAL response end; aborting then is a no-op
    // because the upstream call has already resolved, but the flag keeps that
    // explicit rather than incidental.
    const onClientGone = () => {
      if (!settled) upstream.abort();
    };
    res.on("close", onClientGone);
    try {
      const result =
        version === "v1"
          ? await linkdetective.lookupDomainsV1(token, domains, upstream.signal)
          : await linkdetective.lookupDomainsV2(token, domains, upstream.signal);
      settled = true;
      return send(res, 200, result);
    } catch (e) {
      settled = true;
      // Relay the UPSTREAM status and Retry-After alongside the message. A bulk
      // client has to tell a retryable 429/5xx from a fatal 403-no-plan, and
      // the only alternative is substring-matching LinkDetective's error prose.
      return send(res, 502, {
        error: String(e?.message || e),
        ...(typeof e?.upstreamStatus === "number" ? { upstreamStatus: e.upstreamStatus } : {}),
        ...(typeof e?.retryAfterMs === "number" ? { retryAfterMs: e.retryAfterMs } : {}),
      });
    } finally {
      res.off("close", onClientGone);
    }
  }

  // GET /v1/gsc/status — {configured, connected}, so the app knows whether to
  // show "paste your Client ID + Secret" or "Connect" or "Connected".
  if (method === "GET" && path === "/v1/gsc/status") {
    return send(res, 200, gsc.status());
  }

  // POST /v1/gsc/setup — one-time: paste the Desktop-app OAuth Client ID +
  // Secret. Persisted to disk by gsc.mjs (companion/data/, gitignored).
  if (method === "POST" && path === "/v1/gsc/setup") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    try {
      gsc.saveConfig({ clientId: body?.clientId, clientSecret: body?.clientSecret });
      return send(res, 200, gsc.status());
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
  }

  // GET /v1/gsc/connect-url — the consent URL to open in a new tab. The
  // browser opens it; Google redirects back to /v1/gsc/callback above.
  if (method === "GET" && path === "/v1/gsc/connect-url") {
    try {
      const redirectUri = gscRedirectUri();
      const businessProfile=url.searchParams.get("businessProfile")==="1";
      // Broader profile permission starts only from the owner's browser action. Ordinary Google connects retain their scopes.
      const browserOwner=req.headers["sec-fetch-site"]==="same-origin" || (!!origin && isAllowedOrigin(origin) && req.headers["sec-fetch-mode"]==="cors");
      if(businessProfile && (!browserOwner || req.headers["x-ranklens-internal"]))return send(res,403,{error:"Grant Business Profile permission using the button in RankLens itself."});
      return send(res, 200, { url: gsc.buildAuthUrl(redirectUri,{businessProfile}) });
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
  }

  // POST /v1/gsc/disconnect — clear the stored refresh token (e.g. to switch
  // which Google account is connected).
  if (method === "POST" && path === "/v1/gsc/disconnect") {
    gsc.disconnect();
    return send(res, 200, gsc.status());
  }

  // GET /v1/gsc/sites — proxies Search Console's sites.list using the stored
  // refresh token. Works with no browser tab open at all.
  if (method === "GET" && path === "/v1/gsc/sites") {
    try {
      return send(res, 200, { sites: await gsc.listSites() });
    } catch (e) {
      return send(res, 502, { error: String(e?.message || e) });
    }
  }

  // POST /v1/gsc/query — proxies searchAnalytics.query for one site. Same
  // request/response shape as the GSC API itself (siteUrl + the query body).
  if (method === "POST" && path === "/v1/gsc/query") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    if (!body?.siteUrl || typeof body.siteUrl !== "string") return send(res, 400, { error: "siteUrl is required" });
    // Only the fields searchAnalytics.query defines go to Google. The whole
    // request body used to be spread into it — siteUrl included, and anything
    // else a caller sent — which Google tolerates today and need not tomorrow.
    const query = {};
    for (const k of GSC_QUERY_FIELDS) if (body[k] !== undefined) query[k] = body[k];
    try {
      const rows = await gsc.searchAnalyticsQuery(body.siteUrl, query);
      return send(res, 200, { rows });
    } catch (e) {
      // The real status, not 502 for everything: "not connected" and "token
      // revoked" need a reconnect, a quota hit needs a wait, and only the rest
      // is worth an automatic retry.
      const { code, status } = classifyGscError(e?.message);
      return send(res, status, { error: String(e?.message || e), code });
    }
  }

  // POST /v1/clients/sync — the browser pushes its project list here whenever
  // it changes (see src/lib/backlinks/companionSync.ts), so every route below
  // that takes a `client` id can resolve it with no browser tab open at all.
  if (method === "POST" && path === "/v1/clients/sync") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const raw = Array.isArray(body?.clients) ? body.clients : [];
    const clients = raw
      .filter((c) => c && typeof c.clientId === "string" && CLIENT_ID_RE.test(c.clientId) && typeof c.projectId === "string" && typeof c.name === "string")
      .map((c) => ({
        clientId: c.clientId,
        projectId: c.projectId,
        name: c.name,
        domain: typeof c.domain === "string" ? c.domain : undefined,
        gscProperty: typeof c.gscProperty === "string" ? c.gscProperty : undefined,
        rules: cleanRules(c.rules),
      }));
    const busyProperty = lockedGscPropertyIn(clients);
    if (busyProperty) return send(res, 409, { error: `${busyProperty} is being removed or changed right now. Try again when it finishes.` });
    registry.saveClients(clients);
    return send(res, 200, { saved: clients.length, skipped: raw.length - clients.length });
  }

  // DELETE /v1/clients/:clientId/data — a project was deleted: remove what
  // this server keeps for it by client id (its backlink cache). Explicit, per
  // client, never inferred from a pushed list: a browser still loading can push
  // a short list, and that must never delete another client's cache.
  const purge = method === "DELETE" && /^\/v1\/clients\/([^/]+)\/data$/.exec(path);
  if (purge) {
    const clientId = decodeURIComponent(purge[1]);
    if (!CLIENT_ID_RE.test(clientId)) return send(res, 400, { error: "bad client id" });
    return send(res, 200, { clientId, backlinksDeleted: registry.deleteBacklinks(clientId) });
  }

  // GET /v1/clients
  if (method === "GET" && path === "/v1/clients") {
    const { clients, pushedAt } = registry.getClientsRaw();
    return send(res, 200, {
      clients: clients.map((c) => ({
        client_id: c.clientId,
        name: c.name,
        domain: c.domain ?? null,
        gsc_property: c.gscProperty ?? null,
      })),
      // Explicit, not silently empty (data rule #5): null means "the browser
      // has never pushed a client list" — distinct from "zero clients exist".
      pushed_at: pushedAt ? new Date(pushedAt).toISOString() : null,
    });
  }

  // GET /v1/health/clients — per client per source: connected / last_sync /
  // last_error. Separate from the global, unauthenticated GET /v1/health
  // (companion reachability) — this is the spec's per-client status surface.
  if (method === "GET" && path === "/v1/health/clients") {
    const { clients, pushedAt } = registry.getClientsRaw();
    const gscStatus = gsc.status();
    return send(res, 200, {
      pushed_at: pushedAt ? new Date(pushedAt).toISOString() : null,
      clients: clients.map((c) => {
        const backlinksCache = registry.getBacklinksMeta(c.clientId);
        return {
          client_id: c.clientId,
          sources: {
            gsc: {
              // GSC auth is one Google account for the whole companion (by
              // design — see gsc.mjs), so "connected" is the same for every
              // client; whether THIS client can actually be queried also
              // needs a gscProperty assigned.
              connected: gscStatus.connected && !!c.gscProperty,
              last_sync: getLastGoodSync(c.clientId, "gsc"),
            },
            backlinks: {
              connected: !!backlinksCache,
              last_sync: backlinksCache ? new Date(backlinksCache.pushedAt).toISOString() : null,
            },
          },
        };
      }),
    });
  }

  // POST /v1/backlinks/sync — the browser pushes a normalized backlinks
  // snapshot here after every recompute (see src/lib/backlinks/companionSync.ts),
  // so GET /v1/backlinks keeps working with no browser tab open. The client
  // must already be registered (POST /v1/clients/sync first) — this refuses to
  // create orphan cache files under arbitrary ids.
  if (method === "POST" && path === "/v1/backlinks/sync") {
    let body;
    try {
      body = await readBody(req, 50 * 1024 * 1024); // backlink exports can be large
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const clientId = body?.clientId;
    if (!clientId || !CLIENT_ID_RE.test(clientId)) return send(res, 400, { error: "clientId is required" });
    if (!registry.resolveClient(clientId)) {
      return send(res, 400, { error: `Unknown client "${clientId}" — call POST /v1/clients/sync first.` });
    }
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    registry.saveBacklinks(clientId, rows);
    markGoodSync(clientId, "backlinks");
    return send(res, 200, { clientId, rowCount: rows.length });
  }

  // GET /v1/backlinks?client=&source=&since=
  if (method === "GET" && path === "/v1/backlinks") {
    const clientId = getClientParam(url);
    if (!clientId) return sendClientError(res, 400, { source: "backlinks", code: "BAD_REQUEST", message: "client (or client_id) query param is required" });
    const client = registry.resolveClient(clientId);
    if (!client) {
      return sendClientError(res, 404, {
        clientId,
        source: "backlinks",
        code: "UNKNOWN_CLIENT",
        message: `No client registered with id "${clientId}" — open RankLens once to push the client list.`,
      });
    }
    const cache = registry.getBacklinksRaw(clientId);
    if (!cache) {
      // Not an error — genuinely not synced yet — but explicit per data rule #5.
      return send(res, 200, {
        client_id: clientId,
        rows: [],
        row_count: 0,
        pushed_at: null,
        note: "No backlinks have been pushed from the browser yet for this client — open RankLens once to populate this cache.",
      });
    }
    const sourceFilter = url.searchParams.get("source");
    const since = url.searchParams.get("since");
    let rows = cache.rows;
    if (sourceFilter && sourceFilter !== "all") rows = rows.filter((r) => r.source === sourceFilter);
    if (since) rows = rows.filter((r) => (r.last_seen ?? r.first_seen ?? "") >= since);
    return send(res, 200, {
      client_id: clientId,
      rows,
      row_count: rows.length,
      pushed_at: new Date(cache.pushedAt).toISOString(),
    });
  }

  // GET /v1/gsc/performance?client=&start=&end=&dimensions=&limit=&start_row=
  // Always pulls LIVE from Google — no dependency on the browser's Dexie/vault
  // sync state at all, which is what makes this callable with no browser tab
  // open (the "on-demand pull" the data-access spec asked for).
  if (method === "GET" && path === "/v1/gsc/performance") {
    const clientId = getClientParam(url);
    if (!clientId) return sendClientError(res, 400, { source: "gsc", code: "BAD_REQUEST", message: "client (or client_id) query param is required" });
    const client = registry.resolveClient(clientId);
    if (!client) {
      return sendClientError(res, 404, {
        clientId,
        source: "gsc",
        code: "UNKNOWN_CLIENT",
        message: `No client registered with id "${clientId}" — open RankLens once to push the client list.`,
      });
    }
    if (!client.gscProperty) {
      return sendClientError(res, 400, {
        clientId,
        source: "gsc",
        code: "NOT_CONFIGURED",
        message: "This client has no GSC property assigned yet — set one in RankLens (Imports → Connect Google Search Console).",
      });
    }
    const start = url.searchParams.get("start");
    const end = url.searchParams.get("end");
    if (!start || !end) {
      return sendClientError(res, 400, { clientId, source: "gsc", code: "BAD_REQUEST", message: "start and end (YYYY-MM-DD) are required" });
    }
    const dimensions = (url.searchParams.get("dimensions") || "date")
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean);
    const badDim = dimensions.find((d) => !ALLOWED_DIMENSIONS.has(d));
    if (badDim) {
      return sendClientError(res, 400, {
        clientId,
        source: "gsc",
        code: "BAD_REQUEST",
        message: `Unknown dimension "${badDim}" — allowed: ${[...ALLOWED_DIMENSIONS].join(", ")}`,
      });
    }
    const limit = Math.max(1, Math.min(intOr(url.searchParams.get("limit"), 25000), 25000));
    const startRow = Math.max(0, intOr(url.searchParams.get("start_row"), 0));
    try {
      const rawRows = await gsc.searchAnalyticsQuery(client.gscProperty, {
        startDate: start,
        endDate: end,
        dimensions,
        rowLimit: limit,
        startRow,
      });
      const today = gscToday();
      const hasDateDim = dimensions.includes("date");
      let partialCount = 0;
      const rows = gsc.namedRows(dimensions, rawRows).map((r) => {
        const shaped = { ...r, position: round1(r.position) };
        // GSC's most recent ~3 days are provisional and can still rise — a
        // day showing 1 click/507 impressions inside this window isn't a
        // collapse, it's an incomplete count. Flag it explicitly rather than
        // let it read as real, finalized data.
        if (hasDateDim && typeof shaped.date === "string" && isPartialDate(shaped.date, today)) {
          shaped.partial = true;
          partialCount += 1;
        }
        return shaped;
      });
      markGoodSync(clientId, "gsc");
      const notes = [];
      if (partialCount > 0) {
        notes.push(
          `${partialCount} row(s) fall within GSC's ~${GSC_LAG_DAYS}-day reporting lag and are flagged partial:true — their numbers are provisional and may still rise.`,
        );
      }
      return send(res, 200, {
        client_id: clientId,
        source: "gsc",
        range: { start, end },
        dimensions,
        row_count: rows.length,
        rows,
        notes,
        // Not a silent cap: says exactly when there may be more to page through.
        next_start_row: rows.length >= limit ? startRow + limit : null,
        fetched_at: new Date().toISOString(),
      });
    } catch (e) {
      const { code, status } = classifyGscError(e?.message);
      return sendClientError(res, status, {
        clientId,
        source: "gsc",
        code,
        message: String(e?.message || e),
        lastGoodSync: getLastGoodSync(clientId, "gsc"),
      });
    }
  }

  // GET /v1/changes?client=&since= — the highest-value endpoint per the spec:
  // what moved since a date. Diffs an equal-length "before" window against
  // [since, today] for GSC queries/pages, and reads new/lost backlinks out of
  // whatever the browser last pushed. GSC's half is always live; the backlinks
  // half is only as fresh as the last push — see the `notes` array for both.
  if (method === "GET" && path === "/v1/changes") {
    const clientId = getClientParam(url);
    if (!clientId) return sendClientError(res, 400, { source: "changes", code: "BAD_REQUEST", message: "client (or client_id) query param is required" });
    const since = url.searchParams.get("since");
    // Validated as a real calendar date: anything else made daysBetween() NaN,
    // and addDays(NaN) threw a RangeError from toISOString — a 500 for a typo.
    if (!since || !/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(`${since}T00:00:00Z`))) {
      return sendClientError(res, 400, { clientId, source: "changes", code: "BAD_REQUEST", message: "since (YYYY-MM-DD) is required" });
    }
    const client = registry.resolveClient(clientId);
    if (!client) {
      return sendClientError(res, 404, {
        clientId,
        source: "changes",
        code: "UNKNOWN_CLIENT",
        message: `No client registered with id "${clientId}" — open RankLens once to push the client list.`,
      });
    }

    const today = gscToday();
    // Both windows are inclusive of their ends, so [since, today] holds
    // daysBetween + 1 days. Sizing the "before" window by daysBetween alone
    // compared eight days against seven and skewed every delta up by ~14% on
    // perfectly flat traffic.
    const spanDays = Math.max(1, daysBetween(since, today) + 1);
    const afterWindow = { start: since, end: today };
    const beforeWindow = { start: addDays(since, -spanDays), end: addDays(since, -1) };
    const result = {
      client_id: clientId,
      since,
      as_of: new Date().toISOString(),
      compare_window: { before: beforeWindow, after: afterWindow },
      notes: [],
    };

    if (client.gscProperty) {
      try {
        const [queries, pages] = await Promise.all([
          diffByDimension(client.gscProperty, "query", beforeWindow, afterWindow, 5000),
          diffByDimension(client.gscProperty, "page", beforeWindow, afterWindow, 5000),
        ]);
        const queriesGained = queries.rows.filter((r) => r.clicks_delta > 0 || r.new);
        const queriesLost = queries.rows.filter((r) => r.clicks_delta < 0 || r.lost);
        const pagesGained = pages.rows.filter((r) => r.clicks_delta > 0 || r.new);
        const pagesLost = pages.rows.filter((r) => r.clicks_delta < 0 || r.lost);
        result.gsc = {
          queries_gained: queriesGained,
          queries_lost: queriesLost,
          pages_gained: pagesGained,
          pages_lost: pagesLost,
        };
        if (queries.truncated || pages.truncated) {
          result.notes.push("GSC comparison capped at 5000 rows per dimension per window — some movement may be omitted.");
        }
        // The "after" window always ends today, which is always inside GSC's
        // reporting lag — clicks_after is provisional for the tail of every
        // /v1/changes call, not just /v1/gsc/performance's per-row case.
        const lagDaysInAfterWindow = Math.min(spanDays, GSC_LAG_DAYS);
        result.notes.push(
          `The "after" window's most recent ${lagDaysInAfterWindow} day(s) fall within GSC's ~${GSC_LAG_DAYS}-day reporting lag — clicks_after totals for that tail may still rise, which can make a real gain look smaller (or a real loss look bigger) than it will settle to.`,
        );
        // Flag a single wildly disproportionate mover on each side — this is
        // exactly the "arwah toto alternatif" case: a query/page moving many
        // times more than anything else nearby is more often a data artifact
        // or a spam/negative-SEO signal than a real win or loss.
        noteMagnitudeOutlier(queriesGained, "query", "Query gained —", result.notes);
        noteMagnitudeOutlier(queriesLost, "query", "Query lost —", result.notes);
        noteMagnitudeOutlier(pagesGained, "page", "Page gained —", result.notes);
        noteMagnitudeOutlier(pagesLost, "page", "Page lost —", result.notes);
        markGoodSync(clientId, "gsc");
      } catch (e) {
        const { code } = classifyGscError(e?.message);
        result.gsc = { error: true, code, message: String(e?.message || e), last_good_sync: getLastGoodSync(clientId, "gsc") };
        result.notes.push(`GSC comparison failed: ${e?.message || e}`);
      }
    } else {
      result.notes.push("No GSC property configured for this client — GSC comparison skipped.");
    }

    const backlinksCache = registry.getBacklinksRaw(clientId);
    if (backlinksCache) {
      const rows = backlinksCache.rows || [];
      result.backlinks = {
        new: rows.filter((r) => r.first_seen && r.first_seen >= since),
        // "lost" only from a VERIFIED negative (is_live === false) — never
        // inferred from absence, per this project's hard correctness rule.
        lost: rows.filter((r) => r.is_live === false && r.last_seen && r.last_seen >= since),
        cache_pushed_at: new Date(backlinksCache.pushedAt).toISOString(),
      };
      const staleMs = Date.now() - backlinksCache.pushedAt;
      if (staleMs > 3 * 24 * 60 * 60 * 1000) {
        result.notes.push(`Backlinks cache is ${Math.round(staleMs / 86400000)} day(s) old — open RankLens to refresh it.`);
      }
    } else {
      result.backlinks = null;
      result.notes.push("No backlinks have been pushed from the browser yet for this client.");
    }

    return send(res, 200, result);
  }

  // GET|DELETE /v1/jobs/:id
  const jobMatch = /^\/v1\/jobs\/([^/]+)$/.exec(path);
  if (jobMatch) {
    let id;
    try {
      id = decodeURIComponent(jobMatch[1]);
    } catch {
      return send(res, 404, { error: "Job not found" });
    }
    const job = jobs.get(id);
    if (!job) return send(res, 404, { error: "Job not found" });

    if (method === "GET") {
      // ?since=N returns only results N.. — a poller that already holds the
      // first N need not be sent them again every two seconds. Without it,
      // every result, as before.
      const since = Math.max(0, intOr(url.searchParams.get("since"), 0));
      const out = {
        status: job.status,
        done: job.done,
        total: job.total,
        results: since > 0 ? job.results.slice(since) : job.results,
      };
      if (since > 0) out.since = since;
      if (job.error) out.error = job.error;
      return send(res, 200, out);
    }
    if (method === "DELETE") {
      // Stops the work, not just the bookkeeping: a running job is aborted so
      // no further upstream calls are made. Results already returned stand.
      const wasRunning = job.status === "running";
      job.abort?.abort();
      jobs.delete(id);
      return send(res, 200, { deleted: true, aborted: wasRunning });
    }
  }

  return send(res, 404, { error: "Not found" });
}

// --- server ------------------------------------------------------------------

// Exported so the hosted app server can mount these routes in-process. There is
// exactly ONE process per app on Hostinger, so the companion cannot be a second
// service — it is imported and delegated to instead.
export { handle, TOKEN };

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) send(res, 500, { error: String(e?.message || e) });
  });
});

// Only bind a socket when run directly (`node companion/server.mjs`). When the
// hosted server imports this module for its handler, a second listener would
// fight for the port and, worse, expose an unauthenticated path around the
// app's cookie gate.
const RUN_DIRECTLY = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

// Bind to loopback ONLY — the companion is never reachable off-machine.
if (RUN_DIRECTLY) server.listen(PORT, "127.0.0.1", () => {
  const base = `http://127.0.0.1:${PORT}`;
  // Intentional: the token line is the ONE secret we print, for the paste flow.
  process.stdout.write(`RankLens companion running on ${base} — paste this token into RankLens: ${TOKEN}\n`);
  if (EXTRA_ORIGINS.length) {
    process.stdout.write(`Extra allowed origins: ${EXTRA_ORIGINS.join(", ")}\n`);
  }
});

server.on("error", (e) => {
  if (e && e.code === "EADDRINUSE") {
    process.stderr.write(`Port ${PORT} is already in use. Pass --port <n> to pick another.\n`);
  } else {
    process.stderr.write(`Server error: ${e?.message || e}\n`);
  }
  process.exit(1);
});
