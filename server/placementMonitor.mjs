// ---------------------------------------------------------------------------
// The weekly re-check of every live paid link and PR placement (round 7,
// session D; docs/ROUND-7-PLAN.md "Weekly re-check").
//
// Runs HERE, on the Hostinger server, on a timer — not in the MCP, which only
// runs when a laptop is open. The page check is checkPlacement
// (src/lib/placement/checkPlacement.ts), the same code the MCP's
// verify_link_placement runs.
//
// What a tick does:
//   - finds the placements due (never checked, or last checked 6½+ days ago —
//     by each placement's own last check, so a restart resets nothing);
//   - fetches each page (public addresses only, every redirect hop checked;
//     one request at a time per host) and judges it against its last check;
//   - writes ONE vault patch: the link plan item's lastCheck and status (and
//     lostAt, the day it was first found missing), the syndication row's
//     fields, and — only when the result CHANGED, or no live version exists
//     yet — a new live placementVersion with its diff against Sent and a
//     gzipped HTML snapshot in the file store (never on every weekly check);
//   - works out the alerts (link lost, turned nofollow, points elsewhere,
//     anchor changed, back again) and keeps them in a small state file, served
//     at GET /api/placement/alerts for Today's Focus and the MCP `alerts` tool
//     (the main session merges them into server/gscAlerts.mjs);
//   - checks whether the page is INDEXED (DataForSEO site: query, about
//     $0.002) at verification and then monthly, inside the companion's daily
//     spend ceiling. "unknown" when it could not be checked — never "indexed".
//
// An unreachable page concludes nothing: the last good check stays the
// baseline and nothing is written; three weeks running raises a low alert.
// Nothing here deletes, and nothing here touches Search Console.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import { assertPublicUrl } from "./syndication.mjs";
import { checkPlacementDetailed } from "../src/lib/placement/checkPlacement.ts";
import { buildLiveVersion, itemAfterCheck, placementAlerts, resultSignature } from "../src/lib/placement/diff.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";

export const MONITOR_ACTOR = "monitor";
const DAY = 86_400_000;
/** Due once the last check is this old: a weekly check that runs a little early each time never drifts to eight days. */
export const DUE_AFTER_MS = 6.5 * DAY;
export const INDEX_EVERY_MS = 30 * DAY;
/** An "unknown" indexed status is tried again sooner. */
export const INDEX_RETRY_UNKNOWN_MS = 7 * DAY;
export const INDEX_COST_USD = 0.002; // DataForSEO live SERP, one page (companionMount.estimateCost)
const CHECKED_STATUSES = new Set(["live", "verified", "wrong-target", "lost"]);
const MAX_BODY_BYTES = 5 * 1024 * 1024 + 1024;
const NAMES = ["linkPlanItem", "placementKit", "placementVersion", "syndication", "prRelease", "project"];

// --- fetching ---------------------------------------------------------------

/**
 * A fetch for checkPlacement that never leaves the public internet: every hop
 * (the first request and each redirect) must resolve to a public address, so a
 * stored URL of http://169.254.169.254/ — or one that redirects into the LAN —
 * is refused, not fetched (RANKLENS_ALLOW_PRIVATE_FETCH=1 turns that off, as it
 * does for the companion). The body is read up to 5 MB and no further.
 */
export function createGuardedFetch({ assertPublic = (u) => (process.env.RANKLENS_ALLOW_PRIVATE_FETCH === "1" ? undefined : assertPublicUrl(u)), fetchImpl = fetch, maxHops = 5 } = {}) {
  return async function guardedFetch(url, init = {}) {
    let current = url;
    for (let hop = 0; hop <= maxHops; hop++) {
      await assertPublic(current);
      const r = await fetchImpl(current, { ...init, redirect: "manual" });
      const loc = r.headers?.get?.("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        r.body?.cancel?.().catch?.(() => {});
        current = new URL(loc, current).href;
        continue;
      }
      return {
        status: r.status,
        url: current,
        headers: r.headers,
        body: r.body,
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

// --- the vault, from inside the server -----------------------------------------

/**
 * The vault's own routes, called in process: the same read and patch handlers
 * (and so the same guards, write lock and 412 protection) every other writer
 * goes through, with no second way into the file. No socket: on Hostinger the
 * app's port belongs to the platform's proxy, and a request to 127.0.0.1 from
 * inside the process is refused (ECONNREFUSED — seen live).
 * @param {(req: any, res: any, url: string) => Promise<unknown>} handle  createVaultRoutes().handle
 */
export function createInProcessVault(handle) {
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
    /** @returns {Promise<{ ok: boolean, status: number, body: any }>} */
    async patch(ops, baseMtime) {
      const r = await call("POST", "/__vault/patch", { "content-type": "application/json", "x-vault-base-mtime": baseMtime, "x-vault-actor": MONITOR_ACTOR }, { ops });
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
export function createIndexer({ spend, login = process.env.DATAFORSEO_LOGIN, password = process.env.DATAFORSEO_PASSWORD, indexCheck, now = Date.now }) {
  const method = "dataforseo-site-query";
  const unknown = (reason) => ({ status: "unknown", method, checkedAt: now(), reason });
  return async function indexed(url) {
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

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: any[], baseMtime: number): Promise<{ ok: boolean, status: number, body: any }> },
 *   files?: { configured: boolean, put(bytes: Buffer, o?: object): Promise<object> } | null,
 *   indexer?: ((url: string) => Promise<{ status: string, method?: string, checkedAt: number }>) | null,
 *   stateFile: string,
 *   fetchImpl?: Function,
 *   now?: () => number,
 *   log?: Pick<Console, "log" | "warn">,
 *   concurrency?: number,
 *   maxPerRun?: number,
 *   maxIndexPerRun?: number,
 * }} o
 */
export function createPlacementMonitor({ vault, files = null, indexer = null, stateFile, fetchImpl = createGuardedFetch(), now = Date.now, log = console, concurrency = 3, maxPerRun = 300, maxIndexPerRun = 25 }) {
  /** @type {{ version: 1, lastRunAt?: number, lastRun?: object, streaks: Record<string, number>, placements: Record<string, { table: string, id: string, projectId: string, project: string, url: string, alerts: any[] }> }} */
  let state = { version: 1, streaks: {}, placements: {} };
  let loaded = false;
  let running = null;
  let timer = null;

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const s = JSON.parse(await fs.readFile(stateFile, "utf8"));
      if (s?.version === 1) state = { streaks: {}, placements: {}, ...s };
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
    const projects = new Map((tables.project || []).map((p) => [p.id, p]));
    const releases = new Map((tables.prRelease || []).map((r) => [r.id, r]));
    const out = [];
    for (const item of tables.linkPlanItem || []) {
      if (!item?.liveUrl || !CHECKED_STATUSES.has(item.status)) continue;
      const p = projects.get(item.projectId);
      const domain = p && projectDomain(p);
      if (!domain) continue;
      out.push({ table: "linkPlanItem", id: item.id, key: `linkPlanItem:${item.id}`, projectId: item.projectId, project: p.name, domain, url: item.liveUrl, targetPage: item.targetPage, anchorText: item.anchorText, lastAt: item.lastCheck?.checkedAt ?? 0, row: item });
    }
    for (const s of tables.syndication || []) {
      // A domain that answers every URL "200" can't be told apart from a live page: never judged (session C's control test).
      if (!s?.url || s.verifiable === false) continue;
      const p = projects.get(s.projectId);
      const domain = p && projectDomain(p);
      if (!domain) continue;
      const rel = releases.get(s.prReleaseId);
      const first = rel?.links?.[0];
      out.push({ table: "syndication", id: s.id, key: `syndication:${s.id}`, projectId: s.projectId, project: p.name, domain, url: s.url, targetPage: s.target || first?.url, anchorText: s.anchor || first?.anchor, lastAt: s.lastCheckedAt ?? 0, row: s });
    }
    return out;
  }

  const lastLiveVersion = (tables, itemId) =>
    (tables.placementVersion || []).filter((v) => v.kind === "live" && v.linkPlanItemId === itemId).sort((a, b) => b.capturedAt - a.capturedAt)[0] ?? null;

  /** What a syndication row looks like after a check (session C's fields; lostAt is the first miss). */
  function syndicationAfter(row, check, at) {
    if (check.outcome === "unreachable") return null;
    const linkPresent = !!check.found;
    const next = {
      ...row,
      statusCode: check.statusCode,
      linkPresent,
      rel: check.rel ?? undefined,
      anchor: check.anchor ?? undefined,
      target: check.resolvedUrl ?? check.linkUrl ?? row.target,
      lastCheckedAt: check.checkedAt,
      firstSeenAt: row.firstSeenAt ?? (linkPresent ? check.checkedAt : undefined),
      updatedAt: at,
      updatedBy: MONITOR_ACTOR,
    };
    const passing = linkPresent && check.rel === "dofollow";
    if (!passing && row.lostAt === undefined && (row.firstSeenAt || row.linkPresent)) next.lostAt = check.checkedAt;
    if (passing && row.lostAt !== undefined) delete next.lostAt;
    return next;
  }

  /** Check one placement. Never throws: a failure is "unreachable" for that one. */
  async function checkOne(t, tables) {
    let detailed;
    try {
      detailed = await checkPlacementDetailed(t.url, t.domain, { targetPage: t.targetPage, anchorText: t.anchorText, fetchImpl });
    } catch (e) {
      detailed = { result: { checkedAt: now(), statusCode: null, found: false, outcome: "unreachable", error: String(e?.message || e) }, html: "", pageUrl: t.url, matches: [], best: null };
    }
    // A page that turns the server away (bot wall, rate limit, outage) says nothing about the link: not "lost".
    const sc = detailed.result.statusCode;
    if (!detailed.result.found && sc !== null && (sc === 401 || sc === 403 || sc === 429 || sc >= 500)) {
      detailed = { ...detailed, result: { ...detailed.result, outcome: "unreachable", error: `the page answered HTTP ${sc}` } };
    }
    const prev = t.table === "linkPlanItem" ? t.row.lastCheck : syndicationPrev(t.row);
    const next = detailed.result;
    const changed = next.outcome !== "unreachable" && resultSignature(prev) !== resultSignature(next);
    const noLive = t.table === "linkPlanItem" && next.outcome !== "unreachable" && !lastLiveVersion(tables, t.id);
    // A live version and snapshot belong to a link plan item (a syndication row has nowhere to keep them).
    return { t, detailed, prev, next, changed, capture: t.table === "linkPlanItem" && (changed || noLive) };
  }

  // A syndication row keeps the fields of a check, not the check: rebuild what judging needs.
  function syndicationPrev(s) {
    if (s.lastCheckedAt === undefined) return undefined;
    return { checkedAt: s.lastCheckedAt, statusCode: s.statusCode ?? null, found: !!s.linkPresent, outcome: s.linkPresent ? (s.rel === "dofollow" ? "verified" : "lost") : "lost", rel: s.rel, anchor: s.anchor, linkUrl: s.target, resolvedUrl: s.target };
  }

  async function snapshotOf(detailed, t) {
    if (!files?.configured || !detailed.html) return undefined;
    try {
      const gz = zlib.gzipSync(Buffer.from(detailed.html, "utf8"), { level: 9 });
      const ref = await files.put(gz, { declaredType: "text/html", name: `${hostOf(t.url)}.html.gz` });
      const { deduped: _d, ...clean } = ref;
      return clean;
    } catch (e) {
      log.warn(`[placement] snapshot of ${t.url} not stored: ${e?.message || e}`);
      return undefined;
    }
  }

  /**
   * One pass over what is due. `force` checks everything; `id` just one placement.
   * @returns {Promise<{ ranAt: number, due: number, checked: number, unreachable: number, changed: number, alerts: number, indexed: number, wrote: boolean, skipped?: string }>}
   */
  async function runOnce({ force = false, id = null } = {}) {
    await load();
    const ranAt = now();
    const snap = await vault.read(NAMES).catch((e) => {
      state.lastError = { at: ranAt, message: String(e?.message || e), cause: e?.cause ? String(e.cause?.message || e.cause) : undefined };
      throw e;
    });
    delete state.lastError;
    if (!snap) return { ranAt, due: 0, checked: 0, unreachable: 0, changed: 0, alerts: 0, indexed: 0, wrote: false, skipped: "no vault yet" };
    const all = targetsOf(snap.tables);
    // A placement that is no longer watched (cancelled, its client gone) keeps no alert.
    const watched = new Set(all.map((t) => t.key));
    for (const k of Object.keys(state.placements)) if (!watched.has(k)) delete state.placements[k];
    const due = all.filter((t) => (id ? t.id === id : force || ranAt - t.lastAt >= DUE_AFTER_MS)).sort((a, b) => a.lastAt - b.lastAt).slice(0, maxPerRun);
    const results = await mapPerHost(due, (t) => hostOf(t.url), concurrency, (t) => checkOne(t, snap.tables));

    // Snapshots first (content-addressed: a retry stores nothing twice).
    for (const r of results) if (r.capture) r.snapshot = await snapshotOf(r.detailed, r.t);

    // Indexed: at verification (never checked) and then monthly. Serial, capped.
    let indexedRun = 0;
    if (indexer) {
      for (const r of results) {
        if (indexedRun >= maxIndexPerRun) break;
        if (r.next.outcome === "unreachable" || !r.next.found) continue;
        const cur = r.t.row.indexed;
        const stale = !cur || ranAt - (cur.checkedAt ?? 0) >= (cur.status === "unknown" ? INDEX_RETRY_UNKNOWN_MS : INDEX_EVERY_MS);
        if (!stale) continue;
        const live = r.detailed.pageUrl || r.t.url;
        r.indexed = await indexer(live).catch((e) => ({ status: "unknown", method: "dataforseo-site-query", checkedAt: now(), reason: String(e?.message || e) }));
        indexedRun++;
      }
    }

    // Alerts and the unreachable streaks.
    let unreachable = 0;
    for (const r of results) {
      const key = r.t.key;
      if (r.next.outcome === "unreachable") {
        unreachable++;
        state.streaks[key] = (state.streaks[key] ?? 0) + 1;
      } else {
        delete state.streaks[key];
      }
      const existing = state.placements[key]?.alerts;
      const alerts = placementAlerts({
        prev: r.prev,
        next: r.next,
        statusBefore: r.t.row.status ?? "live",
        existing,
        plannedTarget: r.t.targetPage,
        unreachableStreak: state.streaks[key] ?? 0,
        now: ranAt,
      });
      if (alerts.length) state.placements[key] = { table: r.t.table, id: r.t.id, projectId: r.t.projectId, project: r.t.project, url: r.t.url, alerts };
      else delete state.placements[key];
    }

    // One patch, retried from fresh rows when the vault moved in between.
    const opsFor = (tables) => {
      const ops = [];
      const items = new Map((tables.linkPlanItem || []).map((i) => [i.id, i]));
      const syn = new Map((tables.syndication || []).map((s) => [s.id, s]));
      const projects = new Map((tables.project || []).map((p) => [p.id, p]));
      for (const r of results) {
        if (r.next.outcome === "unreachable") continue;
        if (r.t.table === "linkPlanItem") {
          const cur = items.get(r.t.id);
          if (!cur) continue;
          let row = itemAfterCheck(cur, r.next, { now: ranAt, actor: MONITOR_ACTOR });
          if (!row) continue;
          if (r.indexed) row = { ...row, indexed: { status: r.indexed.status, method: r.indexed.method, checkedAt: r.indexed.checkedAt } };
          if (r.capture) {
            const kit = (tables.placementKit || []).find((k) => k.linkPlanItemId === cur.id) ?? null;
            const sent = kit?.sentVersionId ? (tables.placementVersion || []).find((v) => v.id === kit.sentVersionId) ?? null : null;
            const p = projects.get(cur.projectId);
            ops.push({
              op: "put",
              table: "placementVersion",
              keyPath: "id",
              row: buildLiveVersion({ item: cur, kit, sent, detailed: r.detailed, clientDomain: p && projectDomain(p), snapshot: r.snapshot, now: r.next.checkedAt, actor: MONITOR_ACTOR, evidence: `weekly re-check of ${r.t.url}` }),
            });
          }
          ops.push({ op: "put", table: "linkPlanItem", keyPath: "id", row });
        } else {
          const cur = syn.get(r.t.id);
          if (!cur) continue;
          let row = syndicationAfter(cur, r.next, ranAt);
          if (!row) continue;
          if (r.indexed) row = { ...row, indexed: { status: r.indexed.status, method: r.indexed.method, checkedAt: r.indexed.checkedAt } };
          ops.push({ op: "put", table: "syndication", keyPath: "id", row });
        }
      }
      return ops;
    };

    let wrote = false;
    let base = snap;
    for (let attempt = 0; attempt < 4; attempt++) {
      const ops = opsFor(base.tables);
      if (!ops.length) break;
      let failed = null;
      let stale = false;
      for (let i = 0; i < ops.length; i += 400) {
        const res = await vault.patch(ops.slice(i, i + 400), base.mtimeMs);
        if (res.status === 412) {
          stale = true;
          break;
        }
        if (!res.ok) {
          failed = `HTTP ${res.status}${res.body?.code ? ` (${res.body.code})` : ""}${res.body?.message ? `: ${res.body.message}` : ""}`;
          break;
        }
        wrote = true;
        base = { ...base, mtimeMs: res.body.mtimeMs ?? base.mtimeMs };
      }
      if (failed) {
        log.warn(`[placement] the re-check's results were not saved: ${failed}`);
        break;
      }
      if (!stale) break;
      base = (await vault.read(NAMES)) ?? base; // someone saved in between: recompute from what is there now
    }

    const summary = {
      ranAt,
      due: due.length,
      checked: results.length - unreachable,
      unreachable,
      changed: results.filter((r) => r.changed).length,
      alerts: Object.values(state.placements).reduce((n, p) => n + p.alerts.length, 0),
      indexed: indexedRun,
      wrote,
    };
    state.lastRunAt = ranAt;
    state.lastRun = summary;
    await save().catch((e) => log.warn(`[placement] state not saved: ${e?.message || e}`));
    if (results.length) log.log(`[placement] re-checked ${summary.checked} of ${summary.due} due (${unreachable} unreachable, ${summary.changed} changed, ${summary.alerts} alerts)`);
    return summary;
  }

  /** Never two passes at once. */
  function run(opts) {
    running ??= runOnce(opts).finally(() => {
      running = null;
    });
    return running;
  }

  return {
    run,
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
      return { lastRunAt: state.lastRunAt ?? null, lastRun: state.lastRun ?? null, lastError: state.lastError ?? null, dueAfterDays: DUE_AFTER_MS / DAY, indexer: !!indexer, snapshots: !!files?.configured };
    },
    /** Hourly; each placement is due by its own last check, so a restart loses nothing. */
    start({ firstAfterMs = 5 * 60_000, everyMs = 60 * 60_000 } = {}) {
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
 * POST /api/placement/recheck[?id=]       run a pass now (every placement, or one); signed-in only
 * @returns {(req, res, url) => Promise<boolean>} true when handled
 */
export function createPlacementApi({ monitor, sendJson }) {
  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/placement/")) return false;
    if (p === "/api/placement/alerts" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, alerts: await monitor.alerts({ projectId: url.searchParams.get("project") || undefined }) }), true;
    }
    if (p === "/api/placement/status" && req.method === "GET") return sendJson(res, 200, { ok: true, ...(await monitor.status()) }), true;
    if (p === "/api/placement/recheck" && req.method === "POST") {
      const id = url.searchParams.get("id");
      try {
        return sendJson(res, 200, { ok: true, ...(await monitor.run({ force: !!id || url.searchParams.get("all") === "1", id })) }), true;
      } catch (e) {
        // Signed-in only, and the reason is what anyone running this needs to see.
        return sendJson(res, 502, { ok: false, code: "recheck-failed", message: String(e?.message || e), cause: e?.cause ? String(e.cause?.message || e.cause) : undefined }), true;
      }
    }
    return sendJson(res, 404, { ok: false, code: "not-found" }), true;
  };
}
