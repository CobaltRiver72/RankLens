// ---------------------------------------------------------------------------
// The weekly re-check of every live paid link and PR placement (round 7,
// session D; docs/ROUND-7-PLAN.md "Weekly re-check").
//
// Runs HERE, on the Hostinger server, on a timer — not in the MCP, which only
// runs when a laptop is open. The page check is checkPlacement
// (src/lib/placement/checkPlacement.ts), the same code the MCP's
// verify_link_placement runs, but run in a WORKER THREAD with a time limit
// (placementWorker.mjs): a hostile page can never hold the event loop.
//
// What a tick does:
//   - does nothing, and does not read the vault, until something is due
//     (nextScanAt in the state file; at most 6 hours between looks);
//   - finds the placements due: 6½ days after the later of the last check and
//     the last ATTEMPT (a page that can't be fetched is an attempt: it is not
//     tried again for a week), or the confirming re-fetch of a first miss;
//   - fetches each page (public addresses only, pinned at connect; one at a
//     time per host) and judges it against its last check;
//   - ONE MISS IS NOT A LOSS. A link that is missing, not dofollow or pointing
//     elsewhere is held: nothing is written, no alert, no version, no snapshot.
//     A second miss at least CONFIRM_GAP later confirms it; lostAt is the day
//     of the FIRST miss. A page that looks like a consent wall, a bot check or
//     a script-only shell, or that answers 401/403/429/5xx, concludes nothing;
//   - writes vault patches (in pieces well under the route's 8 MB): the link
//     plan item's lastCheck and status, or the syndication row through
//     session C's rowFromCheck so lostAt means "link missing" in both places;
//     and — only when the result changed, or no live version exists yet — a
//     live placementVersion with its diff against Sent and a gzipped HTML
//     snapshot in the file store, never on an unchanged week;
//   - works out the alerts (link lost, nofollow, points elsewhere, anchor
//     changed, back again) and keeps them in the state file, served at
//     GET /api/placement/alerts (Today's Focus, the MCP `alerts` tool);
//   - checks whether the page is INDEXED (DataForSEO site: query, about
//     $0.002) within hours of verification and then monthly, inside the
//     companion's daily spend ceiling. "unknown" when it could not be checked.
//     A failed patch never re-spends: the attempt is remembered.
//
// Nothing here deletes, and nothing here touches Search Console.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import { Worker } from "node:worker_threads";
import { itemAfterCheck, newLiveAt, placementAlerts } from "../src/lib/placement/diff.ts";
import { linkLiveAnnotation } from "../src/lib/placement/results.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { ownListingOf, pointsToOf } from "../src/lib/linkplan/gbpListing.ts";
import { rowFromCheck, checkerStateOfRow } from "../src/lib/pr/syndicationRows.ts";
import { assertPublicUrl } from "./syndication.mjs";
import { createPageFetch } from "./placementWorker.mjs";
import { runScope, withDfsContext } from "./dfsClient.mjs";

export const MONITOR_ACTOR = "monitor";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Due once the last check or attempt is this old: a weekly check that runs a little early each time never drifts to eight days. */
export const DUE_AFTER_MS = 6.5 * DAY;
/** How long after a first miss the confirming re-fetch runs. */
export const CONFIRM_GAP_MS = 4 * HOUR;
/** Tries at confirming a miss when the page itself can't be fetched, a day apart, before it is let go. */
export const CONFIRM_TRIES = 3;
/** With nothing due, the vault is looked at this often at most (to see links that went live meanwhile). */
export const IDLE_SCAN_MS = 6 * HOUR;
const MIN_SCAN_MS = 5 * 60_000;
export const INDEX_EVERY_MS = 30 * DAY;
/** An "unknown" indexed status, and any try that was not saved, is tried again after this. */
export const INDEX_RETRY_MS = 7 * DAY;
export const INDEX_COST_USD = 0.002; // DataForSEO live SERP, one page (companionMount.estimateCost)
export const CHECK_LIMIT_MS = 60_000;
/** A vault patch is sent in pieces of about this many bytes (the route takes 8 MB). */
export const PATCH_CHUNK_BYTES = 1024 * 1024;
const CHECKED_STATUSES = new Set(["live", "verified", "wrong-target", "lost"]);
const NAMES = ["linkPlanItem", "placementKit", "placementVersion", "syndication", "prRelease", "project"];

// --- a fetch for Session C's syndication checks ---------------------------------

const MAX_BODY_BYTES = 5 * 1024 * 1024 + 1024;

/**
 * The guarded fetch server/syndication.mjs uses (its guardedFetchFor): manual
 * redirects, `assertPublic` on the first request and on each hop, bodies
 * capped at 5 MB. With the REAL network (no fetchImpl, or the global fetch) the
 * connection itself is pinned: the request goes through companion/net.mjs's
 * safeFetch, which checks the address inside the DNS lookup of the socket that
 * connects, so the answer can't change between the check and the connect. A
 * fetchImpl that is not the global fetch (a test's) is used as it is.
 * RANKLENS_ALLOW_PRIVATE_FETCH=1 turns the address checks off.
 */
export function createGuardedFetch({ assertPublic = (u) => (process.env.RANKLENS_ALLOW_PRIVATE_FETCH === "1" ? undefined : assertPublicUrl(u)), fetchImpl = globalThis.fetch, maxHops = 5 } = {}) {
  const doFetch = fetchImpl === globalThis.fetch ? createPageFetch() : fetchImpl;
  return async function guardedFetch(url, init = {}) {
    let current = url;
    for (let hop = 0; hop <= maxHops; hop++) {
      await assertPublic(current);
      const r = await doFetch(current, { ...init, redirect: "manual" });
      const loc = r.headers?.get?.("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        r.body?.cancel?.().catch?.(() => {});
        r.cancel?.();
        current = new URL(loc, current).href;
        continue;
      }
      return {
        status: r.status,
        url: current,
        headers: r.headers,
        body: r.body,
        cancel: () => r.cancel?.(),
        async text() {
          const reader = r.body?.getReader?.();
          if (!reader) return r.text();
          const chunks = [];
          let n = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            n += value.length;
            if (n > MAX_BODY_BYTES) {
              reader.cancel().catch(() => {});
              break;
            }
          }
          return Buffer.concat(chunks).toString("utf8");
        },
      };
    }
    throw new Error("too many redirects");
  };
}

// --- the check, in a worker -----------------------------------------------------

const nothingConcluded = (error) => ({ result: { checkedAt: Date.now(), statusCode: null, found: false, outcome: "unreachable", error }, changed: false });

/**
 * One check in a worker thread, killed at `timeoutMs`. A check that is killed,
 * or whose worker dies, concludes nothing.
 * @param {object} job  see placementWorker.mjs performCheck
 * @returns {Promise<{ result: object, changed: boolean, version?: object, gz?: Uint8Array }>}
 */
export function runInWorker(job, { timeoutMs = CHECK_LIMIT_MS } = {}) {
  return new Promise((resolve) => {
    let done = false;
    let w;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void w?.terminate();
      resolve(v);
    };
    const timer = setTimeout(() => finish(nothingConcluded(`nothing concluded: the check ran past ${Math.round(timeoutMs / 1000)} s and was stopped`)), timeoutMs);
    try {
      w = new Worker(new URL("./placementWorker.mjs", import.meta.url), { workerData: { placementJob: job }, resourceLimits: { maxOldGenerationSizeMb: 384 } }); // a runaway page costs this thread its memory, never the server's
    } catch (e) {
      return finish(nothingConcluded(`the check could not start: ${e?.message || e}`));
    }
    w.once("message", (m) => finish(m?.ok ? m.r : nothingConcluded(String(m?.error || "the check failed"))));
    w.once("error", (e) => finish(nothingConcluded(`the check failed: ${e?.message || e}`)));
    w.once("exit", (code) => finish(nothingConcluded(`the check stopped (exit ${code})`)));
  });
}

// --- the vault, from inside the server -----------------------------------------

/**
 * The vault's own routes, called in process: the same read and patch handlers
 * (and so the same guards, write lock and 412 protection) every other writer
 * goes through, with no second way into the file. No socket: on Hostinger the
 * app's port belongs to the platform's proxy, and a request to 127.0.0.1 from
 * inside the process is refused (ECONNREFUSED — seen live).
 * @param {(req: any, res: any, url: string) => Promise<unknown>} handle  createVaultRoutes().handle
 */
export function createInProcessVault(handle, actor = MONITOR_ACTOR) {
  function call(method, url, headers = {}, body) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
      const req = Readable.from(payload);
      req.method = method;
      req.url = url;
      req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
      const chunks = [];
      const out = { statusCode: 200, headers: {} };
      const res = {
        get statusCode() {
          return out.statusCode;
        },
        set statusCode(v) {
          out.statusCode = v;
        },
        setHeader: (k, v) => void (out.headers[String(k).toLowerCase()] = v),
        getHeader: (k) => out.headers[String(k).toLowerCase()],
        writeHead(code, h = {}) {
          out.statusCode = code;
          for (const [k, v] of Object.entries(h)) out.headers[k.toLowerCase()] = v;
          return res;
        },
        write: (c) => (chunks.push(Buffer.from(c)), true),
        end(c) {
          if (c) chunks.push(Buffer.from(c));
          let buf = Buffer.concat(chunks);
          try {
            if (String(out.headers["content-encoding"]).toLowerCase() === "gzip") buf = zlib.gunzipSync(buf);
            resolve({ status: out.statusCode, body: buf.length ? JSON.parse(buf.toString("utf8")) : null });
          } catch (e) {
            reject(e);
          }
        },
        on: () => res,
        once: () => res,
        emit: () => false,
      };
      Promise.resolve(handle(req, res, url)).catch(reject);
    });
  }
  return {
    /** @returns {Promise<{ mtimeMs: number, tables: Record<string, object[]> } | null>} null when there is no vault yet */
    async read(names) {
      const r = await call("GET", `/__vault/tables?names=${encodeURIComponent(names.join(","))}`);
      if (r.status === 404) return null;
      if (r.status !== 200 || !r.body?.tables) throw new Error(`vault read failed: HTTP ${r.status}${r.body?.code ? ` (${r.body.code})` : ""}`);
      return { mtimeMs: r.body.mtimeMs, tables: r.body.tables };
    },
    /** The vault file's version (a stat, nothing is read); null when there is no vault. @returns {Promise<number|null>} */
    async mtime() {
      const r = await call("GET", "/__vault/meta");
      return r.status === 200 && typeof r.body?.mtimeMs === "number" ? r.body.mtimeMs : null;
    },
    /** Every table's name in the vault (from its row counts). @returns {Promise<string[]>} */
    async tableNames() {
      const r = await call("GET", "/__vault/meta?counts=1");
      if (r.status !== 200 || !r.body?.counts) throw new Error(`vault meta failed: HTTP ${r.status}`);
      return Object.keys(r.body.counts);
    },
    /** @returns {Promise<{ ok: boolean, status: number, body: any }>} */
    async patch(ops, baseMtime) {
      const r = await call("POST", "/__vault/patch", { "content-type": "application/json", "x-vault-base-mtime": baseMtime, "x-vault-actor": actor }, { ops });
      return { ok: r.status === 200 && !!r.body?.ok, status: r.status, body: r.body };
    },
  };
}

// --- indexed? -----------------------------------------------------------------

/**
 * Is this exact URL in Google: a DataForSEO `site:<url>` query, through the
 * companion's own daily spend ceiling. Any failure — no key, the ceiling, the
 * provider — is "unknown", never "indexed".
 * @param {{ spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> }, login?: string, password?: string, indexCheck?: Function, now?: () => number }} o
 */
export function createIndexer({ spend, login: fixedLogin, password: fixedPassword, indexCheck, now = Date.now }) {
  const method = "dataforseo-site-query";
  const unknown = (reason) => ({ status: "unknown", method, checkedAt: now(), reason });
  return async function indexed(url) {
    // Read at call time: a key saved in the app (apiKeys.mjs) works without a restart.
    const login = fixedLogin ?? process.env.DATAFORSEO_LOGIN;
    const password = fixedPassword ?? process.env.DATAFORSEO_PASSWORD;
    if (!login || !password) return unknown("no DataForSEO key on this server");
    const verdict = await spend.reserve({ dataforseoUsd: INDEX_COST_USD });
    if (!verdict.ok) return unknown(verdict.reason);
    try {
      const check = indexCheck ?? (await import("../companion/providers/dataforseo.mjs")).indexCheck;
      const [r] = await check([{ id: "1", pageUrl: url }], { login, password, mode: "live" });
      if (r?.status === "indexed") return { status: "indexed", method, checkedAt: now() };
      if (r?.status === "not_found") return { status: "not-indexed", method, checkedAt: now() };
      return unknown(r?.error || "the provider gave no answer");
    } catch (e) {
      return unknown(String(e?.message || e));
    }
  };
}

// --- the monitor --------------------------------------------------------------

const hostOf = (u) => {
  try {
    return new URL(u).hostname;
  } catch {
    return "";
  }
};

async function mapPerHost(items, hostFor, limit, fn) {
  // `limit` at a time overall, never two on one host.
  const busy = new Set();
  const queue = [...items];
  const out = [];
  async function worker() {
    for (;;) {
      const i = queue.findIndex((x) => !busy.has(hostFor(x)));
      if (i === -1) {
        if (!queue.length) return;
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      const [x] = queue.splice(i, 1);
      busy.add(hostFor(x));
      try {
        out.push(await fn(x));
      } finally {
        busy.delete(hostFor(x));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** A syndication row keeps the fields of a check, not the check: rebuild what judging needs. */
function syndicationPrev(s) {
  if (s.lastCheckedAt === undefined) return undefined;
  const present = !!s.linkPresent && !s.lostAt;
  return { checkedAt: s.lastCheckedAt, statusCode: s.statusCode ?? null, found: present, outcome: present ? "verified" : "lost", rel: s.rel, anchor: s.anchor, linkUrl: s.target, resolvedUrl: s.target };
}

/** The row after a check, by session C's rowFromCheck, so lostAt means "link missing" here as in the PR report. */
function syndicationRow(row, check, ranAt, firstMissAt) {
  const probe = { ...row, statusCode: check.statusCode, linkPresent: !!check.found, lastCheckedAt: check.checkedAt };
  const state = checkerStateOfRow({...probe,lastCheckerAttempt:undefined}); // judged with the row's own stored control test
  const checked = {
    url: row.url,
    host: hostOf(row.url),
    statusCode: check.statusCode,
    linkPresent: !!check.found,
    rel: check.rel ?? null,
    anchor: check.anchor ?? null,
    target: check.resolvedUrl ?? check.linkUrl ?? null,
    control: null,
    state: state === "unchecked" ? "unreachable" : state,
    statusTrusted: false,
    checkedAt: check.checkedAt,
  };
  const out = rowFromCheck(checked, { projectId: row.projectId, prReleaseId: row.prReleaseId, actor: MONITOR_ACTOR, now: ranAt }, row);
  return firstMissAt && out.lostAt === check.checkedAt ? { ...out, lostAt: firstMissAt } : out;
}

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: any[], baseMtime: number): Promise<{ ok: boolean, status: number, body: any }> },
 *   files?: { configured: boolean, put(bytes: Buffer, o?: object): Promise<object> } | null,
 *   indexer?: ((url: string) => Promise<{ status: string, method?: string, checkedAt: number }>) | null,
 *   check?: (job: object) => Promise<{ result: object, changed: boolean, version?: object, gz?: Uint8Array }>,
 *   stateFile: string,
 *   now?: () => number,
 *   log?: Pick<Console, "log" | "warn">,
 *   concurrency?: number,
 *   maxPerRun?: number,
 *   maxIndexPerRun?: number,
 *   confirmGapMs?: number,
 * }} o
 */
export function createPlacementMonitor({ vault, files = null, indexer = null, check = runInWorker, stateFile, now = Date.now, log = console, concurrency = 3, maxPerRun = 300, maxIndexPerRun = 25, confirmGapMs = CONFIRM_GAP_MS }) {
  /**
   * attempts:   per placement, when it was last tried and how many weekly tries in a row could not be read.
   * pending:    a first miss awaiting its confirming re-fetch.
   * indexTried: when an indexed check was last tried (kept even when the result was not saved).
   * placements: the active alerts.
   * @type {{ version: 1, lastRunAt?: number, lastRun?: object, lastError?: object, nextScanAt?: number, attempts: Record<string, { at: number, streak: number }>, pending: Record<string, { firstAt: number, outcome: string, tries: number, confirmAfter: number }>, indexTried: Record<string, number>, placements: Record<string, { table: string, id: string, projectId: string, project: string, url: string, alerts: any[] }> }}
   */
  let state = { version: 1, attempts: {}, pending: {}, indexTried: {}, placements: {} };
  let loaded = false;
  let running = null;
  let timer = null;

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const s = JSON.parse(await fs.readFile(stateFile, "utf8"));
      if (s?.version === 1) state = { attempts: {}, pending: {}, indexTried: {}, placements: {}, ...s };
    } catch {
      /* first run */
    }
  }
  async function save() {
    await fs.mkdir(path.dirname(stateFile), { recursive: true });
    const tmp = `${stateFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state), "utf8");
    await fs.rename(tmp, stateFile);
  }

  /** Every placement that could be re-checked, with what it needs. */
  function targetsOf(tables) {
    // A client in the trash (or deleted) is not watched: no page fetch, no paid index query, no alert for up to 30 days of trash. Every other scheduler skips them too.
    // Its state is dropped like a cancelled placement's, so a restored client is simply due again.
    const projects = new Map((tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt).map((p) => [p.id, p]));
    const releases = new Map((tables.prRelease || []).map((r) => [r.id, r]));
    const out = [];
    for (const item of tables.linkPlanItem || []) {
      if (!item?.liveUrl || !CHECKED_STATUSES.has(item.status)) continue;
      const p = projects.get(item.projectId);
      const domain = p && projectDomain(p);
      if (!domain) continue;
      out.push({ table: "linkPlanItem", id: item.id, key: `linkPlanItem:${item.id}`, projectId: item.projectId, project: p.name, domain, url: item.liveUrl, targetPage: item.targetPage, anchorText: item.anchorText, pointsTo: pointsToOf(item), ownListing: ownListingOf(p), lastAt: item.lastCheck?.checkedAt ?? 0, prev: item.lastCheck, row: item });
    }
    for (const s of tables.syndication || []) {
      if (!s?.url) continue;
      const p = projects.get(s.projectId);
      const domain = p && projectDomain(p);
      if (!domain) continue;
      // The target and anchor are the RELEASE's, not whatever the page was seen to link to.
      const first = releases.get(s.prReleaseId)?.links?.[0];
      out.push({ table: "syndication", id: s.id, key: `syndication:${s.id}`, projectId: s.projectId, project: p.name, domain, url: s.url, targetPage: first?.url, anchorText: first?.anchor, lastAt: s.lastCheckedAt ?? 0, prev: syndicationPrev(s), row: s });
    }
    return out;
  }

  const hasLiveVersion = (tables, itemId) => (tables.placementVersion || []).some((v) => v.kind === "live" && v.linkPlanItemId === itemId);

  /** A placement the monitor may ask Google about: its link was found. */
  const indexable = (t) => (t.table === "linkPlanItem" ? t.row.status === "verified" || !!t.row.lastCheck?.found : !!t.row.linkPresent && !t.row.lostAt);
  /** Not yet indexed-checked, or monthly; "unknown" and an unsaved try again after a week. */
  function indexStale(t, at) {
    const cur = t.row.indexed;
    const tried = state.indexTried[t.key] ?? 0;
    if (tried && at - tried < INDEX_RETRY_MS) return false;
    return !cur || at - (cur.checkedAt ?? 0) >= (cur.status === "unknown" ? INDEX_RETRY_MS : INDEX_EVERY_MS);
  }

  const isDue = (t, at) => {
    const p = state.pending[t.key];
    if (p) return at >= p.confirmAfter;
    return at - Math.max(t.lastAt, state.attempts[t.key]?.at ?? 0) >= DUE_AFTER_MS;
  };
  const nextDueAt = (t) => {
    const p = state.pending[t.key];
    return p ? p.confirmAfter : Math.max(t.lastAt, state.attempts[t.key]?.at ?? 0) + DUE_AFTER_MS;
  };

  /** A miss the weekly check must see twice before it is a loss. */
  const adverse = (t, r) => (t.table === "linkPlanItem" ? r.outcome === "lost" || r.outcome === "wrong-target" : !r.found);
  const alreadyAdverse = (t) => (t.table === "linkPlanItem" ? t.row.status === "lost" || t.row.status === "wrong-target" : !!t.row.lostAt);

  async function snapshotOf(gz, url) {
    if (!files?.configured || !gz) return undefined;
    try {
      const ref = await files.put(Buffer.from(gz), { declaredType: "text/html", name: `${hostOf(url)}.html.gz` });
      const { deduped: _d, ...clean } = ref;
      return clean;
    } catch (e) {
      log.warn(`[placement] snapshot of ${url} not stored: ${e?.message || e}`);
      return undefined;
    }
  }

  /** The patch, in pieces of about PATCH_CHUNK_BYTES, retried from fresh rows when the vault moved in between. */
  async function writeOps(snap, opsFor) {
    let base = snap;
    for (let attempt = 0; attempt < 4; attempt++) {
      const ops = opsFor(base.tables);
      if (!ops.length) return { wrote: false };
      const pieces = [];
      let cur = [];
      let bytes = 0;
      for (const o of ops) {
        const n = JSON.stringify(o).length;
        if (cur.length && bytes + n > PATCH_CHUNK_BYTES) {
          pieces.push(cur);
          cur = [];
          bytes = 0;
        }
        cur.push(o);
        bytes += n;
      }
      if (cur.length) pieces.push(cur);
      let stale = false;
      let wrote = false;
      for (const piece of pieces) {
        const res = await vault.patch(piece, base.mtimeMs);
        if (res.status === 412) {
          stale = true;
          break;
        }
        if (!res.ok) return { wrote, failed: `HTTP ${res.status}${res.body?.code ? ` (${res.body.code})` : ""}${res.body?.message ? `: ${res.body.message}` : ""}` };
        wrote = true;
        base = { ...base, mtimeMs: res.body.mtimeMs ?? base.mtimeMs };
      }
      if (!stale) return { wrote };
      base = (await vault.read(NAMES)) ?? base; // someone saved in between: recompute from what is there now
    }
    return { wrote: false, failed: "the vault kept changing" };
  }

  /**
   * One pass over what is due. `force` checks everything; `id` just one placement.
   * @returns {Promise<{ ranAt: number, due: number, checked: number, unreachable: number, held: number, changed: number, alerts: number, indexed: number, wrote: boolean, skipped?: string }>}
   */
  async function runOnce({ force = false, id = null } = {}) {
    await load();
    const ranAt = now();
    const empty = { ranAt, due: 0, checked: 0, unreachable: 0, held: 0, changed: 0, alerts: 0, indexed: 0, wrote: false };
    // Nothing due: no vault read at all (it is tens of MB on this disk).
    if (!force && !id && state.nextScanAt && ranAt < state.nextScanAt) return { ...empty, skipped: `nothing due before ${new Date(state.nextScanAt).toISOString()}` };
    const snap = await vault.read(NAMES).catch((e) => {
      state.lastError = { at: ranAt, message: String(e?.message || e), cause: e?.cause ? String(e.cause?.message || e.cause) : undefined };
      throw e;
    });
    delete state.lastError;
    if (!snap) return { ...empty, skipped: "no vault yet" };
    const all = targetsOf(snap.tables);
    // A placement that is no longer watched (cancelled, its client gone) keeps nothing.
    const watched = new Set(all.map((t) => t.key));
    for (const bag of [state.placements, state.attempts, state.pending, state.indexTried]) for (const k of Object.keys(bag)) if (!watched.has(k)) delete bag[k];

    const due = all.filter((t) => (id ? t.id === id : force || isDue(t, ranAt))).sort((a, b) => a.lastAt - b.lastAt).slice(0, maxPerRun);
    const results = await mapPerHost(due, (t) => hostOf(t.url), concurrency, async (t) => {
      const item = t.table === "linkPlanItem";
      const kit = item ? (snap.tables.placementKit || []).find((k) => k.linkPlanItemId === t.id) ?? null : null;
      const sent = kit?.sentVersionId ? (snap.tables.placementVersion || []).find((v) => v.id === kit.sentVersionId) ?? null : null;
      const job = {
        url: t.url,
        domain: t.domain,
        targetPage: t.targetPage,
        anchorText: t.anchorText,
        ...(item ? { pointsTo: t.pointsTo, ownListing: t.ownListing } : {}),
        prev: t.prev,
        wantVersion: item,
        noLive: item && !hasLiveVersion(snap.tables, t.id),
        now: ranAt,
        ...(item ? { live: { item: { id: t.row.id, projectId: t.row.projectId, liveUrl: t.row.liveUrl }, kit, sent } } : {}),
      };
      let out;
      try {
        out = await check(job);
      } catch (e) {
        out = nothingConcluded(String(e?.message || e));
      }
      return { t, ...out };
    });

    // Attempts, and the first-miss rule.
    let unreachable = 0;
    let held = 0;
    for (const r of results) {
      const key = r.t.key;
      const was = state.attempts[key]?.streak ?? 0;
      const unread = r.result.outcome === "unreachable";
      state.attempts[key] = { at: ranAt, streak: unread ? was + 1 : 0 };
      const p = state.pending[key];
      if (unread) {
        unreachable++;
        if (p) {
          p.tries += 1;
          if (p.tries > CONFIRM_TRIES) delete state.pending[key];
          else p.confirmAfter = ranAt + DAY;
          r.hold = true;
          held++;
        }
        continue;
      }
      if (adverse(r.t, r.result) && !alreadyAdverse(r.t)) {
        if (!p) {
          state.pending[key] = { firstAt: ranAt, outcome: r.result.outcome ?? "lost", tries: 1, confirmAfter: ranAt + confirmGapMs };
          r.hold = true;
          held++;
        } else if (ranAt - p.firstAt < confirmGapMs) {
          r.hold = true; // a forced run straight after the first: not a confirmation
          held++;
        } else {
          r.firstMissAt = p.firstAt; // confirmed: lost since the first miss
          delete state.pending[key];
        }
      } else if (p) {
        delete state.pending[key]; // it was there on the second look: a blip
      }
    }
    const settled = results.filter((r) => !r.hold && r.result.outcome !== "unreachable");

    // Snapshots, for what is being written (never for a held miss).
    for (const r of settled) if (r.version && r.gz) r.snapshot = await snapshotOf(r.gz, r.t.url);

    // Indexed: due placements whose link was found, and verified ones not yet asked about. Serial, capped.
    let indexedRun = 0;
    const indexOnly = [];
    if (indexer) {
      const candidates = [
        ...settled.filter((r) => r.result.found).map((r) => r.t),
        ...all.filter((t) => !due.includes(t) && !state.pending[t.key] && indexable(t) && indexStale(t, ranAt)),
      ];
      for (const t of candidates) {
        if (indexedRun >= maxIndexPerRun) break;
        if (!indexStale(t, ranAt)) continue;
        const live = settled.find((r) => r.t === t);
        state.indexTried[t.key] = ranAt;
        const idx = await withDfsContext({ client: t.projectId, feature: "index-check", action: "Index check" }, () => indexer(t.url)).catch((e) => ({ status: "unknown", method: "dataforseo-site-query", checkedAt: ranAt, reason: String(e?.message || e) }));
        indexedRun++;
        if (live) live.indexed = idx;
        else indexOnly.push({ t, indexed: idx });
      }
    }

    // Alerts. A held miss changes nothing; everything else is judged.
    for (const r of results) {
      if (r.hold) continue;
      const key = r.t.key;
      const alerts = placementAlerts({
        prev: r.t.prev,
        next: r.result,
        statusBefore: r.t.table === "linkPlanItem" ? r.t.row.status ?? "live" : "live",
        existing: state.placements[key]?.alerts,
        plannedTarget: r.t.targetPage,
        unreachableStreak: state.attempts[key]?.streak ?? 0,
        expectFollow: r.t.table === "linkPlanItem",
        now: ranAt,
      });
      if (alerts.length) state.placements[key] = { table: r.t.table, id: r.t.id, projectId: r.t.projectId, project: r.t.project, url: r.t.url, alerts };
      else delete state.placements[key];
    }

    // The rows, from fresh tables on a retry.
    const opsFor = (tables) => {
      const ops = [];
      const items = new Map((tables.linkPlanItem || []).map((i) => [i.id, i]));
      const syn = new Map((tables.syndication || []).map((s) => [s.id, s]));
      const withIndex = (row, idx) => (idx ? { ...row, indexed: { status: idx.status, method: idx.method, checkedAt: idx.checkedAt } } : row);
      for (const r of settled) {
        if (r.t.table === "linkPlanItem") {
          const cur = items.get(r.t.id);
          const row = cur && itemAfterCheck(cur, r.result, { now: ranAt, actor: MONITOR_ACTOR, lostAt: r.firstMissAt });
          if (!row) continue;
          if (r.version) ops.push({ op: "put", table: "placementVersion", keyPath: "id", row: { ...r.version, ...(r.snapshot ? { snapshot: r.snapshot } : {}) } });
          ops.push({ op: "put", table: "linkPlanItem", keyPath: "id", row: withIndex(row, r.indexed) });
          // The live date on the client's timeline, once (an insert: its id is fixed per item, so a second write changes nothing).
          const ann = newLiveAt(cur, row) ? linkLiveAnnotation(row, MONITOR_ACTOR, ranAt) : null;
          if (ann) ops.push({ op: "insert", table: "annotation", keyPath: "id", row: ann });
        } else {
          const cur = syn.get(r.t.id);
          if (!cur) continue;
          ops.push({ op: "put", table: "syndication", keyPath: "id", row: withIndex(syndicationRow(cur, r.result, ranAt, r.firstMissAt), r.indexed) });
        }
      }
      for (const { t, indexed } of indexOnly) {
        const cur = (t.table === "linkPlanItem" ? items : syn).get(t.id);
        if (cur) ops.push({ op: "put", table: t.table, keyPath: "id", row: withIndex(cur, indexed) });
      }
      return ops;
    };
    const written = await writeOps(snap, opsFor);
    if (written.failed) {
      log.warn(`[placement] the re-check's results were not saved: ${written.failed}`);
      state.lastError = { at: ranAt, message: `results not saved: ${written.failed}` };
    }

    // When to look again: the earliest due, at most IDLE_SCAN_MS away.
    const soonest = all.reduce((m, t) => Math.min(m, nextDueAt(t)), Infinity);
    state.nextScanAt = Math.max(ranAt + MIN_SCAN_MS, Math.min(soonest, ranAt + IDLE_SCAN_MS));

    const summary = {
      ranAt,
      due: due.length,
      checked: results.length - unreachable,
      unreachable,
      held,
      changed: settled.filter((r) => r.changed).length,
      alerts: Object.values(state.placements).reduce((n, p) => n + p.alerts.length, 0),
      indexed: indexedRun,
      wrote: !!written.wrote,
    };
    state.lastRunAt = ranAt;
    state.lastRun = summary;
    await save().catch((e) => log.warn(`[placement] state not saved: ${e?.message || e}`));
    if (results.length || indexedRun) log.log(`[placement] re-checked ${summary.checked} of ${summary.due} due (${unreachable} unreachable, ${held} awaiting a second look, ${summary.changed} changed, ${summary.alerts} alerts, ${indexedRun} indexed checks)`);
    return summary;
  }

  /** Never two passes at once. */
  function run(opts) {
    // One run for the spend ledger: the balance before the pass's first index check and after it.
    running ??= runScope({ action: "Index checks", label: "Placement index checks", source: "schedule" }, () => runOnce(opts)).finally(() => {
      running = null;
    });
    return running;
  }

  return {
    run,
    /**
     * Ask whether ONE placement's page is in Google now (at verification, not a
     * week on), through the same ceiling. Saved on its row.
     */
    async indexNow(id) {
      await load();
      if (!indexer) return { ok: false, reason: "no DataForSEO indexer on this server" };
      const snap = await vault.read(NAMES);
      const t = snap && targetsOf(snap.tables).find((x) => x.id === id);
      if (!t) return { ok: false, reason: "that is not a placement the monitor watches (it needs a live URL and a live, verified or lost status)" };
      const at = now();
      state.indexTried[t.key] = at;
      const idx = await runScope({ client: t.projectId, feature: "index-check", action: "Index check", label: `Index check: ${t.url}`.slice(0, 120), source: "person" }, () => indexer(t.url)).catch((e) => ({ status: "unknown", method: "dataforseo-site-query", checkedAt: at, reason: String(e?.message || e) }));
      const w = await writeOps(snap, (tables) => {
        const cur = (tables[t.table] || []).find((r) => r.id === id);
        return cur ? [{ op: "put", table: t.table, keyPath: "id", row: { ...cur, indexed: { status: idx.status, method: idx.method, checkedAt: idx.checkedAt } } }] : [];
      });
      await save().catch(() => {});
      return { ok: true, indexed: { status: idx.status, method: idx.method, checkedAt: idx.checkedAt, ...(idx.reason ? { reason: idx.reason } : {}) }, saved: !!w.wrote, ...(w.failed ? { saveFailed: w.failed } : {}) };
    },
    /** The active alerts, flattened, in the shape of the Search Console alerts (server/gscAlerts.mjs), most serious first. */
    async alerts({ projectId } = {}) {
      await load();
      const rank = { high: 0, medium: 1, low: 2, good: 3 };
      const out = [];
      for (const p of Object.values(state.placements)) {
        if (projectId && p.projectId !== projectId) continue;
        for (const a of p.alerts) {
          out.push({ projectId: p.projectId, name: p.project, source: "placement", placementTable: p.table, placementId: p.id, url: p.url, kind: a.kind, severity: a.severity, title: a.title, detail: a.detail, since: new Date(a.since).toISOString() });
        }
      }
      return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.name.localeCompare(b.name));
    },
    async status() {
      await load();
      return {
        lastRunAt: state.lastRunAt ?? null,
        lastRun: state.lastRun ?? null,
        lastError: state.lastError ?? null,
        nextScanAt: state.nextScanAt ?? null,
        awaitingSecondLook: Object.keys(state.pending).length,
        dueAfterDays: DUE_AFTER_MS / DAY,
        indexer: !!indexer,
        snapshots: !!files?.configured,
      };
    },
    /** Hourly: cheap when nothing is due (no vault read until nextScanAt). */
    start({ firstAfterMs = 5 * 60_000, everyMs = HOUR } = {}) {
      const tick = () => void run().catch((e) => log.warn(`[placement] re-check: ${e?.message || e}`));
      setTimeout(tick, firstAfterMs).unref?.();
      timer = setInterval(tick, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
    },
  };
}

/**
 * GET  /api/placement/alerts[?project=]   active placement alerts
 * GET  /api/placement/status              last run, what is on
 * POST /api/placement/recheck[?all=1|?id=]  run a pass now (what is due; every placement; or one); signed-in only
 * POST /api/placement/index?id=           is that placement's page in Google now (one paid query)
 * @returns {(req, res, url) => Promise<boolean>} true when handled
 */
export function createPlacementApi({ monitor, sendJson }) {
  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/placement/")) return false;
    try {
      if (p === "/api/placement/alerts" && req.method === "GET") {
        return sendJson(res, 200, { ok: true, alerts: await monitor.alerts({ projectId: url.searchParams.get("project") || undefined }) }), true;
      }
      if (p === "/api/placement/status" && req.method === "GET") return sendJson(res, 200, { ok: true, ...(await monitor.status()) }), true;
      if (p === "/api/placement/recheck" && req.method === "POST") {
        const id = url.searchParams.get("id");
        return sendJson(res, 200, { ok: true, ...(await monitor.run({ force: !!id || url.searchParams.get("all") === "1", id })) }), true;
      }
      if (p === "/api/placement/index" && req.method === "POST") {
        const id = url.searchParams.get("id");
        if (!id) return sendJson(res, 400, { ok: false, code: "id-required" }), true;
        return sendJson(res, 200, await monitor.indexNow(id)), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      // Signed-in only, and the reason is what anyone running this needs to see.
      return sendJson(res, 502, { ok: false, code: "placement-failed", message: String(e?.message || e), cause: e?.cause ? String(e.cause?.message || e.cause) : undefined }), true;
    }
  };
}
