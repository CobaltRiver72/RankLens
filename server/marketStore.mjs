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

import crypto from "node:crypto";
import { THIN_ANSWER_MIN, thinReason } from "../src/lib/grid/metrics.ts";
import { STRAY_CHECKS } from "../src/lib/serp/strayChecks.ts";
import { OWN_GRID_SOURCES, isImportedSource } from "../src/lib/grid/import.ts";
import { NO_BUSINESSES_REASON, NO_RESULTS_SHARE, NO_RESULTS_STATUS, noResultsReason } from "../src/lib/grid/noResults.ts";
import fs from "node:fs";
import path from "node:path";
import { wrappedDomain } from "../src/lib/serp/goto.ts";
import { WORKSPACE_SCHEMA } from "./lmWorkspaceStore.mjs";
import { mergeCompetitor, summaryOf } from "./competitorLinks.mjs";
import { whoseWords, wrongSite } from "../src/lib/backlinks/whose.ts";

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
-- The SERP change log (handoff item D): one row per change a good check shows against the good check before it
-- (src/lib/serp/changes.ts). The id is stable (check + kind + who), so reading a pair twice stores nothing twice.
CREATE TABLE IF NOT EXISTS serp_event (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  keyword TEXT NOT NULL,
  location TEXT,
  device TEXT,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  check_id TEXT,
  at INTEGER NOT NULL,
  day TEXT NOT NULL,
  who TEXT,
  summary TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS serp_event_project ON serp_event (project, at);
-- What a person did with a change (or with a day of changes, id "day|<project>|<yyyy-mm-dd>"): a note, reviewed or not,
-- what was done about it. Never deleted with the events; events can be re-read, notes stay.
CREATE TABLE IF NOT EXISTS serp_event_note (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  note TEXT,
  reviewed_at INTEGER,
  action TEXT,
  annotation_id TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);
CREATE INDEX IF NOT EXISTS serp_event_note_project ON serp_event_note (project);
-- Google Business Profile tracking (phase L1, paid, per client switch). Snapshots are one row per business per day;
-- reviews and posts are kept once each (their ids), so reading the newest again adds only what is new.
CREATE TABLE IF NOT EXISTS gbp_profile (
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (client, cid, day)
);
CREATE TABLE IF NOT EXISTS gbp_review (
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  review_id TEXT NOT NULL,
  rating REAL,
  text TEXT,
  at INTEGER,
  reviewer TEXT,
  owner_answer TEXT,
  owner_at INTEGER,
  highlights TEXT,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (client, cid, review_id)
);
CREATE INDEX IF NOT EXISTS gbp_review_at ON gbp_review (client, cid, at);
CREATE TABLE IF NOT EXISTS gbp_post (
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  post_id TEXT NOT NULL,
  at INTEGER,
  text TEXT,
  url TEXT,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (client, cid, post_id)
);
-- When each read last SUCCEEDED (kind: profile | reviews | posts), and when one last failed (a failed read waits a day).
CREATE TABLE IF NOT EXISTS gbp_run (
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  kind TEXT NOT NULL,
  ok_at INTEGER,
  fail_at INTEGER,
  fail_reason TEXT,
  PRIMARY KEY (client, cid, kind)
);
-- The local map grid (phase L2, paid per scan): one scan = one keyword over a square of points around the shop, each point one
-- Google Maps check from that exact spot. rank is the CLIENT's rank at the point (null = not found in the results read);
-- top is the business keys (cid) in rank order, so any competitor's rank at every point can be read back; grid_biz names them.
CREATE TABLE IF NOT EXISTS grid_scan (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  center_lat REAL NOT NULL,
  center_lng REAL NOT NULL,
  size INTEGER NOT NULL,
  spacing REAL NOT NULL,
  zoom INTEGER NOT NULL,
  device TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  cost REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL,           -- running | done | partial | failed | no_results (Google Maps listed no businesses at nearly every point)
  source TEXT NOT NULL DEFAULT 'manual',   -- manual | schedule | claude | brightlocal (an imported scan: never paid, never RankLens's own)
  error TEXT
);
CREATE INDEX IF NOT EXISTS grid_scan_kw ON grid_scan (client, keyword, started_at);
CREATE TABLE IF NOT EXISTS grid_point (
  scan_id TEXT NOT NULL,
  row INTEGER NOT NULL,
  col INTEGER NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rank INTEGER,
  top TEXT,
  suspect TEXT,
  PRIMARY KEY (scan_id, row, col)
);
-- The DataForSEO task of each point, written down the moment the batch is posted: after a restart the open tasks are polled again (a paid answer stays
-- retrievable for free for 30 days), nothing is bought twice.
CREATE TABLE IF NOT EXISTS grid_task (
  scan_id TEXT NOT NULL,
  row INTEGER NOT NULL,
  col INTEGER NOT NULL,
  task_id TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | done
  PRIMARY KEY (scan_id, row, col)
);
-- The same for scheduled map and Local Finder checks: one row per posted task until its answer is stored.
CREATE TABLE IF NOT EXISTS list_task (
  task_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                       -- maps | finder
  project TEXT NOT NULL,
  request TEXT NOT NULL,                    -- JSON: what was asked and what the stored check needs (keyword, place, device, depth, where from)
  posted_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'    -- pending | done
);
CREATE TABLE IF NOT EXISTS grid_biz (
  scan_id TEXT NOT NULL,
  key TEXT NOT NULL,
  title TEXT,
  domain TEXT,
  PRIMARY KEY (scan_id, key)
);
-- Every shop in the area (phase L3, paid, per client switch): the businesses a monthly Business Listings search found around
-- the shop. first_seen is when RankLens first stored it (a shop absent from the FIRST pull and present later is new).
CREATE TABLE IF NOT EXISTS market_business (
  client TEXT NOT NULL,
  cid TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT,
  categories TEXT,
  rating REAL,
  reviews INTEGER,
  claimed INTEGER,
  domain TEXT,
  phone TEXT,
  address TEXT,
  lat REAL,
  lng REAL,
  listed_since TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (client, cid)
);
CREATE TABLE IF NOT EXISTS area_pull (
  client TEXT NOT NULL,
  at INTEGER NOT NULL,
  found INTEGER NOT NULL,
  total INTEGER,
  cost REAL NOT NULL DEFAULT 0,
  radius_km REAL,
  categories TEXT,
  PRIMARY KEY (client, at)
);
-- Search volume per city (phase D, paid, per client switch). A task is posted and collected 1-3 hours later (collecting is free).
CREATE TABLE IF NOT EXISTS kw_task (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  place TEXT NOT NULL,
  level TEXT NOT NULL,
  location_code INTEGER NOT NULL,
  location_name TEXT NOT NULL,
  keywords TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  status TEXT NOT NULL,           -- pending | done | failed
  cost REAL NOT NULL DEFAULT 0,
  collected_at INTEGER,
  error TEXT
);
CREATE INDEX IF NOT EXISTS kw_task_client ON kw_task (client, status, posted_at);
-- kw_volume2 replaces kw_volume: the key includes the PLACE the keyword is checked in, so "ppf" in Naples and in Fort Myers keep their own numbers.
CREATE TABLE IF NOT EXISTS kw_volume2 (
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  place TEXT NOT NULL,
  location_name TEXT NOT NULL,
  level TEXT NOT NULL,
  volume INTEGER,
  cpc REAL,
  competition TEXT,
  monthly TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (client, keyword, place)
);
CREATE TABLE IF NOT EXISTS kw_volume (
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  location_name TEXT NOT NULL,
  level TEXT NOT NULL,
  volume INTEGER,
  cpc REAL,
  competition TEXT,
  monthly TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (client, keyword)
);
-- Keyword difficulty (server/keywordDifficulty.mjs): the newest number per client and keyword, with its source and the day it was read.
CREATE TABLE IF NOT EXISTS kw_difficulty (
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  source TEXT NOT NULL,
  difficulty INTEGER,
  location TEXT NOT NULL DEFAULT '',
  read_at INTEGER NOT NULL,
  PRIMARY KEY (client, keyword)
);
-- Screenshots of a Google results page (phase R, $0.004 each): the image itself is in the file store (R2, by sha256);
-- this row says whose search it shows. One per check.
CREATE TABLE IF NOT EXISTS serp_shot (
  check_id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  location TEXT,
  device TEXT,
  checked_at INTEGER NOT NULL,    -- when the SERP was fetched
  shot_at INTEGER NOT NULL,       -- when the picture was taken (and copied)
  sha256 TEXT NOT NULL,
  bytes INTEGER,
  content_type TEXT,
  source TEXT NOT NULL,           -- "set" (the monthly report set) | "manual" | "claude"
  cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS serp_shot_client ON serp_shot (client, shot_at);
-- Competitors' backlinks (Phase 2): one import = one export file (Ahrefs, Semrush, Mangools) or one API pull,
-- for ONE competitor of ONE client. Only complete imports count; the latest per tool + report is current.
CREATE TABLE IF NOT EXISTS bl_import (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  competitor TEXT NOT NULL,       -- the competitor's domain (normalised)
  tool TEXT NOT NULL,             -- "ahrefs" | "semrush" | "mangools" | "dataforseo" | ...
  report TEXT NOT NULL,           -- "backlinks" | "refdomains"
  file_name TEXT,
  as_of TEXT,
  rows INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  complete INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'file'
);
CREATE INDEX IF NOT EXISTS bl_import_owner ON bl_import (project, competitor, tool, report, complete);
CREATE TABLE IF NOT EXISTS bl_link (
  import_id TEXT NOT NULL,
  source_domain TEXT NOT NULL,    -- the referring domain
  source_url TEXT,                -- null for a referring-domains report
  target_url TEXT,
  anchor TEXT,
  nofollow INTEGER,
  link_type TEXT,
  first_seen TEXT,
  last_seen TEXT,
  lost INTEGER,
  dr REAL,
  traffic REAL,
  links INTEGER                   -- a refdomains row's link count
);
CREATE INDEX IF NOT EXISTS bl_link_import ON bl_link (import_id, source_domain);
CREATE INDEX IF NOT EXISTS bl_link_domain ON bl_link (source_domain, import_id);

-- LinkMap's internal-link summaries of the client and the chosen competitors (contract §14.2). Every post is kept as received, dated;
-- the newest crawl is the current one, an older one is never overwritten. A retry sends the same bytes: the same hash, kept once.
CREATE TABLE IF NOT EXISTS comp_internal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  crawled_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  hash TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS comp_internal_hash ON comp_internal (project, hash);
CREATE INDEX IF NOT EXISTS comp_internal_project ON comp_internal (project, crawled_at);
`;

/** Where a link sits on its page (contract §13.3). */
export const PLACEMENTS = ["article", "sidebar", "footer", "menu", "other"];

/** RankLens's own scans in SQL: the weekly rule, "last scanned" and the baseline read these only; an imported scan is history, not a scan RankLens made. */
const OWN_SQL = `(${OWN_GRID_SOURCES.map((x) => `'${x}'`).join(", ")})`;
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
    // The Planning workspace's tables (requests for checks, page patches, edited articles; contract §15): in this database so the daily backup carries them.
    db.exec(WORKSPACE_SCHEMA);
    // Phase 3: DataForSEO's own 0–1000 rank, kept apart from Ahrefs DR (0–100).
    // Columns added after the first deploy: DataForSEO's 0–1000 rank (kept apart from Ahrefs DR) and a
    // 0–100 spam score from the export / API (Ahrefs "Is spam" = 100, DataForSEO's spam score as given).
    // Contract §13.3 (2026-10-12): the linking page's strength (DataForSEO's page rank, 0–1000) and where the link sits on that page
    // (article | sidebar | footer | menu | other; null = not judged), for LinkMap's link weight.
    for (const col of ["rank REAL", "spam REAL", "page_rank REAL", "placement TEXT"]) {
      try {
        db.exec(`ALTER TABLE bl_link ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // A check that looks broken is kept but flagged (src/lib/serp/suspect.ts): `suspect` is why, `note` is a remark
    // on a check that was unusual but accepted. Neither is ever deleted.
    for (const col of ["suspect TEXT", "note TEXT", "kind TEXT NOT NULL DEFAULT 'organic'"]) {
      try {
        db.exec(`ALTER TABLE serp_check ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // A Google check SET ASIDE by a person, Claude or the broken-check detector (FIX 21; src/lib/serp/aside.ts): `aside_at` null = in use, plus who and why.
    // Kept, never deleted, brought back by clearing it. Every set-aside and bring-back is one row in serp_check_aside_log (the Change Log reads it).
    for (const col of ["aside_at INTEGER", "aside_reason TEXT", "aside_by TEXT"]) {
      try {
        db.exec(`ALTER TABLE serp_check ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    db.exec("CREATE TABLE IF NOT EXISTS serp_check_aside_log (project TEXT NOT NULL, check_id TEXT NOT NULL, keyword TEXT NOT NULL, kind TEXT NOT NULL, device TEXT NOT NULL, checked_at INTEGER NOT NULL, at INTEGER NOT NULL, aside INTEGER NOT NULL, reason TEXT, by TEXT NOT NULL)");
    db.exec("CREATE INDEX IF NOT EXISTS serp_check_aside_log_project ON serp_check_aside_log (project, at)");
    // A goto-wrapped result (google.com/goto?url=...) whose domain was re-read as the site it points to (FIX 21): the old domain is kept here so it can be put back.
    db.exec("CREATE TABLE IF NOT EXISTS serp_item_goto_log (check_id TEXT NOT NULL, type TEXT NOT NULL, pos INTEGER, old_domain TEXT, new_domain TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL)");
    db.exec("CREATE INDEX IF NOT EXISTS serp_item_goto_log_check ON serp_item_goto_log (check_id)");
    // The proof of where a check was really run (docs/LOCAL-AND-AI-PLAN.md, L0): DataForSEO's own `check_url` to open
    // and compare, what we asked (`asked_location`, JSON, with the point it came from) and where it says it ran
    // (`used_location`, JSON), the Google domain, and how many results Google reported.
    // `task_id` is DataForSEO's id for the task (kept so a screenshot of that very SERP can be asked for within 30 days).
    for (const col of ["check_url TEXT", "asked_location TEXT", "used_location TEXT", "se_domain TEXT", "results_count INTEGER", "task_id TEXT"]) {
      try {
        db.exec(`ALTER TABLE serp_check ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // The first finished grid scan of each keyword is its BASELINE (docs/DATA-PLAN.md §2.3): marked, and never trimmed or replaced.
    try {
      db.exec("ALTER TABLE grid_scan ADD COLUMN baseline INTEGER NOT NULL DEFAULT 0");
    } catch {
      /* already there */
    }
    // A scan imported from another tool (BrightLocal): the average map rank as the tool printed it, and its competitor table (JSON).
    for (const col of ["printed_avg REAL", "import_meta TEXT"]) {
      try {
        db.exec(`ALTER TABLE grid_scan ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // A scan SET ASIDE (never deleted): when, why and by whom. Hidden from every read unless it asks for set-aside scans; brought back by clearing it.
    for (const col of ["aside_at INTEGER", "aside_reason TEXT", "aside_by TEXT"]) {
      try {
        db.exec(`ALTER TABLE grid_scan ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // Where a business in a scan is (Google Maps gives its pin): kept from now on so the map can plot it ("Show businesses").
    for (const col of ["lat REAL", "lng REAL"]) {
      try {
        db.exec(`ALTER TABLE grid_biz ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // The one place a map grid scan is really deleted (the owner's own exception, typed DELETE in the app): a one-line record of what it was
    // (its numbers, never its points) stays here for the Change Log.
    db.exec("CREATE TABLE IF NOT EXISTS grid_scan_delete_log (client TEXT NOT NULL, scan_id TEXT NOT NULL, keyword TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, summary TEXT NOT NULL)");
    // Every set-aside and bring-back, one row each, never changed: the Change Log reads it.
    db.exec("CREATE TABLE IF NOT EXISTS grid_scan_aside_log (client TEXT NOT NULL, scan_id TEXT NOT NULL, keyword TEXT NOT NULL, at INTEGER NOT NULL, aside INTEGER NOT NULL, reason TEXT, by TEXT NOT NULL)");
    db.exec("CREATE INDEX IF NOT EXISTS grid_scan_aside_log_client ON grid_scan_aside_log (client, at)");
    // A stored scan re-scored for the right "you" (FIX 21; src/lib/grid/rescore.ts): the points' ranks before, kept so it can be put back. One row per re-score.
    db.exec("CREATE TABLE IF NOT EXISTS grid_rescore_log (client TEXT NOT NULL, scan_id TEXT NOT NULL, keyword TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, matched_by TEXT, own_keys TEXT, ranks_before TEXT NOT NULL, before_metrics TEXT, after_metrics TEXT, restored_at INTEGER)");
    db.exec("CREATE INDEX IF NOT EXISTS grid_rescore_log_scan ON grid_rescore_log (scan_id, at)");
    // When the owner last opened each keyword on the Map grid screen (one small row per client and keyword): the "New" light is a scan that finished after it.
    db.exec("CREATE TABLE IF NOT EXISTS grid_seen (client TEXT NOT NULL, keyword TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (client, keyword))");
    // A scan's thin points being asked again wider: where that stands (JSON, see grid/metrics.ts Widening).
    try {
      db.exec("ALTER TABLE grid_scan ADD COLUMN widening TEXT");
    } catch {
      /* already there */
    }
    // A point asked again a step wider (gridScanner: its first answer was thin): the zoom its kept answer was read at.
    try {
      db.exec("ALTER TABLE grid_point ADD COLUMN zoom INTEGER");
    } catch {
      /* already there */
    }
    // Volumes read before the table was keyed by place: kept (with no place: they match any place of that keyword until a new answer replaces them).
    try {
      db.exec("INSERT OR IGNORE INTO kw_volume2 (client, keyword, place, location_name, level, volume, cpc, competition, monthly, fetched_at) SELECT client, keyword, '', location_name, level, volume, cpc, competition, monthly, fetched_at FROM kw_volume");
    } catch {
      /* nothing to carry over */
    }
    // A check is "organic" (the Google results page, with its 3-result local pack) or "maps" (Google Maps' businesses,
    // the map pack's top 10 and beyond). A maps item carries the business's details; a business with no website is
    // identified by its cid / place id.
    for (const col of ["cid TEXT", "place_id TEXT", "rating REAL", "votes INTEGER", "category TEXT", "address TEXT", "phone TEXT", "lat REAL", "lng REAL", "extra TEXT"]) {
      try {
        db.exec(`ALTER TABLE serp_item ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    try {
      db.exec("CREATE INDEX IF NOT EXISTS serp_item_cid ON serp_item (cid)"); // where a business is, by its Google id (Map grid → Show businesses)
    } catch {
      /* no cid column yet */
    }
    const store = createMarketStore(db, file);
    store.markGridBaselines(); // scans made before the column existed
    store.markNoResultsScans(); // 'failed' scans whose every point says Maps listed no businesses (Fick's, 3 Nov) are an answer: no_results
    return { ok: true, store };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

/** A check's kind: the Google results page ("organic"), Google Maps' businesses ("maps"), or the Local Finder's "More places" ("finder"). */
const kindOf = (k) => (k === "maps" || k === "finder" ? k : "organic");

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
  function addCheck(c, source, { suspect = null, note = null } = {}) {
    // The proof arrives as `proof` (the provider's shape) and `checkedFrom` (the point the caller chose), or flat as
    // stored on a vault row (checkUrl, askedLocation, …): both are read.
    const pr = c?.proof ?? {};
    const checkUrl = c?.checkUrl ?? pr.checkUrl ?? null;
    const asked = c?.askedLocation ?? (pr.sent || c?.checkedFrom ? { ...(pr.sent ?? {}), ...(c?.checkedFrom ? { from: c.checkedFrom } : {}) } : null);
    const used = c?.usedLocation ?? (pr.used ? { ...pr.used } : null);
    const seDomain = c?.seDomain ?? pr.seDomain ?? null;
    const resultsCount = c?.resultsCount ?? pr.resultsCount ?? null;
    if (!c?.id || !c.projectId || !c.keyword || !c.checkedAt) return false;
    if (prep("SELECT 1 FROM serp_check WHERE id = ?").get(String(c.id))) return false;
    const src = source ?? (c.createdBy === "claude" ? "claude" : "manual");
    db.exec("BEGIN");
    try {
      prep(
        "INSERT INTO serp_check (id, project, keyword, location, location_code, scope, device, depth, checked_at, source, error, item_types, suspect, note, kind, check_url, asked_location, used_location, se_domain, results_count, task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
        suspect ? String(suspect).slice(0, 500) : null,
        note ? String(note).slice(0, 500) : null,
        kindOf(c.kind),
        checkUrl ? String(checkUrl).slice(0, 2000) : null,
        asked && Object.keys(asked).length ? JSON.stringify(asked).slice(0, 2000) : null,
        used && Object.keys(used).length ? JSON.stringify(used).slice(0, 1000) : null,
        seDomain ? String(seDomain).slice(0, 80) : null,
        Number.isFinite(Number(resultsCount)) && resultsCount != null ? Math.floor(Number(resultsCount)) : null,
        (c.taskId ?? pr.taskId) ? String(c.taskId ?? pr.taskId).slice(0, 80) : null,
      );
      const ins = prep("INSERT INTO serp_item (check_id, type, pos, domain, url, title) VALUES (?, ?, ?, ?, ?, ?)");
      let pack = 0;
      let lsa = 0;
      let paa = 0;
      let snippet = false;
      let overview = false;
      // A maps check's businesses are `maps` items; a Local Finder check's are `finder` items (never mixed with the maps pack).
      const itemKind = kindOf(c.kind);
      const insMaps = prep("INSERT INTO serp_item (check_id, type, pos, domain, url, title, cid, place_id, rating, votes, category, address, phone, lat, lng, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const t = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
      const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      // The listing's other profile facts (phase L1): extra categories, photos, claimed, rating spread, hours, price level.
      const extraOf = (it) => {
        const x = {};
        if (Array.isArray(it.additionalCategories) && it.additionalCategories.length) x.ac = it.additionalCategories.slice(0, 12).map((c) => String(c).slice(0, 80));
        if (num(it.totalPhotos) != null) x.ph = it.totalPhotos;
        if (typeof it.isClaimed === "boolean") x.cl = it.isClaimed ? 1 : 0;
        if (it.ratingDistribution && typeof it.ratingDistribution === "object") x.rd = it.ratingDistribution;
        if (it.workHours && typeof it.workHours === "object") x.wh = it.workHours;
        if (it.priceLevel) x.pl = String(it.priceLevel).slice(0, 12);
        if (it.placeholder) x.ph1 = 1;
        return Object.keys(x).length ? JSON.stringify(x).slice(0, 2000) : null;
      };
      for (const it of c.items ?? []) {
        if (itemKind !== "organic") {
          if (it?.type === itemKind && it.rankGroup != null) insMaps.run(String(c.id), itemKind, Math.floor(it.rankGroup), host(it.domain || it.url), t(it.url, 2000), t(it.title, 300), t(it.cid, 40), t(it.placeId, 80), num(it.ratingValue), num(it.ratingVotes), t(it.category, 120), t(it.address, 300), t(it.phone, 40), num(it.lat), num(it.lng), extraOf(it));
          continue;
        }
        if (it?.type === "organic" && it.rankGroup != null) {
          // A result wrapped as google.com/goto?url=... is stored under the site it points to (FIX 21); its address stays the wrapper.
          ins.run(String(c.id), "organic", Math.floor(it.rankGroup), wrappedDomain(it) ?? host(it.domain || it.url), it.url ? String(it.url).slice(0, 2000) : null, it.title ? String(it.title).slice(0, 300) : null);
        } else if (it?.type === "local_pack") {
          pack++;
          // The listing's Google id too (contract §15.1: the map pack as LinkMap reads it), with its rating and phone when Google gave them.
          insMaps.run(String(c.id), "local_pack", pack, host(it.domain || it.url), t(it.url, 2000), t(it.title, 300), t(it.cid, 40), null, num(it.ratingValue), num(it.ratingVotes), null, null, t(it.phone, 40), null, null, null);
        } else if (it?.type === "people_also_ask") {
          // The questions Google showed (contract §15.1), one row each in the order shown; a check made before they were kept has none.
          for (const q of Array.isArray(it.questions) ? it.questions.slice(0, 12) : []) {
            if (typeof q !== "string" || !q.trim()) continue;
            paa++;
            insMaps.run(String(c.id), "people_also_ask", paa, null, null, t(q.trim(), 300), null, null, null, null, null, null, null, null, null, null);
          }
        } else if (it?.type === "ai_overview" && !overview) {
          // Google's AI Overview on the keyword (docs/MARKET-PLAN-2.md §2): its text (tx) and the pages it cites (rf), both already capped by the check.
          // A box with nothing readable is still one row (Google showed it), so "no AI Overview" and "one we could not read" differ.
          overview = true;
          const refs = (Array.isArray(it.references) ? it.references : []).slice(0, 10).map((r) => ({ ...(r?.url ? { u: String(r.url).slice(0, 300) } : {}), ...(r?.domain ? { d: String(r.domain).slice(0, 80) } : {}), ...(r?.title ? { t: String(r.title).slice(0, 80) } : {}) }));
          const x = { ...(it.description ? { tx: String(it.description).slice(0, 1200) } : {}), ...(refs.length ? { rf: refs } : {}) };
          insMaps.run(String(c.id), "ai_overview", 1, null, null, null, null, null, null, null, null, null, null, null, null, Object.keys(x).length ? JSON.stringify(x) : null);
        } else if (it?.type === "featured_snippet" && !snippet) {
          // The featured snippet's page and its text (contract §15.1): the text rides in `extra` (tx).
          snippet = true;
          insMaps.run(String(c.id), "featured_snippet", 1, host(it.domain || it.url), t(it.url, 2000), t(it.title, 300), null, null, null, null, null, null, null, null, null, it.description ? JSON.stringify({ tx: String(it.description).slice(0, 1200) }) : null);
        } else if (it?.type === "local_services") {
          // A Local Services Ads advertiser (free, from the organic answer): who pays for the "Google guaranteed" box here.
          lsa++;
          insMaps.run(String(c.id), "local_services", lsa, host(it.domain || it.url), t(it.url, 2000), t(it.title, 300), t(it.cid, 40), null, num(it.ratingValue), num(it.ratingVotes), null, null, t(it.phone, 40), null, null, it.placeholder ? JSON.stringify({ ph1: 1 }) : null);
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

  /** The stored extra profile facts back into item fields. */
  const extraIn = (text) => {
    if (!text) return {};
    try {
      const x = JSON.parse(text);
      return {
        ...(x.ac ? { additionalCategories: x.ac } : {}),
        ...(x.ph != null ? { totalPhotos: x.ph } : {}),
        ...(x.cl != null ? { isClaimed: !!x.cl } : {}),
        ...(x.rd ? { ratingDistribution: x.rd } : {}),
        ...(x.wh ? { workHours: x.wh } : {}),
        ...(x.pl ? { priceLevel: x.pl } : {}),
        ...(x.ph1 ? { placeholder: true } : {}),
        ...(x.tx ? { description: x.tx } : {}),
        ...(x.rf ? { references: x.rf.map((r) => ({ ...(r.u ? { url: r.u } : {}), ...(r.d ? { domain: r.d } : {}), ...(r.t ? { title: r.t } : {}) })) } : {}),
      };
    } catch {
      return {};
    }
  };

  // Local Services Ads advertisers, People Also Ask questions, the featured snippet and the AI Overview are read apart from the limit: they are few, and must never push organic results out.
  const itemsOf = (checkId, limit = 100) => {
    const asked = prep("SELECT pos, title FROM serp_item WHERE check_id = ? AND type = 'people_also_ask' ORDER BY pos LIMIT 12").all(String(checkId));
    // The local pack (3 businesses) is read apart from the limit, like the other few-row types below: its rows used to be cut in type order, and "local_pack"
    // sorts before "organic", so they used up places and a deep check read at 30 or 100 lost its last organic ranks (a client at #99 read "not in the top
    // 100"). Organic results are taken first when the limit bites. The rows come back in the same order as before (by type, then position).
    const cols = "type, pos, domain, url, title, cid, place_id, rating, votes, category, address, phone, lat, lng, extra";
    const main = [
      ...prep(`SELECT ${cols} FROM serp_item WHERE check_id = ? AND type NOT IN ('local_pack', 'local_services', 'people_also_ask', 'featured_snippet', 'ai_overview') ORDER BY CASE WHEN type = 'organic' THEN 0 ELSE 1 END, type, pos LIMIT ?`).all(String(checkId), limit),
      ...prep(`SELECT ${cols} FROM serp_item WHERE check_id = ? AND type = 'local_pack' ORDER BY pos LIMIT 12`).all(String(checkId)),
    ].sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : (a.pos ?? 0) - (b.pos ?? 0)));
    return [
      ...main,
      ...prep("SELECT type, pos, domain, url, title, cid, place_id, rating, votes, category, address, phone, lat, lng, extra FROM serp_item WHERE check_id = ? AND type = 'local_services' ORDER BY pos LIMIT 12").all(String(checkId)),
      ...prep("SELECT type, pos, domain, url, title, cid, place_id, rating, votes, category, address, phone, lat, lng, extra FROM serp_item WHERE check_id = ? AND type = 'featured_snippet' ORDER BY pos LIMIT 1").all(String(checkId)),
      // Google's AI Overview, read apart from the limit too: one row, never pushed out by organic results.
      ...prep("SELECT type, pos, domain, url, title, cid, place_id, rating, votes, category, address, phone, lat, lng, extra FROM serp_item WHERE check_id = ? AND type = 'ai_overview' ORDER BY pos LIMIT 1").all(String(checkId)),
      // The questions come back as the one item they went in as.
      ...(asked.length ? [{ type: "people_also_ask", pos: 1, questions: asked.map((r) => r.title) }] : []),
    ]
      .map((r) => ({
        type: r.type,
        rankGroup: r.pos,
        ...(r.questions ? { questions: r.questions } : {}),
        ...(r.domain ? { domain: r.domain } : {}),
        ...(r.url ? { url: r.url } : {}),
        ...(r.title ? { title: r.title } : {}),
        ...(r.cid ? { cid: r.cid } : {}),
        ...(r.place_id ? { placeId: r.place_id } : {}),
        ...(r.rating != null ? { ratingValue: r.rating } : {}),
        ...(r.votes != null ? { ratingVotes: r.votes } : {}),
        ...(r.category ? { category: r.category } : {}),
        ...(r.address ? { address: r.address } : {}),
        ...(r.phone ? { phone: r.phone } : {}),
        ...(r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : {}),
        ...extraIn(r.extra),
      }));
  };

  const json = (t) => {
    try {
      return t ? JSON.parse(t) : null;
    } catch {
      return null;
    }
  };
  /** The proof of a check, as stored: where it was asked to run, where DataForSEO says it ran, the link to compare. */
  const proofOut = (r) => {
    const asked = json(r.asked_location);
    const used = json(r.used_location);
    return {
      ...(r.check_url ? { checkUrl: r.check_url } : {}),
      ...(asked ? { askedLocation: asked } : {}),
      ...(used ? { usedLocation: used } : {}),
      ...(asked?.from ? { checkedFrom: asked.from } : {}),
      ...(r.se_domain ? { seDomain: r.se_domain } : {}),
      ...(r.results_count != null ? { resultsCount: r.results_count } : {}),
    };
  };

  /** A query's "set aside" filter, left out when the caller asks for set-aside checks too (includeSetAside). Every reader of stored Google checks keeps it in by default. */
  const withAside = (q, includeSetAside) => (includeSetAside ? q.replace(/ AND (?:\w+\.)?aside_at IS NULL/g, "") : q);

  const rowOut = (r, withItems) => ({
    id: r.id,
    keyword: r.keyword,
    location: r.location,
    device: r.device,
    depth: r.depth,
    checkedAt: r.checked_at,
    source: r.source,
    ...(r.kind === "maps" || r.kind === "finder" ? { kind: r.kind } : {}),
    ...(r.task_id ? { taskId: r.task_id } : {}),
    ...(r.error ? { error: r.error } : {}),
    ...(r.suspect ? { suspect: r.suspect } : {}),
    ...(r.aside_at != null ? { asideAt: r.aside_at, asideReason: r.aside_reason ?? null, asideBy: r.aside_by ?? "you" } : {}),
    ...(r.note ? { note: r.note } : {}),
    ...proofOut(r),
    ...(withItems ? { items: itemsOf(r.id, withItems) } : {}),
  });

  /** The latest good check per keyword + location + device for a client, with its items, and the one before it (for "moved"). */
  function latest(project, { items = 30, kind = "organic", includeSetAside = false } = {}) {
    const rows = prep(
      withAside(`SELECT * FROM serp_check c WHERE project = ? AND kind = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at = (
         SELECT MAX(checked_at) FROM serp_check x WHERE x.project = c.project AND x.kind = c.kind AND x.keyword = c.keyword AND x.location = c.location AND x.device = c.device AND x.error IS NULL AND x.suspect IS NULL AND x.aside_at IS NULL)
       ORDER BY keyword`, includeSetAside),
    ).all(String(project), kind);
    return rows.map((r) => {
      const prev = prep(withAside("SELECT * FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at < ? ORDER BY checked_at DESC LIMIT 1", includeSetAside)).get(
        r.project,
        r.kind,
        r.keyword,
        r.location,
        r.device,
        r.checked_at,
      );
      // A newer check that looked wrong and was set aside: the latest good one above is still what answers.
      const aside = prep("SELECT * FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND suspect IS NOT NULL AND checked_at > ? ORDER BY checked_at DESC LIMIT 1").get(
        r.project,
        r.kind,
        r.keyword,
        r.location,
        r.device,
        r.checked_at,
      );
      return { ...rowOut(r, items), previous: prev ? rowOut(prev, items) : null, ...(aside ? { setAside: rowOut(aside) } : {}) };
    });
  }

  /** Every check of one keyword between two times (ms), oldest first. */
  function history(project, keyword, { from = 0, to = Date.now(), location = null, device = null, items = 20, limit = 400, kind = "organic", includeSetAside = false } = {}) {
    const rows = prep(
      // The NEWEST `limit` checks, oldest first: with ORDER BY checked_at LIMIT the cap cut off the newest days.
      withAside(`SELECT * FROM (SELECT * FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND checked_at BETWEEN ? AND ? AND aside_at IS NULL
         AND (? IS NULL OR location = ?) AND (? IS NULL OR device = ?) ORDER BY checked_at DESC LIMIT ?) ORDER BY checked_at`, includeSetAside),
    ).all(String(project), kind, kwKey(keyword), from, to, location, location, device, device, limit);
    const later = prep("SELECT 1 FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND checked_at > ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL LIMIT 1");
    return rows.map((r) => ({ ...rowOut(r, items), ...(r.suspect ? { rechecked: !!later.get(r.project, r.kind, r.keyword, r.location, r.device, r.checked_at) } : {}) }));
  }

  /**
   * The newest good check of a search, tracked or not (contract §15.1): the newest of the keyword at that location (DataForSEO's name for it, any
   * case) and device when they are given, else of any. With every item and its `itemTypes` (what Google showed, so a check made before People Also
   * Ask and the featured snippet were kept can be told from one that showed none).
   */
  function newestCheck(project, keyword, { location = null, device = null, kind = "organic", includeSetAside = false } = {}) {
    const loc = location ? String(location).toLowerCase() : null;
    const r = prep(
      withAside(`SELECT * FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL
         AND (? IS NULL OR lower(location) = ?) AND (? IS NULL OR device = ?) ORDER BY checked_at DESC LIMIT 1`, includeSetAside),
    ).get(String(project), kind, kwKey(keyword), loc, loc, device, device);
    return r ? { ...rowOut(r, 100), itemTypes: r.item_types ? String(r.item_types).split(",") : [] } : null;
  }

  /** Each named domain's best organic position in every check of a keyword (null = not in the results read). */
  function positions(project, keyword, domains, { from = 0, to = Date.now(), location = null, device = null, includeSetAside = false } = {}) {
    const checks = prep(
      withAside(`SELECT id, checked_at, depth, location, device FROM serp_check WHERE project = ? AND kind = 'organic' AND keyword = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at BETWEEN ? AND ?
         AND (? IS NULL OR location = ?) AND (? IS NULL OR device = ?) ORDER BY checked_at`, includeSetAside),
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
  /**
   * Checks that ERRORED since the last good one, per keyword + location + device: { at: the newest failure, n: how many in a row }. The scheduler waits before
   * posting again (a failed standard-queue task was often already paid for).
   */
  function failedChecks(project, kind = "organic") {
    const out = new Map();
    for (const r of prep("SELECT keyword, location, device, MAX(checked_at) AS at FROM serp_check WHERE project = ? AND kind = ? AND error IS NOT NULL GROUP BY keyword, location, device").all(String(project), kind)) {
      const good = prep("SELECT MAX(checked_at) AS at FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL").get(String(project), kind, r.keyword, r.location, r.device)?.at ?? 0;
      const n = prep("SELECT COUNT(*) AS n FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NOT NULL AND checked_at > ?").get(String(project), kind, r.keyword, r.location, r.device, good).n;
      if (!n) continue;
      // The newest error's words, so a keyword that keeps failing can say why (the scheduler's preview and the MCP's rank_schedule).
      const error = prep("SELECT error FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NOT NULL ORDER BY checked_at DESC LIMIT 1").get(String(project), kind, r.keyword, r.location, r.device)?.error ?? null;
      out.set(`${r.keyword}|${String(r.location).toLowerCase()}|${r.device}`, { at: r.at, n, error, keyword: r.keyword, location: r.location, device: r.device });
    }
    return out;
  }

  function lastChecked(project, kind = "organic") {
    const out = new Map();
    for (const r of prep("SELECT keyword, location, device, MAX(checked_at) AS at, MAX(depth) AS depth FROM serp_check WHERE project = ? AND kind = ? AND error IS NULL AND suspect IS NULL GROUP BY keyword, location, device").all(String(project), kind)) {
      out.set(`${r.keyword}|${String(r.location).toLowerCase()}|${r.device}`, { at: r.at, depth: r.depth });
    }
    // Checks set aside since the last good one: when the newest was, and how many in a row (the scheduler waits an hour, re-tries once).
    for (const r of prep("SELECT keyword, location, device, MAX(checked_at) AS at, COUNT(*) AS n FROM serp_check c WHERE project = ? AND kind = ? AND error IS NULL AND suspect IS NOT NULL GROUP BY keyword, location, device").all(String(project), kind)) {
      const k = `${r.keyword}|${String(r.location).toLowerCase()}|${r.device}`;
      const e = out.get(k);
      const since = prep("SELECT COUNT(*) AS n, MAX(checked_at) AS at FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL AND suspect IS NOT NULL AND checked_at > ?").get(String(project), kind, r.keyword, r.location, r.device, e?.at ?? 0);
      if (since.n) out.set(k, { ...(e ?? { at: 0, depth: 0 }), suspectAt: since.at, suspectCount: since.n });
    }
    return out;
  }

  /**
   * Keywords whose newest good Google check came back with NO organic results at all: { keyword → ms of that check }. A known, final answer (the
   * readiness item and Claude's tools say so instead of asking for the same check again). Checks that failed or were set aside never count.
   */
  function emptyOrganic(project) {
    const rows = prep(
      `SELECT c.keyword AS keyword, c.checked_at AS at,
              (SELECT COUNT(*) FROM serp_item i WHERE i.check_id = c.id AND i.type = 'organic') AS n
         FROM serp_check c
        WHERE c.project = ? AND c.kind = 'organic' AND c.error IS NULL AND c.suspect IS NULL AND c.aside_at IS NULL
          AND c.checked_at = (SELECT MAX(d.checked_at) FROM serp_check d WHERE d.project = c.project AND d.kind = 'organic' AND d.error IS NULL AND d.suspect IS NULL AND d.aside_at IS NULL AND d.keyword = c.keyword)`,
    ).all(String(project));
    const by = new Map();
    for (const r of rows) {
      const cur = by.get(r.keyword) ?? { at: 0, any: false };
      cur.at = Math.max(cur.at, r.at);
      cur.any ||= r.n > 0;
      by.set(r.keyword, cur);
    }
    return new Map([...by].filter(([, v]) => !v.any).map(([k, v]) => [k, v.at]));
  }

  const plain = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

  /**
   * The client's own Google listing, found in the stored map checks: businesses whose website is the client's, or whose
   * name is the client's (the Google profile name). Each with its pin (latitude, longitude), Google ids and address, newest
   * check first; the same business seen in many checks is one row with a count. This is where the shop's pin comes from.
   */
  function mapsListings(project, { domains = [], names = [], limit = 10 } = {}) {
    const want = [...new Set(domains.map((d) => host(d)).filter(Boolean))];
    const wantNames = [...new Set(names.map(plain).filter((n) => n.length >= 6))];
    if (!want.length && !wantNames.length) return [];
    const rows = prep(
      `SELECT i.cid, i.place_id, i.title, i.address, i.lat, i.lng, i.rating, i.votes, i.category, i.domain, i.phone, c.checked_at
         FROM serp_item i JOIN serp_check c ON c.id = i.check_id
        WHERE c.project = ? AND c.kind = 'maps' AND c.error IS NULL AND c.suspect IS NULL AND c.aside_at IS NULL AND i.type = 'maps' AND i.lat IS NOT NULL AND i.lng IS NOT NULL
        ORDER BY c.checked_at DESC LIMIT 20000`,
    ).all(String(project));
    const out = new Map();
    for (const r of rows) {
      const byDomain = !!r.domain && want.some((d) => r.domain === d || r.domain.endsWith(`.${d}`));
      const t = plain(r.title);
      // A name is the client's only when it is the same or one begins with the other (and the shorter is a real name, not
      // "Naples Detailing"): a competitor whose name sits inside the client's must never supply the shop's pin.
      const byName = !byDomain && wantNames.some((n) => t === n || (Math.min(t.length, n.length) >= 12 && (t.startsWith(n) || n.startsWith(t))));
      if (!byDomain && !byName) continue;
      const id = r.cid || r.place_id || `${r.lat},${r.lng}`;
      const e = out.get(id);
      if (e) {
        e.seenIn++;
        continue;
      }
      out.set(id, {
        cid: r.cid ?? null,
        placeId: r.place_id ?? null,
        title: r.title,
        address: r.address ?? null,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating ?? null,
        votes: r.votes ?? null,
        category: r.category ?? null,
        domain: r.domain ?? null,
        phone: r.phone ?? null,
        matchedBy: byDomain ? "website" : "name",
        lastSeen: r.checked_at,
        seenIn: 1,
      });
    }
    return [...out.values()].sort((a, b) => (a.matchedBy === b.matchedBy ? b.seenIn - a.seenIn : a.matchedBy === "website" ? -1 : 1)).slice(0, limit);
  }

  /**
   * For each keyword + location of a client: its latest good COMPUTER check, and whether that check kept an `ai_overview` item (a box was shown,
   * read or not). One query for the whole client: the scheduler decides per keyword whether a check asks for the AI Overview text from it
   * (src/lib/rank/aiBox.ts). Keys: `keyword|location` (location lower case). A keyword with no good computer check has no entry.
   */
  function lastDesktopBoxes(project) {
    const out = new Map();
    const rows = prep(
      `SELECT c.keyword, c.location, c.checked_at AS at, EXISTS (SELECT 1 FROM serp_item i WHERE i.check_id = c.id AND i.type = 'ai_overview') AS box
         FROM serp_check c
        WHERE c.project = ? AND c.kind = 'organic' AND c.device = 'desktop' AND c.error IS NULL AND c.suspect IS NULL AND c.aside_at IS NULL
          AND c.checked_at = (SELECT MAX(d.checked_at) FROM serp_check d WHERE d.project = c.project AND d.kind = 'organic' AND d.keyword = c.keyword AND d.location = c.location AND d.device = 'desktop' AND d.error IS NULL AND d.suspect IS NULL AND d.aside_at IS NULL)`,
    ).all(String(project));
    for (const r of rows) out.set(`${r.keyword}|${String(r.location).toLowerCase()}`, { checkedAt: r.at, box: !!r.box });
    return out;
  }

  /** The latest good check of one keyword + location + device before a time (or now), with ALL its results, for judging the next one. */
  function lastGood(project, keyword, location, device, before = Infinity, kind = "organic") {
    const r = prep("SELECT * FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at < ? ORDER BY checked_at DESC LIMIT 1").get(
      String(project),
      kind,
      kwKey(keyword),
      String(location),
      device === "mobile" ? "mobile" : "desktop",
      before === Infinity ? Number.MAX_SAFE_INTEGER : before,
    );
    return r ? { id: r.id, checkedAt: r.checked_at, depth: r.depth, itemTypes: r.item_types ? String(r.item_types).split(",") : [], from: json(r.asked_location)?.from ?? null, items: itemsOf(r.id, 500) } : null;
  }

  /** How many suspect checks sit right before a time (no good check between them and it) for one keyword + location + device. */
  function suspectsBefore(project, keyword, location, device, before, kind = "organic") {
    const good = prep("SELECT MAX(checked_at) AS at FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at < ?").get(String(project), kind, kwKey(keyword), String(location), device, before);
    return prep("SELECT COUNT(*) AS n FROM serp_check WHERE project = ? AND kind = ? AND keyword = ? AND location = ? AND device = ? AND error IS NULL AND suspect IS NOT NULL AND checked_at > ? AND checked_at < ?").get(String(project), kind, kwKey(keyword), String(location), device, good?.at ?? 0, before).n;
  }

  // --- A Google check SET ASIDE (FIX 21; src/lib/serp/aside.ts) -------------------------------------------------

  /** One stored check by id (any state: in use, set aside, suspect, errored), with its results. null when there is none. */
  function checkById(id, { items = 100 } = {}) {
    const r = prep("SELECT * FROM serp_check WHERE id = ?").get(String(id));
    return r ? { ...rowOut(r, items), project: r.project, kind: r.kind ?? "organic", itemTypes: r.item_types ? String(r.item_types).split(",") : [] } : null;
  }

  /**
   * Set one check aside (kept, hidden from every number; asideBy says who) or bring it back. Nothing is deleted: the check, its results and its flag
   * history stay. A check the scheduler flagged `suspect` is already out and is left as it is. An errored check has nothing to count and is refused.
   * Every change is one row in serp_check_aside_log. Returns { check, changed } or { error: "notfound" | "errored" }.
   */
  function setCheckAside(id, aside, { reason = null, by = "you", at = Date.now() } = {}) {
    const r = prep("SELECT * FROM serp_check WHERE id = ?").get(String(id));
    if (!r) return { error: "notfound" };
    if (r.error) return { error: "errored" };
    const why = aside && reason ? String(reason).trim().slice(0, 300) || null : null;
    if (!!aside === (r.aside_at != null)) return { check: rowOut(r), changed: false };
    db.exec("BEGIN");
    try {
      if (aside) prep("UPDATE serp_check SET aside_at = ?, aside_reason = ?, aside_by = ? WHERE id = ?").run(Math.floor(at), why, String(by), r.id);
      else prep("UPDATE serp_check SET aside_at = NULL, aside_reason = NULL, aside_by = NULL WHERE id = ?").run(r.id);
      prep("INSERT INTO serp_check_aside_log (project, check_id, keyword, kind, device, checked_at, at, aside, reason, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(r.project, r.id, r.keyword, r.kind ?? "organic", r.device, r.checked_at, Math.floor(at), aside ? 1 : 0, why, String(by));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { check: rowOut(prep("SELECT * FROM serp_check WHERE id = ?").get(r.id)), changed: true };
  }

  /** Every set-aside and bring-back of a client's Google checks, oldest first (the Change Log reads it). */
  const checkAsideLog = (project) =>
    prep("SELECT check_id, keyword, kind, device, checked_at, at, aside, reason, by FROM serp_check_aside_log WHERE project = ? ORDER BY at, rowid").all(String(project)).map((r) => ({ checkId: r.check_id, keyword: r.keyword, kind: r.kind, device: r.device, checkedAt: r.checked_at, at: r.at, aside: !!r.aside, reason: r.reason ?? null, by: r.by }));

  /** How many of a client's Google checks are set aside now (all clients when `project` is null). */
  const checkAsideCount = (project = null) => Number(prep("SELECT COUNT(*) AS n FROM serp_check WHERE aside_at IS NOT NULL AND (? IS NULL OR project = ?)").get(project ? String(project) : null, project ? String(project) : null).n);

  /**
   * The checks the broken-check detector may judge: good ones (not errored, not suspect, not already set aside) in a time range, any client when
   * `project` is null, oldest first, with their results and what Google reported. `kind` organic | maps.
   */
  function checksToJudge({ project = null, from = 0, to = Date.now(), kind = "organic", items = 100 } = {}) {
    return prep("SELECT * FROM serp_check WHERE (? IS NULL OR project = ?) AND kind = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at BETWEEN ? AND ? ORDER BY project, checked_at, keyword")
      .all(project ? String(project) : null, project ? String(project) : null, kind, from, to)
      .map((r) => ({ ...rowOut(r, items), project: r.project, kind: r.kind ?? "organic" }));
  }

  /**
   * Re-read the results of stored organic checks for goto-wrapped addresses (google.com/goto?url=...): which of the check's own results are wrapped, and the
   * domain each points to. Reads only. `rows`: [{ checkId, pos, url, domain }] of the wrapped results.
   */
  function wrappedResults({ project = null, from = 0, to = Date.now() } = {}) {
    return prep(
      `SELECT i.check_id AS check_id, i.pos AS pos, i.url AS url, i.domain AS domain, c.project AS project, c.keyword AS keyword, c.device AS device, c.checked_at AS checked_at
         FROM serp_item i JOIN serp_check c ON c.id = i.check_id
        WHERE i.type = 'organic' AND i.url LIKE '%google.%/goto%' AND (? IS NULL OR c.project = ?) AND c.checked_at BETWEEN ? AND ? AND c.error IS NULL ORDER BY c.project, c.checked_at, i.pos`,
    ).all(project ? String(project) : null, project ? String(project) : null, from, to);
  }
  /**
   * Organic results of good checks in a range that are stored under a google.* domain, and how many of them are NOT a goto wrapper (their address is something
   * else): a shape the re-read cannot unwrap, shown by the dry run so a person can look at one before trusting "0 checks affected".
   */
  function googleDomainResults({ project = null, from = 0, to = Date.now() } = {}) {
    const r = prep(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN i.url LIKE '%google.%/goto%' THEN 0 ELSE 1 END) AS other
         FROM serp_item i JOIN serp_check c ON c.id = i.check_id
        WHERE i.type = 'organic' AND (i.domain LIKE 'google.%' OR i.domain LIKE '%.google.%') AND (? IS NULL OR c.project = ?) AND c.checked_at BETWEEN ? AND ? AND c.error IS NULL`,
    ).get(project ? String(project) : null, project ? String(project) : null, from, to);
    return { total: Number(r?.n) || 0, notGoto: Number(r?.other) || 0 };
  }
  /** Write the re-read domains (each: { checkId, pos, url, oldDomain, newDomain }); the old one is kept in serp_item_goto_log. Returns how many results changed. */
  function applyWrappedDomains(rows, { by = "claude", at = Date.now() } = {}) {
    const upd = prep("UPDATE serp_item SET domain = ? WHERE check_id = ? AND type = 'organic' AND pos = ? AND url = ? AND (domain IS NOT ? OR domain IS NULL)");
    const log = prep("INSERT INTO serp_item_goto_log (check_id, type, pos, old_domain, new_domain, at, by) VALUES (?, 'organic', ?, ?, ?, ?, ?)");
    let n = 0;
    db.exec("BEGIN");
    try {
      for (const r of rows) {
        const res = upd.run(r.newDomain, r.checkId, r.pos, r.url, r.newDomain);
        if (res.changes > 0) {
          log.run(r.checkId, r.pos, r.oldDomain ?? null, r.newDomain, Math.floor(at), String(by));
          n += res.changes;
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return n;
  }

  /** Flag a check as suspect (kept, never deleted). Returns false when there is no such check or it is already flagged. */
  function markSuspect(id, reason) {
    const r = prep("UPDATE serp_check SET suspect = ? WHERE id = ? AND suspect IS NULL AND aside_at IS NULL").run(String(reason).slice(0, 500), String(id));
    return r.changes > 0;
  }

  /**
   * The one-time removal of the five checks saved under the wrong client (src/lib/serp/strayChecks.ts), each only while it still
   * is that client's search for that keyword. Not reachable from any route or tool. Returns how many were removed.
   */
  function removeStrayChecks() {
    let n = 0;
    for (const c of STRAY_CHECKS) {
      const row = prep("SELECT project, keyword FROM serp_check WHERE id = ?").get(c.id);
      if (!row || row.project !== c.projectId || row.keyword !== kwKey(c.keyword)) continue;
      db.exec("BEGIN");
      try {
        prep("DELETE FROM serp_item WHERE check_id = ?").run(c.id);
        prep("DELETE FROM serp_event WHERE check_id = ?").run(c.id);
        prep("DELETE FROM serp_check WHERE id = ?").run(c.id);
        db.exec("COMMIT");
        n++;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    }
    return n;
  }

  /** Put a remark on a check (unusual but accepted). */
  function noteCheck(id, note) {
    return prep("UPDATE serp_check SET note = ? WHERE id = ? AND note IS NULL").run(String(note).slice(0, 500), String(id)).changes > 0;
  }

  /**
   * Good organic checks stored after a row position (the cursor the depth adapter keeps, src/lib/rank/adaptiveDepth.ts), oldest stored first,
   * with their results. A row's position only grows as checks are added, so a check mirrored in late (made earlier, stored now) is still after it.
   */
  function organicChecksAfter(cursor, { since = 0, limit = 5000 } = {}) {
    return prep("SELECT rowid AS rid, * FROM serp_check WHERE rowid > ? AND checked_at >= ? AND kind = 'organic' AND error IS NULL AND suspect IS NULL AND aside_at IS NULL ORDER BY rowid LIMIT ?")
      .all(Number(cursor) || 0, Number(since) || 0, limit)
      .map((r) => ({ ...rowOut(r, 100), rid: r.rid, project: r.project }));
  }
  /** The position of the newest stored check (the depth adapter's first cursor), 0 when there is none. */
  function lastCheckCursor() {
    return Number(prep("SELECT MAX(rowid) AS m FROM serp_check").get()?.m) || 0;
  }

  /** Every good scheduled check of a client from a time on, oldest first, with results — for the one-time re-read of history. */
  function scheduledChecks(project, { from = 0, kind = "organic" } = {}) {
    return prep("SELECT * FROM serp_check WHERE project = ? AND kind = ? AND source = 'schedule' AND error IS NULL AND checked_at >= ? ORDER BY checked_at").all(String(project), kind, from).map((r) => ({ ...r, items: itemsOf(r.id, 500) }));
  }

  /** Every good check of a client from a time on, oldest first, with all results (for reading the changes). */
  function goodChecksSince(project, { from = 0, kind = "organic" } = {}) {
    return prep("SELECT * FROM serp_check WHERE project = ? AND kind = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at >= ? ORDER BY checked_at").all(String(project), kind, from).map((r) => ({
      id: r.id,
      keyword: r.keyword,
      location: r.location,
      device: r.device,
      depth: r.depth,
      checkedAt: r.checked_at,
      itemTypes: r.item_types ? String(r.item_types).split(",") : [],
      from: json(r.asked_location)?.from ?? null,
      items: itemsOf(r.id, 500),
    }));
  }

  /** Good checks of a client in a time range (for the Competitors view and "who moved when"): results capped per check. */
  function checksBetween(project, { from = 0, to = Date.now(), kind = "organic", keyword = null, items = 20, limit = 5000, includeSetAside = false } = {}) {
    return prep(
      // The NEWEST `limit` checks, oldest first (a cap used to cut off the newest days of a busy client's report month).
      withAside(`SELECT * FROM (SELECT * FROM serp_check WHERE project = ? AND kind = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at BETWEEN ? AND ? AND (? IS NULL OR keyword = ?) ORDER BY checked_at DESC LIMIT ?) ORDER BY checked_at`, includeSetAside),
    )
      .all(String(project), kind, from, to, keyword ? kwKey(keyword) : null, keyword ? kwKey(keyword) : null, limit)
      .map((r) => ({ ...rowOut(r, items), itemTypes: r.item_types ? String(r.item_types).split(",") : [] }));
  }


  // --- Google Business Profile tracking (phase L1, paid) ------------------------------------------------------

  const dayOfMs = (ms) => new Date(ms).toISOString().slice(0, 10);

  /** Keep a profile snapshot for a day (the newest of the day wins). Returns the snapshot BEFORE it (any earlier day), or null. */
  function putProfile(client, cid, at, profile) {
    const day = dayOfMs(at);
    const prev = prep("SELECT json, day FROM gbp_profile WHERE client = ? AND cid = ? AND day < ? ORDER BY day DESC LIMIT 1").get(String(client), String(cid), day);
    prep("INSERT OR REPLACE INTO gbp_profile (client, cid, day, at, json) VALUES (?, ?, ?, ?, ?)").run(String(client), String(cid), day, Math.floor(at), JSON.stringify(profile).slice(0, 60000));
    return prev ? { day: prev.day, profile: JSON.parse(prev.json) } : null;
  }

  /** The newest profile snapshot per business of a client: { cid → { day, at, profile } }. */
  function latestProfiles(client) {
    const out = {};
    for (const r of prep("SELECT cid, day, at, json FROM gbp_profile p WHERE client = ? AND day = (SELECT MAX(day) FROM gbp_profile x WHERE x.client = p.client AND x.cid = p.cid)").all(String(client))) {
      out[r.cid] = { day: r.day, at: r.at, profile: JSON.parse(r.json) };
    }
    return out;
  }

  /** A business's snapshots, oldest first (for its history). */
  function profileHistory(client, cid, { limit = 120 } = {}) {
    return prep("SELECT day, at, json FROM gbp_profile WHERE client = ? AND cid = ? ORDER BY day DESC LIMIT ?").all(String(client), String(cid), limit).reverse().map((r) => ({ day: r.day, at: r.at, profile: JSON.parse(r.json) }));
  }

  /** Store reviews; one already stored keeps its row but takes a new owner reply. Returns { added, replied } counts. */
  function addReviews(client, cid, reviews, at) {
    const sel = prep("SELECT owner_answer FROM gbp_review WHERE client = ? AND cid = ? AND review_id = ?");
    const ins = prep("INSERT INTO gbp_review (client, cid, review_id, rating, text, at, reviewer, owner_answer, owner_at, highlights, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const upd = prep("UPDATE gbp_review SET owner_answer = ?, owner_at = ? WHERE client = ? AND cid = ? AND review_id = ?");
    let added = 0;
    let replied = 0;
    const fresh = [];
    db.exec("BEGIN");
    try {
      for (const r of reviews) {
        if (!r?.reviewId) continue;
        const cur = sel.get(String(client), String(cid), String(r.reviewId));
        if (!cur) {
          ins.run(String(client), String(cid), String(r.reviewId), r.rating ?? null, r.text ?? null, r.at ?? null, r.reviewer ?? null, r.ownerAnswer ?? null, r.ownerAt ?? null, r.highlights?.length ? JSON.stringify(r.highlights) : null, Math.floor(at));
          added++;
          fresh.push(r);
        } else if (!cur.owner_answer && r.ownerAnswer) {
          upd.run(r.ownerAnswer, r.ownerAt ?? null, String(client), String(cid), String(r.reviewId));
          replied++;
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { added, replied, fresh };
  }

  const reviewOut = (r) => ({ reviewId: r.review_id, rating: r.rating, text: r.text, at: r.at, reviewer: r.reviewer, ownerAnswer: r.owner_answer, ownerAt: r.owner_at, ...(r.highlights ? { highlights: JSON.parse(r.highlights) } : {}) });

  /** A business's stored reviews, newest first. */
  function reviewsOf(client, cid, { limit = 200, unansweredOnly = false } = {}) {
    return prep(`SELECT * FROM gbp_review WHERE client = ? AND cid = ? ${unansweredOnly ? "AND owner_answer IS NULL" : ""} ORDER BY COALESCE(at, seen_at) DESC LIMIT ?`).all(String(client), String(cid), limit).map(reviewOut);
  }
  /** How many reviews are stored per business of a client. */
  const reviewCounts = (client) => Object.fromEntries(prep("SELECT cid, COUNT(*) AS n FROM gbp_review WHERE client = ? GROUP BY cid").all(String(client)).map((r) => [r.cid, r.n]));

  function addPosts(client, cid, posts, at) {
    const ins = prep("INSERT OR IGNORE INTO gbp_post (client, cid, post_id, at, text, url, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const fresh = [];
    db.exec("BEGIN");
    try {
      for (const p of posts) {
        if (!p?.postId) continue;
        if (Number(ins.run(String(client), String(cid), String(p.postId), p.at ?? null, p.text ?? null, p.url ?? null, Math.floor(at)).changes)) fresh.push(p);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { added: fresh.length, fresh };
  }
  const postsOf = (client, cid, { limit = 50 } = {}) => prep("SELECT post_id, at, text, url FROM gbp_post WHERE client = ? AND cid = ? ORDER BY COALESCE(at, seen_at) DESC LIMIT ?").all(String(client), String(cid), limit).map((r) => ({ postId: r.post_id, at: r.at, text: r.text, url: r.url }));
  const postCids = (client) => prep("SELECT DISTINCT cid FROM gbp_post WHERE client = ?").all(String(client)).map((r) => r.cid);

  /** When each read of a business last succeeded / failed: { `${cid}|${kind}` → { okAt, failAt, failReason } }. */
  function gbpRuns(client) {
    const out = {};
    for (const r of prep("SELECT cid, kind, ok_at, fail_at, fail_reason FROM gbp_run WHERE client = ?").all(String(client))) out[`${r.cid}|${r.kind}`] = { okAt: r.ok_at, failAt: r.fail_at, failReason: r.fail_reason };
    return out;
  }
  function markGbpRun(client, cid, kind, ok, at, reason = null) {
    if (ok) prep("INSERT INTO gbp_run (client, cid, kind, ok_at) VALUES (?, ?, ?, ?) ON CONFLICT(client, cid, kind) DO UPDATE SET ok_at = excluded.ok_at, fail_at = NULL, fail_reason = NULL").run(String(client), String(cid), kind, Math.floor(at));
    else prep("INSERT INTO gbp_run (client, cid, kind, fail_at, fail_reason) VALUES (?, ?, ?, ?, ?) ON CONFLICT(client, cid, kind) DO UPDATE SET fail_at = excluded.fail_at, fail_reason = excluded.fail_reason").run(String(client), String(cid), kind, Math.floor(at), String(reason ?? "").slice(0, 300));
  }


  // --- the local map grid (phase L2) ------------------------------------------------------------------------------

  /** Start a scan record (status "running"). */
  function createScan(o) {
    prep("INSERT INTO grid_scan (id, client, keyword, center_lat, center_lng, size, spacing, zoom, device, started_at, cost, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?)").run(
      String(o.id), String(o.client), kwKey(o.keyword), o.center.lat, o.center.lng, o.size, o.spacing, o.zoom, o.device === "mobile" ? "mobile" : "desktop", Math.floor(o.startedAt), Number(o.cost) || 0, o.source ?? "manual",
    );
  }

  /** The points of a scan (one transaction). `points`: { row, col, lat, lng, rank, top, suspect }. */
  function addGridPoints(scanId, points, businesses = []) {
    const ins = prep("INSERT OR REPLACE INTO grid_point (scan_id, row, col, lat, lng, rank, top, suspect, zoom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const biz = prep("INSERT OR REPLACE INTO grid_biz (scan_id, key, title, domain, lat, lng) VALUES (?, ?, ?, ?, ?, ?)");
    db.exec("BEGIN");
    try {
      for (const p of points) ins.run(String(scanId), p.row, p.col, p.lat, p.lng, p.rank ?? null, JSON.stringify((p.top ?? []).slice(0, 20)), p.suspect ? String(p.suspect).slice(0, 300) : null, Number.isFinite(p.widenedZoom) ? p.widenedZoom : null);
      for (const b of businesses) biz.run(String(scanId), String(b.key).slice(0, 80), b.title ? String(b.title).slice(0, 200) : null, b.domain ? String(b.domain).slice(0, 120) : null, Number.isFinite(b.lat) ? b.lat : null, Number.isFinite(b.lng) ? b.lng : null);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Where a scan's widening stands (gridScanner), shown by the app and the MCP while it runs and after. */
  function setWidening(scanId, w) {
    prep("UPDATE grid_scan SET widening = ? WHERE id = ?").run(JSON.stringify(w), String(scanId));
  }
  /** A scan's cost grows by what its re-checks spent (thin points asked again wider). */
  function addScanCost(scanId, usd) {
    prep("UPDATE grid_scan SET cost = ROUND(cost + ?, 6) WHERE id = ?").run(Number(usd) || 0, String(scanId));
  }

  /** Write down each point's task id (status pending). Called right after a batch is posted. */
  function addGridTasks(scanId, tasks, postedAt) {
    const ins = prep("INSERT OR REPLACE INTO grid_task (scan_id, row, col, task_id, posted_at, status) VALUES (?, ?, ?, ?, ?, 'pending')");
    db.exec("BEGIN");
    try {
      for (const t of tasks) ins.run(String(scanId), t.row, t.col, String(t.taskId), Math.floor(postedAt));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  const gridTasksOf = (scanId, status = null) => prep("SELECT row, col, task_id, posted_at, status FROM grid_task WHERE scan_id = ? AND (? IS NULL OR status = ?) ORDER BY row, col").all(String(scanId), status, status).map((r) => ({ row: r.row, col: r.col, taskId: r.task_id, postedAt: r.posted_at, status: r.status }));
  const finishGridTask = (scanId, row, col) => prep("UPDATE grid_task SET status = 'done' WHERE scan_id = ? AND row = ? AND col = ?").run(String(scanId), row, col);
  /** Scans still marked running (what a restart finds). */
  const runningScans = () => prep("SELECT * FROM grid_scan WHERE status = 'running' ORDER BY started_at").all().map((r) => scanOut(r));
  /** How far a scan has got: points saved (answered, or failed) of the grid's points. */
  function scanProgress(scan, at = Date.now()) {
    const row = prep("SELECT COUNT(*) AS n, SUM(CASE WHEN suspect IS NOT NULL THEN 1 ELSE 0 END) AS bad FROM grid_point WHERE scan_id = ?").get(scan.id);
    const total = scan.size * scan.size;
    return { answered: row.n, failed: row.bad ?? 0, total, elapsedMs: Math.max(0, (scan.finishedAt ?? at) - scan.startedAt) };
  }

  /** A task of a scheduled list check (maps or Local Finder): written down when posted, finished when its answer is stored. */
  const addListTask = (t) => prep("INSERT OR REPLACE INTO list_task (task_id, kind, project, request, posted_at, status) VALUES (?, ?, ?, ?, ?, 'pending')").run(String(t.taskId), String(t.kind), String(t.project), JSON.stringify(t.request), Math.floor(t.postedAt));
  const pendingListTasks = (kind = null) => prep("SELECT * FROM list_task WHERE status = 'pending' AND (? IS NULL OR kind = ?) ORDER BY posted_at").all(kind, kind).map((r) => ({ taskId: r.task_id, kind: r.kind, project: r.project, request: JSON.parse(r.request), postedAt: r.posted_at }));
  /** Is this DataForSEO task already accounted for: a stored check carries it, or it is written down to be read? */
  const taskKnown = (taskId) =>
    !!prep("SELECT 1 FROM serp_check WHERE task_id = ? LIMIT 1").get(String(taskId)) || !!prep("SELECT 1 FROM list_task WHERE task_id = ? LIMIT 1").get(String(taskId));
  const finishListTask = (taskId) => prep("UPDATE list_task SET status = 'done' WHERE task_id = ?").run(String(taskId));

  function finishScan(id, { status, finishedAt, error = null, cost = null }) {
    prep("UPDATE grid_scan SET status = ?, finished_at = ?, error = ?, cost = COALESCE(?, cost) WHERE id = ?").run(status, Math.floor(finishedAt), error ? String(error).slice(0, 500) : null, cost, String(id));
    if (status === "done" || status === "partial") markGridBaselines();
  }
  /** Mark the earliest finished scan of every keyword that has none marked yet as its baseline. Marked once, never moved. */
  function markGridBaselines() {
    return Number(
      prep(
        `UPDATE grid_scan SET baseline = 1 WHERE rowid IN (
           SELECT (SELECT x.rowid FROM grid_scan x WHERE x.client = g.client AND x.keyword = g.keyword AND x.status IN ('done', 'partial') AND x.source IN ${OWN_SQL} ORDER BY x.started_at, x.rowid LIMIT 1)
           FROM (SELECT DISTINCT client, keyword FROM grid_scan WHERE status IN ('done', 'partial') AND source IN ${OWN_SQL}) g
           WHERE NOT EXISTS (SELECT 1 FROM grid_scan b WHERE b.client = g.client AND b.keyword = g.keyword AND b.baseline = 1))`,
      ).run().changes,
    );
  }

  /**
   * Write an imported scan (docs/PROMPT-GRID-IMPORT.md): `g` is a validated GridImport (src/lib/grid/import.ts), `points` placed on the map
   * ({ row, col, lat, lng, rank }). The same client + keyword + day + source is the same scan: it is written again in place (its own points
   * replaced, nothing else touched). Costs nothing and is never baselined or scheduled. Returns { id, replaced }.
   */
  function importGridScan({ client, g, center, points, importedAt = Date.now() }) {
    const id = `gi_${g.source}_${crypto.createHash("sha1").update([client, kwKey(g.keyword), g.scannedOn, g.source].join("|")).digest("hex").slice(0, 16)}`;
    const before = prep("SELECT aside_at, aside_reason, aside_by FROM grid_scan WHERE id = ?").get(id);
    const replaced = !!before;
    const meta = JSON.stringify({ importedAt, depth: g.depth ?? 20, scannedOn: g.scannedOn, centerFrom: g.center ? "tool" : "pin", missingPoints: g.missing, competitors: g.competitors });
    db.exec("BEGIN");
    try {
      if (replaced) prep("DELETE FROM grid_point WHERE scan_id = ?").run(id); // this scan's own points, written again below
      prep(
        "INSERT OR REPLACE INTO grid_scan (id, client, keyword, center_lat, center_lng, size, spacing, zoom, device, started_at, finished_at, cost, status, source, error, baseline, printed_avg, import_meta) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'desktop', ?, ?, 0, 'done', ?, NULL, 0, ?, ?)",
      ).run(id, String(client), kwKey(g.keyword), center.lat, center.lng, g.size, g.spacingMiles, g.scannedAt, g.scannedAt, g.source, g.averageRank ?? null, meta);
      const ins = prep("INSERT INTO grid_point (scan_id, row, col, lat, lng, rank, top, suspect) VALUES (?, ?, ?, ?, ?, ?, '[]', NULL)");
      for (const p of points) ins.run(id, p.row, p.col, p.lat, p.lng, p.rank ?? null);
      // A re-import of a scan that was set aside leaves it set aside: only a person brings it back.
      if (before?.aside_at != null) prep("UPDATE grid_scan SET aside_at = ?, aside_reason = ?, aside_by = ? WHERE id = ?").run(before.aside_at, before.aside_reason, before.aside_by, id);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { id, replaced };
  }
  /** The tool's competitor table of an imported scan (empty for a scan RankLens made). */
  function importedMeta(id) {
    const r = prep("SELECT import_meta FROM grid_scan WHERE id = ?").get(String(id));
    try {
      return r?.import_meta ? JSON.parse(r.import_meta) : null;
    } catch {
      return null;
    }
  }

  const scanOut = (r) => ({ id: r.id, client: r.client, keyword: r.keyword, center: { lat: r.center_lat, lng: r.center_lng }, size: r.size, spacingMiles: r.spacing, zoom: r.zoom, device: r.device, startedAt: r.started_at, finishedAt: r.finished_at, costUsd: r.cost, status: r.status, source: r.source, ...(isImportedSource(r.source) ? { imported: true, depth: (() => { try { return JSON.parse(r.import_meta || "{}").depth === 100 ? 100 : 20; } catch { return 20; } })(), ...(r.printed_avg != null ? { printedAverageRank: r.printed_avg } : {}) } : {}), ...(r.baseline ? { baseline: true } : {}), ...(r.status === NO_RESULTS_STATUS ? { noResults: true } : {}), ...(r.error ? { error: r.error } : {}), ...(r.widening ? { widening: JSON.parse(r.widening) } : {}), ...(r.aside_at != null ? { setAside: { at: r.aside_at, reason: r.aside_reason ?? null, by: r.aside_by ?? "you" } } : {}) });

  /**
   * A client's scans, newest first, optionally for one keyword. A scan SET ASIDE is left out unless `includeSetAside` is true: every
   * comparison, trend, report, snapshot and MCP read goes through here, so setting one aside hides it from all of them at once.
   */
  const withProgress = (o) => (o.status === "running" ? { ...o, progress: scanProgress(o) } : o);
  function scansOf(client, { keyword = null, limit = 60, includeSetAside = false } = {}) {
    return prep(`SELECT * FROM grid_scan WHERE client = ? AND (? IS NULL OR keyword = ?)${includeSetAside ? "" : " AND aside_at IS NULL"} ORDER BY started_at DESC LIMIT ?`).all(String(client), keyword ? kwKey(keyword) : null, keyword ? kwKey(keyword) : null, limit).map((r) => withProgress(scanOut(r)));
  }
  /** How many scans of a client (of one keyword) are set aside, for "N left out". */
  const asideCount = (client, keyword = null) => Number(prep("SELECT COUNT(*) AS n FROM grid_scan WHERE client = ? AND aside_at IS NOT NULL AND (? IS NULL OR keyword = ?)").get(String(client), keyword ? kwKey(keyword) : null, keyword ? kwKey(keyword) : null).n);
  /**
   * Set a scan aside (aside true: kept, hidden, with a reason) or bring it back (false). Nothing is deleted: the scan, its points and its
   * businesses stay as they were. A running scan cannot be set aside. Every change is written to the log. Returns the scan, or { error }.
   */
  function setScanAside(client, id, aside, { reason = null, by = "you", at = Date.now() } = {}) {
    const r = prep("SELECT * FROM grid_scan WHERE client = ? AND id = ?").get(String(client), String(id));
    if (!r) return { error: "no-such-scan" };
    if (aside && r.status === "running") return { error: "running" };
    const why = aside && reason ? String(reason).trim().slice(0, 300) || null : null;
    if (!!aside === (r.aside_at != null)) return { scan: withProgress(scanOut(r)), changed: false };
    db.exec("BEGIN");
    try {
      if (aside) prep("UPDATE grid_scan SET aside_at = ?, aside_reason = ?, aside_by = ? WHERE id = ?").run(Math.floor(at), why, String(by), r.id);
      else prep("UPDATE grid_scan SET aside_at = NULL, aside_reason = NULL, aside_by = NULL WHERE id = ?").run(r.id);
      prep("INSERT INTO grid_scan_aside_log (client, scan_id, keyword, at, aside, reason, by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(String(client), r.id, r.keyword, Math.floor(at), aside ? 1 : 0, why, String(by));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { scan: scanById(client, r.id), changed: true };
  }

  /**
   * DELETE a map grid scan: its row, points, businesses and open tasks. The ONE delete in RankLens, the owner's own exception for grid scans
   * only (typed DELETE in the app; never the MCP): the caller passes `summary` (the scan's numbers, never its points) and it is written to
   * grid_scan_delete_log in the same transaction, so the Change Log keeps a one-line record. A running scan cannot be deleted.
   * Returns { deleted: true } or { error }.
   */
  function deleteScan(client, id, { summary = {}, by = "you", at = Date.now() } = {}) {
    const r = prep("SELECT id, keyword, status FROM grid_scan WHERE client = ? AND id = ?").get(String(client), String(id));
    if (!r) return { error: "no-such-scan" };
    if (r.status === "running") return { error: "running" };
    db.exec("BEGIN");
    try {
      prep("INSERT INTO grid_scan_delete_log (client, scan_id, keyword, at, by, summary) VALUES (?, ?, ?, ?, ?, ?)").run(String(client), r.id, r.keyword, Math.floor(at), String(by), JSON.stringify(summary).slice(0, 2000));
      prep("DELETE FROM grid_point WHERE scan_id = ?").run(r.id);
      prep("DELETE FROM grid_biz WHERE scan_id = ?").run(r.id);
      prep("DELETE FROM grid_task WHERE scan_id = ?").run(r.id);
      prep("DELETE FROM grid_scan WHERE id = ?").run(r.id);
      markGridBaselines(); // a deleted baseline leaves the keyword without one: its next finished RankLens scan takes it
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { deleted: true, keyword: r.keyword };
  }
  /** The deleted-scan log of a client, oldest first. */
  const deleteLog = (client) =>
    prep("SELECT scan_id, keyword, at, by, summary FROM grid_scan_delete_log WHERE client = ? ORDER BY at, rowid").all(String(client)).map((r) => {
      let summary = {};
      try {
        summary = JSON.parse(r.summary);
      } catch {
        /* keep {} */
      }
      return { scanId: r.scan_id, keyword: r.keyword, at: r.at, by: r.by, summary };
    });
  /**
   * Where businesses are, by the key a scan knows them by (a Google cid, a place id, or "n:" + the name): from the scan's own record, else
   * the shops pulled around the client (market_business), else the businesses seen in stored Maps checks (serp_item, newest wins).
   * Returns { key → { lat, lng } } for the keys it can place.
   */
  function businessLocations(client, keys) {
    const out = {};
    const want = [...new Set(keys.map(String))].filter((k) => k && !k.startsWith("n:"));
    const area = prep("SELECT lat, lng FROM market_business WHERE client = ? AND cid = ? AND lat IS NOT NULL AND lng IS NOT NULL");
    const seen = prep(
      `SELECT i.lat, i.lng FROM serp_item i JOIN serp_check c ON c.id = i.check_id
        WHERE c.project = ? AND c.kind = 'maps' AND i.type = 'maps' AND (i.cid = ? OR i.place_id = ?) AND i.lat IS NOT NULL AND i.lng IS NOT NULL ORDER BY c.checked_at DESC LIMIT 1`,
    );
    for (const k of want) {
      const a = area.get(String(client), k) ?? seen.get(String(client), k, k);
      if (a) out[k] = { lat: a.lat, lng: a.lng };
    }
    return out;
  }
  /**
   * Write re-scored ranks onto a scan's points (`ranks`: [{ row, col, rank }]) and keep the ranks they had in grid_rescore_log, in one transaction.
   * Only the client's rank changes: the businesses, the keys, the suspect marks and the metrics' other inputs stay. Returns how many points changed.
   */
  function rescoreScan(client, scanId, ranks, { by = "claude", at = Date.now(), matchedBy = null, ownKeys = [], beforeMetrics = null, afterMetrics = null } = {}) {
    const sc = prep("SELECT id, keyword FROM grid_scan WHERE client = ? AND id = ?").get(String(client), String(scanId));
    if (!sc) return { error: "no-such-scan" };
    const get = prep("SELECT rank FROM grid_point WHERE scan_id = ? AND row = ? AND col = ?");
    const upd = prep("UPDATE grid_point SET rank = ? WHERE scan_id = ? AND row = ? AND col = ?");
    const was = [];
    db.exec("BEGIN");
    try {
      for (const r of ranks) {
        const cur = get.get(sc.id, r.row, r.col);
        if (!cur || (cur.rank ?? null) === (r.rank ?? null)) continue;
        was.push([r.row, r.col, cur.rank ?? null]);
        upd.run(r.rank ?? null, sc.id, r.row, r.col);
      }
      if (was.length) prep("INSERT INTO grid_rescore_log (client, scan_id, keyword, at, by, matched_by, own_keys, ranks_before, before_metrics, after_metrics) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(String(client), sc.id, sc.keyword, Math.floor(at), String(by), matchedBy, JSON.stringify(ownKeys), JSON.stringify(was), beforeMetrics ? JSON.stringify(beforeMetrics) : null, afterMetrics ? JSON.stringify(afterMetrics) : null);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { changed: was.length };
  }
  /** Put a scan's ranks back to what they were before its newest re-score that is not already undone. Returns { restored: N points } or { error: "nothing-to-undo" }. */
  function undoRescore(client, scanId, { at = Date.now() } = {}) {
    const row = prep("SELECT rowid AS rid, ranks_before FROM grid_rescore_log WHERE client = ? AND scan_id = ? AND restored_at IS NULL ORDER BY at DESC, rowid DESC LIMIT 1").get(String(client), String(scanId));
    if (!row) return { error: "nothing-to-undo" };
    const upd = prep("UPDATE grid_point SET rank = ? WHERE scan_id = ? AND row = ? AND col = ?");
    const was = JSON.parse(row.ranks_before);
    db.exec("BEGIN");
    try {
      for (const [r, c, rank] of was) upd.run(rank, String(scanId), r, c);
      prep("UPDATE grid_rescore_log SET restored_at = ? WHERE rowid = ?").run(Math.floor(at), row.rid);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { restored: was.length };
  }
  /** How many times each scan of a client was re-scored (not undone), for "re-scored" on a scan. */
  const rescoredScans = (client) => Object.fromEntries(prep("SELECT scan_id, COUNT(*) AS n, MAX(at) AS at FROM grid_rescore_log WHERE client = ? AND restored_at IS NULL GROUP BY scan_id").all(String(client)).map((r) => [r.scan_id, { times: r.n, at: r.at }]));

  /** The set-aside / bring-back log of a client, oldest first. */
  const asideLog = (client) => prep("SELECT scan_id, keyword, at, aside, reason, by FROM grid_scan_aside_log WHERE client = ? ORDER BY at, rowid").all(String(client)).map((r) => ({ scanId: r.scan_id, keyword: r.keyword, at: r.at, aside: !!r.aside, reason: r.reason ?? null, by: r.by }));
  function scanById(client, id) {
    const r = prep("SELECT * FROM grid_scan WHERE client = ? AND id = ?").get(String(client), String(id));
    return r ? withProgress(scanOut(r)) : null;
  }
  /** A scan's points and the names of the businesses in them. */
  function scanPoints(id) {
    const notFoundRank = importedMeta(id)?.depth === 100 ? 101 : null;
    // A point scanned before the thin-answer rule (gridScanner: fewer than THIN_ANSWER_MIN businesses) reads as one too, so older scans
    // count the same way. An imported scan's points carry no businesses (top is empty): never thin.
    const points = prep("SELECT row, col, lat, lng, rank, top, suspect, zoom FROM grid_point WHERE scan_id = ? ORDER BY row, col").all(String(id)).map((r) => {
      const top = r.top ? JSON.parse(r.top) : [];
      const n = top.filter(Boolean).length;
      const suspect = r.suspect || (top.length > 0 && n < THIN_ANSWER_MIN ? thinReason(n) : null);
      return { row: r.row, col: r.col, lat: r.lat, lng: r.lng, rank: r.rank, top, ...(notFoundRank ? { notFoundRank } : {}), ...(suspect ? { suspect } : {}), ...(r.zoom != null ? { widenedZoom: r.zoom } : {}) };
    });
    const businesses = Object.fromEntries(prep("SELECT key, title, domain, lat, lng FROM grid_biz WHERE scan_id = ?").all(String(id)).map((r) => [r.key, { title: r.title, domain: r.domain, ...(r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : {}) }]));
    return { points, businesses };
  }
  /**
   * Per keyword, what its map grid scans are, for the Map grid's keyword list: the newest RankLens scan that worked (done or partial), how
   * many there are, and the newest imported one (BrightLocal…). Cheap: no points read.
   */
  function scanKeywords(client) {
    // A scan set aside counts for nothing here (it is left out of every number); only `setAside` says how many are.
    return prep(
      `SELECT keyword,
         MAX(CASE WHEN source IN ${OWN_SQL} AND status IN ('done', 'partial') AND aside_at IS NULL THEN started_at END) AS own_at,
         SUM(CASE WHEN source IN ${OWN_SQL} AND status IN ('done', 'partial') AND aside_at IS NULL THEN 1 ELSE 0 END) AS own_n,
         MAX(CASE WHEN source NOT IN ${OWN_SQL} AND aside_at IS NULL THEN started_at END) AS imported_at,
         MAX(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
         MAX(CASE WHEN source IN ${OWN_SQL} AND status = 'no_results' AND aside_at IS NULL THEN started_at END) AS no_results_at,
         SUM(CASE WHEN aside_at IS NOT NULL THEN 1 ELSE 0 END) AS aside_n
       FROM grid_scan WHERE client = ? GROUP BY keyword`,
    )
      .all(String(client))
      .map((r) => ({ keyword: r.keyword, lastScanAt: r.own_at ?? null, scans: Number(r.own_n) || 0, lastImportedAt: r.imported_at ?? null, running: !!r.running, ...(r.no_results_at != null ? { lastNoResultsAt: r.no_results_at } : {}), ...(r.aside_n ? { setAside: Number(r.aside_n) } : {}) }));
  }
  /** When the owner last opened each keyword on the Map grid screen: { keyword → ms }. Keywords never opened are not listed. */
  const seenOf = (client) => Object.fromEntries(prep("SELECT keyword, seen_at FROM grid_seen WHERE client = ?").all(String(client)).map((r) => [r.keyword, r.seen_at]));
  /** Mark keywords as opened at `at` (never moves a seen time back). `keywords` null: every keyword of the client that has a scan. Returns how many were written. */
  function markSeen(client, keywords, at = Date.now()) {
    const list = keywords ? [...new Set(keywords.map(kwKey).filter(Boolean))] : prep("SELECT DISTINCT keyword FROM grid_scan WHERE client = ?").all(String(client)).map((r) => r.keyword);
    const up = prep("INSERT INTO grid_seen (client, keyword, seen_at) VALUES (?, ?, ?) ON CONFLICT (client, keyword) DO UPDATE SET seen_at = MAX(seen_at, excluded.seen_at)");
    for (const k of list) up.run(String(client), k, Math.floor(at));
    return list.length;
  }
  /** Running scans of one client, each with how far it has got (answered, of which failed, of the grid's points). One read for the whole client. */
  const runningScansOf = (client) => prep("SELECT * FROM grid_scan WHERE client = ? AND status = 'running' ORDER BY started_at").all(String(client)).map((r) => withProgress(scanOut(r)));
  /** When each keyword was last scanned (a finished scan counts), for the weekly switch: { keyword → ms }. */
  function lastScans(client) {
    return Object.fromEntries(prep(`SELECT keyword, MAX(started_at) AS at FROM grid_scan WHERE client = ? AND status IN ('done', 'partial', 'running') AND source IN ${OWN_SQL} GROUP BY keyword`).all(String(client)).map((r) => [r.keyword, r.at]));
  }
  /** The newest scans of one keyword (any status), newest first: what the weekly rule reads (a failed scan counts, so it is never re-bought in a loop). */
  const recentScans = (client, keyword, limit = 8) => prep(`SELECT id, status, started_at, aside_at FROM grid_scan WHERE client = ? AND keyword = ? AND source IN ${OWN_SQL} ORDER BY started_at DESC LIMIT ?`).all(String(client), kwKey(keyword), limit).map((r) => ({ id: r.id, status: r.status, startedAt: r.started_at, ...(r.aside_at != null ? { setAside: true } : {}) }));
  /**
   * Past scans marked 'failed' whose EVERY point says "Google Maps listed no businesses" (at least 95% of the grid's points are stored, none with an
   * answer) were an answer, not a failure: they become 'no_results' with the reason. ONLY the status and the error text change; the scan, its points,
   * its cost and its dates stay as they were. Idempotent (a second run finds nothing). Returns the scans changed.
   */
  function markNoResultsScans() {
    const rows = prep(
      `SELECT s.id, s.size, COUNT(*) AS n, SUM(CASE WHEN p.suspect = ? THEN 1 ELSE 0 END) AS empty
         FROM grid_scan s JOIN grid_point p ON p.scan_id = s.id
        WHERE s.status = 'failed' GROUP BY s.id`,
    ).all(NO_BUSINESSES_REASON);
    const upd = prep("UPDATE grid_scan SET status = 'no_results', error = ? WHERE id = ? AND status = 'failed'");
    let n = 0;
    for (const r of rows) {
      const total = r.size * r.size;
      if (r.empty === r.n && r.n >= Math.ceil(total * NO_RESULTS_SHARE)) n += Number(upd.run(noResultsReason(r.empty, total), r.id).changes);
    }
    return n;
  }
  /** A scan left "running" by a restart can never finish: mark it, keeping what it holds. */
  function failStaleScans(before, reason = "the server restarted while it ran") {
    return Number(prep("UPDATE grid_scan SET status = 'failed', finished_at = ?, error = ? WHERE status = 'running' AND started_at < ?").run(Date.now(), reason, before).changes);
  }


  // --- every shop in the area (phase L3) -------------------------------------------------------------------------

  /** Store a pull's businesses; a shop already stored keeps its first_seen. Returns the ones that are NEW to the store, in order. */
  function putArea(client, at, shops, { total = null, cost = 0, radiusKm = null, categories = [] } = {}) {
    const sel = prep("SELECT 1 FROM market_business WHERE client = ? AND cid = ?");
    const ins = prep("INSERT INTO market_business (client, cid, title, category, categories, rating, reviews, claimed, domain, phone, address, lat, lng, listed_since, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const upd = prep("UPDATE market_business SET title = ?, category = ?, categories = ?, rating = ?, reviews = ?, claimed = ?, domain = ?, phone = ?, address = ?, lat = ?, lng = ?, listed_since = COALESCE(?, listed_since), last_seen = ? WHERE client = ? AND cid = ?");
    const fresh = [];
    db.exec("BEGIN");
    try {
      for (const b of shops) {
        const vals = [b.title, b.category ?? null, JSON.stringify(b.categories ?? []), b.rating ?? null, b.reviews ?? null, b.claimed == null ? null : b.claimed ? 1 : 0, b.domain ?? null, b.phone ?? null, b.address ?? null, b.lat ?? null, b.lng ?? null];
        if (sel.get(String(client), String(b.cid))) upd.run(...vals, b.listedSince ?? null, Math.floor(at), String(client), String(b.cid));
        else {
          ins.run(String(client), String(b.cid), ...vals, b.listedSince ?? null, Math.floor(at), Math.floor(at));
          fresh.push(b);
        }
      }
      prep("INSERT OR REPLACE INTO area_pull (client, at, found, total, cost, radius_km, categories) VALUES (?, ?, ?, ?, ?, ?, ?)").run(String(client), Math.floor(at), shops.length, total, Number(cost) || 0, radiusKm, JSON.stringify(categories));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return fresh;
  }
  const areaOut = (r) => ({ cid: r.cid, title: r.title, ...(r.category ? { category: r.category } : {}), categories: r.categories ? JSON.parse(r.categories) : [], ...(r.rating != null ? { rating: r.rating } : {}), ...(r.reviews != null ? { reviews: r.reviews } : {}), ...(r.claimed != null ? { claimed: !!r.claimed } : {}), domain: r.domain ?? null, ...(r.phone ? { phone: r.phone } : {}), ...(r.address ? { address: r.address } : {}), ...(r.lat != null ? { lat: r.lat, lng: r.lng } : {}), listedSince: r.listed_since ?? null, firstSeen: r.first_seen, lastSeen: r.last_seen });
  /** Every stored business of a client seen in the newest pull. */
  function areaShops(client) {
    const last = prep("SELECT MAX(at) AS at FROM area_pull WHERE client = ?").get(String(client))?.at;
    if (last == null) return [];
    return prep("SELECT * FROM market_business WHERE client = ? AND last_seen >= ? ORDER BY COALESCE(reviews, 0) DESC, title").all(String(client), last).map(areaOut);
  }
  /** The pulls of a client, newest first. */
  const areaPulls = (client, limit = 24) => prep("SELECT at, found, total, cost, radius_km, categories FROM area_pull WHERE client = ? ORDER BY at DESC LIMIT ?").all(String(client), limit).map((r) => ({ at: r.at, found: r.found, total: r.total, costUsd: r.cost, radiusKm: r.radius_km, categories: JSON.parse(r.categories || "[]") }));
  /** When the first pull was made (a shop first seen after it is "new"), or null. */
  const firstAreaPull = (client) => prep("SELECT MIN(at) AS at FROM area_pull WHERE client = ?").get(String(client))?.at ?? null;


  // --- search volume per city (phase D) ----------------------------------------------------------------------------

  /** Write a task down: `pending` when posted (waiting for its answer), `failed` (with why) when the post itself was refused or errored: the wait-a-day and stop-after-two rules then apply. */
  function addVolumeTask(t) {
    prep("INSERT INTO kw_task (id, client, place, level, location_code, location_name, keywords, posted_at, status, cost, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(String(t.id), String(t.client), String(t.place), t.level, t.locationCode, String(t.locationName), JSON.stringify(t.keywords), Math.floor(t.postedAt), t.status === "failed" ? "failed" : "pending", Number(t.cost) || 0, t.error ? String(t.error).slice(0, 300) : null);
  }
  const taskOut = (r) => ({ id: r.id, client: r.client, place: r.place, level: r.level, locationCode: r.location_code, locationName: r.location_name, keywords: JSON.parse(r.keywords), postedAt: r.posted_at, status: r.status, costUsd: r.cost, collectedAt: r.collected_at, error: r.error });
  /** Tasks waiting for their answer (optionally one client's), oldest first. */
  const pendingVolumeTasks = (client = null) => prep("SELECT * FROM kw_task WHERE status = 'pending' AND (? IS NULL OR client = ?) ORDER BY posted_at").all(client, client).map(taskOut);
  const volumeTasks = (client, limit = 20) => prep("SELECT * FROM kw_task WHERE client = ? ORDER BY posted_at DESC LIMIT ?").all(String(client), limit).map(taskOut);
  function finishVolumeTask(id, status, at, error = null) {
    prep("UPDATE kw_task SET status = ?, collected_at = ?, error = ? WHERE id = ?").run(status, Math.floor(at), error ? String(error).slice(0, 300) : null, String(id));
  }
  /** Store the answers of a task (a keyword answered again is replaced). */
  function putVolumes(client, rows, { locationName, level, at, place = "" }) {
    const up = prep("INSERT OR REPLACE INTO kw_volume2 (client, keyword, place, location_name, level, volume, cpc, competition, monthly, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const hasNumber = prep("SELECT 1 AS x FROM kw_volume2 WHERE client = ? AND keyword = ? AND place = ? AND volume IS NOT NULL");
    db.exec("BEGIN");
    try {
      for (const r of rows) {
        // "No data" never replaces a real number stored before (a month's task that found nothing, or was never asked the wider area, is not a reason to forget last month's).
        if (r.volume == null && hasNumber.get(String(client), kwKey(r.keyword), String(place))) continue;
        up.run(String(client), kwKey(r.keyword), String(place), String(locationName), level, r.volume ?? null, r.cpc ?? null, r.competition ?? null, r.monthly?.length ? JSON.stringify(r.monthly) : null, Math.floor(at));
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  const volumesOf = (client) => prep("SELECT keyword, place, location_name, level, volume, cpc, competition, monthly, fetched_at FROM kw_volume2 WHERE client = ?").all(String(client)).map((r) => ({ keyword: r.keyword, place: r.place, locationName: r.location_name, level: r.level, volume: r.volume, cpc: r.cpc, competition: r.competition, monthly: r.monthly ? JSON.parse(r.monthly) : [], fetchedAt: r.fetched_at }));

  // --- screenshots (phase R) ---------------------------------------------------------------------

  const shotOut = (r) => ({ checkId: r.check_id, client: r.client, keyword: r.keyword, location: r.location, device: r.device, checkedAt: r.checked_at, shotAt: r.shot_at, sha256: r.sha256, bytes: r.bytes, contentType: r.content_type, source: r.source, cost: r.cost });
  /** One check row as stored (no items unless `items` says how many to read), or null. */
  const checkRow = (id, items = 0) => {
    const r = prep("SELECT * FROM serp_check WHERE id = ?").get(String(id));
    return r ? { ...rowOut(r, items), project: r.project } : null;
  };
  /** Keep a screenshot's row; a check already shot is left as it was (returns false). */
  function addShot(r) {
    const info = prep("INSERT OR IGNORE INTO serp_shot (check_id, client, keyword, location, device, checked_at, shot_at, sha256, bytes, content_type, source, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      String(r.checkId), String(r.client), kwKey(r.keyword), r.location ?? null, r.device ?? null, Math.floor(r.checkedAt), Math.floor(r.shotAt), String(r.sha256), r.bytes ?? null, r.contentType ?? null, String(r.source || "manual"), Number(r.cost) || 0,
    );
    return info.changes > 0;
  }
  const shotOf = (checkId) => {
    const r = prep("SELECT * FROM serp_shot WHERE check_id = ?").get(String(checkId));
    return r ? shotOut(r) : null;
  };
  /** A client's screenshots, newest first. */
  const shotsOf = (client, { from = 0, limit = 100 } = {}) => prep("SELECT * FROM serp_shot WHERE client = ? AND shot_at >= ? ORDER BY shot_at DESC LIMIT ?").all(String(client), Math.floor(from), limit).map(shotOut);
  /** Every keyword of this client with at least one picture (first pictures are taken once per keyword). */
  const shotKeywords = (client) => new Set(prep("SELECT DISTINCT keyword FROM serp_shot WHERE client = ?").all(String(client)).map((r) => r.keyword));
  /** When this client's monthly report set was last taken (0 = never). */
  const lastShotSetAt = (client) => prep("SELECT MAX(shot_at) AS at FROM serp_shot WHERE client = ? AND source = 'set'").get(String(client))?.at ?? 0;

  // --- the change log ----------------------------------------------------------------------------

  /** Store changes; one already stored (same id) is left alone. Returns how many were new. */
  function addEvents(events) {
    const ins = prep("INSERT OR IGNORE INTO serp_event (id, project, keyword, location, device, kind, severity, check_id, at, day, who, summary, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    let n = 0;
    db.exec("BEGIN");
    try {
      for (const e of events) {
        const r = ins.run(String(e.id), String(e.project), kwKey(e.keyword), e.location ?? null, e.device ?? null, e.kind, e.severity, e.checkId ?? null, Math.floor(e.at), e.day, e.who ?? null, String(e.summary).slice(0, 1000), e.detail ? JSON.stringify(e.detail) : null);
        n += Number(r.changes);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return n;
  }

  /** A client's changes in a time range, newest first. */
  function events(project, { from = 0, to = Date.now(), keyword = null, limit = 5000, kindPrefix = null } = {}) {
    // kindPrefix ("gbp_") filters in the query, before the limit: filtering after it dropped older profile changes on a busy client.
    return prep("SELECT * FROM serp_event WHERE project = ? AND at BETWEEN ? AND ? AND (? IS NULL OR keyword = ?) AND (? IS NULL OR substr(kind, 1, length(?)) = ?) ORDER BY at DESC, id LIMIT ?")
      .all(String(project), from, to, keyword ? kwKey(keyword) : null, keyword ? kwKey(keyword) : null, kindPrefix, kindPrefix, kindPrefix, limit)
      .map((r) => ({
        id: r.id,
        project: r.project,
        keyword: r.keyword,
        kind: r.kind,
        severity: r.severity,
        at: r.at,
        day: r.day,
        checkId: r.check_id,
        ...(r.location ? { location: r.location } : {}),
        ...(r.device ? { device: r.device } : {}),
        summary: r.summary,
        ...(r.who ? { who: r.who } : {}),
        ...(r.detail ? { detail: JSON.parse(r.detail) } : {}),
      }));
  }

  /** How many different keywords had a good check on each UTC day (the denominator for "many moved at once"). */
  function checkedByDay(project, { from = 0, to = Date.now() } = {}) {
    const out = new Map();
    for (const r of prep(
      `SELECT strftime('%Y-%m-%d', checked_at / 1000, 'unixepoch') AS d, COUNT(DISTINCT keyword) AS n FROM serp_check WHERE project = ? AND kind = 'organic' AND error IS NULL AND suspect IS NULL AND aside_at IS NULL AND checked_at BETWEEN ? AND ? GROUP BY d`,
    ).all(String(project), from, to)) out.set(r.d, r.n);
    return out;
  }

  /** Is this a change of this client's, or one of its days (`day|<project>|<yyyy-mm-dd>`)? */
  const eventExists = (id, project) => String(id).startsWith(`day|${project}|`) || !!prep("SELECT 1 FROM serp_event WHERE id = ? AND project = ?").get(String(id), String(project));

  const firstCheckAt = (project) => prep("SELECT MIN(checked_at) AS at FROM serp_check WHERE project = ? AND error IS NULL AND suspect IS NULL AND aside_at IS NULL").get(String(project))?.at ?? null;

  /** A person's note on a change (or a day). Only the fields given are changed. `reviewed`: true marks it reviewed now, false clears it. */
  function setNote(id, project, { note, reviewed, action, annotationId } = {}, by = null, now = Date.now()) {
    const cur = prep("SELECT * FROM serp_event_note WHERE id = ?").get(String(id));
    const next = {
      note: note !== undefined ? (note === null || note === "" ? null : String(note).slice(0, 4000)) : (cur?.note ?? null),
      reviewed_at: reviewed === undefined ? (cur?.reviewed_at ?? null) : reviewed ? (cur?.reviewed_at ?? now) : null,
      action: action !== undefined ? (action === null || action === "" ? null : String(action).slice(0, 2000)) : (cur?.action ?? null),
      annotation_id: annotationId !== undefined ? (annotationId || null) : (cur?.annotation_id ?? null),
    };
    prep(
      `INSERT INTO serp_event_note (id, project, note, reviewed_at, action, annotation_id, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET note = excluded.note, reviewed_at = excluded.reviewed_at, action = excluded.action, annotation_id = excluded.annotation_id, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).run(String(id), String(project), next.note, next.reviewed_at, next.action, next.annotation_id, now, by);
    return { id: String(id), note: next.note, reviewedAt: next.reviewed_at, action: next.action, annotationId: next.annotation_id, updatedAt: now, updatedBy: by };
  }

  /** Every note of a client, by change (or day) id. */
  function notes(project) {
    const out = {};
    for (const r of prep("SELECT * FROM serp_event_note WHERE project = ?").all(String(project))) {
      out[r.id] = { note: r.note, reviewedAt: r.reviewed_at, action: r.action, annotationId: r.annotation_id, updatedAt: r.updated_at, updatedBy: r.updated_by };
    }
    return out;
  }

  const projectsWithChecks = () => prep("SELECT DISTINCT project FROM serp_check").all().map((r) => r.project);

  function stats() {
    const c = prep("SELECT COUNT(*) AS n, MIN(checked_at) AS first, MAX(checked_at) AS last FROM serp_check").get();
    return { checks: c.n, first: c.first ?? null, last: c.last ?? null, bytes: (() => { try { return fs.statSync(file).size; } catch { return null; } })() };
  }

  // --- competitors' backlinks ------------------------------------------------------------------

  /** Start an import (rows follow in chunks; nothing counts until commitImport). */
  function beginImport({ id, project, competitor, tool, report, fileName = null, asOf = null, source = "file", now = Date.now() }) {
    const dom = host(competitor);
    if (!id || !project || !dom) throw new Error("an import needs an id, a client and a competitor domain");
    if (!["backlinks", "refdomains"].includes(report)) throw new Error('report must be "backlinks" or "refdomains"');
    prep("INSERT INTO bl_import (id, project, competitor, tool, report, file_name, as_of, started_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      String(id),
      String(project),
      dom,
      String(tool),
      report,
      fileName,
      asOf,
      now,
      source,
    );
    return { id: String(id), competitor: dom };
  }

  /** Add rows to an open import. Rows without a referring domain are skipped. Returns how many were stored. */
  function addLinkRows(importId, rows) {
    const imp = prep("SELECT * FROM bl_import WHERE id = ?").get(String(importId));
    if (!imp) throw new Error("no such import");
    if (imp.complete) throw new Error("that import is already committed");
    const ins = prep("INSERT INTO bl_link (import_id, source_domain, source_url, target_url, anchor, nofollow, link_type, first_seen, last_seen, lost, dr, traffic, links, rank, spam, page_rank, placement) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const s = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
    const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    let n = 0;
    db.exec("BEGIN");
    try {
      for (const r of rows) {
        const d = host(r.sourceDomain || r.sourceUrl);
        if (!d) continue;
        ins.run(String(importId), d, s(r.sourceUrl, 2000), s(r.targetUrl, 2000), s(r.anchor, 500), r.nofollow == null ? null : r.nofollow ? 1 : 0, s(r.linkType, 40), s(r.firstSeen, 10), s(r.lastSeen, 10), r.lost ? 1 : 0, num(r.domainRating), num(r.domainTraffic), num(r.linkCount), num(r.rank), r.isSpam ? 100 : num(r.spamScore), num(r.pageRank), PLACEMENTS.includes(r.placement) ? r.placement : null);
        n++;
      }
      prep("UPDATE bl_import SET rows = rows + ? WHERE id = ?").run(n, String(importId));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return n;
  }

  /**
   * Make an import count. The older imports of the same competitor + tool + report stop being current (kept as history).
   * Refused when the file is another site's links (its rows point elsewhere, or its file name names another site): it would replace
   * the competitor's real links (detaillounge.com's file saved as roughrate.com's, 2026-10-29). The import stays unfinished (never
   * counted); `anyway` commits it after the person has said so.
   */
  function commitImport(importId, { anyway = false } = {}) {
    const imp = prep("SELECT * FROM bl_import WHERE id = ?").get(String(importId));
    if (!imp) throw new Error("no such import");
    if (!anyway && !imp.complete) {
      const rows = prep("SELECT target_url AS targetUrl FROM bl_link WHERE import_id = ? LIMIT 5000").all(String(importId));
      const wrong = wrongSite({ fileName: imp.file_name, rows }, imp.competitor);
      if (wrong) return { ok: false, code: "wrong-site", id: imp.id, competitor: imp.competitor, found: wrong.site, by: wrong.by, share: wrong.share, message: `This file is ${whoseWords(wrong)}, not ${imp.competitor}'s. Not saved.` };
    }
    prep("UPDATE bl_import SET complete = 1 WHERE id = ?").run(String(importId));
    return { id: imp.id, competitor: imp.competitor, rows: imp.rows };
  }

  /**
   * The current imports for a client (or one competitor): the latest complete one per competitor + tool + report —
   * except that a referring-domains import is retired by a NEWER links import from the same tool for the same
   * competitor (the links carry the same domains, plus anchors and rel).
   */
  function currentImports(project, competitor = null) {
    const rows = prep(
      `SELECT * FROM bl_import i WHERE project = ? AND complete = 1 AND (? IS NULL OR competitor = ?) AND started_at = (
         SELECT MAX(started_at) FROM bl_import x WHERE x.project = i.project AND x.competitor = i.competitor AND x.tool = i.tool AND x.report = i.report AND x.complete = 1)`,
    ).all(String(project), competitor ? host(competitor) : null, competitor ? host(competitor) : null);
    return rows.filter((r) => r.report !== "refdomains" || !rows.some((o) => o.report === "backlinks" && o.competitor === r.competitor && o.tool === r.tool && o.started_at > r.started_at));
  }

  /**
   * Each current competitor's links merged across tools (server/competitorLinks.mjs: which imports count, the key, how fields merge),
   * as [{ merged, imports }] by competitor. Cached by the ids of the imports it came from: a committed import never changes.
   */
  const mergeCache = new Map();
  const MERGE_CACHE_MAX_LINKS = 100_000;
  function mergedFor(project, competitor = null) {
    const byComp = new Map();
    for (const imp of currentImports(project, competitor)) (byComp.get(imp.competitor) ?? byComp.set(imp.competitor, []).get(imp.competitor)).push(imp);
    return [...byComp.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([comp, imports]) => {
        const key = `${project}|${comp}|${imports.map((i) => i.id).sort().join(",")}`;
        let merged = mergeCache.get(key);
        if (merged) mergeCache.delete(key);
        else merged = mergeCompetitor(comp, imports, (id) => prep("SELECT source_domain, source_url, target_url, anchor, nofollow, link_type, first_seen, last_seen, lost, dr, traffic, links, rank, spam, page_rank, placement FROM bl_link WHERE import_id = ?").all(id));
        mergeCache.set(key, merged);
        // Kept small by LINKS, not by count: 24 competitors of 20,000 links each would hold ~480,000 merged links in memory on a 4 GB shared plan
        // (the 2026-10-27 outage was memory). Oldest out first; the one just read always stays.
        let held = 0;
        for (const m of mergeCache.values()) held += m.recs.length;
        while (mergeCache.size > 1 && (mergeCache.size > 24 || held > MERGE_CACHE_MAX_LINKS)) {
          const oldest = mergeCache.keys().next().value;
          held -= mergeCache.get(oldest).recs.length;
          mergeCache.delete(oldest);
        }
        return { merged, imports };
      });
  }

  /**
   * Per competitor, from its current imports: referring domains, links, dofollow share (of links with a rel), the tools it came from, and
   * when. Each link once, whichever tools found it (a link Ahrefs and DataForSEO both have is one link), each referring domain once.
   * `tools` is one entry per tool with its date and rows; `imports` is the import list as before.
   */
  function competitorSummaries(project) {
    return mergedFor(project).map(({ merged, imports }) => summaryOf(merged, imports));
  }

  /** Every complete competitor import of a client, newest first (`current`: it is one the totals count; the rest are history). */
  function competitorImports(project, competitor = null) {
    const current = new Set(currentImports(project, competitor).map((i) => i.id));
    return prep("SELECT id, competitor, tool, report, file_name, as_of, rows, started_at, source FROM bl_import WHERE project = ? AND complete = 1 AND (? IS NULL OR competitor = ?) ORDER BY started_at DESC, id")
      .all(String(project), competitor ? host(competitor) : null, competitor ? host(competitor) : null)
      .map((i) => ({ id: i.id, competitor: i.competitor, tool: i.tool, report: i.report, rows: i.rows, asOf: i.as_of, at: i.started_at, source: i.source, fileName: i.file_name, current: current.has(i.id) }));
  }

  /**
   * Every referring domain of the client's competitors: which competitors it links to, links, best DR, a few anchors. Counted once across
   * tools (a link two tools found is one link, one anchor use, one dofollow).
   */
  function competitorDomains(project, { competitor = null, limit = 5000 } = {}) {
    const out = new Map();
    for (const { merged } of mergedFor(project, competitor)) {
      for (const [domain, st] of merged.domainStats) {
        const e = out.get(domain) ?? { domain, competitors: new Map(), dr: null, rank: null, spam: null, firstSeen: null };
        if (st.spam != null && (e.spam == null || st.spam > e.spam)) e.spam = st.spam;
        if (st.rank != null && (e.rank == null || st.rank > e.rank)) e.rank = st.rank;
        if (st.dr != null && (e.dr == null || st.dr > e.dr)) e.dr = st.dr;
        if (st.firstSeen && (!e.firstSeen || st.firstSeen < e.firstSeen)) e.firstSeen = st.firstSeen;
        out.set(domain, e);
      }
      for (const r of merged.recs) {
        const e = out.get(r.sourceDomain);
        const c = e.competitors.get(merged.competitor) ?? { links: 0, refLinks: 0, dofollow: 0, anchors: new Map(), targets: new Set(), pages: new Map(), fromBacklinks: false };
        // Links counted from a backlinks export; a referring-domains export only says how many it has.
        if (r.pageLevel) c.links++;
        else c.refLinks = Math.max(c.refLinks, r.linkCount ?? 0);
        if (r.pageLevel && r.nofollow === false) c.dofollow++;
        if (r.anchor) c.anchors.set(r.anchor, (c.anchors.get(r.anchor) ?? 0) + 1);
        if (r.targetUrl) c.targets.add(r.targetUrl);
        // The competitor pages this site links to, one entry each with its links and anchors (a referring-domains report has no target: none).
        if (r.pageLevel) c.fromBacklinks = true;
        if (r.pageLevel && r.targetUrl) {
          const pg = c.pages.get(r.targetUrl) ?? { links: 0, anchors: new Map() };
          pg.links++;
          if (r.anchor) pg.anchors.set(r.anchor, (pg.anchors.get(r.anchor) ?? 0) + 1);
          c.pages.set(r.targetUrl, pg);
        }
        e.competitors.set(merged.competitor, c);
      }
    }
    return [...out.values()]
      .map((e) => ({
        domain: e.domain,
        dr: e.dr,
        rank: e.rank,
        spam: e.spam,
        firstSeen: e.firstSeen,
        competitors: [...e.competitors.entries()].map(([d, c]) => ({
          domain: d,
          links: c.links || c.refLinks,
          dofollow: c.dofollow,
          anchors: [...c.anchors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a, n]) => ({ anchor: a, links: n })),
          targets: [...c.targets].slice(0, 3),
          // Additive (2026-10-21): where on the competitor's site this site links: the pages with most links first, with their anchors.
          // `pageCount` is how many different pages; `pagesKnown` is false for a referring-domains report (no target) or links without one.
          pages: [...c.pages.entries()]
            .sort((a, b) => b[1].links - a[1].links || a[0].localeCompare(b[0]))
            .slice(0, 5)
            .map(([url, pg]) => ({ url, links: pg.links, anchors: [...pg.anchors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([anchor, links]) => ({ anchor, links })) })),
          pageCount: c.pages.size,
          pagesKnown: c.pages.size > 0,
          refdomainsOnly: !c.fromBacklinks,
        })),
      }))
      .sort((a, b) => b.competitors.length - a.competitors.length || (b.dr ?? -1) - (a.dr ?? -1) || (b.rank ?? -1) - (a.rank ?? -1) || a.domain.localeCompare(b.domain))
      .slice(0, limit);
  }

  /** One competitor's links (for anchors), from its current backlinks imports. */
  function competitorLinks(project, competitor, { limit = 50000 } = {}) {
    const imps = currentImports(project, competitor).filter((i) => i.report === "backlinks");
    const toolOf = new Map(imps.map((i) => [i.id, i.tool]));
    const ids = imps.map((i) => i.id);
    const out = [];
    for (const id of ids) {
      for (const r of prep("SELECT source_domain, source_url, target_url, anchor, nofollow, link_type, dr, traffic, rank, spam, first_seen, last_seen, lost, page_rank, placement FROM bl_link WHERE import_id = ? LIMIT ?").all(id, limit)) {
        // One row per import, so a link two tools found is listed twice (each with its `tool`): the app's old callers read it this way. The merged read is mergedFor / GET …/links?merge=1.
        out.push({ sourceDomain: r.source_domain, sourceUrl: r.source_url, targetUrl: r.target_url, anchor: r.anchor ?? "", nofollow: r.nofollow == null ? undefined : !!r.nofollow, linkType: r.link_type, dr: r.dr, traffic: r.traffic ?? null, rank: r.rank ?? null, spamScore: r.spam ?? null, tool: toolOf.get(id), firstSeen: r.first_seen, lastSeen: r.last_seen ?? null, lost: !!r.lost, pageRank: r.page_rank ?? null, placement: r.placement ?? null });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  /** Keep one internal-link post (contract §14.2) as received; never overwrites. A post with the same bytes is kept once. Returns { id, duplicate }. */
  function addInternal(project, { crawledAt, receivedAt = Date.now(), body }) {
    const text = JSON.stringify(body);
    const hash = crypto.createHash("sha256").update(text).digest("hex");
    const old = prep("SELECT id FROM comp_internal WHERE project = ? AND hash = ?").get(String(project), hash);
    if (old) return { id: Number(old.id), duplicate: true };
    const r = prep("INSERT INTO comp_internal (project, crawled_at, received_at, hash, body) VALUES (?, ?, ?, ?, ?)").run(String(project), Number(crawledAt), Number(receivedAt), hash, text);
    return { id: Number(r.lastInsertRowid), duplicate: false };
  }

  /** The posts kept for a client, newest crawl first. With `keyword`, the newest post that has that keyword is first (and `current` is it). */
  function internalOf(project, { keyword = null, limit = 20 } = {}) {
    const rows = prep("SELECT id, crawled_at, received_at, body FROM comp_internal WHERE project = ? ORDER BY crawled_at DESC, id DESC LIMIT ?")
      .all(String(project), keyword == null ? limit : 400)
      .map((r) => ({ id: r.id, crawledAt: r.crawled_at, receivedAt: r.received_at, body: JSON.parse(r.body) }));
    if (keyword == null) return rows;
    const want = kwKey(keyword);
    return rows.filter((r) => r.body.keywords.some((k) => kwKey(k.keyword) === want)).slice(0, limit);
  }

  /** When a competitor was last pulled from a tool (a committed import, file or API), or null. */
  function lastImportAt(project, competitor, tool) {
    const r = prep("SELECT MAX(started_at) AS at FROM bl_import WHERE project = ? AND competitor = ? AND tool = ? AND complete = 1").get(String(project), host(competitor), String(tool));
    return r?.at ?? null;
  }

  return { file, db, addCheck, has, latest, newestCheck, history, positions, lastChecked, emptyOrganic, failedChecks, lastDesktopBoxes, lastGood, mapsListings, putProfile, latestProfiles, profileHistory, addReviews, reviewsOf, reviewCounts, addPosts, postsOf, postCids, gbpRuns, markGbpRun, createScan, importGridScan, importedMeta, addGridPoints, addScanCost, setWidening, scanKeywords, seenOf, markSeen, runningScansOf, addGridTasks, gridTasksOf, finishGridTask, runningScans, scanProgress, addListTask, pendingListTasks, finishListTask, taskKnown, finishScan, markGridBaselines, scansOf, asideCount, setScanAside, asideLog, rescoreScan, undoRescore, rescoredScans, deleteScan, deleteLog, businessLocations, scanById, scanPoints, lastScans, failStaleScans, recentScans, markNoResultsScans, addVolumeTask, pendingVolumeTasks, volumeTasks, finishVolumeTask, putVolumes, volumesOf, checkRow, addShot, shotOf, shotsOf, shotKeywords, lastShotSetAt, putArea, areaShops, areaPulls, firstAreaPull, suspectsBefore, markSuspect, checkById, setCheckAside, checkAsideLog, checkAsideCount, checksToJudge, wrappedResults, googleDomainResults, applyWrappedDomains, noteCheck, removeStrayChecks, goodChecksSince, organicChecksAfter, lastCheckCursor, checksBetween, addEvents, events, checkedByDay, eventExists, firstCheckAt, setNote, notes, scheduledChecks, projectsWithChecks, stats, lastImportAt, beginImport, addLinkRows, commitImport, currentImports, mergedFor, competitorSummaries, competitorImports, competitorDomains, competitorLinks, addInternal, internalOf, close: () => db.close() };
}
