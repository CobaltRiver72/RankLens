// ---------------------------------------------------------------------------
// The lifetime Search Console store: every day of every property, kept once.
//
// WHY THIS EXISTS. The app used to keep GSC data as "snapshots": one full copy
// of a property's keywords and keyword×page rows per date range. The rolling
// "last 28 days" window moves every day, so every day added another full copy.
// By 2026-09-24 one browser held 362 snapshots and 1.45M rows (432 MB), most of
// it the same days repeated up to 28 times, and the whole-database sync could
// no longer upload it. And none of it went back further than Google's 16 months.
//
// THE MODEL. One row per property per DAY per dimension value. A date range is
// never stored; it is summed from its days when someone asks. Measured against
// the live API on 2026-09-24 for two properties, summing the [date, query] rows
// over 28 days reproduced the [query] rows for the same 28 days EXACTLY —
// clicks, impressions, and impression-weighted position for the top 20 —
// so nothing is lost by storing days instead of windows.
//
// "Update, not copy": a day is written by deleting that property's rows for
// that day and inserting what Google returned, in one transaction. Re-fetching
// the last few (still-changing) days therefore replaces them in place, and a
// day already stored as final is never fetched again. History accumulates past
// Google's 16-month horizon for as long as this file is kept.
//
// Position is stored as Google reports it for that day and averaged back up
// weighted by impressions — SUM(position × impressions) / SUM(impressions) —
// which is how GSC itself aggregates position across days.
//
// node:sqlite (built into Node 22.5+, unflagged from 22.13). Imported
// dynamically so an older runtime reports "unavailable" instead of stopping
// the app from booting — the vault and everything else must keep working.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";

const DAY_MS = 86_400_000;

/** "2026-09-20" → days since 1970-01-01 (UTC). Compact and sortable. */
export function toDay(iso) {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(t)) throw new Error(`bad date: ${iso}`);
  return Math.round(t / DAY_MS);
}

/** days since epoch → "2026-09-20" */
export function fromDay(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

// Dimension tables. `key` is the per-row identity inside a day; `dict` names
// the dictionary a column's text is stored in, so a query or URL string is
// kept once no matter how many days it appears on.
const TABLES = {
  total: { table: "d_total", cols: [] },
  query: { table: "d_query", cols: [{ name: "q", dict: "term" }] },
  page: { table: "d_page", cols: [{ name: "p", dict: "url" }] },
  queryPage: {
    table: "d_qp",
    cols: [
      { name: "q", dict: "term" },
      { name: "p", dict: "url" },
    ],
  },
  device: { table: "d_device", cols: [{ name: "device" }] },
  country: { table: "d_country", cols: [{ name: "country" }] },
};

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS site (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS term (id INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS url  (id INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS d_total   (site INTEGER NOT NULL, day INTEGER NOT NULL,
  clicks INTEGER NOT NULL, impr INTEGER NOT NULL, pos REAL NOT NULL,
  PRIMARY KEY (site, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS d_query   (site INTEGER NOT NULL, day INTEGER NOT NULL, q INTEGER NOT NULL,
  clicks INTEGER NOT NULL, impr INTEGER NOT NULL, pos REAL NOT NULL,
  PRIMARY KEY (site, day, q)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS d_page    (site INTEGER NOT NULL, day INTEGER NOT NULL, p INTEGER NOT NULL,
  clicks INTEGER NOT NULL, impr INTEGER NOT NULL, pos REAL NOT NULL,
  PRIMARY KEY (site, day, p)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS d_qp      (site INTEGER NOT NULL, day INTEGER NOT NULL, q INTEGER NOT NULL, p INTEGER NOT NULL,
  clicks INTEGER NOT NULL, impr INTEGER NOT NULL, pos REAL NOT NULL,
  PRIMARY KEY (site, day, q, p)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS d_device  (site INTEGER NOT NULL, day INTEGER NOT NULL, device TEXT NOT NULL,
  clicks INTEGER NOT NULL, impr INTEGER NOT NULL, pos REAL NOT NULL,
  PRIMARY KEY (site, day, device)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS d_country (site INTEGER NOT NULL, day INTEGER NOT NULL, country TEXT NOT NULL,
  clicks INTEGER NOT NULL, impr INTEGER NOT NULL, pos REAL NOT NULL,
  PRIMARY KEY (site, day, country)) WITHOUT ROWID;
-- One row per property per day that has been fetched. final = 1 once the day
-- is old enough that Google will not revise it, after which it is never
-- fetched again. A day with no row here has never been fetched.
CREATE TABLE IF NOT EXISTS fetched (site INTEGER NOT NULL, day INTEGER NOT NULL,
  at INTEGER NOT NULL, final INTEGER NOT NULL, PRIMARY KEY (site, day)) WITHOUT ROWID;
-- The properties the fetcher keeps current. Opt-in: a client is synced
-- because someone asked for it, not because it exists in the registry.
CREATE TABLE IF NOT EXISTS tracked (url TEXT PRIMARY KEY, since INTEGER NOT NULL) WITHOUT ROWID;
-- Properties whose history was deleted on purpose with a client (its permanent delete). Background sync never picks
-- that client's property up again on its own; a deliberate connect, sync or track by the user clears the mark.
CREATE TABLE IF NOT EXISTS deleted_site (url TEXT NOT NULL, client TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (url, client)) WITHOUT ROWID;
-- Google's URL Inspection answer for one page of a property (docs/LINKMAP-API-CONTRACT.md §13.7, server/urlInspection.mjs): every
-- inspection kept for good, so "when did Google drop this page" can be read later. verdict is Google's own (PASS, PARTIAL, FAIL,
-- NEUTRAL); error holds why an inspection failed (then the other fields are empty).
CREATE TABLE IF NOT EXISTS url_inspection (site TEXT NOT NULL, url TEXT NOT NULL, checked_at INTEGER NOT NULL,
  verdict TEXT, coverage_state TEXT, indexing_state TEXT, robots_state TEXT, page_fetch_state TEXT,
  last_crawled TEXT, google_canonical TEXT, user_canonical TEXT, error TEXT,
  PRIMARY KEY (site, url, checked_at)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS url_inspection_at ON url_inspection (site, checked_at);
`;

/**
 * Open (creating if needed) the store at `file`.
 *
 * `readOnly` opens an existing store for reading only — what the read worker
 * (gscReader.mjs) uses beside the writer. In WAL mode a reader never blocks
 * the writer and always sees whole committed writes. No schema, no
 * housekeeping: the writer owns both.
 * `housekeeping: false` opens the store for writing without the one-time
 * conversion and compaction — what the write worker (gscWriter.mjs) uses
 * beside the main connection, which owns those.
 * @param {string} file
 * @param {{ readOnly?: boolean, housekeeping?: boolean }} [opts]
 * @returns {Promise<{ok:true, store:GscStore} | {ok:false, reason:string}>}
 */
export async function openGscStore(file, opts = {}) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
  } catch (e) {
    return { ok: false, reason: `node:sqlite unavailable on Node ${process.version} (needs 22.13+): ${e?.message || e}` };
  }
  // Never throws. This runs before the server listens, and a throw here left
  // the process up but never listening — sign-in, the vault, the whole site
  // down — since main() is not awaited and a rejection is only logged. A store
  // that cannot open means "no store", which the app already handles.
  let db;
  try {
    if (opts.readOnly) {
      db = new DatabaseSync(file, { readOnly: true });
      return { ok: true, store: createStore(db, file, DatabaseSync) };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    db = new DatabaseSync(file);
    // Two connections write (this one and the write worker's): one that finds
    // the other mid-transaction waits for it rather than failing SQLITE_BUSY.
    db.exec("PRAGMA busy_timeout = 15000");
    // Before any table exists, this makes a new store incremental from the
    // start; on an existing one it is a no-op until the conversion below.
    db.exec("PRAGMA auto_vacuum = INCREMENTAL");
    db.exec(SCHEMA);
  } catch (e) {
    try {
      db?.close();
    } catch {
      // already unusable
    }
    return { ok: false, reason: `could not open ${file}: ${e?.message || e}` };
  }
  const store = createStore(db, file, DatabaseSync);
  if (opts.housekeeping === false) return { ok: true, store };
  // Housekeeping, never a reason to go without the store: VACUUM needs free
  // disk about the size of the file, and fails when it cannot have it.
  try {
    store.ensureIncremental();
    store.compactIfSparse();
  } catch (e) {
    console.warn(`[gsc] compaction skipped: ${e?.message || e}`);
  }
  return { ok: true, store };
}

function createStore(db, file, DatabaseSync) {
  const stmt = new Map();
  const prep = (sql) => {
    let s = stmt.get(sql);
    if (!s) stmt.set(sql, (s = db.prepare(sql)));
    return s;
  };

  // Dictionary ids. RETURNING hands back the id whether the row was inserted
  // or already there, so one statement per string covers both. The Map only
  // lives for one write, so a long-running process never accumulates every
  // query ever seen in memory.
  function dictId(dict, text, cache) {
    const k = `${dict}\u0000${text}`;
    let id = cache.get(k);
    if (id === undefined) {
      id = prep(`INSERT INTO ${dict}(text) VALUES (?) ON CONFLICT(text) DO UPDATE SET text = excluded.text RETURNING id`).get(text).id;
      cache.set(k, id);
    }
    return id;
  }

  function siteId(url, create = false) {
    const row = prep("SELECT id FROM site WHERE url = ?").get(url);
    if (row) return row.id;
    if (!create) return null;
    return prep("INSERT INTO site(url) VALUES (?) RETURNING id").get(url).id;
  }

  /**
   * Replace every stored row for `siteUrl` on days [fromDay, toDay] with
   * `rows`, and record those days as fetched. One transaction: a reader never
   * sees a day half-written, and a crash mid-write leaves the old day intact.
   *
   * @param {string} siteUrl
   * @param {number} fromDay
   * @param {number} toDay
   * @param {Record<keyof TABLES, Array<{day:number, keys:string[], clicks:number, impressions:number, position:number}>>} rows
   *   keys are the dimension values in TABLES[kind].cols order (none for total)
   * @param {(day:number)=>boolean} isFinal
   */
  function replaceDays(siteUrl, fromDay, toDay, rows, isFinal) {
    const site = siteId(siteUrl, true);
    const cache = new Map();
    const now = Date.now();
    db.exec("BEGIN");
    try {
      for (const [kind, spec] of Object.entries(TABLES)) {
        prep(`DELETE FROM ${spec.table} WHERE site = ? AND day BETWEEN ? AND ?`).run(site, fromDay, toDay);
        const list = rows[kind] ?? [];
        if (!list.length) continue;
        const colNames = spec.cols.map((c) => c.name);
        const ins = prep(
          `INSERT INTO ${spec.table} (site, day${colNames.map((c) => `, ${c}`).join("")}, clicks, impr, pos) ` +
            `VALUES (?, ?${colNames.map(() => ", ?").join("")}, ?, ?, ?) ` +
            // A duplicate key (Google repeating a row across pages while the
            // order shifts) keeps the first sighting rather than failing the
            // whole day. It used to SUM, which doubled the row.
            `ON CONFLICT DO NOTHING`,
        );
        for (const r of list) {
          const vals = spec.cols.map((c, i) => (c.dict ? dictId(c.dict, r.keys[i], cache) : r.keys[i]));
          ins.run(site, r.day, ...vals, r.clicks, r.impressions, r.position);
        }
      }
      const mark = prep(
        "INSERT INTO fetched(site, day, at, final) VALUES (?, ?, ?, ?) ON CONFLICT(site, day) DO UPDATE SET at = excluded.at, final = excluded.final",
      );
      for (let d = fromDay; d <= toDay; d++) mark.run(site, d, now, isFinal(d) ? 1 : 0);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Days in [fromDay, toDay] that still need fetching: never fetched, or not final. */
  function daysToFetch(siteUrl, fromDay, toDay) {
    const site = siteId(siteUrl);
    const done = new Set();
    if (site !== null) {
      for (const r of prep("SELECT day FROM fetched WHERE site = ? AND final = 1 AND day BETWEEN ? AND ?").all(site, fromDay, toDay)) {
        done.add(r.day);
      }
    }
    const out = [];
    for (let d = fromDay; d <= toDay; d++) if (!done.has(d)) out.push(d);
    return out;
  }

  /** What is stored for a property: first/last day with any data, and how many days are held. */
  function coverage(siteUrl) {
    const site = siteId(siteUrl);
    if (site === null) return { firstDay: null, lastDay: null, daysFetched: 0, daysWithData: 0, lastFetchAt: null, fetchedThrough: null };
    const f = prep("SELECT COUNT(*) n, MAX(at) at, MAX(day) hi FROM fetched WHERE site = ?").get(site);
    const d = prep("SELECT MIN(day) lo, MAX(day) hi, COUNT(*) n FROM d_total WHERE site = ? AND impr > 0").get(site);
    return {
      firstDay: d.lo === null ? null : fromDay(d.lo),
      lastDay: d.hi === null ? null : fromDay(d.hi),
      daysFetched: f.n,
      daysWithData: d.n,
      lastFetchAt: f.at ?? null,
      /** The last day fetched at all (with or without impressions): stored data ends here. */
      fetchedThrough: f.hi === null || f.hi === undefined ? null : fromDay(f.hi),
    };
  }

  // --- reads: a range is summed from its days, never stored ------------------

  const AGG = "SUM(x.clicks) AS clicks, SUM(x.impr) AS impressions, SUM(x.pos * x.impr) / NULLIF(SUM(x.impr), 0) AS position";

  function shape(r) {
    const clicks = r.clicks ?? 0;
    const impressions = r.impressions ?? 0;
    return { ...r, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: r.position ?? 0 };
  }

  function rangeArgs(siteUrl, start, end) {
    const site = siteId(siteUrl);
    return site === null ? null : [site, toDay(start), toDay(end)];
  }

  /** Site totals for a range, from the [date] rows (these include anonymized queries). */
  function summary(siteUrl, start, end) {
    const a = rangeArgs(siteUrl, start, end);
    if (!a) return shape({});
    return shape(prep(`SELECT ${AGG}, COUNT(*) AS days FROM d_total x WHERE x.site = ? AND x.day BETWEEN ? AND ?`).get(...a));
  }

  // Every read below runs on the event loop: while one is summing, the server
  // answers nothing else — sign-in and vault saves included. So a range is
  // grouped on the integer ids, sorted and cut to the page, and only THEN
  // joined to its text. Joining first carried every day-row's keyword or URL
  // string through the sort: for a large site on all of its history (4.3M
  // keyword × page day-rows, measured 2026-09-25) that was 4.6 s for the pairs
  // and 5.1 s for the keyword table, against 1.9 s and 1.6 s this way, the
  // rows and their order the same. A text search has to join first to filter
  // on the text, and keeps that form.

  /**
   * One dimension's rows for a range, summed across its days, with how many
   * there are in all. The total comes out of the same pass (a window over the
   * groups) — it was a second scan — except on a page past the end, which has
   * no row to carry it.
   */
  function ranked(spec, siteUrl, start, end, o) {
    const a = rangeArgs(siteUrl, start, end);
    if (!a) return { total: 0, rows: [] };
    const { table, col, dict, as } = spec;
    const order = o.order === "impressions" ? "impressions DESC, clicks DESC" : "clicks DESC, impressions DESC";
    const pageArgs = [o.limit ?? 1000, o.offset ?? 0];
    if (o.search) {
      const args = [...a, `%${o.search}%`];
      const total = prep(
        `SELECT COUNT(DISTINCT x.${col}) n FROM ${table} x JOIN ${dict} d ON d.id = x.${col} WHERE x.site = ? AND x.day BETWEEN ? AND ? AND d.text LIKE ?`,
      ).get(...args).n;
      const rows = prep(
        `SELECT d.text AS ${as}, ${AGG} FROM ${table} x JOIN ${dict} d ON d.id = x.${col} ` +
          `WHERE x.site = ? AND x.day BETWEEN ? AND ? AND d.text LIKE ? GROUP BY x.${col} ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
        .all(...args, ...pageArgs)
        .map(shape);
      return { total, rows };
    }
    const rows = prep(
      `SELECT d.text AS ${as}, g.clicks AS clicks, g.impressions AS impressions, g.position AS position, g.total AS total FROM ` +
        `(SELECT x.${col} AS id, ${AGG}, COUNT(*) OVER () AS total FROM ${table} x WHERE x.site = ? AND x.day BETWEEN ? AND ? ` +
        `GROUP BY x.${col} ORDER BY ${order} LIMIT ? OFFSET ?) g JOIN ${dict} d ON d.id = g.id ORDER BY ${order}`,
    ).all(...a, ...pageArgs);
    const total = rows.length
      ? rows[0].total
      : prep(`SELECT COUNT(DISTINCT x.${col}) n FROM ${table} x WHERE x.site = ? AND x.day BETWEEN ? AND ?`).get(...a).n;
    return { total, rows: rows.map(({ total: _, ...r }) => shape(r)) };
  }

  /**
   * Keywords for a range, summed across its days.
   * @param {{limit?:number, offset?:number, search?:string, order?:"clicks"|"impressions"}} o
   */
  function queries(siteUrl, start, end, o = {}) {
    return ranked({ table: "d_query", col: "q", dict: "term", as: "query" }, siteUrl, start, end, o);
  }

  /** Pages for a range, from the [page] rows (GSC's page totals, not a sum of query×page). */
  function pages(siteUrl, start, end, o = {}) {
    return ranked({ table: "d_page", col: "p", dict: "url", as: "page" }, siteUrl, start, end, o);
  }

  /**
   * Keyword × page pairs for a range. Filter to one exact query, or to pages
   * whose URL contains `page`; with neither, every pair (bounded by limit).
   */
  function queryPages(siteUrl, start, end, o = {}) {
    const a = rangeArgs(siteUrl, start, end);
    if (!a) return [];
    let where = "";
    const args = [...a];
    if (o.query !== undefined) {
      where += " AND t.text = ?";
      args.push(o.query);
    }
    if (o.page !== undefined) {
      where += " AND u.text LIKE ?";
      args.push(`%${o.page}%`);
    }
    if (o.pageExact !== undefined) {
      where += " AND u.text = ?";
      args.push(o.pageExact);
    }
    if (!where) {
      // Every pair of the range — what exclusions and the integrity check ask
      // for. Grouped on the ids first, as above.
      return prep(
        `SELECT t.text AS query, u.text AS page, g.clicks AS clicks, g.impressions AS impressions, g.position AS position FROM ` +
          `(SELECT x.q AS q, x.p AS p, ${AGG} FROM d_qp x WHERE x.site = ? AND x.day BETWEEN ? AND ? ` +
          `GROUP BY x.q, x.p ORDER BY clicks DESC, impressions DESC LIMIT ?) g ` +
          `JOIN term t ON t.id = g.q JOIN url u ON u.id = g.p ORDER BY clicks DESC, impressions DESC`,
      )
        .all(...args, o.limit ?? 50000)
        .map(shape);
    }
    return prep(
      `SELECT t.text AS query, u.text AS page, ${AGG} FROM d_qp x JOIN term t ON t.id = x.q JOIN url u ON u.id = x.p ` +
        `WHERE x.site = ? AND x.day BETWEEN ? AND ?${where} GROUP BY x.q, x.p ORDER BY clicks DESC, impressions DESC LIMIT ?`,
    )
      .all(...args, o.limit ?? 50000)
      .map(shape);
  }

  /** Day-by-day series for the whole site, one exact query, or one exact page. */
  function series(siteUrl, start, end, o = {}) {
    const a = rangeArgs(siteUrl, start, end);
    if (!a) return [];
    let sql;
    const args = [...a];
    if (o.query !== undefined) {
      sql = `SELECT x.day, ${AGG} FROM d_query x JOIN term t ON t.id = x.q WHERE x.site = ? AND x.day BETWEEN ? AND ? AND t.text = ? GROUP BY x.day ORDER BY x.day`;
      args.push(o.query);
    } else if (o.page !== undefined) {
      sql = `SELECT x.day, ${AGG} FROM d_page x JOIN url u ON u.id = x.p WHERE x.site = ? AND x.day BETWEEN ? AND ? AND u.text = ? GROUP BY x.day ORDER BY x.day`;
      args.push(o.page);
    } else {
      sql = `SELECT x.day, ${AGG} FROM d_total x WHERE x.site = ? AND x.day BETWEEN ? AND ? GROUP BY x.day ORDER BY x.day`;
    }
    return prep(sql)
      .all(...args)
      .map((r) => ({ date: fromDay(r.day), ...shape({ clicks: r.clicks, impressions: r.impressions, position: r.position }) }));
  }

  /**
   * Which URL ranked for one exact query on each day: every page that had
   * impressions for it that day, best (most impressions) first. A day where
   * the top page differs from the day before is a URL swap — the thing a
   * per-keyword position line hides.
   */
  function rankingUrls(siteUrl, start, end, query) {
    const a = rangeArgs(siteUrl, start, end);
    if (!a) return [];
    const rows = prep(
      `SELECT x.day, u.text AS page, x.clicks AS clicks, x.impr AS impressions, x.pos AS position ` +
        `FROM d_qp x JOIN term t ON t.id = x.q JOIN url u ON u.id = x.p ` +
        `WHERE x.site = ? AND x.day BETWEEN ? AND ? AND t.text = ? ORDER BY x.day, x.impr DESC, x.pos ASC`,
    ).all(...a, query);
    const out = [];
    for (const r of rows) {
      const date = fromDay(r.day);
      let d = out[out.length - 1];
      if (!d || d.date !== date) out.push((d = { date, pages: [] }));
      d.pages.push({ page: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position });
    }
    return out;
  }

  /**
   * Site totals for a range, for every stored property at once — the fleet
   * view's one query instead of one per client.
   * @returns {Record<string, {clicks:number, impressions:number, ctr:number, position:number, days:number}>}
   */
  function fleetSummary(start, end) {
    const rows = prep(
      `SELECT s.url AS url, ${AGG}, COUNT(*) AS days FROM d_total x JOIN site s ON s.id = x.site ` +
        `WHERE x.day BETWEEN ? AND ? GROUP BY x.site`,
    ).all(toDay(start), toDay(end));
    const out = {};
    for (const r of rows) out[r.url] = shape({ clicks: r.clicks, impressions: r.impressions, position: r.position, days: r.days });
    return out;
  }

  function breakdown(kind, siteUrl, start, end) {
    const a = rangeArgs(siteUrl, start, end);
    if (!a) return [];
    const col = kind === "device" ? "device" : "country";
    return prep(
      `SELECT x.${col} AS ${col}, ${AGG} FROM ${TABLES[kind].table} x WHERE x.site = ? AND x.day BETWEEN ? AND ? GROUP BY x.${col} ORDER BY clicks DESC, impressions DESC`,
    )
      .all(...a)
      .map(shape);
  }

  // --- which properties are kept current -----------------------------------

  function trackedSites() {
    return prep("SELECT url FROM tracked ORDER BY since").all().map((r) => r.url);
  }

  // --- URL Inspection (contract §13.7) ---------------------------------------

  /** Keep one inspection of a page (its answer, or why it failed). */
  function addInspection(siteUrl, r) {
    prep(
      `INSERT OR REPLACE INTO url_inspection (site, url, checked_at, verdict, coverage_state, indexing_state, robots_state, page_fetch_state, last_crawled, google_canonical, user_canonical, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(siteUrl, r.url, r.checkedAt, r.verdict ?? null, r.coverageState ?? null, r.indexingState ?? null, r.robotsState ?? null, r.pageFetchState ?? null, r.lastCrawled ?? null, r.googleCanonical ?? null, r.userCanonical ?? null, r.error ?? null);
  }

  /** The newest inspection of each page of a property. */
  function latestInspections(siteUrl) {
    return prep(
      `SELECT i.* FROM url_inspection i JOIN (SELECT url, MAX(checked_at) AS at FROM url_inspection WHERE site = ? GROUP BY url) m ON m.url = i.url AND m.at = i.checked_at WHERE i.site = ?`,
    )
      .all(siteUrl, siteUrl)
      .map((r) => ({ url: r.url, checkedAt: r.checked_at, verdict: r.verdict, coverageState: r.coverage_state, indexingState: r.indexing_state, robotsState: r.robots_state, pageFetchState: r.page_fetch_state, lastCrawled: r.last_crawled, googleCanonical: r.google_canonical, userCanonical: r.user_canonical, error: r.error }));
  }

  /** How many inspections of a property were made since `sinceMs` (Google allows 2,000 a day per property). */
  function inspectionsSince(siteUrl, sinceMs) {
    return prep("SELECT COUNT(*) AS n FROM url_inspection WHERE site = ? AND checked_at >= ?").get(siteUrl, sinceMs).n;
  }

  /** Every tracked property with when it started being tracked (ms). */
  function trackedRows() {
    return prep("SELECT url, since FROM tracked ORDER BY since").all();
  }

  function setTracked(siteUrl, on) {
    if (on) prep("INSERT INTO tracked(url, since) VALUES (?, ?) ON CONFLICT(url) DO NOTHING").run(siteUrl, Date.now());
    else prep("DELETE FROM tracked WHERE url = ?").run(siteUrl);
  }

  /** Mark a property as deleted on purpose with one client (on = true), or clear every mark on it. */
  function setDeleted(siteUrl, on, clientId = "") {
    if (on) prep("INSERT INTO deleted_site(url, client, at) VALUES (?, ?, ?) ON CONFLICT(url, client) DO UPDATE SET at = excluded.at").run(siteUrl, String(clientId), Date.now());
    else prep("DELETE FROM deleted_site WHERE url = ?").run(siteUrl);
  }

  /** The properties deleted on purpose, with the client each went with: background sync leaves that client's property alone. */
  function deletedSites() {
    return prep("SELECT url, client FROM deleted_site").all().map((r) => ({ url: r.url, client: r.client }));
  }

  /**
   * Remove every stored day for one property, and stop tracking it. The only
   * delete path in the store, and it takes a whole property: days are never
   * removed piecemeal, because a gap inside the history would read as a real
   * zero-traffic stretch. Returns how many days were held.
   */
  function deleteSite(siteUrl) {
    setTracked(siteUrl, false);
    const site = siteId(siteUrl);
    if (site === null) return 0;
    const days = prep("SELECT COUNT(*) n FROM fetched WHERE site = ?").get(site).n;
    db.exec("BEGIN");
    try {
      for (const spec of Object.values(TABLES)) prep(`DELETE FROM ${spec.table} WHERE site = ?`).run(site);
      prep("DELETE FROM fetched WHERE site = ?").run(site);
      prep("DELETE FROM site WHERE id = ?").run(site);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return days;
  }

  /**
   * deleteSite, a slice of days at a time with the event loop free between
   * slices. On Hostinger's disk a large property's delete in one statement
   * held the process for 12.7 s (the self-test, 2026-09-29).
   *
   * Each slice deletes its days' rows from every table AND their `fetched`
   * markers in one transaction, so the store never holds data for a day it
   * says was not fetched (or the reverse). Stopped part-way — a restart — the
   * property is simply shorter, untracked, and a second delete finishes it.
   * @returns {Promise<number>} days held before the delete
   */
  async function deleteSiteInSlices(siteUrl, { daysPerSlice = 2, pauseMs = 10, targetSliceMs = 50, trace = null } = {}) {
    setTracked(siteUrl, false);
    const site = siteId(siteUrl);
    if (site === null) return 0;
    const days = prep("SELECT COUNT(*) n FROM fetched WHERE site = ?").get(site).n;
    // The first and last day, one row each off the (site, day, …) key per
    // table. SQLite only takes that shortcut for a lone MIN or MAX: asked for
    // both at once, or through a UNION, it read every one of the property's
    // rows — 3.4 s on Hostinger for a large property, before any delete.
    let span = { a: null, b: null };
    for (const t of ["fetched", "d_total", "d_query", "d_qp"]) {
      const a = prep(`SELECT day FROM ${t} WHERE site = ? ORDER BY day ASC LIMIT 1`).get(site)?.day;
      const b = prep(`SELECT day FROM ${t} WHERE site = ? ORDER BY day DESC LIMIT 1`).get(site)?.day;
      if (a != null) span = { a: span.a == null ? a : Math.min(span.a, a), b: span.b == null ? b : Math.max(span.b, b) };
    }
    if (span?.a != null) {
      // The slice adapts to the disk: halved after a slow one, doubled after a quick one.
      let n = Math.max(1, Math.floor(daysPerSlice));
      for (let from = span.a; from <= span.b; ) {
        const to = Math.min(span.b, from + n - 1);
        const t0 = performance.now();
        db.exec("BEGIN");
        try {
          for (const spec of Object.values(TABLES)) prep(`DELETE FROM ${spec.table} WHERE site = ? AND day BETWEEN ? AND ?`).run(site, from, to);
          prep("DELETE FROM fetched WHERE site = ? AND day BETWEEN ? AND ?").run(site, from, to);
          db.exec("COMMIT");
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
        const took = performance.now() - t0;
        // Diagnostics only (the self-test): each slice's days, time and log size.
        if (trace) trace.push({ from, days: to - from + 1, ms: +took.toFixed(1), walMB: +((fs.statSync(`${file}-wal`, { throwIfNoEntry: false })?.size ?? 0) / 1e6).toFixed(1) });
        from = to + 1;
        if (took > targetSliceMs) n = Math.max(1, Math.floor(n / 2));
        else if (took < targetSliceMs / 4) n = Math.min(120, n * 2);
        await new Promise((r) => setTimeout(r, pauseMs));
      }
    }
    // Anything outside the day span (none in practice), then the property itself.
    deleteSite(siteUrl);
    return days;
  }

  /**
   * `auto_vacuum = INCREMENTAL`: freed pages can be handed back to the disk a
   * slice at a time (`PRAGMA incremental_vacuum(N)`) instead of rewriting the
   * whole file with VACUUM, which held the process for about a second per few
   * hundred MB (audit item 13). A store made before this is converted once,
   * with one VACUUM, at the first open; after that the file is never rewritten
   * whole again. The conversion needs free disk about the size of the file: if
   * it cannot run, the store keeps working and compaction falls back to VACUUM.
   * @returns {boolean} whether the store is (now) incremental
   */
  function ensureIncremental() {
    if (prep("PRAGMA auto_vacuum").get().auto_vacuum === 2) return true;
    db.exec("PRAGMA auto_vacuum = INCREMENTAL");
    db.exec("VACUUM");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const ok = prep("PRAGMA auto_vacuum").get().auto_vacuum === 2;
    if (ok) console.log(`[gsc] store converted to incremental vacuum (${Math.round(sizeBytes() / 1e6)} MB)`);
    return ok;
  }

  function freeState() {
    const pages = prep("PRAGMA page_count").get().page_count;
    const free = prep("PRAGMA freelist_count").get().freelist_count;
    const pageSize = prep("PRAGMA page_size").get().page_size;
    return { pages, free, pageSize, incremental: prep("PRAGMA auto_vacuum").get().auto_vacuum === 2 };
  }

  // When freeing space is worth doing. Incremental: whenever there is at least
  // `minBytes` free — releasing free pages costs only those pages, so a delete
  // of a fifth of the store gives its fifth back. The VACUUM fallback rewrites
  // the whole file, so it keeps the old bar: a quarter of the file free.
  const sparse = ({ pages, free, pageSize, incremental }, minBytes) =>
    incremental ? free > 0 && free * pageSize >= minBytes : pages * pageSize >= minBytes && free / pages >= 0.25;

  /**
   * Give freed space back to the disk — after a property is deleted, SQLite
   * keeps its pages for reuse and the file does not shrink on its own.
   * Incremental: whenever `minBytes` or more is free, and only the free pages
   * are released, the rest of the file is not rewritten. (Without incremental
   * mode: VACUUM, and only once a quarter of the file is free.) All at once — for a
   * caller that must see the result now (tests, boot); the server's delete
   * path uses compactInSlices, which never holds the process.
   * @returns {boolean} whether it compacted
   */
  function compactIfSparse({ minBytes = 8 * 1024 * 1024 } = {}) {
    const st = freeState();
    if (!sparse(st, minBytes)) return false;
    db.exec(st.incremental ? "PRAGMA incremental_vacuum" : "VACUUM");
    // In WAL mode the released pages sit in the log until a checkpoint; TRUNCATE
    // writes them back and empties the log, which is what actually frees the disk.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return true;
  }

  /**
   * The same, a slice of pages at a time with the event loop free in between,
   * so a large delete never stalls every other request (audit item 13).
   * @param {{ minBytes?: number, pagesPerSlice?: number, pauseMs?: number }} [o]
   * @returns {Promise<{compacted:boolean, pagesFreed:number}>}
   */
  async function compactInSlices({ minBytes = 8 * 1024 * 1024, pagesPerSlice = 64, pauseMs = 25, targetSliceMs = 40, trace = null } = {}) {
    const st = freeState();
    if (!sparse(st, minBytes)) return { compacted: false, pagesFreed: 0 };
    if (!st.incremental) return { compacted: compactIfSparse({ minBytes }), pagesFreed: st.free };
    let freed = 0;
    // The slice adapts to the disk: halved when one took longer than
    // targetSliceMs, grown when it was quick. A fixed 1,024 pages paused
    // Hostinger's slower disk for 0.4 s a slice.
    let n = Math.max(1, Math.floor(pagesPerSlice));
    let slices = 0;
    for (;;) {
      const before = prep("PRAGMA freelist_count").get().freelist_count;
      if (before === 0) break;
      const t0 = performance.now();
      db.exec(`PRAGMA incremental_vacuum(${n})`);
      const took = performance.now() - t0;
      if (trace) trace.push({ kind: "vacuum", pages: n, ms: +took.toFixed(1) });
      const after = prep("PRAGMA freelist_count").get().freelist_count;
      freed += before - after;
      if (after >= before) break; // nothing moved: done, or something holds it
      if (took > targetSliceMs) n = Math.max(16, Math.floor(n / 2));
      else if (took < targetSliceMs / 4) n = Math.min(4096, n * 2);
      // Write the log back a little at a time, so the final TRUNCATE has
      // almost nothing left to do (one big checkpoint at the end was 0.2 s).
      if (++slices % 8 === 0) {
        const c0 = performance.now();
        db.exec("PRAGMA wal_checkpoint(PASSIVE)");
        if (trace) trace.push({ kind: "checkpoint", ms: +(performance.now() - c0).toFixed(1) });
      }
      await new Promise((r) => setTimeout(r, pauseMs));
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return { compacted: true, pagesFreed: freed };
  }

  /** Every property with anything stored, tracked or not. */
  function storedSites() {
    return prep("SELECT url FROM site ORDER BY url").all().map((r) => r.url);
  }

  /**
   * A consistent copy of the whole store to `dest`, taken while it stays live.
   * This data outlives Google's own 16-month retention, so the copy on disk
   * is the only copy there is — backups are not optional here.
   */
  function backupTo(dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // Written under a temporary name and renamed only once it is complete and
    // opens as a real store. VACUUM INTO straight to `dest` meant a process
    // killed mid-copy left a partial file (plus its -journal) that opened as an
    // EMPTY database, and the daily job, finding today's name taken, kept it as
    // one of the seven good copies and never tried again.
    const tmp = `${dest}.partial`;
    for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
    try {
      db.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
      const check = new DatabaseSync(tmp, { readOnly: true });
      try {
        const ok = check.prepare("PRAGMA quick_check").get();
        const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get();
        if (Object.values(ok ?? {})[0] !== "ok" || !tables?.n) throw new Error("the copy did not verify");
      } finally {
        check.close();
      }
      for (const f of [dest, `${dest}-journal`]) fs.rmSync(f, { force: true });
      fs.renameSync(tmp, dest);
    } catch (e) {
      for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
      throw e;
    }
  }

  function sizeBytes() {
    let n = 0;
    for (const f of [file, `${file}-wal`]) n += fs.statSync(f, { throwIfNoEntry: false })?.size ?? 0;
    return n;
  }

  return {
    replaceDays,
    daysToFetch,
    coverage,
    summary,
    queries,
    pages,
    queryPages,
    series,
    rankingUrls,
    fleetSummary,
    trackedSites,
    trackedRows,
    addInspection,
    latestInspections,
    inspectionsSince,
    setTracked,
    setDeleted,
    deletedSites,
    deleteSite,
    deleteSiteInSlices,
    storedSites,
    compactIfSparse,
    compactInSlices,
    ensureIncremental,
    freeState,
    devices: (s, a, b) => breakdown("device", s, a, b),
    countries: (s, a, b) => breakdown("country", s, a, b),
    backupTo,
    sizeBytes,
    close: () => db.close(),
    file,
  };
}

/** @typedef {ReturnType<typeof createStore>} GscStore */
export const GSC_TABLE_KINDS = Object.keys(TABLES);
