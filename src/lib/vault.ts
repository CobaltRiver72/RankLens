// ---------------------------------------------------------------------------
// Folder-backed sync client.
//
// Pairs with the vault routes in server/vaultCore.mjs (mounted by the dev
// plugin, vite-vault.ts, and by the hosted server). The stored snapshot is the
// copy every browser converges on; IndexedDB stays the working store (fast,
// offline). `viewState` is intentionally NOT synced — each browser keeps its
// own cursor (selected project / filters).
//
//   boot  → probe /meta until a vault answers, or says there is none; pull the
//           stored copy unless this browser already holds that version; then
//           push whatever this browser changed and never managed to save.
//   write → debounced full-snapshot PUT, sent against the version it is built
//           on top of (X-Vault-Base-Mtime).
//   poll  → every few seconds, pull when another writer has moved the vault.
//
// THE CHANGE LOG is what makes that safe. It replaced an in-memory `dirty`
// flag that could not tell one row from another, and that was the root of
// every way this file used to lose data: a pull or a 412 "merge" bulkPut the
// stored rows straight over edits nobody had saved yet (the paid LinkDetective
// prices of a whole import among them), a delete was quietly undone by the
// next device to save, and a reload forgot that anything was unsaved at all.
//
// A Dexie middleware records every primary key a local write touches in the
// local-only `vaultLog` table, inside the SAME IndexedDB transaction as the
// write, so the two can never disagree — not across a crash, a reload, or a
// second tab sharing this database. An entry stays "pending" until a PUT that
// carried it succeeds. From that one record:
//
//   • A pull never overwrites a pending row. Every pull is a merge: the stored
//     copy is applied, rows this browser (or a sibling tab) changed and has not
//     saved are left alone, and the PUT that follows carries them on top of
//     the new base. A 412 is simply "pull, then try again".
//   • Deletes travel. A delete leaves a tombstone in the log; every PUT carries
//     the live ones under "~tombstones", every pull applies the ones it has not
//     seen, and each device carries them forward for 90 days. A deleted client
//     or snapshot travels as ONE tombstone, not one per row. Pulls are still
//     upsert-only otherwise: a row missing from the stored copy is never
//     removed here without a tombstone saying so.
//   • A reload, a closed tab or a session that expired mid-save loses nothing:
//     the log is on disk, and boot pushes whatever it finds pending.
//   • A pull running on a huge vault cannot swallow a write made during it:
//     its own transactions are tagged and skipped by the middleware, every
//     other write is logged as usual, and each table's pending set is read
//     inside the very transaction that writes that table.
//   • Paid data cannot be reverted by a merge: domainMetricsResult is
//     append-only (a merge only ever fills gaps), and a linkVendor's
//     LinkDetective, Ahrefs and backlink-scan fields travel with their own
//     timestamps — the newest wins, whichever side wins the rest of the row.
//
// A build older than the stored copy — a tab left open across a deploy — stops
// saving: its dump would leave out the tables it has never heard of. It says
// so and asks for a reload; its pending changes wait in the log for the new
// build to push.
// ---------------------------------------------------------------------------

import { mergeRow } from "@/lib/sync/merge3";
import type {
  DBCore,
  DBCoreMutateRequest,
  DBCoreMutateResponse,
  DBCoreTable,
  IndexableType,
  Middleware,
  Table,
  Transaction,
} from "dexie";
import { db } from "@/lib/db";
import { OUTBOX, personEditsFor, personWriteNow, tracksTable } from "@/lib/personLog";
import {
  addPending,
  createSyncInfoStore,
  newPendingTally,
  summarizePending,
  type PayloadStat,
  type PendingSummary,
  type ServerTable,
  type SyncInfo,
  type TableSize,
} from "@/lib/vaultSyncInfo";

const BASE = "/__vault";
// Short on purpose — "even a single vendor edit should be saved instantly"
// is an explicit requirement, not a nice-to-have. 400ms of quiet after the
// LAST write in a burst is imperceptible to a human but still coalesces a
// big batch (e.g. a 300-row CSV import) into one save instead of 300.
const SAVE_DEBOUNCE_MS = 400;
const POLL_MS = 4000;
// Failed saves back off from here, doubling, to RETRY_MAX_MS. A fixed 5 s used
// to mean a full dump + gzip + upload of the whole database every 5 s for as
// long as the server said "read-only" or "too large" — answers a retry cannot
// change.
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 5 * 60 * 1000;
// Probing /meta is a stat() and a tiny body, so it may be retried quickly, but
// never faster than the server's Retry-After.
const PROBE_BASE_MS = 2000;
const PROBE_MAX_MS = 60 * 1000;
/** A PUT that keeps losing the race after this many merges backs off instead. */
const MERGE_ROUNDS = 3;
/** Rows per bulkPut inside a pull — one 119,000-row bulkPut stalls a frame badly. */
const CHUNK = 5000;

const LOG = "vaultLog";
/** The pseudo-table a snapshot carries its tombstones in. Not a Dexie table. */
const TOMBSTONES = "~tombstones";
/**
 * How long a tombstone is carried. Matches the server's daily backups window:
 * a device offline for longer than this can bring a deleted row back, which is
 * the same horizon on which anything else deleted could be restored anyway.
 */
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** Set on a pull's own IDBTransaction; the change log ignores what it writes. */
const RESTORE_TAG = "__rankLensVaultRestore";
/** One sync operation at a time across every tab of this browser. */
const LOCK_NAME = "ranklens-vault-sync";

/**
 * Tables that never enter a snapshot.
 *
 * `viewState` is the per-browser UI cursor (see the header comment).
 * `marketplaceImportRun` is excluded for a sharper reason: it's the resume
 * checkpoint for a run that SPENDS MONEY. Mirrored, a second browser would
 * hydrate it, see an unfinished run, and offer to resume the same queue — two
 * browsers then race the same cursor and double-spend LinkDetective quota. Run
 * state is per-browser by nature; the vendor rows it produces are what belongs
 * in the shared file, and those sync normally.
 *
 * `rankFact` is excluded for a third reason again: SIZE, against a table whose
 * every row is free to re-fetch. One client backfilled a year of per-day-per-
 * keyword rows is ~50k records; eighteen clients is over a million. The roster
 * (`trackedKeyword`) is small, hand-made and irreplaceable, so it syncs
 * normally — the judgement is worth mirroring even though the observations are
 * not. The change log skips every table here, so a million-row backfill costs
 * the vault zero bytes and zero PUTs.
 *
 * `vaultLog` is this file's own bookkeeping, and means nothing to another
 * browser.
 *
 * The rows of a Search Console FILE import (queryRow, pageRow, queryPageRow,
 * dateRow, deviceRow, countryRow) are excluded for rankFact's reason: size. A
 * 100k-row query×page CSV went straight into the whole-vault save, the thing
 * that once took the server down at 184 MB, and live clients' numbers come from
 * the server's own store anyway. The snapshot record itself still syncs. The
 * rows the stored vault already holds stay there: the server carries them into
 * every save that leaves them out, minus those of a client or snapshot the save
 * deletes (FILE_IMPORT_TABLES in server/vaultCore.mjs). A pull applies only
 * synced tables, so they never come back down either.
 *
 * The reconciled links and domains (`linkEntity`, `domainEntity`: 304 MB and 86 MB of an 828 MB vault) are excluded as well: they are DERIVED from the
 * backlink rows, so each browser keeps its own and rebuilds them from the rows when they are missing or out of date (src/lib/backlinks/entitySync.ts);
 * the server reconciles per client from the store for every reader.
 *
 * The backlink rows (`backlinkRow`) are excluded too, for the same reason and a harder one: 338,000 of them (~540 MB) passed what a browser can
 * save and what any reader can hold. They live in the server's backlink store (server/backlinkStore.mjs, src/lib/backlinks/rowStore.ts); the
 * vault keeps each import's small record (`backlinkImport`). The rows still in this browser's own database are uploaded to the store once, when
 * the store lacks them, and never deleted. The server refuses a save that carries rows (an older build) once they are moved.
 */
const UNSYNCED_TABLES = new Set(["viewState", "marketplaceImportRun", "rankFact", "queryRow", "pageRow", "queryPageRow", "dateRow", "deviceRow", "countryRow", "backlinkRow", "linkEntity", "domainEntity", LOG, OUTBOX]);
function syncTables(): Table[] {
  return db.tables.filter((t) => !UNSYNCED_TABLES.has(t.name));
}
function knownTableNames(): Set<string> {
  return new Set(db.tables.map((t) => t.name));
}
function tableNamed(name: string): Table | undefined {
  return db.tables.find((t) => t.name === name);
}

// --- the change log ---------------------------------------------------------

interface LogEntry {
  /** JSON [table, key] — one row per key, so the latest write to a key is its entry. */
  id: string;
  table: string;
  key: IndexableType;
  op: "put" | "delete";
  /** When it was written — or, for a tombstone learned from elsewhere, when the row was deleted. */
  seq: number;
  /** 1 until a successful PUT has carried it. Pending deletes are also tombstones. */
  pending: 0 | 1;
  /** For a delete: the rows this one hung off, so a deleted client travels as one tombstone. */
  parents?: [string, IndexableType][];
  /** On the bookkeeping row only: the newest version a merge has started applying (see BASE_ID). */
  claim?: number;
  /**
   * For a pending put in a MERGE_TABLES table: the row as it was before this browser's first unsaved edit (null: it was new here).
   * A pull merges field by field against it (mergeRow), so a change Claude made to another field of the same row is kept.
   */
  base?: Record<string, unknown> | null;
}

/** Rows both the app and Claude edit, small enough to keep a "before" copy of while an edit is unsaved. */
const MERGE_TABLES = new Set(["project", "trackedKeyword", "service", "workItem", "issue", "gamePlanItem", "linkPlanItem", "annotation", "servicePage"]);

/** A delete as it travels in a snapshot. */
interface Tombstone {
  t: string;
  k: IndexableType;
  at: number;
}

const vaultLog = () => db.table<LogEntry, string>(LOG);
const idOf = (table: string, key: IndexableType): string => JSON.stringify([table, key]);

/**
 * domainMetricsResult is the record of which Ahrefs checks were paid for and
 * when. Append-only by contract: a merge fills gaps in a row this browser
 * holds, never replaces it, and never deletes one because a tombstone said so.
 */
const APPEND_ONLY = new Set(["domainMetricsResult"]);

/**
 * Which deletes swallow their children. A tombstone for a parent removes every
 * row that points at it, which is what lets a deleted client travel as one
 * tombstone instead of one for each of its hundred thousand rows.
 */
const SNAPSHOT_CHILDREN = new Set(["queryRow", "pageRow", "dateRow", "queryPageRow", "deviceRow", "countryRow"]);
const PARENT_TABLES = new Set(["project", "snapshot", "backlinkImport"]);
let projectChildrenMemo: Set<string> | null = null;
/**
 * Every synced table keyed to a client by a projectId index — the same set
 * deleteProjectData() clears — except domainMetricsResult, the shared paid
 * cache that outlives any one client (see projects.ts).
 */
function projectChildren(): Set<string> {
  projectChildrenMemo ??= new Set(
    syncTables()
      .filter((t) => !APPEND_ONLY.has(t.name) && t.schema.indexes.some((i) => i.name === "projectId"))
      .map((t) => t.name),
  );
  return projectChildrenMemo;
}
/** The synced tables a client's rows live in by projectId (projectChildren), for the local cascade of a permanent delete (projects.ts). */
export function projectChildTables(): string[] {
  return [...projectChildren()];
}
function childrenOf(parent: string): { table: string; via: string }[] {
  if (parent === "project") {
    // A snapshot's rows are kept in each browser (UNSYNCED_TABLES), but a client deleted elsewhere still takes them with it here.
    return [...new Set([...projectChildren(), ...SNAPSHOT_CHILDREN])].map((table) => ({ table, via: "projectId" })).concat({ table: "backlinkMeta", via: "id" });
  }
  if (parent === "snapshot") return [...SNAPSHOT_CHILDREN].map((table) => ({ table, via: "snapshotId" }));
  if (parent === "backlinkImport") return [{ table: "backlinkRow", via: "importId" }];
  return [];
}
const HAS_PARENTS = (table: string) =>
  table === "backlinkMeta" || table === "backlinkRow" || SNAPSHOT_CHILDREN.has(table) || projectChildren().has(table);

function parentRefs(table: string, row: unknown): [string, IndexableType][] {
  if (!isRecord(row)) return [];
  const out: [string, IndexableType][] = [];
  if (table === "backlinkMeta" && row.id != null) out.push(["project", row.id as IndexableType]);
  else if (row.projectId != null && projectChildren().has(table)) out.push(["project", row.projectId as IndexableType]);
  if (row.snapshotId != null && SNAPSHOT_CHILDREN.has(table)) out.push(["snapshot", row.snapshotId as IndexableType]);
  if (row.importId != null && table === "backlinkRow") out.push(["backlinkImport", row.importId as IndexableType]);
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isRestore(trans: unknown): boolean {
  return isRecord(trans) && trans[RESTORE_TAG] === true;
}
function tagRestore(tx: Transaction): void {
  (tx.idbtrans as unknown as Record<string, unknown>)[RESTORE_TAG] = true;
}

/**
 * Record what a write touched, in the transaction that makes the write.
 *
 * Below Dexie's hooks layer, so it sees every write — add, put, update,
 * modify, delete, a where().delete() and a clear() alike — and the log entry
 * commits or rolls back with the data. The transaction's store list is widened
 * to include the log, which is how Dexie Cloud tracks its own mutations too.
 */
async function mutateAndLog(table: DBCoreTable, log: DBCoreTable, req: DBCoreMutateRequest, outbox?: DBCoreTable): Promise<DBCoreMutateResponse> {
  if (isRestore(req.trans)) return table.mutate(req);
  const name = table.name;
  const pk = table.schema.primaryKey;
  const withParents = HAS_PARENTS(name);
  let op: LogEntry["op"];
  let keys: IndexableType[];
  let before: unknown[] | undefined; // the rows being deleted, for their parents
  if (req.type === "deleteRange") {
    op = "delete";
    const q = await table.query({ trans: req.trans, values: withParents, query: { index: pk, range: req.range } });
    if (withParents && pk.extractKey) {
      before = q.result;
      keys = q.result.map((v) => pk.extractKey!(v) as IndexableType);
    } else keys = q.result as IndexableType[];
  } else if (req.type === "delete") {
    op = "delete";
    keys = req.keys as IndexableType[];
    // Read for every keyed delete, not only a child's: a delete of a key that
    // was never there (clearing a verdict nobody set) must not leave a
    // tombstone to be carried for 90 days.
    if (keys.length) before = await table.getMany({ trans: req.trans, keys });
  } else {
    op = "put";
    keys = (req.keys as IndexableType[] | undefined) ?? req.values.map((v) => (pk.extractKey ? pk.extractKey(v) : undefined));
  }
  // The person activity log: a write the owner just made to a table they decide in. The row as it was is read first (a delete already has it).
  const person = !!outbox && tracksTable(name) && req.type !== "deleteRange" && personWriteNow();
  let personBefore: unknown[] | undefined = before;
  if (person && req.type !== "delete") {
    try {
      personBefore = keys.length ? await table.getMany({ trans: req.trans, keys: keys as IndexableType[] }) : [];
    } catch {
      personBefore = undefined;
    }
  }
  // The row as it was before the first unsaved edit (LogEntry.base), for a field-by-field merge on the next pull.
  let bases: (Record<string, unknown> | null)[] | undefined;
  let prevEntries: (LogEntry | undefined)[] | undefined;
  if (op === "put" && MERGE_TABLES.has(name) && keys.length && keys.every((k) => k != null)) {
    try {
      prevEntries = (await log.getMany({ trans: req.trans, keys: keys.map((k) => idOf(name, k)) })) as (LogEntry | undefined)[];
      bases = (await table.getMany({ trans: req.trans, keys })).map((r) => (isRecord(r) ? r : null));
    } catch {
      bases = undefined; // no copy: the pull falls back to "the unsaved row wins", as before
    }
  }
  const res = await table.mutate(req);
  const seq = Date.now();
  const entries: LogEntry[] = [];
  keys.forEach((k, i) => {
    const key = (res.results?.[i] ?? k) as IndexableType | undefined;
    if (key == null || res.failures[i]) return;
    if (before && before[i] === undefined) return; // nothing was there to delete
    const e: LogEntry = { id: idOf(name, key), table: name, key, op, seq, pending: 1 };
    if (bases) {
      const prev = prevEntries?.[i];
      e.base = prev?.pending === 1 && prev.base !== undefined ? prev.base : bases[i] ?? null;
    }
    if (before && withParents) {
      const parents = parentRefs(name, before[i]);
      if (parents.length) e.parents = parents;
    }
    entries.push(e);
  });
  if (entries.length) {
    await log.mutate({ type: "put", trans: req.trans, values: entries });
    noteLocalWrite();
  }
  if (person && outbox && personBefore) {
    try {
      const ks: unknown[] = [];
      const bs: unknown[] = [];
      const as: unknown[] = [];
      keys.forEach((k, i) => {
        const key = res.results?.[i] ?? k;
        if (key == null || res.failures[i]) return;
        if (req.type === "delete" && personBefore![i] === undefined) return; // nothing was there to remove
        ks.push(key);
        bs.push(personBefore![i] ?? null);
        as.push(req.type === "delete" ? null : (req as { values: readonly unknown[] }).values[i]);
      });
      const rows = personEditsFor(name, ks, bs, as, Date.now());
      if (rows.length) await outbox.mutate({ type: "put", trans: req.trans, values: rows });
    } catch (e) {
      // Never fail the write this describes.
      console.warn("[vault] could not note an edit for the activity log:", e);
    }
  }
  return res;
}

const changeLog: Middleware<DBCore> = {
  stack: "dbcore",
  name: "RankLensVaultChangeLog",
  // Below the hooks layer (2), above the observability and cache layers (0).
  level: 1,
  create(down) {
    if (!down.schema.tables.some((t) => t.name === LOG)) return {};
    const tracked = new Set(down.schema.tables.map((t) => t.name).filter((n) => !UNSYNCED_TABLES.has(n)));
    const logTable = down.table(LOG);
    // The person activity log's outbox (src/lib/personLog.ts): written in the same transaction, when this build's database has it.
    const hasOutbox = down.schema.tables.some((t) => t.name === OUTBOX);
    const outboxTable = hasOutbox ? down.table(OUTBOX) : undefined;
    return {
      transaction(stores, mode, options) {
        let widened = stores;
        if (mode === "readwrite" && stores.some((s) => tracked.has(s))) {
          widened = [...stores];
          if (!widened.includes(LOG)) widened.push(LOG);
          if (hasOutbox && !widened.includes(OUTBOX)) widened.push(OUTBOX);
        }
        return down.transaction(widened, mode, options);
      },
      table(name) {
        const table = down.table(name);
        if (!tracked.has(name)) return table;
        return { ...table, mutate: (req) => mutateAndLog(table, logTable, req, outboxTable) };
      },
    };
  },
};
// Registered at import, before anything opens the database: the middleware
// stack is built when Dexie opens.
db.use(changeLog);

// --- status (for a small UI indicator) --------------------------------------

/**
 * "off" means this build has no vault at all (a dev build without the plugin) —
 * the sidebar renders nothing for it, correctly. Every other non-green state is
 * a real problem that MUST be visible. "signed-out", "blocked", "unavailable"
 * and "outdated" keep every change pending in the log; none of them is lost.
 */
export type SyncStatus =
  | "off"
  | "synced"
  | "saving"
  | "loading"
  | "error"
  | "signed-out"
  | "blocked"
  | "unavailable"
  | "outdated";

/**
 * The vault's FIRST verdict, for the bootstrap's "are there really no
 * projects?" question. Only "off", "seeded" and "hydrated" mean the database
 * is complete; anything else means the stored copy has not arrived yet, and
 * an empty database says nothing about whether the user has clients.
 */
export type VaultVerdict = "hydrated" | "seeded" | "off" | "signed-out" | "unavailable" | "timeout";

let settleVault: (v: VaultVerdict) => void;
const settled = new Promise<VaultVerdict>((resolve) => {
  settleVault = resolve;
});
let verdict: VaultVerdict | null = null;
function settle(v: VaultVerdict): void {
  if (verdict) return;
  verdict = v;
  settleVault(v);
}
/**
 * Resolves with the vault's first verdict. Created at import time so a
 * consumer can await it without caring whether initVault() has run yet.
 *
 * Exists because the app's bootstrap asks "are there any projects?" and, on a
 * hosted first load, was asking before the snapshot arrived — seeing zero and
 * helpfully creating an empty "My First Project" that then sat next to the
 * real ones on every device. Never hangs the UI: "still unknown after 20 s" is
 * reported as "timeout", which is not permission to create anything.
 */
export function vaultSettled(timeoutMs = 20000): Promise<VaultVerdict> {
  return Promise.race([settled, new Promise<VaultVerdict>((r) => setTimeout(() => r("timeout"), timeoutMs))]);
}

let status: SyncStatus = "off";
let statusAt = 0;
let statusDetail: string | null = null;
const listeners = new Set<(s: SyncStatus, at: number) => void>();

function setStatus(s: SyncStatus, detail: string | null = null): void {
  status = s;
  statusDetail = detail;
  statusAt = Date.now();
  for (const l of listeners) l(s, statusAt);
}

export function subscribeSync(fn: (s: SyncStatus, at: number) => void): () => void {
  listeners.add(fn);
  fn(status, statusAt);
  return () => listeners.delete(fn);
}

/** Why the current status is what it is, in words, when there is more to say than the label. */
export function getSyncDetail(): string | null {
  return statusDetail;
}

// --- what the sidebar's hover shows (pure parts: src/lib/vaultSyncInfo.ts) -------

/** The last save body built, the last save that worked and the last refusal. Recorded as a save is built/answered: reading it costs nothing. */
const TABLE_SAVED_KEY = "ranklens:sync-table-saved";
const syncInfo = createSyncInfoStore({
  // The last save that carried each table survives a reload (a per-browser fact, like the pending log). Storage may be blocked: then it lives in memory.
  load() {
    try {
      const v = JSON.parse(localStorage.getItem(TABLE_SAVED_KEY) || "{}");
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  },
  save(v) {
    try {
      localStorage.setItem(TABLE_SAVED_KEY, JSON.stringify(v));
    } catch {
      /* private window or blocked storage: the card still shows this tab's saves */
    }
  },
});
export function getSyncInfo(): SyncInfo {
  return syncInfo.get();
}
export function subscribeSyncInfo(fn: (info: SyncInfo) => void): () => void {
  return syncInfo.subscribe(fn);
}

/** Stop counting here: a pending log this long is a bulk import, and the hover says "at least". */
const PENDING_COUNT_CAP = 200_000;
/**
 * The change log's pending entries per table, and when the oldest was made. Called only while the hover is open. It walks the `pending` index
 * once and keeps nothing but the table name and time of each entry.
 */
export async function getPendingSummary(): Promise<PendingSummary> {
  const tally = newPendingTally();
  // A save in flight carries the changes written before its cutoff: those are "uploading now", the rest "waiting".
  const uploadingBefore = syncInfo.get().uploading?.cutoff ?? null;
  try {
    await vaultLog()
      .where("pending")
      .equals(1)
      .until(() => tally.total >= PENDING_COUNT_CAP)
      .each((e) => addPending(tally, e.table, e.seq, uploadingBefore));
    tally.capped = tally.total >= PENDING_COUNT_CAP;
  } catch {
    /* an unreadable log reads as "nothing pending"; the status itself already says what is wrong */
  }
  return summarizePending(tally);
}

/**
 * What the server holds of each table (rows and the table's size), from the vault's own scan of its file: computed once per version of the
 * vault on the server and cached there, so this is cheap. Called only while the hover is open. Null when the server cannot say.
 */
export async function getServerTables(): Promise<Record<string, ServerTable> | null> {
  try {
    const r = await api<{ tableSizes?: Record<string, ServerTable> }>(`${BASE}/meta?tables=1`, {}, 20_000);
    return r.tableSizes && typeof r.tableSizes === "object" ? r.tableSizes : null;
  } catch {
    return null;
  }
}

// --- internal state ---------------------------------------------------------

let started = false;
/** A vault answered /meta. */
let enabled = false;
/**
 * The first sync step (pull, fast path or seed) has completed. No save goes
 * out before it: the dev vault checks no preconditions, so a save from a
 * half-loaded database would publish exactly that.
 */
let ready = false;
/** This tab made (or found in the log) changes that no successful PUT has carried yet. */
let dirty = false;
/**
 * The vault is empty and this browser has not managed to seed it yet. A seed
 * goes out whether or not anything is pending: a browser that held data before
 * the change log existed has plenty to seed and nothing logged.
 */
let seedPending = false;
let lastMtime = 0;
let outdated = false;
let outdatedReason: string | null = null;
let signedOut = false;
/** Why saving is on hold until someone decides. Pending changes stay in the log. */
let blockedBy: null | "shrink" | "too-large" | "schema" | "placement-rule" = null;
let blockDetail: string | null = null;
let consecutiveFailures = 0;
let pullFailures = 0;
let nextPullAt = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * The server mtime this browser last pushed or pulled, kept across reloads.
 *
 * Without it, initVault() re-downloaded the ENTIRE snapshot and re-wrote every
 * row on every single page load. At 81.8 MB / 235k rows it hung the app. It is
 * also how a tab tells that a sibling tab of this browser already brought the
 * shared IndexedDB up to a version, and skips downloading it again.
 *
 * localStorage rather than Dexie on purpose — reading it must not itself queue
 * behind the transaction this exists to avoid.
 */
const MTIME_KEY = "ranklens:vault-mtime";

function readSeenMtime(): number {
  try {
    return Number(localStorage.getItem(MTIME_KEY)) || 0;
  } catch {
    return 0;
  }
}
function writeSeenMtime(m: number): void {
  try {
    localStorage.setItem(MTIME_KEY, String(m));
  } catch {
    /* private mode — falls back to pulling every load, which still works */
  }
}

/**
 * The per-table fingerprints of the version this browser holds, so a new
 * version can be pulled table by table: only the tables whose fingerprint
 * changed, plus the tombstones (pullChanged). Without them every change —
 * Claude adding one issue — re-downloaded the whole database, 11 MB, in every
 * open tab. localStorage for the same reason as MTIME_KEY.
 */
const HASHES_KEY = "ranklens:vault-table-hashes";
interface BaseHashes {
  mtime: number;
  hashes: Record<string, string>;
}
function readBaseHashes(): BaseHashes | null {
  try {
    const v = JSON.parse(localStorage.getItem(HASHES_KEY) ?? "null") as BaseHashes | null;
    return v && typeof v.mtime === "number" && isRecord(v.hashes) ? v : null;
  } catch {
    return null;
  }
}
function writeBaseHashes(b: BaseHashes | null): void {
  try {
    if (b) localStorage.setItem(HASHES_KEY, JSON.stringify(b));
    else localStorage.removeItem(HASHES_KEY);
  } catch {
    /* private mode — every change is then a full pull, which still works */
  }
}

/** Does this browser already hold rows? Cheap: one count on one table. */
async function hasLocalRows(): Promise<boolean> {
  try {
    return (await db.project.count()) > 0;
  } catch {
    return false;
  }
}

async function countPending(): Promise<number> {
  try {
    return await vaultLog().where("pending").equals(1).count();
  } catch {
    return 0;
  }
}

function noteLocalWrite(): void {
  dirty = true;
  scheduleSave();
}

// --- sync suspension -------------------------------------------------------
//
// One save is a FULL-DATABASE snapshot. Fine for a single vendor edit (the
// debounce coalesces a burst into one). Ruinous during a bulk import that
// commits 250 times. Suspension holds the debounced save (and the poll's
// pulls) for the duration; every write is still logged, so nothing it writes
// can be lost or overwritten, only delayed until release.

const SUSPEND_DEFAULT_MAX_MS = 60 * 60 * 1000; // an hour: past any plausible 25k run, short of "forever"

let suspendDepth = 0;
let suspendUntil = 0; // absolute deadline; 0 = no active suspension

/**
 * True while writes should NOT arm the debounced snapshot.
 *
 * Reads the DEADLINE as well as the depth, which is what makes a lost release
 * survivable: once `suspendUntil` passes, the guard is force-dropped and
 * normal save-on-write resumes.
 */
function syncSuspended(): boolean {
  if (suspendDepth === 0) return false;
  if (Date.now() > suspendUntil) {
    suspendDepth = 0;
    suspendUntil = 0;
    // Deferred out of the current task: the caller may be the change log,
    // running inside a write transaction.
    if (dirty) setTimeout(() => scheduleSave(), 0);
    return false;
  }
  return true;
}

/**
 * Hold off the debounced full-DB snapshot for the duration of a bulk write.
 * Returns the release — always call it from a `finally`.
 *
 * DEPTH-counted, not a boolean: two overlapping bulk writes must not have the
 * first one's release re-arm save-on-write under the second. Self-healing:
 * the release is idempotent, `maxMs` is an absolute deadline, and all of it is
 * in-memory, so a crash or reload clears it by construction.
 *
 * `markDirty` is kept for its callers but no longer needed: the change log
 * records every write made under the suspension, and release schedules the
 * save that carries them.
 */
export function suspendSync(opts: { maxMs?: number; markDirty?: boolean } = {}): () => void {
  const deadline = Date.now() + (opts.maxMs ?? SUSPEND_DEFAULT_MAX_MS);
  // Longest-deadline-wins, so a short suspension nested inside a long import
  // can't shorten the import's window.
  suspendUntil = Math.max(suspendUntil, deadline);
  suspendDepth += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    suspendDepth = Math.max(0, suspendDepth - 1);
    if (suspendDepth === 0) {
      suspendUntil = 0;
      if (dirty) scheduleSave();
    }
  };
}

/**
 * Force the pending snapshot out NOW rather than waiting on the debounce —
 * the end-of-run save for a bulk import, and its periodic safety flush.
 * Resolves false when sync is off, not ready, or the PUT failed (which retries
 * on its own schedule).
 */
export async function flushSync(): Promise<boolean> {
  return saveNow();
}

// --- HTTP -------------------------------------------------------------------

interface MetaResp {
  ok?: boolean;
  exists?: boolean;
  mtimeMs?: number | null;
  /** With ?tables=1: a fingerprint per table for version mtimeMs (server/vaultPatch.mjs tableHashes). */
  tableHashes?: Record<string, string>;
}
interface TablesResp {
  ok?: boolean;
  mtimeMs?: number;
  tableHashes?: Record<string, string>;
  tables?: Record<string, unknown>;
}
interface SnapResp {
  ok?: boolean;
  mtimeMs?: number;
  data?: unknown;
}
export interface BackupInfo {
  name: string;
  mtimeMs: number;
  bytes: number;
}
interface BackupsResp {
  ok?: boolean;
  backups?: BackupInfo[];
}

/** A non-2xx from the vault, carrying enough to classify it. */
export class VaultHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly detail?: unknown,
    readonly retryAfterMs?: number,
  ) {
    super(`vault: HTTP ${status}${code ? ` ${code}` : ""}`);
  }
}

function retryAfterFrom(res: Response, body: unknown): number | undefined {
  const h = res.headers.get("Retry-After");
  if (h) {
    const s = Number(h);
    if (Number.isFinite(s)) return Math.max(0, s * 1000);
    const at = Date.parse(h);
    if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  }
  if (isRecord(body) && typeof body.retryAfterMs === "number") return body.retryAfterMs;
  return undefined;
}

/**
 * fetch + strict JSON guard + STATUS guard.
 *
 * The status check is not defensive tidiness. Without it, any JSON error body
 * counted as success: a 500 or a 401 made a save report "Synced" and discard
 * the change. Against a real server with sessions that expire it silently
 * eats edits.
 */
async function api<T>(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) {
      // HTML here means "no vault behind this origin" (a 404 page, or a login
      // redirect that resolved to a 200) — never a saved write.
      throw new VaultHttpError(res.status, "non-json", undefined, retryAfterFrom(res, null));
    }
    const body = (await res.json()) as T & { code?: string };
    if (!res.ok) throw new VaultHttpError(res.status, body?.code, body, retryAfterFrom(res, body));
    return body;
  } finally {
    clearTimeout(timer);
  }
}

/** Per-route timeouts. 8s was the default for everything, including a 24 MB PUT. */
const T_META = 5000;
const T_SNAPSHOT = 120000;
/**
 * A pull reads the whole vault: ~27 MB on the wire at 184 MB, which a 2 Mbit
 * line needs well over 120 s for. Timing out there meant a slow connection
 * could never finish its first pull, so it never started saving either.
 */
const T_PULL = 10 * 60 * 1000;
/**
 * A PUT's timeout scales with its body, at a floor of 32 KB/s (256 kbit/s).
 * A fixed 120 s needed ~1.8 Mbit/s of upstream for today's body; below that,
 * not one save could ever succeed.
 */
const UPLOAD_FLOOR_BYTES_PER_S = 32_000;
const putTimeout = (bytes: number) => Math.max(T_SNAPSHOT, Math.ceil(bytes / UPLOAD_FLOOR_BYTES_PER_S) * 1000);

function isAuthError(e: unknown): boolean {
  return e instanceof VaultHttpError && (e.status === 401 || e.status === 403) && e.code !== "non-json";
}
/** Only these mean "this origin has no vault"; everything else is a vault having a bad moment. */
function noVaultHere(e: unknown): boolean {
  return (
    e instanceof VaultHttpError && (e.status === 404 || (e.code === "non-json" && e.status >= 200 && e.status < 300))
  );
}
function retryAfterOf(e: unknown): number | undefined {
  return e instanceof VaultHttpError ? e.retryAfterMs : undefined;
}
function backoffMs(n: number, retryAfterMs?: number, base = RETRY_BASE_MS, max = RETRY_MAX_MS): number {
  return Math.max(Math.min(max, base * 2 ** Math.max(0, n - 1)), retryAfterMs ?? 0);
}
function describe(e: unknown): string {
  if (e instanceof VaultHttpError) return e.code && e.code !== "non-json" ? `${e.status} ${e.code}` : `HTTP ${e.status}`;
  return e instanceof Error && e.name === "AbortError" ? "timed out" : "unreachable";
}

// --- building the PUT body ----------------------------------------------------

/**
 * The snapshot as a Blob, one table at a time.
 *
 * It used to be one object graph of the whole database, then one string of
 * it, then a Blob copy of the string, all alive at once. Appending each table
 * to a growing Blob keeps at most one table's rows and one table's string in
 * the JS heap, and never builds a single string near V8's ~512M-character
 * limit — past which JSON.stringify throws and no save could ever succeed.
 * The bytes are identical to JSON.stringify of the whole object.
 */
async function buildBody(): Promise<{ body: Blob; gzipped: boolean; counts: Record<string, number> }> {
  const counts: Record<string, number> = {};
  const sizes: TableSize[] = [];
  let raw = new Blob(["{"]);
  let sep = "";
  const append = (name: string, rows: readonly unknown[]) => {
    const json = JSON.stringify(rows);
    raw = new Blob([raw, `${sep}${JSON.stringify(name)}:`, json]);
    sep = ",";
    counts[name] = rows.length;
    sizes.push({ table: name, rows: rows.length, bytes: json.length }); // for the sidebar hover
  };
  for (const t of syncTables()) append(t.name, await t.toArray());
  append(TOMBSTONES, await tombstonesForDump());
  raw = new Blob([raw, "}"]);
  const gz = await gzipBlob(raw);
  const stat: PayloadStat = { at: Date.now(), tables: sizes, rawBytes: raw.size, sentBytes: (gz ?? raw).size, gzipped: !!gz };
  syncInfo.built(stat);
  return gz ? { body: gz, gzipped: true, counts } : { body: raw, gzipped: false, counts };
}

/**
 * gzip in the browser. 6.9x on the real vault (23.9 MB → 3.5 MB), which is
 * the difference between a save that needs 24 Mbps of upstream and one that
 * finishes in a couple of seconds on a normal line.
 *
 * Blob, not a stream: streaming request bodies need `duplex: "half"`, which
 * Safari and Firefox do not support.
 */
async function gzipBlob(raw: Blob): Promise<Blob | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    return await new Response(raw.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  } catch {
    return null;
  }
}

/**
 * Every tombstone still worth carrying: this browser's own deletes and the
 * ones it learned from others, younger than the TTL. A child whose parent is
 * also tombstoned is left out — the parent's tombstone takes it along.
 */
async function tombstonesForDump(): Promise<Tombstone[]> {
  const since = Date.now() - TOMBSTONE_TTL_MS;
  const live = (await vaultLog().where("op").equals("delete").toArray()).filter((e) => e.pending === 1 || e.seq >= since);
  const parents = new Set(live.filter((e) => PARENT_TABLES.has(e.table)).map((e) => e.id));
  return live.filter((e) => !coveredByParent(e, parents)).map((e) => ({ t: e.table, k: e.key, at: e.seq }));
}
function coveredByParent(e: LogEntry, parents: Set<string>): boolean {
  return !!e.parents?.some(([t, k]) => parents.has(idOf(t, k)));
}

// --- pulling (every pull is a merge) ------------------------------------------

/**
 * The log's bookkeeping row: the newest vault version the IndexedDB this tab
 * shares with its sibling tabs is known to hold (`seq`), and the newest one a
 * merge has started applying (`claim`).
 *
 * In IndexedDB, not localStorage, because it is read inside the same
 * transactions that write the rows. A tab that finishes downloading an OLDER
 * snapshot than a sibling has since pushed must find that out before it writes
 * a single row, or it would put the older rows back over the sibling's saved
 * ones — rows no longer pending, so nothing else would protect them.
 */
const BASE_ID = "~base";
function baseRow(seq: number, claim?: number): LogEntry {
  return { id: BASE_ID, table: BASE_ID, key: BASE_ID, op: "put", seq, pending: 0, ...(claim ? { claim } : {}) };
}
async function sharedBase(): Promise<number> {
  try {
    return (await vaultLog().get(BASE_ID))?.seq ?? 0;
  } catch {
    return 0;
  }
}

/** The snapshot being merged is older than what this browser already holds. */
class StaleSnapshot extends Error {
  constructor(readonly base: number) {
    super("vault: snapshot is older than this browser's copy");
  }
}

/** Inside a transaction that includes the log: refuse a snapshot a sibling tab has moved past. */
async function assertCurrent(snapMtime: number | undefined): Promise<void> {
  if (snapMtime === undefined) return;
  const b = await vaultLog().get(BASE_ID);
  if (b && Math.max(b.seq, b.claim ?? 0) > snapMtime + 1) throw new StaleSnapshot(b.seq);
}

type DeadSet = Map<string, Set<IndexableType>>;
function markDead(dead: DeadSet, table: string, key: IndexableType): void {
  let s = dead.get(table);
  if (!s) dead.set(table, (s = new Set()));
  s.add(key);
}
function isDead(table: string, row: Record<string, unknown>, key: IndexableType, dead: DeadSet): boolean {
  if (APPEND_ONLY.has(table)) return false;
  if (dead.get(table)?.has(key)) return true;
  for (const [pt, pk] of parentRefs(table, row)) if (dead.get(pt)?.has(pk)) return true;
  return false;
}

function readTombstones(raw: unknown): Map<string, Tombstone> {
  const out = new Map<string, Tombstone>();
  if (!Array.isArray(raw)) return out;
  for (const tb of raw) {
    if (!isRecord(tb) || typeof tb.t !== "string" || tb.k == null || typeof tb.at !== "number") continue;
    if (UNSYNCED_TABLES.has(tb.t)) continue; // per-browser tables are nobody else's to delete from
    out.set(idOf(tb.t, tb.k as IndexableType), { t: tb.t, k: tb.k as IndexableType, at: tb.at });
  }
  return out;
}

/** GET the stored copy and merge it in. Throws on a failed download; a merge that stops midway leaves only whole chunks applied. */
async function pullAndMerge(): Promise<void> {
  setStatus("loading");
  const r = await api<SnapResp>(`${BASE}/snapshot`, {}, T_PULL);
  const data = r.ok && isRecord(r.data) ? r.data : null;
  if (!data) throw new VaultHttpError(502, "bad-snapshot");
  const known = knownTableNames();
  const unknown = Object.keys(data).filter((k) => k !== TOMBSTONES && !known.has(k));
  if (unknown.length) {
    markOutdated(
      `The stored copy has data this version of RankLens does not know about (${unknown.join(", ")}) — ` +
        "a newer version has been deployed. Reload this tab; your unsaved changes are kept and will save after the reload.",
    );
  }
  const snapMtime = typeof r.mtimeMs === "number" ? r.mtimeMs : undefined;
  try {
    await mergeSnapshot(data, snapMtime);
  } catch (e) {
    if (!(e instanceof StaleSnapshot)) throw e;
    // A sibling tab brought this database past the version just downloaded
    // while it was downloading; applying it now would only put older rows back.
    lastMtime = Math.max(lastMtime, e.base);
    pullFailures = 0;
    nextPullAt = 0;
    return;
  }
  if (snapMtime !== undefined) {
    lastMtime = snapMtime;
    writeSeenMtime(snapMtime); // so the next load can skip this entirely
    await recordBaseHashes(snapMtime);
  }
  pullFailures = 0;
  nextPullAt = 0;
}

/** Fetch and keep the fingerprints of version `mtime`, if it is still the server's. Never throws. */
async function recordBaseHashes(mtime: number): Promise<void> {
  try {
    const m = await api<MetaResp>(`${BASE}/meta?tables=1`, {}, T_META);
    if (m.tableHashes && typeof m.mtimeMs === "number" && Math.abs(m.mtimeMs - mtime) <= 1) writeBaseHashes({ mtime: m.mtimeMs, hashes: m.tableHashes });
    else writeBaseHashes(null); // moved on already: the next change is a full pull
  } catch {
    writeBaseHashes(null);
  }
}

/** After this browser's own save: record the new version's fingerprints once saving has gone quiet. */
let baseRefreshTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleBaseRefresh(mtime: number): void {
  writeBaseHashes(null); // the old fingerprints describe the version before this save
  if (baseRefreshTimer) clearTimeout(baseRefreshTimer);
  baseRefreshTimer = setTimeout(() => {
    baseRefreshTimer = null;
    if (Math.abs(lastMtime - mtime) <= 1) void recordBaseHashes(mtime);
  }, BASE_REFRESH_MS);
}
const BASE_REFRESH_MS = 5000;

/**
 * Bring this browser up to the server's version by downloading only the
 * tables that changed since the version it holds, plus every tombstone.
 *
 * Safe because a merge only ever adds or updates the rows it is given and
 * deletes only through tombstones: a table left out is a table left as it is,
 * exactly as a full snapshot would leave an unchanged one. Anything that does
 * not line up — no fingerprints for the version held, a table gone, more
 * changed tables than one request carries, a write landing between the two
 * reads, a table this build does not know, an older server — returns false,
 * and the caller does the full pull it always did.
 * @returns true when this browser is now at the server's version
 */
async function pullChanged(): Promise<boolean> {
  const base = readBaseHashes();
  if (!base || Math.abs(base.mtime - lastMtime) > 1) return false;
  let m: MetaResp;
  try {
    m = await api<MetaResp>(`${BASE}/meta?tables=1`, {}, T_META);
  } catch (e) {
    if (isAuthError(e)) throw e;
    return false;
  }
  const now = m.tableHashes;
  if (!now || typeof m.mtimeMs !== "number") return false;
  if (Object.keys(base.hashes).some((k) => !(k in now))) return false;
  // A per-browser table the stored copy still holds (the file-import rows the server carries) is never applied, so never fetched.
  const changed = Object.keys(now).filter((k) => base.hashes[k] !== now[k] && !UNSYNCED_TABLES.has(k));
  if (changed.length === 0) {
    // A new version with the same content (a save that changed nothing).
    lastMtime = m.mtimeMs;
    writeSeenMtime(m.mtimeMs);
    writeBaseHashes({ mtime: m.mtimeMs, hashes: now });
    return true;
  }
  const names = [...new Set([...changed, TOMBSTONES])];
  const known = knownTableNames();
  if (names.length > 32 || names.some((k) => k !== TOMBSTONES && !known.has(k))) return false;
  setStatus("loading");
  let r: TablesResp;
  try {
    r = await api<TablesResp>(`${BASE}/tables?names=${encodeURIComponent(names.join(","))}&hashes=1`, {}, T_PULL);
  } catch (e) {
    if (isAuthError(e)) throw e;
    return false;
  }
  const got = r.tableHashes;
  if (!r.ok || !isRecord(r.tables) || !got || typeof r.mtimeMs !== "number") return false;
  // Something else changed between the two reads: its rows are not in hand.
  if (Object.keys(got).some((k) => !names.includes(k) && !UNSYNCED_TABLES.has(k) && got[k] !== base.hashes[k])) return false;
  if (Object.keys(base.hashes).some((k) => !(k in got))) return false;
  try {
    await mergeSnapshot(r.tables, r.mtimeMs);
  } catch (e) {
    if (!(e instanceof StaleSnapshot)) throw e;
    lastMtime = Math.max(lastMtime, e.base);
    pullFailures = 0;
    nextPullAt = 0;
    return true;
  }
  lastMtime = r.mtimeMs;
  writeSeenMtime(r.mtimeMs);
  writeBaseHashes({ mtime: r.mtimeMs, hashes: got });
  pullFailures = 0;
  nextPullAt = 0;
  partialPulls++;
  return true;
}
/** How many pulls came table by table (tests and diagnostics). */
let partialPulls = 0;
export function vaultPullStats(): { partialPulls: number } {
  return { partialPulls };
}

/** A pull: table by table when possible, else the whole snapshot. */
async function pullLatest(): Promise<void> {
  if (!(await pullChanged())) await pullAndMerge();
}

/**
 * Apply a stored snapshot without letting it take anything this browser has
 * not saved.
 *
 * Short transactions, one per chunk of one table, with a yield between them —
 * never one for the whole snapshot. Dexie serialises on a single connection,
 * so a single 235,000-row transaction blocks every other read for its entire
 * duration, which left the UI on "Loading your workspace…"; and since every
 * local write now goes through the log as well, a long one would also hold up
 * every edit in the app until it ended.
 */
async function mergeSnapshot(data: Record<string, unknown>, snapMtime: number | undefined): Promise<void> {
  // Claim the version first. A sibling that starts on an older snapshot after
  // this stops before its first chunk; one that started earlier stops at its
  // next one.
  if (snapMtime !== undefined) {
    await db.transaction("rw", vaultLog(), async () => {
      await assertCurrent(snapMtime);
      await vaultLog().put(baseRow((await vaultLog().get(BASE_ID))?.seq ?? 0, snapMtime));
    });
  }

  const incoming = readTombstones(data[TOMBSTONES]);
  const local = new Map(
    (await vaultLog().where("op").equals("delete").toArray()).map((e): [string, LogEntry] => [e.id, e]),
  );

  // A delete this browser knows about that another device has since undone:
  // the row is back in the stored copy, and the stored copy no longer carries
  // the tombstone. Only a CONFIRMED tombstone can be overturned — a pending one
  // is this browser's own unsaved delete, and it wins.
  const overturnable: DeadSet = new Map();
  for (const e of local.values()) if (e.pending === 0 && !incoming.has(e.id)) markDead(overturnable, e.table, e.key);
  const revived: string[] = [];
  for (const [table, keys] of overturnable) {
    const rows = data[table];
    const keyPath = tableNamed(table)?.schema.primKey.keyPath;
    if (!Array.isArray(rows) || typeof keyPath !== "string") continue;
    for (const row of rows) {
      const k = isRecord(row) ? (row[keyPath] as IndexableType | undefined) : undefined;
      if (k != null && keys.has(k)) revived.push(idOf(table, k));
    }
  }
  // Forget those tombstones BEFORE writing the rows: a crash in between then
  // leaves the row absent and untombstoned, which the next pull repairs,
  // rather than present and tombstoned, which the next PUT would spread.
  if (revived.length) {
    await db.transaction("rw", vaultLog(), async () => {
      await assertCurrent(snapMtime);
      await vaultLog().bulkDelete(revived);
    });
  }
  const revivedSet = new Set(revived);

  const dead: DeadSet = new Map();
  for (const tb of incoming.values()) markDead(dead, tb.t, tb.k);
  for (const e of local.values()) if (!revivedSet.has(e.id)) markDead(dead, e.table, e.key);

  for (const t of syncTables()) {
    const rows = data[t.name];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    await applyRows(t, rows, dead, snapMtime);
  }

  await applyTombstones(
    [...incoming.values()].filter((tb) => !local.has(idOf(tb.t, tb.k))),
    snapMtime,
  );

  // Done: the shared database now holds this version.
  if (snapMtime !== undefined) {
    await db.transaction("rw", vaultLog(), async () => {
      const b = await vaultLog().get(BASE_ID);
      if (b && b.seq > snapMtime + 1) return; // a sibling pushed past it meanwhile
      const claim = b?.claim && b.claim > snapMtime + 1 ? b.claim : undefined;
      await vaultLog().put(baseRow(Math.max(b?.seq ?? 0, snapMtime), claim));
    });
  }
}

/**
 * Upsert one table's stored rows, skipping any row this browser has a pending
 * change for and any row a tombstone (its own or a parent's) says is gone.
 *
 * Pending state is read INSIDE the transaction that writes the chunk: a write
 * another tab makes to the same rows either committed first — its log entry
 * with it, since both commit in one transaction — or waits for this one and
 * lands on top. Either way it survives.
 */
async function applyRows(t: Table, rows: unknown[], dead: DeadSet, snapMtime: number | undefined): Promise<void> {
  const name = t.name;
  const keyPath = t.schema.primKey.keyPath;
  if (typeof keyPath !== "string") return;
  let repaired = false;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const candidates: Record<string, unknown>[] = [];
    for (const r of rows.slice(i, i + CHUNK)) {
      // A malformed row is skipped rather than allowed to abort the whole
      // table — which failed every pull, forever, on every device.
      if (!isRecord(r)) continue;
      const k = r[keyPath] as IndexableType | undefined;
      if (k == null || isDead(name, r, k, dead)) continue;
      candidates.push(r);
    }
    if (candidates.length) {
      await db.transaction("rw", [t, vaultLog()], async (tx) => {
        tagRestore(tx);
        await assertCurrent(snapMtime);
        const keys = candidates.map((r) => r[keyPath] as IndexableType);
        const entries = await vaultLog().bulkGet(keys.map((k) => idOf(name, k)));
        const pending = new Set<IndexableType>();
        entries.forEach((e, j) => {
          if (e?.pending === 1) pending.add(keys[j]);
        });
        // A row this browser changed and has not saved, with its "before" copy: merged field by field (mergeRow), so the fields Claude
        // or another device changed are kept and this browser's edits stay on top. It stays pending, its base moved to the server's row.
        const mergeable = MERGE_TABLES.has(name) ? candidates.map((r, j) => ({ r, j })).filter(({ j }) => pending.has(keys[j]) && entries[j]?.base !== undefined) : [];
        if (mergeable.length) {
          const mine = await t.bulkGet(mergeable.map(({ j }) => keys[j]));
          const merged: Record<string, unknown>[] = [];
          const rebased: LogEntry[] = [];
          mergeable.forEach(({ r, j }, n) => {
            const local = mine[n];
            if (!isRecord(local)) return;
            const row = mergeRow(entries[j]!.base ?? null, local, r);
            if (!sameRow(row, local)) merged.push(row);
            rebased.push({ ...entries[j]!, base: r });
            pending.delete(keys[j]); // handled: not "beaten" below
          });
          if (merged.length) await t.bulkPut(merged);
          if (rebased.length) await vaultLog().bulkPut(rebased);
        }
        // An unsaved local change wins. linkVendor's pending rows still go to
        // its guard, which folds newer paid lookups into them.
        const chunk = name === "linkVendor" ? candidates : candidates.filter((_, j) => !pending.has(keys[j]) && !mergeable.some((m) => m.j === j));
        // When the row it beats was last written by Claude (or another integration), say so: the next save puts this browser's whole
        // row back, undoing that change (a status Claude set, say), and nothing else would show it. Not merged field by field: this
        // browser does not keep the row as it was before its own edit, so it cannot tell which fields each side changed.
        if (name !== "linkVendor" && pending.size) {
          const beaten = candidates.filter((r, j) => pending.has(keys[j]) && typeof r.updatedBy === "string" && r.updatedBy !== "operator");
          if (beaten.length) {
            const mine = await t.bulkGet(beaten.map((r) => r[keyPath] as IndexableType));
            beaten.forEach((r, j) => {
              const m: unknown = mine[j];
              const local: Record<string, unknown> = isRecord(m) ? m : {};
              const fields = Object.keys(r).filter((f) => f !== "updatedAt" && f !== "updatedBy" && JSON.stringify(r[f]) !== JSON.stringify(local[f]));
              if (fields.length) console.warn(`[vault] overwrote ${String(r.updatedBy)}'s change: ${name} ${String(r[keyPath])} keeps this browser's unsaved edit (${fields.join(", ")} differ)`);
            });
          }
        }
        const out = await guardPaid(t, chunk, pending, () => (repaired = true));
        if (out.length) await t.bulkPut(out);
      });
    }
    // Hand the event loop back so pending reads, edits and a paint can run.
    await new Promise((r) => setTimeout(r, 0));
  }
  if (repaired) noteLocalWrite();
}

/** linkVendor fields bought from a provider, grouped under the timestamp of the lookup that produced them. */
const VENDOR_PAID: readonly (readonly [string, readonly string[]])[] = [
  [
    "lastLinkDetectiveCheckAt",
    [
      "minPrice",
      "avgPrice",
      "medianPrice",
      "sellersCount",
      "topTrafficCountry",
      "refDomains",
      "backlinksCount",
      "keywordsCount",
      "dnsError",
      "googleNews",
      "importDomainRating",
      "importTraffic",
    ],
  ],
  ["liveDrCheckedAt", ["liveDomainRating"]],
  ["liveTrafficCheckedAt", ["liveTraffic"]],
  ["lastBacklinkScanAt", ["lastBacklinkScanFile"]],
];

/** `winner`, with every paid group `other` looked up more recently taken from `other`. Same object if nothing changed. */
function withNewerPaid(winner: Record<string, unknown>, other: Record<string, unknown>): Record<string, unknown> {
  let out = winner;
  for (const [stamp, fields] of VENDOR_PAID) {
    const theirs = other[stamp];
    const ours = winner[stamp];
    if (typeof theirs === "number" && (typeof ours !== "number" || theirs > ours)) {
      if (out === winner) out = { ...winner };
      out[stamp] = theirs;
      for (const f of fields) out[f] = other[f];
    }
  }
  return out;
}

function sameRow(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (a[k] === b[k]) continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  }
  return true;
}

/**
 * The paid-data rules. Rows this browser ends up holding that differ from the
 * stored copy — because what it had was newer or more complete — are logged
 * as pending, so the next PUT puts them back where every device can see them.
 */
async function guardPaid(
  t: Table,
  chunk: Record<string, unknown>[],
  pending: Set<IndexableType>,
  onRepaired: () => void,
): Promise<Record<string, unknown>[]> {
  if (!chunk.length || (t.name !== "linkVendor" && !APPEND_ONLY.has(t.name))) return chunk;
  const keyPath = t.schema.primKey.keyPath as string;
  const keys = chunk.map((r) => r[keyPath] as IndexableType);
  const locals = (await t.bulkGet(keys)) as (Record<string, unknown> | undefined)[];
  const out: Record<string, unknown>[] = [];
  const toLog: IndexableType[] = [];
  chunk.forEach((incoming, i) => {
    const local = locals[i];
    if (APPEND_ONLY.has(t.name)) {
      // A paid check is never replaced; the stored copy can only fill gaps.
      if (!local) return void out.push(incoming);
      const merged = { ...incoming, ...local };
      if (!sameRow(merged, local)) out.push(merged);
      if (!sameRow(merged, incoming) && !pending.has(keys[i])) toLog.push(keys[i]);
      return;
    }
    if (pending.has(keys[i])) {
      // This browser's unsaved edit wins the row; a lookup paid for elsewhere
      // since is folded into it. It stays pending: its log entry is untouched.
      if (!local) return;
      const merged = withNewerPaid(local, incoming);
      if (merged !== local) out.push(merged);
      return;
    }
    if (!local) return void out.push(incoming);
    const merged = withNewerPaid(incoming, local);
    out.push(merged);
    if (merged !== incoming) toLog.push(keys[i]);
  });
  if (toLog.length) {
    const seq = Date.now();
    await vaultLog().bulkPut(
      toLog.map((key) => ({ id: idOf(t.name, key), table: t.name, key, op: "put" as const, seq, pending: 1 as const })),
    );
    onRepaired();
  }
  return out;
}

/**
 * Deletes another device made that this browser has not seen yet. A pending
 * local change to the same key wins (an edit after a delete brings the row
 * back); a parent's tombstone takes every row that points at it.
 */
async function applyTombstones(fresh: Tombstone[], snapMtime: number | undefined): Promise<void> {
  if (!fresh.length) return;
  const byTable = new Map<string, Tombstone[]>();
  for (const tb of fresh) {
    const list = byTable.get(tb.t);
    if (list) list.push(tb);
    else byTable.set(tb.t, [tb]);
  }
  const record = (list: Tombstone[]) =>
    vaultLog().bulkPut(
      list.map((tb) => ({ id: idOf(tb.t, tb.k), table: tb.t, key: tb.k, op: "delete" as const, seq: tb.at, pending: 0 as const })),
    );

  for (const [name, list] of byTable) {
    const t = tableNamed(name);
    if (!t || APPEND_ONLY.has(name)) {
      // A table this build does not have: carry the tombstone forward for the
      // builds that do. An append-only one: keep the rows, carry it anyway.
      await db.transaction("rw", vaultLog(), async () => {
        await assertCurrent(snapMtime);
        await record(list);
      });
      continue;
    }
    const children = childrenOf(name)
      .map((c) => ({ ...c, t: tableNamed(c.table) }))
      .filter((c): c is { table: string; via: string; t: Table } => !!c.t);
    await db.transaction("rw", [t, vaultLog(), ...children.map((c) => c.t)], async (tx) => {
      tagRestore(tx);
      await assertCurrent(snapMtime);
      const entries = await vaultLog().bulkGet(list.map((tb) => idOf(tb.t, tb.k)));
      const apply = list.filter((_, j) => entries[j]?.pending !== 1);
      if (!apply.length) return;
      for (const c of children) {
        for (const tb of apply) await c.t.where(c.via).equals(tb.k).delete();
      }
      await t.bulkDelete(apply.map((tb) => tb.k));
      await record(apply);
    });
  }
}

// --- pushing --------------------------------------------------------------------

/** Details of a refused write, for the banner to explain. */
let lastBlock: unknown = null;
export function getLastBlock(): unknown {
  return lastBlock;
}
/** Set once by the banner's override button; cleared after one successful save. */
let allowShrinkOnce = false;
export function allowShrinkOnNextSave(): void {
  allowShrinkOnce = true;
  retryNotBefore = 0;
  lastBlock = null;
  blockedBy = null;
  blockDetail = null;
  void saveNow();
}

/** The owner's own "try again now": skips the backoff after a refusal (everything else waits for its retry timer). */
export function retrySyncNow(): Promise<boolean> {
  retryNotBefore = 0;
  return saveNow();
}

/** One PUT of the whole snapshot. The body lives only inside this call, so a retry never holds two. */
async function putOnce(): Promise<number | "stale"> {
  const { body, gzipped, counts } = await buildBody();
  // Per-table counts in a header, so the server never has to parse the
  // payload to know what it is receiving, and the base it is written on.
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Vault-Counts": JSON.stringify(counts),
  };
  if (gzipped) headers["Content-Encoding"] = "gzip";
  // A sibling tab's push or pull counts: the body was dumped from the database
  // the two share, so it is built on whatever version that database holds.
  const base = Math.max(lastMtime, await sharedBase());
  if (base > 0) headers["X-Vault-Base-Mtime"] = String(base);
  if (allowShrinkOnce) headers["X-Vault-Allow-Shrink"] = "1";
  try {
    const r = await api<SnapResp>(`${BASE}/snapshot`, { method: "PUT", headers, body }, putTimeout(body.size));
    syncInfo.saved(Date.now());
    return typeof r.mtimeMs === "number" ? r.mtimeMs : lastMtime;
  } catch (e) {
    if (e instanceof VaultHttpError && (e.status === 412 || e.status === 428)) return "stale";
    throw e;
  }
}

/**
 * The entries the successful PUT carried stop being pending: a put's entry is
 * done with, a delete's becomes a tombstone to carry forward. `cutoff` is when
 * the dump started — anything logged at or after it may not be in the body,
 * so it stays pending for the next save.
 */
async function confirmSaved(cutoff: number, mtime: number): Promise<void> {
  const log = vaultLog();
  await db.transaction("rw", log, async () => {
    const carried = (await log.where("pending").equals(1).toArray()).filter((e) => e.seq < cutoff);
    if (carried.length) {
      // For the hover: which tables this save carried changes of, and how many rows.
      const byTable: Record<string, number> = {};
      for (const e of carried) byTable[e.table] = (byTable[e.table] ?? 0) + 1;
      syncInfo.tablesSaved(byTable, Date.now());
      const parents = new Set(
        (await log.where("table").anyOf([...PARENT_TABLES]).toArray()).filter((e) => e.op === "delete").map((e) => e.id),
      );
      const drop: string[] = [];
      const keep: LogEntry[] = [];
      for (const e of carried) {
        if (e.op === "put" || coveredByParent(e, parents)) drop.push(e.id);
        else keep.push({ ...e, pending: 0 });
      }
      if (drop.length) await log.bulkDelete(drop);
      if (keep.length) await log.bulkPut(keep);
    }
    // In the same transaction as the confirm, so a sibling tab still merging
    // an older snapshot stops before it can write over what was just saved.
    const b = await log.get(BASE_ID);
    if (mtime > 0 && (!b || mtime > b.seq)) await log.put(baseRow(mtime, b?.claim));
  });
}

async function doSave(force = false): Promise<boolean> {
  if (outdated || signedOut || (blockedBy === "shrink" && !allowShrinkOnce) || blockedBy === "schema") return false;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (!force && !seedPending && !allowShrinkOnce && (await countPending()) === 0) {
    dirty = false;
    refreshStatus();
    return true;
  }
  try {
    for (let round = 0; round < MERGE_ROUNDS; round++) {
      setStatus("saving");
      const cutoff = Date.now();
      syncInfo.uploadStarted(cutoff); // for the hover: what is in this save is "uploading now"
      const out = await putOnce();
      if (out === "stale") {
        // Another writer landed since our base. Merge theirs under our pending
        // changes and try again on the new base — the whole of multi-device
        // conflict resolution, and it cannot touch an unsaved row.
        await pullLatest();
        if (outdated) return false;
        continue;
      }
      if (out > 0) {
        lastMtime = out;
        writeSeenMtime(out);
        scheduleBaseRefresh(out);
      }
      allowShrinkOnce = false;
      seedPending = false;
      blockedBy = null;
      blockDetail = null;
      lastBlock = null;
      consecutiveFailures = 0;
      retryNotBefore = 0;
      await confirmSaved(cutoff, out);
      dirty = (await countPending()) > 0;
      refreshStatus();
      if (dirty) scheduleSave(); // written while that save was in flight
      return true;
    }
    throw new VaultHttpError(412, "stale-base");
  } catch (e) {
    failed(e);
    return false;
  }
}

/**
 * Classify a failed save. Only what a retry could fix is retried, and never
 * faster than the server asked. Every branch keeps the changes pending.
 */
function failed(e: unknown): void {
  // For the sidebar hover: the refusal in the server's own words, before it is classified below.
  syncInfo.failed(
    e instanceof VaultHttpError
      ? { status: e.status, code: e.code, detail: e.detail }
      : { name: e instanceof Error ? e.name : null },
    Date.now(),
  );
  if (e instanceof VaultHttpError) {
    if (isAuthError(e)) {
      signedOut = true; // the poll keeps probing, and resumes the save once signed in
      setStatus("signed-out");
      return;
    }
    if (e.status === 409 && e.code === "shrink-refused") {
      blockedBy = "shrink";
      lastBlock = e.detail;
      blockDetail = describeShrink(e.detail);
      setStatus("blocked", blockDetail);
      return;
    }
    if (e.status === 409 && e.code === "tables-missing") {
      const missing = isRecord(e.detail) && Array.isArray(e.detail.missing) ? e.detail.missing.map(String) : [];
      const known = knownTableNames();
      if (missing.length === 0 || missing.some((t) => !known.has(t))) {
        markOutdated(
          `The stored copy has data this version of RankLens does not know about${missing.length ? ` (${missing.join(", ")})` : ""} — ` +
            "a newer version has been deployed. Reload this tab; your unsaved changes are kept and will save after the reload.",
        );
        return;
      }
      // Tables this build knows and keeps per-browser on purpose. Reloading
      // cannot fix that; the server's rule has to.
      blockedBy = "schema";
      lastBlock = e.detail;
      blockDetail = `The server refused this save because it lacks ${missing.join(", ")}, which this browser deliberately never uploads. Nothing was overwritten.`;
      setStatus("blocked", blockDetail);
      return;
    }
    // Round 7's hard rules (server/vaultGuards.mjs): the agency's name in a
    // placement, an unsaved author, disavow, an approved release edited. The
    // app checks before it writes, so this is the backstop. Kept pending and
    // retried each minute, so fixing the record lets it save.
    if (e.status === 409 && e.code === "placement-rule") {
      blockedBy = "placement-rule";
      lastBlock = e.detail;
      const msg = isRecord(e.detail) && typeof e.detail.message === "string" ? e.detail.message : "A placement rule refused this save.";
      blockDetail = `${msg} Nothing was overwritten; fix that record and it will save.`;
      setStatus("blocked", blockDetail);
      scheduleRetry(60 * 1000);
      return;
    }
    if (e.status === 413) {
      // Exponential, from half a minute to RETRY_MAX_MS: every attempt is the whole snapshot (tens of MB gzipped) that the server then refuses, and a
      // server short of memory is better left alone than hit with the same body again.
      consecutiveFailures += 1;
      blockedBy = "too-large";
      lastBlock = e.detail ?? { code: "too-large" };
      const wait = backoffMs(consecutiveFailures, e.retryAfterMs, 30 * 1000);
      blockDetail = `The server refused this save as too large. Nothing was overwritten; it will try again in ${Math.round(wait / 60000) >= 1 ? `${Math.round(wait / 60000)} min` : `${Math.round(wait / 1000)} s`}.`;
      setStatus("blocked", blockDetail);
      scheduleRetry(wait);
      return;
    }
    // The backlink rows moved out of the vault into the server's backlink store (server/backlinkMigrate.mjs).
    if (e.status === 409 && e.code === "backlinks-moved") {
      markOutdated("This tab is an older version of RankLens: the backlink rows now live in their own store on the server. Reload this tab; your unsaved changes are kept and will save after the reload.");
      return;
    }
    if (e.status === 409 && e.code === "backlinks-not-moved") {
      consecutiveFailures += 1;
      const wait = backoffMs(consecutiveFailures, e.retryAfterMs, 30 * 1000);
      setStatus("unavailable", "The server is moving the backlink rows into their own store. Your changes are kept here and will save when it is done.");
      scheduleRetry(wait);
      return;
    }
    if (e.status === 503 && e.code === "readonly") {
      consecutiveFailures += 1;
      setStatus("unavailable", "The server is read-only for maintenance. Your changes are kept here and will save when it is back.");
      scheduleRetry(backoffMs(consecutiveFailures, e.retryAfterMs, 60 * 1000));
      return;
    }
  }
  consecutiveFailures += 1;
  const wait = backoffMs(consecutiveFailures, retryAfterOf(e));
  setStatus("error", `Last attempt: ${describe(e)}. Trying again in ${Math.round(wait / 1000)} s.`);
  scheduleRetry(wait);
}

function describeShrink(detail: unknown): string {
  if (!isRecord(detail)) return "The backup refused this save because it would remove a large number of rows.";
  const prev = Number(detail.prevTotal);
  const next = Number(detail.nextTotal);
  const wiped = Array.isArray(detail.wiped) && detail.wiped.length ? ` and empty ${detail.wiped.join(", ")}` : "";
  const lost = Number.isFinite(prev) && Number.isFinite(next) ? `${(prev - next).toLocaleString()} of ${prev.toLocaleString()} rows` : "a large number of rows";
  return `The backup refused this save because it would remove ${lost}${wiped}. Nothing was overwritten.`;
}

function markOutdated(reason: string): void {
  outdated = true;
  outdatedReason = reason;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  setStatus("outdated", reason);
}

/** The resting status once nothing is in flight. */
function refreshStatus(): void {
  if (!enabled) return;
  if (outdated) setStatus("outdated", outdatedReason);
  else if (signedOut) setStatus("signed-out");
  else if (blockedBy) setStatus("blocked", blockDetail);
  else setStatus("synced");
}

/**
 * No save attempt (a hidden tab's flush, a bulk import's flush, anything but this retry's own timer or the owner pressing a button) starts before this
 * time. Without it every one of those re-sent the whole snapshot straight after a refusal, whatever the backoff said.
 */
let retryNotBefore = 0;

function scheduleRetry(ms: number): void {
  if (retryTimer) clearTimeout(retryTimer);
  // ±20% on the longer waits, so several tabs and devices refused together do not come back together.
  const wait = ms >= 10_000 ? Math.round(ms * (0.8 + Math.random() * 0.4)) : ms;
  retryNotBefore = Date.now() + wait;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retryNotBefore = 0;
    void saveNow();
  }, wait);
}

function scheduleSave(): void {
  // A pending retry already carries every new change, at the pace the last
  // failure allows; an edit must not turn a backoff back into a hammering.
  if (!enabled || !ready || outdated || signedOut || blockedBy || retryTimer || syncSuspended()) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveNow();
  }, SAVE_DEBOUNCE_MS);
}

// --- one operation at a time ------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve();
let inFlight = 0;
/**
 * Run one save or pull at a time: in this tab through a promise chain, and
 * across tabs through the Web Locks API where the browser has it. Two
 * overlapping PUTs from one browser only ever earn each other a 412.
 */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : undefined;
  const run = (): Promise<T> => (locks ? (locks.request(LOCK_NAME, fn) as Promise<T>) : fn());
  inFlight += 1;
  const p = chain.then(run, run).finally(() => {
    inFlight -= 1;
  });
  chain = p.catch(() => {});
  return p;
}

let queuedSave: Promise<boolean> | null = null;
function saveNow(force = false): Promise<boolean> {
  if (!enabled || !ready) return Promise.resolve(false);
  // Inside a backoff: the retry timer carries every change made meanwhile. (A forced save is the owner's own action.)
  if (!force && retryNotBefore && Date.now() < retryNotBefore) return Promise.resolve(false);
  if (queuedSave && !force) return queuedSave;
  const p = exclusive(() => {
    queuedSave = null; // changes made from here on need another save
    return doSave(force);
  });
  queuedSave = p;
  return p;
}

let queuedPull: Promise<void> | null = null;
function pullNow(): Promise<void> {
  if (queuedPull) return queuedPull;
  const p = exclusive(async () => {
    queuedPull = null;
    try {
      await pullLatest();
      refreshStatus();
    } catch (e) {
      pullFailures += 1;
      nextPullAt = Date.now() + backoffMs(pullFailures, retryAfterOf(e));
      if (isAuthError(e)) {
        signedOut = true;
        setStatus("signed-out");
      } else {
        setStatus("error", `Couldn't read the stored copy (${describe(e)}). Your data here is untouched; trying again.`);
      }
    }
  });
  queuedPull = p;
  return p;
}

/** List available on-disk backup snapshots, newest first. Empty array if the vault is off or has none yet. */
export async function listBackups(): Promise<BackupInfo[]> {
  if (!enabled) return [];
  try {
    const r = await api<BackupsResp>(`${BASE}/backups`);
    return r.ok && Array.isArray(r.backups) ? r.backups : [];
  } catch {
    return [];
  }
}

/**
 * Roll the shared file back to an older snapshot, then pull it in locally. A
 * pull is a merge: rows this browser has not saved are kept, rows the backup
 * holds are brought back to the backup's version, nothing else is removed.
 */
export async function restoreBackup(name: string): Promise<void> {
  if (!enabled) throw new Error("Vault sync is off — nothing to restore from.");
  await api(`${BASE}/backups/restore`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  await pullNow();
}

// --- poll -----------------------------------------------------------------------

/**
 * Asking /meta every 4 s is only worth it while someone is looking. A hidden
 * tab asks nothing (it asks at once when shown again), and one nobody has
 * touched for IDLE_AFTER_MS asks every IDLE_POLL_EVERY-th tick (every 20 s).
 * Saves are not affected: they go out when there is something to save.
 */
const IDLE_AFTER_MS = 2 * 60 * 1000;
const IDLE_POLL_EVERY = 5;
let lastActivityAt = Date.now();
let idleTick = 0;
function tabHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** One scheduled tick: skipped while hidden, thinned out while idle. */
function pollTick(): void {
  if (tabHidden()) return;
  if (Date.now() - lastActivityAt > IDLE_AFTER_MS && idleTick++ % IDLE_POLL_EVERY !== 0) return;
  void poll();
}

async function poll(): Promise<void> {
  if (!enabled || !ready || syncSuspended() || inFlight > 0) return;
  // A save is about to go out anyway; if the vault moved it will merge first.
  if (dirty && saveTimer) return;
  let m: MetaResp;
  try {
    m = await api<MetaResp>(`${BASE}/meta`, {}, T_META);
  } catch (e) {
    if (isAuthError(e) && !signedOut) {
      signedOut = true;
      setStatus("signed-out");
    }
    return;
  }
  if (signedOut) {
    // Signed in again (another tab, or this one after a login): resume.
    signedOut = false;
    refreshStatus();
    if (dirty) void saveNow();
  }
  if (m.ok !== true || !m.exists || typeof m.mtimeMs !== "number") return;
  // +1ms guard against float mtime jitter equal to our own last write.
  if (m.mtimeMs <= lastMtime + 1) return;
  // A download that just failed backs off; the /meta probe above does not,
  // so a sign-in elsewhere is still noticed within a poll.
  if (Date.now() < nextPullAt) return;
  // A sibling tab of this browser already pushed or pulled exactly this
  // version into the IndexedDB the two share — nothing to download.
  if (Math.abs(m.mtimeMs - (await sharedBase())) <= 1) {
    lastMtime = m.mtimeMs;
    remoteSettling = null;
    return;
  }
  // Wait for the other writer to go quiet. Claude writes records one patch at
  // a time, and pulling after each one re-downloaded the whole database twenty
  // times in a session. So a new version is pulled once it has stayed the
  // same for one poll, or after PULL_SETTLE_MAX_MS of back-to-back changes.
  const now = Date.now();
  if (!remoteSettling || remoteSettling.mtime !== m.mtimeMs) {
    const firstAt = remoteSettling?.firstAt ?? now;
    remoteSettling = { mtime: m.mtimeMs, firstAt };
    if (now - firstAt < PULL_SETTLE_MAX_MS) return;
  }
  remoteSettling = null;
  void pullNow();
}

/** The newest remote version seen and not yet pulled, and when the run of changes began. */
let remoteSettling: { mtime: number; firstAt: number } | null = null;

/**
 * Pull what another writer saved, right now, instead of at the next 4-second tick (which also waits for the writer to go quiet). Used after the
 * server stored an answer for this browser (a Google check run on the server): the screens then show the new check at once. Never throws.
 */
export async function pullVaultNow(): Promise<void> {
  if (!enabled || !ready || syncSuspended()) return;
  try {
    await pullNow();
  } catch {
    /* the next tick does it */
  }
}
/** The longest a pull waits for a busy remote writer to go quiet. */
const PULL_SETTLE_MAX_MS = 20_000;

/** Garbage-collect tombstones past their TTL. Pending entries never expire: they are unsaved changes. */
async function pruneTombstones(): Promise<void> {
  try {
    const cutoff = Date.now() - TOMBSTONE_TTL_MS;
    await vaultLog()
      .where("seq")
      .below(cutoff)
      .filter((e) => e.op === "delete" && e.pending === 0)
      .delete();
  } catch {
    /* housekeeping only */
  }
}

// --- boot -------------------------------------------------------------------------

let wake: (() => void) | null = null;
/** Wait, but let a return to the tab cut it short — someone may have just signed in. */
function nap(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      if (wake === done) wake = null;
      resolve();
    }
    wake = done;
  });
}

function watchVisibility(): void {
  if (typeof document === "undefined") return;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      // Flush when the tab is hidden or closed. Covers a sibling tab's
      // leftovers too: its log entries are this tab's to push if it is gone.
      if (enabled && ready) void countPending().then((n) => n > 0 && saveNow());
    } else {
      wake?.();
      // Back in view: catch up now rather than at the next tick.
      lastActivityAt = Date.now();
      idleTick = 0;
      void poll();
    }
  });
  for (const ev of ["pointerdown", "keydown", "wheel"] as const) {
    document.addEventListener(
      ev,
      () => {
        lastActivityAt = Date.now();
      },
      { passive: true, capture: true },
    );
  }
}

/**
 * Another tab has opened a newer schema — a deploy this tab has not reloaded
 * into. Dexie keeps this tab working against the upgraded database, which is
 * exactly the danger: its saves would leave out every table it doesn't know.
 */
function watchForNewerBuild(): void {
  db.on("versionchange", (ev: IDBVersionChangeEvent) => {
    if (ev.newVersion !== null && ev.newVersion > ev.oldVersion) {
      markOutdated("Another tab is running a newer version of RankLens. Reload this tab; your unsaved changes are kept and will save after the reload.");
    }
  });
}

/**
 * Probe the vault; if present, pull (or seed), then push anything left
 * pending, and start the save/poll loop. Never throws. Safe to call once, in
 * the background: the app runs on local IndexedDB meanwhile, and every write
 * it makes is logged and saved once the first sync step has completed.
 */
export async function initVault(): Promise<void> {
  if (started) return;
  started = true;
  watchVisibility();
  watchForNewerBuild();
  dirty = (await countPending()) > 0;

  // 1. Find the vault. Only a definite "there is none here" gives up; a
  //    timeout, a 429, a proxy's 502 during a restart or an expired session
  //    are a vault having a bad moment, and are probed until they pass.
  let meta: MetaResp | null = null;
  for (let attempt = 1; !meta; attempt++) {
    try {
      const m = await api<MetaResp>(`${BASE}/meta`, {}, T_META);
      if (m.ok === true) {
        meta = m;
        break;
      }
      // The server answered but says it is not usable — e.g. the file is gone
      // and the virgin sentinel is absent, meaning the DISK lost it. Seeding
      // here would publish an empty snapshot over everything.
      setStatus("unavailable", "The backup service answered but its stored file is missing. Nothing has been overwritten.");
      settle("unavailable");
      await nap(PROBE_MAX_MS);
    } catch (e) {
      if (noVaultHere(e)) {
        setStatus("off");
        settle("off");
        return;
      }
      if (isAuthError(e)) {
        signedOut = true;
        setStatus("signed-out");
        settle("signed-out");
      } else if (e instanceof VaultHttpError && e.code === "vault-missing") {
        setStatus("unavailable", "The backup service answered but its stored file is missing. Nothing has been overwritten.");
        settle("unavailable");
      } else {
        setStatus("unavailable", `The backup could not be reached (${describe(e)}). Retrying.`);
        settle("unavailable");
      }
      await nap(backoffMs(attempt, retryAfterOf(e), PROBE_BASE_MS, isAuthError(e) ? 30 * 1000 : PROBE_MAX_MS));
    }
  }
  signedOut = false;
  enabled = true;
  setInterval(pollTick, POLL_MS);

  // 2. The first sync step. Until it succeeds nothing is pushed — local writes
  //    still work and are logged, they just wait.
  if (meta.exists !== true) {
    // First run against an empty vault: seed it from whatever is local
    // (possibly nothing). No base mtime is sent, so this can only ever create
    // a vault, never overwrite one. The seed is an ordinary save from here on:
    // it reports its own status and retries (or resumes after a sign-in) on
    // the same terms as any other.
    ready = true;
    seedPending = true;
    dirty = true;
    settle("seeded");
    await saveNow(true);
  } else {
    for (let attempt = 1; ; attempt++) {
      try {
        if (
          typeof meta.mtimeMs === "number" &&
          (meta.mtimeMs === readSeenMtime() || Math.abs(meta.mtimeMs - (await sharedBase())) <= 1) &&
          (await hasLocalRows())
        ) {
          // Already at the server's version. Guarded on hasLocalRows(): a
          // matching mtime with an EMPTY database means cleared site data.
          lastMtime = meta.mtimeMs;
        } else {
          await exclusive(() => pullLatest());
        }
        break;
      } catch (e) {
        if (isAuthError(e)) {
          signedOut = true;
          setStatus("signed-out");
        } else {
          setStatus("error", `Couldn't read the stored copy (${describe(e)}). Your data here is untouched; retrying.`);
        }
        await nap(backoffMs(attempt, retryAfterOf(e)));
      }
    }
    signedOut = false;
    ready = true;
    settle("hydrated");
    refreshStatus();
  }
  void pruneTombstones();
  // Whatever an earlier session left unsaved — a reload after a 401, a tab
  // closed inside the debounce — and whatever was written while this booted.
  // Not on top of a retry the seed has already scheduled.
  if (!dirty) dirty = (await countPending()) > 0;
  if (dirty && !retryTimer) void saveNow();
}
