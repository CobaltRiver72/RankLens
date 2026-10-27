// ---------------------------------------------------------------------------
// What the sidebar's sync indicator tells you on hover (src/components/layout/SyncHoverCard.tsx), as plain functions and one tiny store, so it
// is tested without a browser (test/sync_hover_check.ts) and src/lib/vault.ts only has to feed it.
//
// Why it exists (2026-10-27): every save was refused as too large and the owner saw only "Save refused" with no way to know what was waiting,
// since when, or what to do. The hover answers three questions:
//   (a) what is waiting to upload (tables with changes the server has not got, rows per table) and how big a save is,
//   (b) when the last save worked and what it carried,
//   (c) the last refusal in words, and what to do about it.
//
// Nothing here reads the database or does arithmetic over the whole vault: vault.ts records each table's size at the moment it builds a save
// (it has already serialised every table then), and counts pending changes from its change log only when the hover is open.
// ---------------------------------------------------------------------------

/** How many tables a list shows before "+N more". */
export const MAX_TABLES_SHOWN = 8;

export interface TableSize {
  table: string;
  rows: number;
  /** The table's JSON size before compression, in bytes (a character count: close enough for "which table is the big one"). */
  bytes: number;
}

/** The last save body vault.ts built, whether or not the server took it. */
export interface PayloadStat {
  at: number;
  tables: TableSize[];
  /** All tables' JSON before compression. */
  rawBytes: number;
  /** What goes on the wire: the gzip size, or rawBytes when this browser cannot gzip. */
  sentBytes: number;
  gzipped: boolean;
}

export interface SaveStat {
  at: number;
  /** Bytes sent. */
  bytes: number;
  rawBytes: number;
  rows: number;
  tables: number;
  gzipped: boolean;
}

export interface RefusalStat {
  at: number;
  /** The server's code, or "network" / "timeout" when it never answered. */
  code: string;
  status: number | null;
  /** What the server said, when it said more than the code. */
  serverMessage: string | null;
  /** Tables the refusal names (wiped, missing, the one whose count disagreed). */
  tables: string[];
  /** The size of the save that was refused. */
  sentBytes: number | null;
  /** The moment a later save worked, or null while it is still unresolved. */
  resolvedAt: number | null;
  /** The extra numbers a message may use (shrink: prevTotal/nextTotal). */
  facts: Record<string, number>;
}

/** The last save that carried changes of one table (what the hover shows as "saved 2 min ago" on that table). */
export interface TableSaved {
  at: number;
  /** Rows of this table that save carried. */
  rows: number;
}

export interface SyncInfo {
  lastPayload: PayloadStat | null;
  lastSave: SaveStat | null;
  lastRefusal: RefusalStat | null;
  /** A save is on its way: changes written before `cutoff` are in it ("uploading now"); null when none is. */
  uploading: { cutoff: number } | null;
  /** Per table, the last save that carried changes of it (kept in this browser across reloads). */
  tableSaved: Record<string, TableSaved>;
}

// --- numbers --------------------------------------------------------------------

/** 0 B, 812 B, 1.4 KB, 3.5 MB, 1.2 GB. One decimal under 10, none from 10 up. */
export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "unknown size";
  if (n < 1000) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let i = -1;
  do {
    v /= 1000;
    i += 1;
  } while (v >= 999.5 && i < units.length - 1);
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function formatRows(n: number): string {
  return `${Math.round(n).toLocaleString("en-US")} ${n === 1 ? "row" : "rows"}`;
}

/** The first `max` items and how many were left out ("+N more" in the card). */
export function limitList<T>(items: readonly T[], max = MAX_TABLES_SHOWN): { shown: T[]; more: number } {
  if (items.length <= max) return { shown: [...items], more: 0 };
  return { shown: items.slice(0, max), more: items.length - max };
}

/** The pseudo-table the snapshot carries its deletes in has no business showing up as "~tombstones". */
export function tableLabel(table: string): string {
  return table === "~tombstones" ? "deletes (tombstones)" : table;
}

/** The biggest tables first, ties by name, so the list is stable. */
export function biggestTables(payload: PayloadStat | null, max = MAX_TABLES_SHOWN): { shown: TableSize[]; more: number; moreBytes: number } {
  if (!payload) return { shown: [], more: 0, moreBytes: 0 };
  const sorted = [...payload.tables].filter((t) => t.rows > 0 || t.bytes > 2).sort((a, b) => b.bytes - a.bytes || a.table.localeCompare(b.table));
  const { shown, more } = limitList(sorted, max);
  const moreBytes = sorted.slice(shown.length).reduce((s, t) => s + t.bytes, 0);
  return { shown, more, moreBytes };
}

// --- what is waiting ------------------------------------------------------------

/** A running count of the change log's pending entries, built one entry at a time. */
export interface PendingTally {
  byTable: Record<string, number>;
  /** Of those, the ones a save in flight is carrying right now (written before its cutoff). */
  uploadingByTable: Record<string, number>;
  uploading: number;
  total: number;
  /** The oldest pending change's time, or null when nothing is pending. */
  oldest: number | null;
  /** The count stopped at a cap, so the real number is at least this. */
  capped: boolean;
}

export function newPendingTally(): PendingTally {
  return { byTable: {}, uploadingByTable: {}, uploading: 0, total: 0, oldest: null, capped: false };
}

/** `uploadingBefore`: the cutoff of the save in flight, when there is one; an entry written before it is in that save. */
export function addPending(t: PendingTally, table: string, seq: number, uploadingBefore: number | null = null): void {
  t.byTable[table] = (t.byTable[table] ?? 0) + 1;
  t.total += 1;
  if (uploadingBefore != null && seq < uploadingBefore) {
    t.uploadingByTable[table] = (t.uploadingByTable[table] ?? 0) + 1;
    t.uploading += 1;
  }
  if (Number.isFinite(seq) && (t.oldest === null || seq < t.oldest)) t.oldest = seq;
}

export interface PendingSummary {
  total: number;
  tableCount: number;
  tables: { table: string; rows: number }[];
  more: number;
  moreRows: number;
  oldest: number | null;
  capped: boolean;
  /** Every table with changes waiting (not cut to the busiest few), with the rows a save in flight is carrying. */
  all: { table: string; rows: number; uploading: number }[];
  /** Rows a save in flight is carrying right now. */
  uploading: number;
}

/** Tables with changes waiting, the busiest first, at most `max` of them. */
export function summarizePending(t: PendingTally, max = MAX_TABLES_SHOWN): PendingSummary {
  const all = Object.entries(t.byTable)
    .map(([table, rows]) => ({ table, rows }))
    .sort((a, b) => b.rows - a.rows || a.table.localeCompare(b.table));
  const { shown, more } = limitList(all, max);
  return {
    total: t.total,
    tableCount: all.length,
    tables: shown,
    more,
    moreRows: all.slice(shown.length).reduce((s, x) => s + x.rows, 0),
    oldest: t.oldest,
    capped: t.capped,
    all: all.map((x) => ({ ...x, uploading: t.uploadingByTable[x.table] ?? 0 })),
    uploading: t.uploading,
  };
}

// --- is it idle, saving, waiting or offline --------------------------------------

export type SyncStatusName = "off" | "synced" | "saving" | "loading" | "error" | "signed-out" | "blocked" | "unavailable" | "outdated";
export type Activity = "saving" | "pending" | "idle" | "offline" | "on-hold" | "reading";

/**
 * One word for where the vault is. "offline" is a server that could not be reached (the last failure was network or timeout, or the server
 * is down); a refusal is "on-hold". pendingRows may be null while the count is still being read.
 */
export function activityOf(status: SyncStatusName, pendingRows: number | null, lastRefusal: RefusalStat | null): { kind: Activity; text: string } {
  switch (status) {
    case "saving":
      return { kind: "saving", text: "Saving now" };
    case "loading":
      return { kind: "reading", text: "Reading the shared copy" };
    case "unavailable":
      return { kind: "offline", text: "Server not available. Changes wait here" };
    case "error": {
      const unresolved = lastRefusal && lastRefusal.resolvedAt == null ? lastRefusal : null;
      if (unresolved && (unresolved.code === "network" || unresolved.code === "timeout")) return { kind: "offline", text: "Offline or server unreachable. Retrying" };
      return { kind: "pending", text: "Last save failed. Retrying" };
    }
    case "signed-out":
    case "blocked":
    case "outdated":
      return { kind: "on-hold", text: status === "outdated" ? "Saving is paused: reload this tab" : status === "signed-out" ? "Saving is paused: signed out" : "Saving is on hold" };
    case "synced":
    default:
      if (pendingRows != null && pendingRows > 0) return { kind: "pending", text: `Waiting to save (${formatRows(pendingRows)})` };
      return { kind: "idle", text: "Idle. Everything is saved" };
  }
}

// --- refusals, in words ----------------------------------------------------------

/** What a failed save looked like, before it is worded. vault.ts fills it from its own error. */
export interface FailureInput {
  status?: number | null;
  code?: string | null;
  detail?: unknown;
  /** The error's name, for "AbortError" (a timeout). */
  name?: string | null;
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function names(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
}

/** The code, status, named tables and numbers of a failed save, as the card keeps them. */
export function classifyFailure(f: FailureInput): Pick<RefusalStat, "code" | "status" | "serverMessage" | "tables" | "facts"> {
  const d = rec(f.detail);
  const hasStatus = typeof f.status === "number" && f.status > 0;
  let code = f.code && f.code !== "non-json" ? f.code : null;
  if (!hasStatus) code = f.name === "AbortError" ? "timeout" : "network";
  else if (!code) code = f.code === "non-json" ? "non-json" : `http-${f.status}`;
  const tables: string[] = [];
  const add = (...xs: string[]) => xs.forEach((x) => x && !tables.includes(x) && tables.push(x));
  add(...names(d.wiped), ...names(d.missing));
  if (typeof d.table === "string") add(d.table);
  const facts: Record<string, number> = {};
  for (const k of ["prevTotal", "nextTotal", "rows", "claimed", "actual"]) if (typeof d[k] === "number" && Number.isFinite(d[k])) facts[k] = d[k] as number;
  const serverMessage = typeof d.message === "string" ? d.message : typeof d.error === "string" ? d.error : null;
  return { code, status: hasStatus ? (f.status as number) : null, serverMessage, tables, facts };
}

export interface RefusalAdvice {
  /** A short line: what happened. */
  headline: string;
  /** Plain words, one or two sentences. */
  what: string;
  /** What the owner should do. */
  todo: string;
}

const listOf = (t: string[], max = 4) => {
  const l = limitList(t.map(tableLabel), max);
  return l.shown.join(", ") + (l.more ? ` and ${l.more} more` : "");
};

/** A refusal in plain words, with what to do. Pure: the same refusal always reads the same. */
export function refusalAdvice(r: Pick<RefusalStat, "code" | "status" | "serverMessage" | "tables" | "sentBytes" | "facts">): RefusalAdvice {
  const tables = r.tables;
  switch (r.code) {
    case "too-large":
      return {
        headline: "The save was too large for the server",
        what: `The server refused the upload because it is bigger than it accepts${r.sentBytes ? ` (this one was ${formatBytes(r.sentBytes)})` : ""}. Nothing was overwritten and your changes are kept in this browser.`,
        todo: "Reload this tab. If it still happens, tell Claude or Kalraj and give them the table sizes shown here.",
      };
    case "precondition-required":
    case "stale-base":
      return {
        headline: "Another device saved first",
        what: "The server already holds a newer copy than the one this save was built on. This device is catching up with it and will retry by itself. Your changes are kept.",
        todo: "Nothing to do. If this stays for more than a few minutes, reload this tab.",
      };
    case "tables-missing":
      return {
        headline: "The server's copy has tables this save lacks",
        what: `The save left out ${tables.length ? listOf(tables) : "tables the server holds"}, so the server refused it rather than lose them. Nothing was overwritten.`,
        todo: "Reload this tab so it picks up the newest version of the app (your unsaved changes are kept). If it still happens after the reload, tell Claude.",
      };
    case "shrink-refused": {
      const lost = r.facts.prevTotal != null && r.facts.nextTotal != null ? `${(r.facts.prevTotal - r.facts.nextTotal).toLocaleString("en-US")} of ${r.facts.prevTotal.toLocaleString("en-US")} rows` : "a large number of rows";
      return {
        headline: "The save would delete a lot of rows",
        what: `The server refused it because it would remove ${lost}${tables.length ? `, and empty ${listOf(tables)}` : ""}. That is what a wiped browser looks like, so nothing was overwritten.`,
        todo: "Press Review beside the status. Choose Save anyway only if you deleted that data on purpose; otherwise keep it on hold and tell Claude.",
      };
    }
    case "backlinks-not-moved":
      return {
        headline: "The server is moving the backlinks",
        what: "The server is moving the backlink rows into their own store. Until that finishes it does not accept saves that include them.",
        todo: "Nothing to do: saves resume in a few minutes. Your changes are kept.",
      };
    case "backlinks-moved":
      return {
        headline: "This tab is an older version of the app",
        what: "The backlink rows now live in their own store on the server, and this tab still tries to save them with everything else.",
        todo: "Reload this tab. Your unsaved changes are kept and will save after the reload.",
      };
    case "readonly":
      return {
        headline: "The server is read-only",
        what: "The server is being maintained and is not taking saves. Your changes are kept in this browser.",
        todo: "Nothing to do: they save by themselves when the server is back.",
      };
    case "placement-rule":
      return {
        headline: "A placement rule refused the save",
        what: r.serverMessage ?? "A record broke one of the placement rules, so nothing was saved.",
        todo: "Fix that record and the save goes through on the next retry (once a minute).",
      };
    case "counts-mismatch":
      return {
        headline: "The upload did not arrive whole",
        what: `The server counted different rows${tables.length ? ` in ${listOf(tables)}` : ""} than this browser sent, so it refused the save instead of keeping a damaged copy.`,
        todo: "Nothing to do for now: it retries by itself. If it keeps happening, tell Claude.",
      };
    case "unparseable":
      return {
        headline: "The server could not read the save",
        what: "The upload arrived damaged or cut off, so the server refused it. Nothing was overwritten.",
        todo: "Nothing to do for now: it retries by itself. If it keeps happening, tell Claude.",
      };
    case "timeout":
      return {
        headline: "The server took too long to answer",
        what: "The save did not finish in time. It may be a slow connection or a very big save. Your changes are kept.",
        todo: "Nothing to do: it retries by itself. If it keeps happening with a good connection, tell Claude the sizes shown here.",
      };
    case "network":
      return {
        headline: "Could not reach the server",
        what: "This browser has no answer from the server (offline, or the server is restarting). Your changes are kept here.",
        todo: "Check the connection. It retries by itself and saves when the server answers.",
      };
    case "non-json":
      return {
        headline: "The server did not answer like the vault",
        what: "Something other than the vault answered (a login page or an error page). Your changes are kept.",
        todo: "Reload this tab and sign in if asked. If it persists, tell Claude.",
      };
    default:
      if (r.status === 401 || r.status === 403)
        return {
          headline: "Signed out",
          what: "Your session expired, so the server stopped taking saves. Your changes are kept in this browser.",
          todo: "Reload this tab and sign in again. Do not clear site data.",
        };
      if (r.status != null && r.status >= 500)
        return {
          headline: "The server had an error",
          what: `The server answered with an error (HTTP ${r.status}${r.code && !r.code.startsWith("http-") ? ` ${r.code}` : ""}). Your changes are kept.`,
          todo: "Nothing to do: it retries by itself. If it lasts, tell Claude.",
        };
      return {
        headline: "The server refused the save",
        what: `${r.serverMessage ?? `Reason: ${r.code}${r.status ? ` (HTTP ${r.status})` : ""}.`} Your changes are kept in this browser.`,
        todo: "Reload this tab. If it still happens, tell Claude what this card says.",
      };
  }
}

// --- the store ----------------------------------------------------------------------

export interface SyncInfoStore {
  get(): SyncInfo;
  subscribe(fn: (info: SyncInfo) => void): () => void;
  /** vault.ts just built a save body. */
  built(p: PayloadStat): void;
  /** The server took the save built last. */
  saved(at: number): void;
  /** A save failed. */
  failed(f: FailureInput, at: number): void;
  /** A save is on its way: changes written before `cutoff` are in it. */
  uploadStarted(cutoff: number): void;
  /** The changes a save carried, by table (rows per table), at the time the server took it. */
  tablesSaved(rowsByTable: Record<string, number>, at: number): void;
}

export interface SyncInfoStorage {
  load(): Record<string, TableSaved>;
  save(v: Record<string, TableSaved>): void;
}

/**
 * The module state behind the hover. The last refusal stays until a later save works; then it is kept, marked resolved with the time, and the
 * card shows it greyed. A newer refusal replaces it whether or not the old one was resolved.
 */
export function createSyncInfoStore(storage?: SyncInfoStorage): SyncInfoStore {
  let info: SyncInfo = { lastPayload: null, lastSave: null, lastRefusal: null, uploading: null, tableSaved: storage?.load() ?? {} };
  const listeners = new Set<(i: SyncInfo) => void>();
  const set = (next: SyncInfo) => {
    info = next;
    for (const l of listeners) l(info);
  };
  return {
    get: () => info,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    built(p) {
      set({ ...info, lastPayload: p });
    },
    saved(at) {
      const p = info.lastPayload;
      const lastSave: SaveStat | null = p
        ? { at, bytes: p.sentBytes, rawBytes: p.rawBytes, rows: p.tables.reduce((s, t) => s + t.rows, 0), tables: p.tables.length, gzipped: p.gzipped }
        : info.lastSave;
      const r = info.lastRefusal;
      set({ ...info, lastSave, uploading: null, lastRefusal: r && r.resolvedAt == null ? { ...r, resolvedAt: at } : r });
    },
    failed(f, at) {
      const c = classifyFailure(f);
      set({ ...info, uploading: null, lastRefusal: { at, ...c, sentBytes: info.lastPayload?.sentBytes ?? null, resolvedAt: null } });
    },
    uploadStarted(cutoff) {
      set({ ...info, uploading: { cutoff } });
    },
    tablesSaved(rowsByTable, at) {
      const next = { ...info.tableSaved };
      for (const [table, rows] of Object.entries(rowsByTable)) if (rows > 0) next[table] = { at, rows };
      storage?.save(next);
      set({ ...info, tableSaved: next });
    },
  };
}

// --- the card, line by line ----------------------------------------------------------

export type Tone = "good" | "warning" | "bad" | "info";

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "2 min ago", "3 h ago": the card's one way to say how long ago (lib/ui/format fmtAgo's words, kept here so this file stays free of imports). */
export function agoWords(at: number | null | undefined, now: number): string {
  if (at == null || !Number.isFinite(at)) return "never";
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

export interface HeadlineInput {
  status: SyncStatusName;
  /** The pending count, or null while it is still being read. */
  pending: Pick<PendingSummary, "total" | "tableCount" | "capped" | "uploading"> | null;
  lastSaveAt: number | null;
  refusal: RefusalStat | null;
  now: number;
}

/**
 * The one clear line on top of the card:
 *   "Everything saved · 2 min ago"   nothing waits
 *   "3 tables waiting · 1,204 rows"  changes in this browser the server does not have yet
 *   "Saving now · 1,204 rows"        a save is on its way
 *   "Save refused: <what happened>"  the server said no (and what is held)
 * A server that cannot be reached is not a refusal: "Offline · 3 tables waiting".
 */
export function syncHeadline({ status, pending, lastSaveAt, refusal, now }: HeadlineInput): { tone: Tone; text: string } {
  const waiting = pending && pending.total > 0 ? `${pending.capped ? "at least " : ""}${plural(pending.tableCount, "table")} waiting · ${plural(pending.total, "row")}` : null;
  const unresolved = refusal && refusal.resolvedAt == null ? refusal : null;
  if (status === "saving") {
    const rows = pending ? (pending.uploading > 0 ? pending.uploading : pending.total) : 0;
    return { tone: "info", text: rows > 0 ? `Saving now · ${plural(rows, "row")}` : "Saving now" };
  }
  if (status === "loading") return { tone: "info", text: "Reading the shared copy" };
  const offline = status === "unavailable" || (unresolved != null && (unresolved.code === "network" || unresolved.code === "timeout"));
  if (offline) return { tone: "warning", text: waiting ? `Offline · ${waiting}` : "Offline · changes wait here" };
  if (unresolved && (status === "error" || status === "blocked")) return { tone: "bad", text: `Save refused: ${refusalAdvice(unresolved).headline.replace(/^./, (c) => c.toLowerCase())}` };
  if (status === "signed-out" || status === "outdated" || status === "blocked") return { tone: "warning", text: `${activityOf(status, pending ? pending.total : null, refusal).text}${waiting ? ` · ${waiting}` : ""}` };
  if (status === "error") return { tone: "warning", text: waiting ? `Last save failed, retrying · ${waiting}` : "Last save failed, retrying" };
  if (pending === null) return { tone: "info", text: "Checking what is waiting…" };
  if (waiting) return { tone: "warning", text: waiting };
  return { tone: "good", text: lastSaveAt != null ? `Everything saved · ${agoWords(lastSaveAt, now)}` : "Everything saved" };
}

/** What the server holds of one table (the vault's own scan: rows and the table's JSON bytes). */
export interface ServerTable {
  rows: number;
  bytes: number;
}

export interface TableRow {
  table: string;
  /** Rows and size already on the server; null when the server could not be asked. */
  server: ServerTable | null;
  waiting: number;
  uploading: number;
  /** The last save that carried a change of this table. */
  savedAt: number | null;
}

/**
 * One row per data type: what is on the server, what waits, what is uploading, when it was last saved. The tables with something waiting come
 * first (the busiest first), then the biggest on the server; a table with nothing in it anywhere is left out.
 */
export function buildTableRows(o: { server: Record<string, ServerTable> | null; pending: PendingSummary | null; tableSaved: Record<string, TableSaved> }): TableRow[] {
  const names = new Set<string>([...Object.keys(o.server ?? {}), ...(o.pending?.all ?? []).map((x) => x.table)]);
  const pend = new Map((o.pending?.all ?? []).map((x) => [x.table, x]));
  const rows: TableRow[] = [];
  for (const table of names) {
    const server = o.server?.[table] ?? null;
    const p = pend.get(table);
    const row: TableRow = { table, server, waiting: p ? p.rows - p.uploading : 0, uploading: p?.uploading ?? 0, savedAt: o.tableSaved[table]?.at ?? null };
    if ((server?.rows ?? 0) === 0 && row.waiting === 0 && row.uploading === 0) continue;
    rows.push(row);
  }
  return rows.sort((a, b) => b.waiting + b.uploading - (a.waiting + a.uploading) || (b.server?.bytes ?? 0) - (a.server?.bytes ?? 0) || a.table.localeCompare(b.table));
}

/** One table's line under its name: "waiting 120 rows · saved 2 min ago". */
export function tableStatusWords(r: Pick<TableRow, "waiting" | "uploading" | "savedAt">, now: number): string {
  const parts: string[] = [];
  if (r.uploading > 0) parts.push(`uploading ${formatRows(r.uploading)}`);
  if (r.waiting > 0) parts.push(`waiting ${formatRows(r.waiting)}`);
  if (!parts.length) parts.push("nothing waiting");
  parts.push(r.savedAt != null ? `saved ${agoWords(r.savedAt, now)}` : "no change saved from this browser");
  return parts.join(" · ");
}

// --- the backlinks store ---------------------------------------------------------------

/** An import as the server's /api/backlinks/state lists it. */
export interface ServerImportState {
  id: string;
  storedRows: number;
  complete: boolean;
  retired: boolean;
}
/** An import this browser holds, and how many of its rows are in this browser. */
export interface LocalImportState {
  id: string;
  label?: string;
  rows: number;
}

export interface BacklinkSync {
  /** "server": the rows live in the server's own store; "local": no such store, they stay in this browser. */
  mode: "server" | "local";
  /** Live (not retired) imports the server holds, and their stored rows. */
  serverImports: number;
  serverRows: number;
  /** Imports this browser holds that the server lacks, or holds only in part, and the rows still to send. */
  onlyHere: { imports: number; rows: number; labels: string[] };
  /** The server could not be asked. */
  unreachable?: boolean;
}

/** Which imports are pushed to the server and which are only in this browser. Pure: the same lists always read the same. */
export function summarizeBacklinks(local: readonly LocalImportState[], server: readonly ServerImportState[] | null, mode: "server" | "local"): BacklinkSync {
  if (mode === "local" || !server) {
    const mine = local.filter((l) => l.rows > 0);
    return { mode, serverImports: 0, serverRows: 0, onlyHere: { imports: mine.length, rows: mine.reduce((n, l) => n + l.rows, 0), labels: mine.map((l) => l.label || l.id).slice(0, 5) }, ...(mode === "server" ? { unreachable: true } : {}) };
  }
  const byId = new Map(server.map((s) => [s.id, s]));
  const live = server.filter((s) => !s.retired);
  const here = { imports: 0, rows: 0, labels: [] as string[] };
  for (const l of local) {
    const s = byId.get(l.id);
    if (s?.retired) continue;
    const missing = s ? (s.complete ? Math.max(0, l.rows - s.storedRows) : Math.max(l.rows - s.storedRows, 1)) : Math.max(l.rows, 1);
    // An import the server knows, whole, with every local row on it: pushed. One it lacks, or holds in part: only here (in part).
    if (s && s.complete && missing === 0) continue;
    if (!s && l.rows === 0) continue; // an empty record with nothing to send
    here.imports++;
    here.rows += s ? missing : l.rows;
    if (here.labels.length < 5) here.labels.push(l.label || l.id);
  }
  return { mode, serverImports: live.length, serverRows: live.reduce((n, s) => n + s.storedRows, 0), onlyHere: here };
}

/** The card's lines for the backlinks store. */
export function backlinkLines(b: BacklinkSync | null): { tone: Tone; lines: string[] } {
  if (!b) return { tone: "info", lines: ["Reading the backlinks store…"] };
  if (b.mode === "local") return { tone: "info", lines: ["This server has no backlink store: the rows stay in this browser.", ...(b.onlyHere.imports ? [`${plural(b.onlyHere.imports, "import")} here · ${formatRows(b.onlyHere.rows)}`] : [])] };
  if (b.unreachable) return { tone: "warning", lines: ["The backlinks store did not answer, so what is pushed is not known."] };
  const head = `${plural(b.serverImports, "import")} on the server · ${formatRows(b.serverRows)}`;
  if (!b.onlyHere.imports) return { tone: "good", lines: [head, "Every import in this browser is on the server."] };
  return { tone: "warning", lines: [head, `${plural(b.onlyHere.imports, "import")} only in this browser (${formatRows(b.onlyHere.rows)} not on the server yet): ${b.onlyHere.labels.join(", ")}${b.onlyHere.imports > b.onlyHere.labels.length ? ` and ${b.onlyHere.imports - b.onlyHere.labels.length} more` : ""}.`] };
}
