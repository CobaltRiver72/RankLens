// ---------------------------------------------------------------------------
// The backlink store: every parsed backlink row a client's exports ever held, in its own SQLite file
// (STATE_DIR/backlinks/backlinks.sqlite) instead of the vault.
//
// Why here and not the vault: the vault is ONE JSON file every browser uploads whole and every reader downloads. On 2026-10-27, 193 imports
// (~338,000 rows, ~1.6 KB each) took it past what a browser can save (the upload cap) and past what a reader can hold (V8 cannot build a string
// over ~512 MB, so the MCP's table read and the LinkMap reads threw). Search Console moved out the same way (gscStore.mjs).
//
//   backlink_import   one row per import: the record the app keeps (tool, report, as-of, content hash, row count...) whole in `json`, whether
//                     all its rows have arrived (`complete`), and whether a newer import replaced it (`retired_at`). NOTHING is ever deleted:
//                     a replaced or removed import is retired, its rows stay, and reads skip it.
//   backlink_row      one row per parsed link, the app's BacklinkRow whole in `json`, with the fields a read filters on pulled out and
//                     indexed: client, import, tool, source domain, source URL key, target URL key.
//   project_rev       a counter per client, bumped by every write, so a reader can tell "unchanged since I read it" with one tiny query.
//   backlink_meta     small facts (when the vault's rows were moved here).
//
// A row is keyed by its id: storing it twice is a no-op-or-replace, so a retried chunk, a second browser holding the same rows, and the
// one-time move from the vault can each run twice without making a duplicate.
//
// Reads never build one big array: `iterRows` hands rows out one at a time (the stream route writes them as they come), and every other read
// is paged. The sizes involved: 338,000 rows now, a few thousand more per import.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS backlink_import (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  tool TEXT,
  report_type TEXT,
  as_of TEXT,
  imported_at INTEGER,
  content_hash TEXT,
  declared_rows INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0,
  retired_at INTEGER,
  retired_by TEXT,
  source TEXT,
  json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS backlink_import_project ON backlink_import (project, retired_at);
CREATE TABLE IF NOT EXISTS backlink_row (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  import_id TEXT NOT NULL,
  project TEXT NOT NULL,
  tool TEXT,
  granularity TEXT,
  source_domain TEXT,
  source_url_key TEXT,
  target_url_key TEXT,
  json TEXT NOT NULL
);
-- covering for the two things done per import: rows in order (seq) and a check of every id (the move's verification), neither touching the row itself
CREATE INDEX IF NOT EXISTS backlink_row_import ON backlink_row (import_id, seq, id);
CREATE INDEX IF NOT EXISTS backlink_row_domain ON backlink_row (project, source_domain);
CREATE INDEX IF NOT EXISTS backlink_row_domain_any ON backlink_row (source_domain);
CREATE INDEX IF NOT EXISTS backlink_row_source ON backlink_row (project, source_url_key);
CREATE INDEX IF NOT EXISTS backlink_row_target ON backlink_row (project, target_url_key);
CREATE TABLE IF NOT EXISTS project_rev (project TEXT PRIMARY KEY, rev INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS backlink_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** Most rows one paged read returns. */
export const MAX_PAGE = 5000;
/** Most rows one chunk write takes (the browser sends 2,000). */
export const MAX_CHUNK = 10_000;

const s = (v) => (v == null ? null : String(v));

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openBacklinkStore(file) {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    return { ok: true, store: create(db, file, DatabaseSync) };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function create(db, file, DatabaseSync) {
  const prepared = new Map();
  const prep = (sql) => {
    let st = prepared.get(sql);
    if (!st) prepared.set(sql, (st = db.prepare(sql)));
    return st;
  };
  const tx = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  };
  const bump = (project) => prep("INSERT INTO project_rev (project, rev) VALUES (?, 1) ON CONFLICT(project) DO UPDATE SET rev = rev + 1").run(String(project));
  const parse = (r) => JSON.parse(r.json);
  const importOut = (r) => ({
    ...JSON.parse(r.json),
    id: r.id,
    projectId: r.project,
    complete: !!r.complete,
    storedRows: r.stored ?? undefined,
    retiredAt: r.retired_at ?? undefined,
  });

  const liveImports = "i.retired_at IS NULL AND i.complete = 1";

  const store = {
    file,
    db,

    // --- writes ------------------------------------------------------------------------------------------------------------------

    /**
     * Record (or update) an import. `rec` is the app's BacklinkImport; it is stored whole. An import that is not yet complete stays
     * invisible to reads until `commitImport`. A second call with the same id keeps `complete` and `retired_at` as they are.
     */
    upsertImport(rec, { source = "app" } = {}) {
      if (!rec || typeof rec.id !== "string" || !rec.id) throw Object.assign(new Error("an import needs an id"), { code: "bad-import" });
      if (typeof rec.projectId !== "string" || !rec.projectId) throw Object.assign(new Error("an import needs a projectId"), { code: "bad-import" });
      tx(() => {
        const prev = prep("SELECT tool FROM backlink_import WHERE id = ?").get(rec.id);
        prep(
          `INSERT INTO backlink_import (id, project, tool, report_type, as_of, imported_at, content_hash, declared_rows, source, json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET tool = excluded.tool, report_type = excluded.report_type, as_of = excluded.as_of,
             imported_at = excluded.imported_at, content_hash = excluded.content_hash, declared_rows = excluded.declared_rows, json = excluded.json`,
        ).run(rec.id, rec.projectId, s(rec.tool), s(rec.reportType), s(rec.asOf), Number.isFinite(rec.importedAt) ? Math.floor(rec.importedAt) : null, s(rec.contentHash), Math.max(0, Math.floor(Number(rec.rowCount) || 0)), source, JSON.stringify(rec));
        // Rows stored under a stub (made while a move ran, before the import's record was read) take the import's tool. Only when it changed: this is
        // a write of every row of the import.
        if (prev && prev.tool !== s(rec.tool)) prep("UPDATE backlink_row SET tool = ? WHERE import_id = ?").run(s(rec.tool), rec.id);
        bump(rec.projectId);
      });
    },

    /** Store rows of one import. A row with an id already stored replaces it. Returns { added, stored } (stored: this import's rows now). */
    addRows(importId, rows) {
      const imp = prep("SELECT id, project, tool FROM backlink_import WHERE id = ?").get(String(importId));
      if (!imp) throw Object.assign(new Error("no such import: send the import record first"), { code: "no-import" });
      if (!Array.isArray(rows) || rows.length > MAX_CHUNK) throw Object.assign(new Error(`rows must be a list of at most ${MAX_CHUNK}`), { code: "bad-rows" });
      const ins = prep(
        `INSERT INTO backlink_row (id, import_id, project, tool, granularity, source_domain, source_url_key, target_url_key, json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET import_id = excluded.import_id, project = excluded.project, tool = excluded.tool, granularity = excluded.granularity,
           source_domain = excluded.source_domain, source_url_key = excluded.source_url_key, target_url_key = excluded.target_url_key, json = excluded.json`,
      );
      let added = 0;
      tx(() => {
        for (const r of rows) {
          if (!r || typeof r.id !== "string" || !r.id) throw Object.assign(new Error("every row needs an id"), { code: "bad-rows" });
          // A row belongs to the import it is sent under, whatever it says itself: the project and import are the server's to set.
          const row = { ...r, importId: imp.id, projectId: imp.project };
          added += Number(ins.run(row.id, imp.id, imp.project, imp.tool, s(row.granularity), s(row.sourceDomainKey), s(row.sourceUrlKey), s(row.targetUrlKey), JSON.stringify(row)).changes);
        }
        bump(imp.project);
      });
      return { added, stored: store.storedRows(imp.id) };
    },

    /**
     * Mark an import complete once its rows are all here. `rowCount` must equal the rows stored (the count the browser parsed): a chunk that
     * never arrived is an error, not a quietly shorter import. `retire` lists imports this one replaces; they are retired in the same step.
     */
    commitImport(importId, { rowCount, retire = [] } = {}) {
      const imp = prep("SELECT id, project FROM backlink_import WHERE id = ?").get(String(importId));
      if (!imp) throw Object.assign(new Error("no such import"), { code: "no-import" });
      const stored = store.storedRows(imp.id);
      if (rowCount !== undefined && Number(rowCount) !== stored) {
        throw Object.assign(new Error(`import ${imp.id} has ${stored} rows stored but ${rowCount} were sent`), { code: "count-mismatch", stored, sent: Number(rowCount) });
      }
      tx(() => {
        prep("UPDATE backlink_import SET complete = 1, declared_rows = ? WHERE id = ?").run(stored, imp.id);
        for (const id of retire) {
          if (id !== imp.id) prep("UPDATE backlink_import SET retired_at = ?, retired_by = ? WHERE id = ? AND project = ? AND retired_at IS NULL").run(Date.now(), imp.id, String(id), imp.project);
        }
        bump(imp.project);
      });
      return { stored };
    },

    /** Retire an import (a replaced or removed one): its rows stay stored and are skipped by reads. */
    retireImport(importId, by = "removed") {
      const imp = prep("SELECT project FROM backlink_import WHERE id = ?").get(String(importId));
      if (!imp) return false;
      tx(() => {
        prep("UPDATE backlink_import SET retired_at = ?, retired_by = ? WHERE id = ? AND retired_at IS NULL").run(Date.now(), String(by), String(importId));
        bump(imp.project);
      });
      return true;
    },

    // --- reads -------------------------------------------------------------------------------------------------------------------

    storedRows: (importId) => Number(prep("SELECT count(*) AS n FROM backlink_row WHERE import_id = ?").get(String(importId)).n),

    /** One import's record (with how many rows are stored), or null. */
    getImport(importId) {
      const r = prep("SELECT i.*, (SELECT count(*) FROM backlink_row WHERE import_id = i.id) AS stored FROM backlink_import i WHERE i.id = ?").get(String(importId));
      return r ? importOut(r) : null;
    },

    /** A client's imports with how many rows each holds. `all: true` includes retired and incomplete ones. */
    imports(project, { all = false } = {}) {
      const rows = prep(
        `SELECT i.*, (SELECT count(*) FROM backlink_row WHERE import_id = i.id) AS stored FROM backlink_import i
         WHERE i.project = ? ${all ? "" : "AND i.retired_at IS NULL AND i.complete = 1"} ORDER BY i.imported_at, i.id`,
      ).all(String(project));
      return rows.map(importOut);
    },

    /** Every import of every client with its stored row count: the state a browser compares its own copy against, and the migration's check. */
    allImportStates() {
      return prep(
        `SELECT i.id, i.project, i.tool, i.report_type, i.as_of, i.declared_rows, i.complete, i.retired_at,
                (SELECT count(*) FROM backlink_row WHERE import_id = i.id) AS stored FROM backlink_import i ORDER BY i.project, i.imported_at, i.id`,
      )
        .all()
        .map((r) => ({ id: r.id, projectId: r.project, tool: r.tool, reportType: r.report_type, asOf: r.as_of, declaredRows: r.declared_rows, storedRows: r.stored, complete: !!r.complete, retired: r.retired_at != null }));
    },

    /** Stored rows per client (live imports only), and per import. */
    countsByProject() {
      return prep(`SELECT r.project AS project, count(*) AS n FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE ${liveImports} GROUP BY r.project`).all().map((r) => ({ projectId: r.project, rows: Number(r.n) }));
    },
    totalRows: () => Number(prep("SELECT count(*) AS n FROM backlink_row").get().n),

    /** The client's write counter: unchanged means nothing was written since a reader last looked. */
    rev: (project) => Number(prep("SELECT rev FROM project_rev WHERE project = ?").get(String(project))?.rev ?? 0),

    /**
     * Rows one at a time, in import then row order — for a stream that must not hold the list. `importIds` limits it to those imports (retired or not,
     * as asked); without it, every live import of the client.
     */
    *iterRows(project, { importIds = null } = {}) {
      if (importIds) {
        const q = prep("SELECT json FROM backlink_row WHERE import_id = ? ORDER BY seq");
        for (const id of importIds) {
          const own = prep("SELECT 1 AS x FROM backlink_import WHERE id = ? AND project = ?").get(String(id), String(project));
          if (!own) continue;
          for (const r of q.iterate(String(id))) yield parse(r);
        }
        return;
      }
      const q = prep(`SELECT r.json AS json FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE r.project = ? AND ${liveImports} ORDER BY r.import_id, r.seq`);
      for (const r of q.iterate(String(project))) yield parse(r);
    },

    /** The raw JSON text of each row (no parse), for a stream that writes them straight out. */
    *iterRowJson(project, { importIds = null } = {}) {
      if (importIds) {
        const q = prep("SELECT json FROM backlink_row WHERE import_id = ? ORDER BY seq");
        for (const id of importIds) {
          const own = prep("SELECT 1 AS x FROM backlink_import WHERE id = ? AND project = ?").get(String(id), String(project));
          if (!own) continue;
          for (const r of q.iterate(String(id))) yield r.json;
        }
        return;
      }
      const q = prep(`SELECT r.json AS json FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE r.project = ? AND ${liveImports} ORDER BY r.import_id, r.seq`);
      for (const r of q.iterate(String(project))) yield r.json;
    },

    /**
     * One page of a client's rows. Keyset paging on `after` (the last `seq` of the page before): stable while rows arrive.
     * Filters: importId, sourceDomain, sourceUrlKey, targetUrlKey, tool, granularity, q (a substring of the source URL key or the anchor).
     */
    rowsPage(project, { importId = null, sourceDomain = null, sourceUrlKey = null, targetUrlKey = null, tool = null, granularity = null, q = null, after = 0, limit = 1000, includeRetired = false } = {}) {
      const lim = Math.min(Math.max(1, Math.floor(limit) || 1000), MAX_PAGE);
      const where = ["r.project = ?", "r.seq > ?"];
      const args = [String(project), Math.max(0, Math.floor(after) || 0)];
      if (!includeRetired) where.push(liveImports);
      if (importId) (where.push("r.import_id = ?"), args.push(String(importId)));
      if (sourceDomain) (where.push("r.source_domain = ?"), args.push(String(sourceDomain)));
      if (sourceUrlKey) (where.push("r.source_url_key = ?"), args.push(String(sourceUrlKey)));
      if (targetUrlKey) (where.push("r.target_url_key = ?"), args.push(String(targetUrlKey)));
      if (tool) (where.push("r.tool = ?"), args.push(String(tool)));
      if (granularity) (where.push("r.granularity = ?"), args.push(String(granularity)));
      if (q) {
        where.push("(instr(lower(r.source_url_key), ?) > 0 OR instr(lower(r.json), ?) > 0)");
        const needle = String(q).toLowerCase();
        args.push(needle, needle);
      }
      const rows = db.prepare(`SELECT r.seq AS seq, r.json AS json FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE ${where.join(" AND ")} ORDER BY r.seq LIMIT ?`).all(...args, lim + 1);
      const more = rows.length > lim;
      const page = more ? rows.slice(0, lim) : rows;
      return { rows: page.map(parse), next: more ? page[page.length - 1].seq : null };
    },

    /** How many rows match the same filters (live imports only). */
    countRows(project, { importId = null, sourceDomain = null, sourceUrlKey = null, targetUrlKey = null, tool = null } = {}) {
      const where = ["r.project = ?", liveImports];
      const args = [String(project)];
      if (importId) (where.push("r.import_id = ?"), args.push(String(importId)));
      if (sourceDomain) (where.push("r.source_domain = ?"), args.push(String(sourceDomain)));
      if (sourceUrlKey) (where.push("r.source_url_key = ?"), args.push(String(sourceUrlKey)));
      if (targetUrlKey) (where.push("r.target_url_key = ?"), args.push(String(targetUrlKey)));
      if (tool) (where.push("r.tool = ?"), args.push(String(tool)));
      return Number(db.prepare(`SELECT count(*) AS n FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE ${where.join(" AND ")}`).get(...args).n);
    },

    /** Per source domain: rows and distinct source URLs, for a client's live imports. Paged by the domain name. */
    domainSummary(project, { after = "", limit = 500 } = {}) {
      const lim = Math.min(Math.max(1, Math.floor(limit) || 500), MAX_PAGE);
      const rows = prep(
        `SELECT r.source_domain AS domain, count(*) AS rows, count(DISTINCT r.source_url_key) AS urls FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id
         WHERE r.project = ? AND ${liveImports} AND r.source_domain > ? GROUP BY r.source_domain ORDER BY r.source_domain LIMIT ?`,
      ).all(String(project), String(after ?? ""), lim + 1);
      const more = rows.length > lim;
      const page = (more ? rows.slice(0, lim) : rows).map((r) => ({ domain: r.domain, rows: Number(r.rows), urls: Number(r.urls) }));
      return { domains: page, next: more ? page[page.length - 1].domain : null };
    },

    /**
     * Which of these source domains have rows (live imports), and in which clients: { present: [domain…], clients: { domain: [{ projectId, rows, links }] } }.
     * `project` limits it to one client. For marking a site spam: which clients it is in is asked across all of them, without reading their rows.
     */
    domainLookup(names, { project = null } = {}) {
      const list = [...new Set((names ?? []).map((n) => String(n).toLowerCase()).filter(Boolean))].slice(0, 200);
      const clients = {};
      const present = [];
      for (const d of list) {
        const rows = project
          ? prep(`SELECT r.project AS project, count(*) AS rows, count(DISTINCT r.source_url_key) AS links FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE r.source_domain = ? AND r.project = ? AND ${liveImports} GROUP BY r.project`).all(d, String(project))
          : prep(`SELECT r.project AS project, count(*) AS rows, count(DISTINCT r.source_url_key) AS links FROM backlink_row r JOIN backlink_import i ON i.id = r.import_id WHERE r.source_domain = ? AND ${liveImports} GROUP BY r.project`).all(d);
        if (rows.length) {
          present.push(d);
          clients[d] = rows.map((r) => ({ projectId: r.project, rows: Number(r.rows), links: Number(r.links) }));
        }
      }
      return { present, clients };
    },

    // --- meta, size, backup --------------------------------------------------------------------------------------------------------

    meta(key) {
      return prep("SELECT value FROM backlink_meta WHERE key = ?").get(String(key))?.value ?? null;
    },
    setMeta(key, value) {
      prep("INSERT INTO backlink_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(key), String(value));
    },
    sizeBytes() {
      try {
        return fs.statSync(file).size + (fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size : 0);
      } catch {
        return 0;
      }
    },

    /** A verified copy of the store (VACUUM INTO + quick_check). The daily and offsite copies use backupPaced (gscBackup.mjs) instead, off the main thread. */
    backupTo(dest) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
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
    },
    close: () => db.close(),
  };
  return store;
}
