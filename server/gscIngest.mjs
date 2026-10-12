// ---------------------------------------------------------------------------
// Keeps the lifetime GSC store current, from the server, with no browser open.
//
// Each run walks every TRACKED property (syncing is opt-in per client; see the
// `tracked` table) and fetches only the days that need it:
//   - days never fetched (on the first run, all 16 months Google still has);
//   - the last few days, which Google keeps revising — re-fetched every run
//     and REPLACED in place, never added alongside;
// and nothing else. A day up to lastFinalDay() is marked final once
// stored and is never fetched again, so after the first backfill a run costs
// a handful of small requests per property.
//
// Runs on a timer inside the one server process (Hostinger gives no cron), a
// few minutes after boot and then every six hours. It is resumable by
// construction: progress is the `fetched` table, so a restart mid-backfill
// picks up at the first day not yet stored.
//
// `query` is injected so this can be driven by the companion's stored Google
// refresh token in production and by a recorded or proxied source in tests.
// ---------------------------------------------------------------------------

import { toDay, fromDay } from "./gscStore.mjs";

// One request per dimension set per chunk. `date` always leads so each row
// can be filed under its own day.
const DIMENSIONS = {
  total: ["date"],
  query: ["date", "query"],
  page: ["date", "page"],
  queryPage: ["date", "query", "page"],
  device: ["date", "device"],
  country: ["date", "country"],
};

const ROW_LIMIT = 25000; // the API's page size ceiling

/**
 * Google revises roughly the last three days of ITS calendar, which is Pacific time. The same lag the app reads as settled
 * (src/lib/gsc/coverage.ts SETTLED_LAG_DAYS): the store used to count four UTC days, so for most of each day the app showed a
 * "settled" day the store was still revising.
 */
export const SETTLED_LAG_DAYS = 3;

/**
 * A bound in UTC days that is never later than lastFinalDay() (Pacific today is UTC today or the day before). What the
 * "is the history complete" checks count up to, with their own day of grace for the run that marks a day final.
 */
export const FINAL_AFTER_DAYS = 4;

/** Days since epoch for "today" in UTC. */
function todayDay(now = Date.now()) {
  return Math.floor(now / 86_400_000);
}

/** Days since epoch for today as Search Console counts it: the Pacific calendar day (the app's gscToday). */
function pacificDay(now = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now));
  const part = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return toDay(`${part("year")}-${part("month")}-${part("day")}`);
}

/** The last day Google no longer revises, as days since epoch: stored as final, never fetched again. */
export function lastFinalDay(now = Date.now()) {
  return pacificDay(now) - SETTLED_LAG_DAYS;
}

/** The oldest day Google still serves: 16 calendar months back. */
export function earliestAvailableDay(now = Date.now()) {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - 16);
  return toDay(d.toISOString().slice(0, 10)) + 1;
}

/** Split sorted days into contiguous runs of at most `max`, newest run first. */
export function chunkDays(days, max) {
  const runs = [];
  let cur = null;
  for (const d of days) {
    if (cur && d === cur.to + 1 && d - cur.from + 1 <= max) cur.to = d;
    else runs.push((cur = { from: d, to: d }));
  }
  return runs.reverse();
}

/**
 * @param {{
 *   store: import("./gscStore.mjs").GscStore,
 *   query: (siteUrl:string, body:object) => Promise<Array<{keys:string[], clicks:number, impressions:number, position:number}>>,
 *   listSites: () => Promise<string[]>,
 *   log?: Pick<Console, "log"|"warn">,
 *   chunk?: number,
 *   pauseMs?: number,
 *   now?: () => number,
 *   stillWanted?: (siteUrl:string) => boolean,
 * }} opts
 */
/**
 * Google's answer to too much at once — 429, a 5xx, or a quota message. Worth
 * waiting for; a 403 (no permission) is not.
 */
export function isRetryable(e) {
  const status = Number(e?.status);
  if (status === 429 || status >= 500) return true;
  if (status === 400 || status === 401 || status === 403 || status === 404) return false;
  return /quota|rate limit|too many requests|backend error|try again/i.test(String(e?.message || e));
}

/**
 * HARD RULE: nothing is fetched while Google Search Console is not connected
 * (Imports → Connect Google Search Console). `canSync` says whether it is; a
 * run or a refresh that finds it is not does nothing at all — no request to
 * Google, no write — and says why in status().
 */
export function createGscIngest({ store, query, listSites, log = console, chunk = 10, pauseMs = 150, now = Date.now, stillWanted = () => true, write = null, retryDelaysMs = [30_000, 60_000, 120_000], canSync = async () => ({ ok: true }) }) {
  let blocked = null; // why the last run did nothing, or null
  async function allowed() {
    let r;
    try {
      r = await canSync();
    } catch (e) {
      r = { ok: false, reason: String(e?.message || e) };
    }
    if (r.ok) {
      blocked = null;
      return true;
    }
    if (blocked !== r.reason) log.warn(`[gsc] not syncing: ${r.reason}`);
    blocked = r.reason ?? "not allowed";
    return false;
  }
  // Where a fetched run's days are written: the write worker (gscWriter.mjs)
  // when the server has one, so a throttled disk never holds the event loop;
  // else the store directly, as before. finalUpTo is the last day Google will
  // no longer revise.
  const writeDays = write ?? (async (site, from, to, rows, finalUpTo) => store.replaceDays(site, from, to, rows, (d) => d <= finalUpTo));
  const perSite = new Map(); // siteUrl -> {lastRunAt, lastError, daysWritten, running}
  let running = null; // Promise while a run is in flight
  const priority = []; // sites asked for explicitly, served before the full sweep continues

  const pause = () => new Promise((r) => setTimeout(r, pauseMs));

  /**
   * One request, waited out and retried when Google says "too much": a
   * backfill of every client is thousands of requests, and one quota blip
   * must not stop a property for six hours.
   */
  async function queryWithRetry(siteUrl, body) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await query(siteUrl, body);
      } catch (e) {
        if (attempt >= retryDelaysMs.length || !isRetryable(e)) throw e;
        log.warn(`[gsc] ${siteUrl}: ${e?.message || e}; waiting ${Math.round(retryDelaysMs[attempt] / 1000)} s, then retrying`);
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
      }
    }
  }

  async function fetchAll(siteUrl, dims, fromDay, toDayN) {
    const out = [];
    // dataState "all" includes the day in progress, whose numbers move while the pages are being read, so Google's
    // clicks-descending order can shift between one page and the next: a row at a page boundary can come back twice (and
    // its neighbour not at all). The store ADDS a repeated key, so the repeat doubled the row — and when the day turned
    // final in the same request, the doubled figure was frozen and never fetched again. The first sighting wins (the
    // browser's own pull, src/lib/gsc/api.ts queryAll, has always done this).
    const seen = new Set();
    for (let startRow = 0; ; startRow += ROW_LIMIT) {
      const rows = await queryWithRetry(siteUrl, {
        startDate: fromDay,
        endDate: toDayN,
        dimensions: dims,
        rowLimit: ROW_LIMIT,
        startRow,
      });
      for (const r of rows) {
        const key = (r.keys ?? []).join("\u0000");
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(r);
      }
      if (rows.length < ROW_LIMIT) return out;
      await pause();
    }
  }

  /** Fetch days [from, to] for every dimension set, then write them in one transaction. */
  async function fetchRun(siteUrl, from, to) {
    const rows = {};
    for (const [kind, dims] of Object.entries(DIMENSIONS)) {
      const raw = await fetchAll(siteUrl, dims, fromDay(from), fromDay(to));
      rows[kind] = raw.map((r) => ({
        day: toDay(r.keys[0]),
        keys: r.keys.slice(1),
        clicks: r.clicks,
        impressions: r.impressions,
        position: r.position,
      }));
      await pause();
    }
    if (!stillWanted(siteUrl)) return 0;
    await writeDays(siteUrl, from, to, rows, lastFinalDay(now()));
    return to - from + 1;
  }

  async function syncSite(siteUrl) {
    const rec = perSite.get(siteUrl) ?? {};
    perSite.set(siteUrl, { ...rec, running: true, lastError: null });
    let written = 0;
    try {
      // Up to TODAY: dataState "all" serves the day in progress, and the app's
      // date presets end today. Today is never final, so it is re-fetched (and
      // replaced) every run until it is.
      const today = todayDay(now());
      const days = store.daysToFetch(siteUrl, earliestAvailableDay(now()), today);
      // A day that turns final in this run is never fetched in the same request as the days still in progress: their numbers
      // move while the pages are read, so Google's order shifts and a row can be skipped — and a final day is never fetched
      // again. Settled days are fetched apart (newest-first still: the days in progress, then the settled ones).
      const finalUpTo = lastFinalDay(now());
      const runs = [...chunkDays(days.filter((d) => d > finalUpTo), chunk), ...chunkDays(days.filter((d) => d <= finalUpTo), chunk)];
      for (const run of runs) {
        // Untracked or deleted mid-backfill: stop before writing its days back.
        if (!stillWanted(siteUrl)) break;
        written += await fetchRun(siteUrl, run.from, run.to);
      }
      perSite.set(siteUrl, { lastRunAt: now(), lastError: null, daysWritten: written, running: false });
    } catch (e) {
      // Stop this property for this run and move on: a quota error or a
      // revoked permission on one site must not starve the others. Whatever
      // was written before the error is kept; the next run resumes after it.
      const msg = String(e?.message || e);
      log.warn(`[gsc] ${siteUrl}: ${msg} (after ${written} day(s) written this run)`);
      perSite.set(siteUrl, { lastRunAt: now(), lastError: msg, daysWritten: written, running: false });
    }
    return written;
  }

  // A full sweep asked for while a one-client refresh (a Sync click) was running used to be dropped: the timer only fires every six
  // hours, so every other client then waited twelve. It runs as soon as the refresh is done.
  let sweeping = false;
  let sweepWanted = false;

  async function runAll() {
    if (running) {
      if (!sweeping) sweepWanted = true;
      return running;
    }
    sweeping = true;
    running = (async () => {
      if (!(await allowed())) return;
      const started = now();
      let sites = [];
      try {
        sites = [...new Set((await listSites()).filter(Boolean))];
      } catch (e) {
        log.warn(`[gsc] could not list properties: ${e?.message || e}`);
        return;
      }
      let total = 0;
      const queue = [...sites];
      while (priority.length || queue.length) {
        const site = priority.shift() ?? queue.shift();
        const i = queue.indexOf(site);
        if (i >= 0) queue.splice(i, 1);
        total += await syncSite(site);
      }
      log.log(`[gsc] run finished: ${sites.length} properties, ${total} day(s) written, ${Math.round((now() - started) / 1000)}s`);
    })().finally(() => {
      running = null;
      sweeping = false;
    });
    return running;
  }

  /** Put one property at the front. Starts a run if none is going. */
  function refresh(siteUrl) {
    if (!priority.includes(siteUrl)) priority.push(siteUrl);
    if (running) return running;
    running = (async () => {
      if (!(await allowed())) {
        priority.length = 0;
        return;
      }
      while (priority.length) await syncSite(priority.shift());
    })().finally(() => {
      running = null;
      if (sweepWanted) {
        sweepWanted = false;
        void runAll();
      }
    });
    return running;
  }

  function start({ firstAfterMs = 2 * 60_000, everyMs = 6 * 60 * 60_000 } = {}) {
    setTimeout(() => void runAll(), firstAfterMs).unref?.();
    setInterval(() => void runAll(), everyMs).unref?.();
  }

  function status() {
    return {
      running: !!running,
      blocked,
      sites: Object.fromEntries(perSite),
    };
  }

  return { runAll, refresh, syncSite, start, status };
}
