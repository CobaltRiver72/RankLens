// ---------------------------------------------------------------------------
// The page watch's store (server/pageWatch.mjs): its own SQLite file, STATE_DIR/watch/watch.sqlite. Every weekly read of a tracked
// page is kept for good, and every change found between two reads (docs/DATA-PLAN.md §2.1, §4). Small: a few hundred bytes a read.
//
//   pw_snapshot  one row per fetch of a page: what it said (title, meta description, H1, words, schema types, canonical, internal
//                links) or why nothing was read (status, error). The first good read of a page is its baseline: no change is claimed.
//   pw_change    one row per change between two good reads, with before → after. A change is a timeline event.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS pw_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  url TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  status INTEGER,
  final_url TEXT,
  error TEXT,
  title TEXT,
  meta TEXT,
  h1 TEXT,
  h1_count INTEGER,
  words INTEGER,
  schema TEXT,
  canonical TEXT,
  internal_links INTEGER,
  noindex INTEGER NOT NULL DEFAULT 0,
  baseline INTEGER NOT NULL DEFAULT 0,
  source TEXT                       -- target | top: why the page is watched
);
CREATE INDEX IF NOT EXISTS pw_snapshot_page ON pw_snapshot (client, url, fetched_at);
CREATE TABLE IF NOT EXISTS pw_change (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  url TEXT NOT NULL,
  at INTEGER NOT NULL,
  day TEXT NOT NULL,
  field TEXT NOT NULL,
  kind TEXT NOT NULL,
  before TEXT,
  after TEXT,
  summary TEXT NOT NULL,
  snapshot_id INTEGER
);
CREATE INDEX IF NOT EXISTS pw_change_client ON pw_change (client, at);
`;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const j = (v) => (v == null ? null : JSON.stringify(v));
const p = (s) => {
  try {
    return s == null ? null : JSON.parse(s);
  } catch {
    return null;
  }
};

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openPageWatchStore(file) {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    return { ok: true, store: create(db, file) };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function create(db, file) {
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };

  const snapOut = (r) => ({
    id: r.id,
    client: r.client,
    url: r.url,
    fetchedAt: r.fetched_at,
    status: r.status,
    finalUrl: r.final_url,
    error: r.error,
    title: r.title,
    meta: r.meta,
    h1: r.h1,
    h1Count: r.h1_count,
    words: r.words,
    schema: p(r.schema) ?? [],
    canonical: r.canonical,
    internalLinks: r.internal_links,
    noindex: !!r.noindex,
    baseline: !!r.baseline,
    source: r.source,
  });
  const changeOut = (r) => ({ id: r.id, client: r.client, url: r.url, at: r.at, day: r.day, field: r.field, kind: r.kind, before: r.before, after: r.after, summary: r.summary, snapshotId: r.snapshot_id });

  return {
    file,
    db,

    /** Store one read of a page. `facts` null = nothing was read (see `error`/`status`). Returns the stored snapshot. */
    addSnapshot({ client, url, fetchedAt, status = null, finalUrl = null, error = null, facts = null, baseline = false, source = null }) {
      const r = prep(
        "INSERT INTO pw_snapshot (client, url, fetched_at, status, final_url, error, title, meta, h1, h1_count, words, schema, canonical, internal_links, noindex, baseline, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(String(client), String(url), Math.floor(fetchedAt), status, finalUrl, error ? String(error).slice(0, 300) : null, facts?.title ?? null, facts?.meta ?? null, facts?.h1 ?? null, facts?.h1Count ?? null, facts?.words ?? null, facts ? j(facts.schema ?? []) : null, facts?.canonical ?? null, facts?.internalLinks ?? null, facts?.noindex ? 1 : 0, baseline ? 1 : 0, source);
      return this.snapshot(Number(r.lastInsertRowid));
    },
    snapshot: (id) => {
      const r = prep("SELECT * FROM pw_snapshot WHERE id = ?").get(id);
      return r ? snapOut(r) : null;
    },
    /** The newest read of the page that got its facts (a 200 page), or null. */
    lastGood: (client, url) => {
      const r = prep("SELECT * FROM pw_snapshot WHERE client = ? AND url = ? AND words IS NOT NULL ORDER BY fetched_at DESC, id DESC LIMIT 1").get(String(client), String(url));
      return r ? snapOut(r) : null;
    },
    /** The newest attempt at the page, good or not. */
    lastAttempt: (client, url) => {
      const r = prep("SELECT * FROM pw_snapshot WHERE client = ? AND url = ? ORDER BY fetched_at DESC, id DESC LIMIT 1").get(String(client), String(url));
      return r ? snapOut(r) : null;
    },
    /** The last few attempts, newest first (to see a run of failures). */
    recentAttempts: (client, url, n = 3) => prep("SELECT * FROM pw_snapshot WHERE client = ? AND url = ? ORDER BY fetched_at DESC, id DESC LIMIT ?").all(String(client), String(url), n).map(snapOut),

    /** Store changes found between two reads; one with the same id is stored once. Returns how many were new. */
    addChanges(changes) {
      const ins = prep("INSERT OR IGNORE INTO pw_change (id, client, url, at, day, field, kind, before, after, summary, snapshot_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      let n = 0;
      db.exec("BEGIN");
      try {
        for (const c of changes) n += Number(ins.run(c.id, c.client, c.url, Math.floor(c.at), dayOf(c.at), c.field, c.kind, c.before ?? null, c.after ?? null, String(c.summary).slice(0, 600), c.snapshotId ?? null).changes);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return n;
    },
    /** A client's changes, newest first, optionally of one page or within a window. */
    changes(client, { from = 0, to = Date.now() + 1, url = null, limit = 500 } = {}) {
      return prep("SELECT * FROM pw_change WHERE client = ? AND at BETWEEN ? AND ? AND (? IS NULL OR url = ?) ORDER BY at DESC, id LIMIT ?").all(String(client), Math.floor(from), Math.floor(to), url, url, limit).map(changeOut);
    },
    /** Every watched page of a client with its newest good read, its newest attempt and how many changes it has had. */
    pages(client) {
      const urls = prep("SELECT DISTINCT url FROM pw_snapshot WHERE client = ? ORDER BY url").all(String(client)).map((r) => r.url);
      return urls.map((url) => ({ url, good: this.lastGood(client, url), attempt: this.lastAttempt(client, url), changes: Number(prep("SELECT COUNT(*) AS n FROM pw_change WHERE client = ? AND url = ?").get(String(client), url).n) }));
    },
    stats() {
      return { snapshots: Number(prep("SELECT COUNT(*) AS n FROM pw_snapshot").get().n), changes: Number(prep("SELECT COUNT(*) AS n FROM pw_change").get().n), clients: Number(prep("SELECT COUNT(DISTINCT client) AS n FROM pw_snapshot").get().n) };
    },
    close: () => db.close(),
  };
}
