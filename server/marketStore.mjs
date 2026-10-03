// ---------------------------------------------------------------------------
// The market store: every Google results check (SERP check) ever made for a
// client's keywords, by hand or on a schedule, with who ranked where.
// docs/COMPETITOR-PLAN.md, Phase 1.
//
// Why here and not the vault: the vault is one JSON file every browser syncs
// whole. A daily check of 20 keywords for 40 clients is ~290,000 checks a
// year; kept there it would pass a gigabyte. Here it is a few small rows per
// result, indexed by client + keyword and by domain, so "who held the top 4
// for this keyword on any date" and "this competitor's positions over time"
// are each one query.
//
// What is kept per check: every organic result (position, domain, URL, title
// on page one) and the local pack (position, title, domain). Nothing else.
// A check is keyed by its id: storing the same check twice is a no-op.
//
// Small enough to run on the main thread (a check is ~30 rows); writes are one
// transaction per check.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS serp_check (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  keyword TEXT NOT NULL,          -- lower case, single spaces (rosterKey)
  location TEXT NOT NULL,         -- DataForSEO location name
  location_code INTEGER,
  scope TEXT,
  device TEXT NOT NULL,
  depth INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  source TEXT NOT NULL,           -- "schedule" | "manual" | "claude"
  error TEXT,
  item_types TEXT
);
CREATE INDEX IF NOT EXISTS serp_check_kw ON serp_check (project, keyword, checked_at);
CREATE TABLE IF NOT EXISTS serp_item (
  check_id TEXT NOT NULL,
  type TEXT NOT NULL,             -- "organic" | "local_pack"
  pos INTEGER NOT NULL,
  domain TEXT,
  url TEXT,
  title TEXT
);
CREATE INDEX IF NOT EXISTS serp_item_check ON serp_item (check_id, type, pos);
CREATE INDEX IF NOT EXISTS serp_item_domain ON serp_item (domain, check_id);
`;

const kwKey = (k) => String(k ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const host = (raw) =>
  String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:].*$/, "") || null;

/**
 * @param {string} file
 * @returns {Promise<{ ok: true, store: ReturnType<typeof createMarketStore> } | { ok: false, reason: string }>}
 */
export async function openMarketStore(file) {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    return { ok: true, store: createMarketStore(db, file) };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function createMarketStore(db, file) {
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };

  /**
   * Store one check (a serpCheck row's shape). Returns true when it was new.
   * @param {{ id: string, projectId: string, keyword: string, locationName: string, locationCode?: number, locationScope?: string, device?: string, depth?: number, checkedAt: number, items?: object[], itemTypes?: string[], error?: string, createdBy?: string }} c
   * @param {"schedule"|"manual"|"claude"} [source]
   */
  function addCheck(c, source) {
    if (!c?.id || !c.projectId || !c.keyword || !c.checkedAt) return false;
    if (prep("SELECT 1 FROM serp_check WHERE id = ?").get(String(c.id))) return false;
    const src = source ?? (c.createdBy === "claude" ? "claude" : "manual");
    db.exec("BEGIN");
    try {
      prep(
        "INSERT INTO serp_check (id, project, keyword, location, location_code, scope, device, depth, checked_at, source, error, item_types) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        String(c.id),
        String(c.projectId),
        kwKey(c.keyword),
        String(c.locationName ?? ""),
        c.locationCode ?? null,
        c.locationScope ?? null,
        c.device === "mobile" ? "mobile" : "desktop",
        Number(c.depth) || 10,
        Math.floor(c.checkedAt),
        src,
        c.error ? String(c.error).slice(0, 500) : null,
        Array.isArray(c.itemTypes) ? c.itemTypes.join(",") : null,
      );
      const ins = prep("INSERT INTO serp_item (check_id, type, pos, domain, url, title) VALUES (?, ?, ?, ?, ?, ?)");
      let pack = 0;
      for (const it of c.items ?? []) {
        if (it?.type === "organic" && it.rankGroup != null) {
          ins.run(String(c.id), "organic", Math.floor(it.rankGroup), host(it.domain || it.url), it.url ? String(it.url).slice(0, 2000) : null, it.title ? String(it.title).slice(0, 300) : null);
        } else if (it?.type === "local_pack") {
          pack++;
          ins.run(String(c.id), "local_pack", pack, host(it.domain || it.url), it.url ? String(it.url).slice(0, 2000) : null, it.title ? String(it.title).slice(0, 300) : null);
        }
      }
      db.exec("COMMIT");
      return true;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  const has = (id) => !!prep("SELECT 1 FROM serp_check WHERE id = ?").get(String(id));

  const itemsOf = (checkId, limit = 100) =>
    prep("SELECT type, pos, domain, url, title FROM serp_item WHERE check_id = ? ORDER BY type, pos LIMIT ?")
      .all(String(checkId), limit)
      .map((r) => ({ type: r.type, rankGroup: r.pos, ...(r.domain ? { domain: r.domain } : {}), ...(r.url ? { url: r.url } : {}), ...(r.title ? { title: r.title } : {}) }));

  const rowOut = (r, withItems) => ({
    id: r.id,
    keyword: r.keyword,
    location: r.location,
    device: r.device,
    depth: r.depth,
    checkedAt: r.checked_at,
    source: r.source,
    ...(r.error ? { error: r.error } : {}),
    ...(withItems ? { items: itemsOf(r.id, withItems) } : {}),
  });

  /** The latest good check per keyword + location + device for a client, with its items, and the one before it (for "moved"). */
  function latest(project, { items = 30 } = {}) {
    const rows = prep(
      `SELECT * FROM serp_check c WHERE project = ? AND error IS NULL AND checked_at = (
         SELECT MAX(checked_at) FROM serp_check x WHERE x.project = c.project AND x.keyword = c.keyword AND x.location = c.location AND x.device = c.device AND x.error IS NULL)
       ORDER BY keyword`,
    ).all(String(project));
    return rows.map((r) => {
      const prev = prep("SELECT * FROM serp_check WHERE project = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL AND checked_at < ? ORDER BY checked_at DESC LIMIT 1").get(
        r.project,
        r.keyword,
        r.location,
        r.device,
        r.checked_at,
      );
      return { ...rowOut(r, items), previous: prev ? rowOut(prev, items) : null };
    });
  }

  /** Every check of one keyword between two times (ms), oldest first. */
  function history(project, keyword, { from = 0, to = Date.now(), location = null, device = null, items = 20, limit = 400 } = {}) {
    const rows = prep(
      `SELECT * FROM serp_check WHERE project = ? AND keyword = ? AND checked_at BETWEEN ? AND ?
         AND (? IS NULL OR location = ?) AND (? IS NULL OR device = ?) ORDER BY checked_at LIMIT ?`,
    ).all(String(project), kwKey(keyword), from, to, location, location, device, device, limit);
    return rows.map((r) => rowOut(r, items));
  }

  /** Each named domain's best organic position in every check of a keyword (null = not in the results read). */
  function positions(project, keyword, domains, { from = 0, to = Date.now(), location = null, device = null } = {}) {
    const checks = prep(
      `SELECT id, checked_at, depth, location, device FROM serp_check WHERE project = ? AND keyword = ? AND error IS NULL AND checked_at BETWEEN ? AND ?
         AND (? IS NULL OR location = ?) AND (? IS NULL OR device = ?) ORDER BY checked_at`,
    ).all(String(project), kwKey(keyword), from, to, location, location, device, device);
    const want = [...new Set(domains.map((d) => host(d)).filter(Boolean))];
    const q = prep("SELECT domain, MIN(pos) AS pos FROM serp_item WHERE check_id = ? AND type = 'organic' GROUP BY domain");
    return checks.map((c) => {
      const byDomain = new Map(q.all(c.id).map((r) => [r.domain, r.pos]));
      const at = {};
      for (const d of want) {
        let best = byDomain.get(d) ?? null;
        for (const [k, v] of byDomain) if (k && k.endsWith(`.${d}`) && (best === null || v < best)) best = v;
        at[d] = best;
      }
      return { checkedAt: c.checked_at, depth: c.depth, location: c.location, device: c.device, positions: at };
    });
  }

  /** When each keyword (at a location + device) was last checked, for the scheduler. Key: `${keyword}|${location}|${device}`. */
  function lastChecked(project) {
    const out = new Map();
    for (const r of prep("SELECT keyword, location, device, MAX(checked_at) AS at, MAX(depth) AS depth FROM serp_check WHERE project = ? AND error IS NULL GROUP BY keyword, location, device").all(String(project))) {
      out.set(`${r.keyword}|${String(r.location).toLowerCase()}|${r.device}`, { at: r.at, depth: r.depth });
    }
    return out;
  }

  function stats() {
    const c = prep("SELECT COUNT(*) AS n, MIN(checked_at) AS first, MAX(checked_at) AS last FROM serp_check").get();
    return { checks: c.n, first: c.first ?? null, last: c.last ?? null, bytes: (() => { try { return fs.statSync(file).size; } catch { return null; } })() };
  }

  return { file, addCheck, has, latest, history, positions, lastChecked, stats, close: () => db.close() };
}
