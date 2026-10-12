// ---------------------------------------------------------------------------
// The history store (docs/ISSUES-HISTORY-PLAN.md §1): its own SQLite file, STATE_DIR/history/history.sqlite. One row per change to an issue,
// kept for good: the issue, the client, the day and time, who (you / Claude / LinkMap / a check), what changed and the before and after.
//
//   issue_event   one row per change. Changes made in the app and by Claude are written HERE, by the server, when the save lands
//                 (the vault code hands over the issue rows before and after), so nothing depends on the app remembering to log.
//                 A row from the app or the MCP is never changed or deleted (SQLite triggers refuse it); the rows made by the one-time
//                 backfill (source "backfill" / "backup") may be replaced when it is run again.
//   history_meta  small facts about the store (when the backfill ran).
//
// Also here: `createIssueRecorder` (what the vault's save hook calls), `createHistoryBackfill` (today's rows, then the daily backups, once)
// and `createHistoryApi` (/api/history/*). The pure parts (the diff, the words, the backfill's event-making) are src/lib/issues/history.ts.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { backfillEvents, diffIssue } from "../src/lib/issues/history.ts";
import { issueTimelineEvents } from "../src/lib/issues/timeline.ts";
import { tableSpans } from "./vaultPatch.mjs";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS issue_event (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL,
  client TEXT NOT NULL,
  at INTEGER NOT NULL,
  day TEXT NOT NULL,
  who TEXT NOT NULL,
  kind TEXT NOT NULL,
  field TEXT,
  before TEXT,
  after TEXT,
  note TEXT,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS issue_event_client ON issue_event (client, at);
CREATE INDEX IF NOT EXISTS issue_event_issue ON issue_event (issue_id, at);
CREATE TABLE IF NOT EXISTS history_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- LinkMap's crawls (docs/LINKMAP-API-CONTRACT.md §12): one row per crawl taken, with what was answered (a re-post replays it), and the affected
-- pages of each crawl-found issue as of its newest crawl (up to 200: kept here, not in the vault).
CREATE TABLE IF NOT EXISTS finding_crawl (
  client TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  crawled_at INTEGER NOT NULL,
  engine TEXT,
  pages INTEGER NOT NULL,
  complete INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  reply TEXT NOT NULL,
  PRIMARY KEY (client, snapshot_id)
);
CREATE INDEX IF NOT EXISTS finding_crawl_time ON finding_crawl (client, crawled_at);
CREATE TABLE IF NOT EXISTS finding_page (
  issue_id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  crawled_at INTEGER NOT NULL,
  total INTEGER NOT NULL,
  fix TEXT,
  items TEXT NOT NULL
);
-- History is kept for good: what the app and Claude changed is never edited or removed. (The backfill's own rows can be replaced.)
CREATE TRIGGER IF NOT EXISTS issue_event_keep_update BEFORE UPDATE ON issue_event BEGIN SELECT RAISE(ABORT, 'issue history is never changed'); END;
CREATE TRIGGER IF NOT EXISTS issue_event_keep_delete BEFORE DELETE ON issue_event WHEN OLD.source IN ('app', 'mcp') BEGIN SELECT RAISE(ABORT, 'issue history is never deleted'); END;
`;

const out = (r) => ({ id: r.id, issueId: r.issue_id, client: r.client, at: r.at, day: r.day, who: r.who, kind: r.kind, field: r.field, before: r.before, after: r.after, note: r.note, source: r.source });
const MAX_EVENTS = 100_000;

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openHistoryStore(file) {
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
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  return {
    file,
    db,

    /** Store events; one with an id already stored is left alone. Returns how many were new. */
    addEvents(events) {
      const ins = prep("INSERT OR IGNORE INTO issue_event (id, issue_id, client, at, day, who, kind, field, before, after, note, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      let n = 0;
      db.exec("BEGIN");
      try {
        for (const e of events) n += Number(ins.run(e.id, e.issueId, String(e.client), Math.floor(e.at), e.day, e.who, e.kind, e.field ?? null, e.before ?? null, e.after ?? null, e.note ?? null, e.source).changes);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return n;
    },
    /** A client's events, oldest first, optionally of one issue or inside a window. */
    events(client, { issueId = null, from = 0, to = Number.MAX_SAFE_INTEGER, limit = MAX_EVENTS } = {}) {
      return prep("SELECT * FROM issue_event WHERE client = ? AND at BETWEEN ? AND ? AND (? IS NULL OR issue_id = ?) ORDER BY at, rowid LIMIT ?").all(String(client), Math.floor(from), Math.floor(to), issueId, issueId, Math.min(limit, MAX_EVENTS)).map(out);
    },
    /** Every client's events (for a fleet view), oldest first. */
    allEvents({ from = 0, to = Number.MAX_SAFE_INTEGER, limit = MAX_EVENTS } = {}) {
      return prep("SELECT * FROM issue_event WHERE at BETWEEN ? AND ? ORDER BY at, rowid LIMIT ?").all(Math.floor(from), Math.floor(to), Math.min(limit, MAX_EVENTS)).map(out);
    },
    /** Ids of the issues that have an event from the app or the MCP (changes recorded as they happened). */
    liveIssueIds() {
      return new Set(prep("SELECT DISTINCT issue_id FROM issue_event WHERE source IN ('app', 'mcp')").all().map((r) => r.issue_id));
    },
    /** Remove what an earlier backfill wrote (never the app's or the MCP's rows), so it can be written again from better sources. */
    clearBackfill() {
      return Number(prep("DELETE FROM issue_event WHERE source IN ('backfill', 'backup')").run().changes);
    },
    // --- LinkMap's crawls (src/lib/issues/findings.ts, server/findings.mjs) ---------------------------------------------------------
    /** A crawl already taken, with the reply it got, or null. */
    crawl(client, snapshotId) {
      const r = prep("SELECT * FROM finding_crawl WHERE client = ? AND snapshot_id = ?").get(String(client), String(snapshotId));
      if (!r) return null;
      return { client: r.client, snapshotId: r.snapshot_id, crawledAt: r.crawled_at, engine: r.engine, pages: r.pages, complete: !!r.complete, receivedAt: r.received_at, reply: JSON.parse(r.reply) };
    },
    addCrawl(client, c, reply, receivedAt = Date.now()) {
      prep("INSERT OR IGNORE INTO finding_crawl (client, snapshot_id, crawled_at, engine, pages, complete, received_at, reply) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(String(client), c.snapshotId, Math.floor(c.crawledAt), c.engine ?? null, c.pages, c.complete ? 1 : 0, Math.floor(receivedAt), JSON.stringify(reply));
    },
    /** When the newest crawl taken was made (epoch ms), or null. */
    newestCrawlAt(client) {
      return prep("SELECT MAX(crawled_at) AS t FROM finding_crawl WHERE client = ?").get(String(client)).t ?? null;
    },
    /** The page count of the newest COMPLETE crawl made at or before `at`, or null. */
    prevCompletePages(client, at) {
      return prep("SELECT pages FROM finding_crawl WHERE client = ? AND complete = 1 AND crawled_at <= ? ORDER BY crawled_at DESC LIMIT 1").get(String(client), Math.floor(at))?.pages ?? null;
    },
    setPages(issueId, { client, snapshotId, crawledAt, total, fix = null, items }) {
      prep("INSERT INTO finding_page (issue_id, client, snapshot_id, crawled_at, total, fix, items) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(issue_id) DO UPDATE SET client = excluded.client, snapshot_id = excluded.snapshot_id, crawled_at = excluded.crawled_at, total = excluded.total, fix = excluded.fix, items = excluded.items").run(String(issueId), String(client), snapshotId, Math.floor(crawledAt), total, fix, JSON.stringify(items ?? []));
    },
    /** The affected pages of a crawl-found issue as of its newest crawl, or null. */
    pages(issueId) {
      const r = prep("SELECT * FROM finding_page WHERE issue_id = ?").get(String(issueId));
      return r ? { issueId: r.issue_id, client: r.client, snapshotId: r.snapshot_id, crawledAt: r.crawled_at, total: r.total, fix: r.fix, items: JSON.parse(r.items) } : null;
    },
    meta(key, dflt = null) {
      const r = prep("SELECT value FROM history_meta WHERE key = ?").get(String(key));
      if (!r) return dflt;
      try {
        return JSON.parse(r.value);
      } catch {
        return dflt;
      }
    },
    setMeta(key, value) {
      prep("INSERT INTO history_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(key), JSON.stringify(value));
    },
    stats() {
      const bySource = Object.fromEntries(prep("SELECT source, COUNT(*) AS n FROM issue_event GROUP BY source").all().map((r) => [r.source, Number(r.n)]));
      return { events: Object.values(bySource).reduce((a, b) => a + b, 0), bySource, clients: Number(prep("SELECT COUNT(DISTINCT client) AS n FROM issue_event").get().n), oldest: prep("SELECT MIN(day) AS d FROM issue_event").get().d ?? null };
    },

    /** A consistent copy of the whole file to `dest`, taken while the store stays live (the daily off-site backup reads it). Renamed into place only once it checks out. */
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
}

// --- the save hook ---------------------------------------------------------------------------------------------------------------------

const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));

/** The issue rows in a table's raw bytes (an array of rows), or [] when it is empty or unreadable. */
function parseRows(buf) {
  if (!buf || !buf.length) return [];
  try {
    const v = JSON.parse(Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf));
    return Array.isArray(v) ? v.filter((r) => r && typeof r === "object" && typeof r.id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The rows that differ between two copies of the issue table, as { before, after } (before null for a new row). A row missing from `next`
 * is ignored: an issue is never deleted, and a save that lacks one is not a change to it.
 */
export function changedIssueRows(prevBuf, nextBuf) {
  if (prevBuf && nextBuf && Buffer.isBuffer(prevBuf) && Buffer.isBuffer(nextBuf) && prevBuf.equals(nextBuf)) return [];
  const prev = new Map(parseRows(prevBuf).map((r) => [r.id, r]));
  const pairs = [];
  for (const after of parseRows(nextBuf)) {
    const before = prev.get(after.id) ?? null;
    if (!before || canon(before) !== canon(after)) pairs.push({ before, after });
  }
  return pairs;
}

/**
 * What the vault calls when a save lands (server/vaultCore.mjs `onIssueRows`). Never throws: a failure here must not fail the save it
 * describes, which has already been published.
 * @param {{ store: { addEvents(e: object[]): number }, now?: () => number, log?: Pick<Console, "warn"> }} o
 */
export function createIssueRecorder({ store, now = Date.now, log = console }) {
  const record = (pairs, source, actor) => {
    const at = now();
    const events = [];
    for (const { before, after } of pairs) events.push(...diffIssue(before, after, { at, source, actor, newId: () => crypto.randomUUID() }));
    return events.length ? store.addEvents(events) : 0;
  };
  return {
    /**
     * @param {{ source: "app" | "mcp", prev?: Buffer | null, next?: Buffer | null, results?: Array<{ table: string, status: string, before: object | null, after: object | null }>, actor?: string | null }} change
     * app: the issue table's bytes before and after a whole-vault save. mcp: the results of a patch.
     */
    onIssueRows(change) {
      try {
        if (change.source === "mcp") {
          const pairs = (change.results ?? []).filter((r) => r.table === "issue" && (r.status === "inserted" || r.status === "updated") && r.after).map((r) => ({ before: r.before ?? null, after: r.after }));
          return record(pairs, "mcp", change.actor);
        }
        return record(changedIssueRows(change.prev ?? null, change.next ?? null), "app", change.actor);
      } catch (e) {
        log.warn(`[history] could not record an issue change: ${e?.message || e}`);
        return 0;
      }
    },
  };
}

// --- the one-time backfill ---------------------------------------------------------------------------------------------------------------

/** The issue rows inside a whole vault file's bytes. */
export function issueRowsOfVault(buf) {
  const t = tableSpans(buf);
  const s = t?.spans.get("issue");
  return s ? parseRows(buf.subarray(s.start, s.end)) : [];
}

const BACKUP_DAY = /(\d{4}-\d{2}-\d{2})T/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Today's issues get a "created" event from their first-seen day, and the copies of the register in the vault's backups are read once to
 * recover earlier status changes where they differ (each such event is marked "from backups"). The copies come from this disk's vault
 * backups and, when the off-server copy is set up, from its sets (one at a time, paced, unpacked into a scratch file).
 * @param {{
 *   store: ReturnType<typeof create>,
 *   current: () => Promise<object[]>,                         // today's issue rows
 *   backupsDir?: string,                                      // the vault's local backups
 *   offsite?: { configured?: boolean, completeSets(): Promise<{ date: string }[]>, get(key: string): Promise<ReadableStream> } | null,
 *   scratchDir?: string, mbps?: number, maxSets?: number,
 *   now?: () => Date, log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createHistoryBackfill({ store, current, backupsDir = null, offsite = null, scratchDir = null, mbps = 8, maxSets = 40, now = () => new Date(), log = console }) {
  let running = null;

  async function fromLocal(seen) {
    if (!backupsDir) return [];
    const names = (await fsp.readdir(backupsDir).catch(() => [])).filter((n) => /^ranklens-vault\..*\.json(\.gz)?$/.test(n) && BACKUP_DAY.test(n)).sort();
    const copies = [];
    for (const n of names) {
      const day = BACKUP_DAY.exec(n)[1];
      if (seen.has(day)) continue;
      try {
        const started = Date.now();
        const raw = await fsp.readFile(path.join(backupsDir, n));
        const buf = n.endsWith(".gz") ? await new Promise((res, rej) => zlib.gunzip(raw, { maxOutputLength: 1024 ** 3 }, (e, b) => (e ? rej(e) : res(b)))) : raw;
        copies.push({ day, issues: issueRowsOfVault(buf) });
        seen.add(day);
        // Paced like the off-server copies: about 90 local copies of ~80 MB each, read at full speed, would hold the shared disk
        // (20 MB/s, three websites) for minutes (PM review, 2026-10-09).
        const due = (raw.length / (mbps * 1e6)) * 1000 - (Date.now() - started);
        if (due > 5) await sleep(due);
      } catch (e) {
        log.warn(`[history] ${n} could not be read: ${e?.message || e}`);
      }
      await sleep(50);
    }
    return copies;
  }

  async function fromOffsite(seen) {
    if (!offsite || offsite.configured === false || !scratchDir) return { copies: [], ok: false };
    let sets;
    try {
      sets = (await offsite.completeSets()).map((s) => s.date).sort().slice(-maxSets);
    } catch (e) {
      log.warn(`[history] the off-server sets could not be listed: ${e?.message || e}`);
      return { copies: [], ok: false };
    }
    await fsp.mkdir(scratchDir, { recursive: true });
    const copies = [];
    for (const date of sets) {
      if (seen.has(date)) continue;
      const file = path.join(scratchDir, `history-${date}.json`);
      try {
        const started = Date.now();
        let bytes = 0;
        const outFile = fs.createWriteStream(file);
        try {
          // The manifest names the file: a set re-made the same day has its files under new names.
          const key = (await offsite.manifest?.(date).catch(() => null))?.files?.find((f) => f.name === "vault.json")?.key ?? `sets/${date}/vault.json.gz`;
          for await (const chunk of Readable.fromWeb(await offsite.get(key)).pipe(zlib.createGunzip())) {
            bytes += chunk.length;
            if (!outFile.write(chunk)) await new Promise((r) => outFile.once("drain", r));
            const due = (bytes / (mbps * 1e6)) * 1000 - (Date.now() - started);
            if (due > 5) await sleep(due);
          }
        } finally {
          await new Promise((r) => outFile.end(r));
        }
        copies.push({ day: date, issues: issueRowsOfVault(await fsp.readFile(file)) });
        seen.add(date);
      } catch (e) {
        log.warn(`[history] the set of ${date} could not be read: ${e?.message || e}`);
      } finally {
        await fsp.rm(file, { force: true }).catch(() => {});
      }
    }
    return { copies, ok: true };
  }

  async function run({ force = false } = {}) {
    const done = store.meta("issue_backfill");
    if (done && !force) return { ok: true, skipped: true, ...done };
    const rows = await current();
    const today = now().toISOString().slice(0, 10);
    const seen = new Set();
    const off = await fromOffsite(seen);
    const local = await fromLocal(seen);
    const snapshots = [...off.copies, ...local].sort((a, b) => a.day.localeCompare(b.day));
    const events = backfillEvents(rows, snapshots, today, { liveIssueIds: store.liveIssueIds() });
    if (force) store.clearBackfill();
    const added = store.addEvents(events);
    const result = { at: now().toISOString(), issues: rows.length, copies: snapshots.length, fromOffsite: off.copies.length, fromLocal: local.length, added, offsiteRead: off.ok };
    // Done once the off-server sets were read (or there is nothing to read them from); until then it is tried again the next time the server starts.
    if (off.ok || !offsite || offsite.configured === false) store.setMeta("issue_backfill", result);
    log.log(`[history] backfill: ${rows.length} issues, ${snapshots.length} backup copies read, ${added} events written`);
    return { ok: true, skipped: false, ...result };
  }

  return {
    running: () => !!running,
    run(o) {
      if (running) return running;
      running = run(o).finally(() => {
        running = null;
      });
      return running;
    },
  };
}

// --- the app's and the MCP's routes ------------------------------------------------------------------------------------------------------

/**
 * @param {{ store: ReturnType<typeof create>, vault?: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> }, backfill?: ReturnType<typeof createHistoryBackfill> | null, sendJson: Function }} o
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, url: URL) => Promise<boolean>}
 */
export function createHistoryApi({ store, vault = null, backfill = null, sendJson }) {
  return async function handle(req, res, url) {
    const q = (k) => url.searchParams.get(k);
    const num = (k, d) => (Number.isFinite(Number(q(k))) && q(k) ? Number(q(k)) : d);
    if (req.method === "GET" && url.pathname === "/api/history/status") {
      return sendJson(res, 200, { ok: true, ...store.stats(), backfill: store.meta("issue_backfill"), backfillRunning: !!backfill?.running() }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/history/issue-events") {
      const client = q("client");
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required" }), true;
      const events = store.events(client, { issueId: q("issue") || null, from: num("from", 0), to: num("to", Number.MAX_SAFE_INTEGER), limit: Math.min(MAX_EVENTS, num("limit", MAX_EVENTS)) });
      return sendJson(res, 200, { ok: true, events }), true;
    }
    // The affected pages of a crawl-found issue (up to 200), its fix and the crawl they are from.
    if (req.method === "GET" && url.pathname === "/api/history/finding-pages") {
      const issue = q("issue");
      if (!issue) return sendJson(res, 400, { ok: false, code: "issue-required" }), true;
      return sendJson(res, 200, { ok: true, pages: store.pages(issue) }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/history/issue-events/all") {
      return sendJson(res, 200, { ok: true, events: store.allEvents({ from: num("from", 0), to: num("to", Number.MAX_SAFE_INTEGER), limit: Math.min(MAX_EVENTS, num("limit", MAX_EVENTS)) }) }), true;
    }
    // Found and fixed markers for the change timeline (src/lib/issues/timeline.ts).
    if (req.method === "GET" && url.pathname === "/api/history/timeline") {
      const client = q("client");
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required" }), true;
      const snap = vault ? await vault.read(["issue"]) : null;
      const issues = (snap?.tables.issue ?? []).filter((i) => i && i.projectId === client);
      return sendJson(res, 200, { ok: true, events: issueTimelineEvents(issues, store.events(client)) }), true;
    }
    if (req.method === "POST" && url.pathname === "/api/history/backfill") {
      if (!backfill) return sendJson(res, 503, { ok: false, code: "no-backfill" }), true;
      if (q("confirm") !== "run") return sendJson(res, 400, { ok: false, code: "confirm-required", message: "Needs confirm=run." }), true;
      if (backfill.running()) return sendJson(res, 409, { ok: false, code: "already-running" }), true;
      // `again=1` writes it again from the sources there are now, replacing what an earlier run wrote (never the app's or Claude's own rows).
      void backfill.run({ force: q("again") === "1" }).catch((e) => console.warn(`[history] backfill failed: ${e?.message || e}`));
      return sendJson(res, 202, { ok: true, started: true }), true;
    }
    return false;
  };
}
