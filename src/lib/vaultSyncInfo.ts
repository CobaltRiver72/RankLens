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

export interface SyncInfo {
  lastPayload: PayloadStat | null;
  lastSave: SaveStat | null;
  lastRefusal: RefusalStat | null;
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
  total: number;
  /** The oldest pending change's time, or null when nothing is pending. */
  oldest: number | null;
  /** The count stopped at a cap, so the real number is at least this. */
  capped: boolean;
}

export function newPendingTally(): PendingTally {
  return { byTable: {}, total: 0, oldest: null, capped: false };
}

export function addPending(t: PendingTally, table: string, seq: number): void {
  t.byTable[table] = (t.byTable[table] ?? 0) + 1;
  t.total += 1;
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
}

/**
 * The module state behind the hover. The last refusal stays until a later save works; then it is kept, marked resolved with the time, and the
 * card shows it greyed. A newer refusal replaces it whether or not the old one was resolved.
 */
export function createSyncInfoStore(): SyncInfoStore {
  let info: SyncInfo = { lastPayload: null, lastSave: null, lastRefusal: null };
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
      set({ ...info, lastSave, lastRefusal: r && r.resolvedAt == null ? { ...r, resolvedAt: at } : r });
    },
    failed(f, at) {
      const c = classifyFailure(f);
      set({ ...info, lastRefusal: { at, ...c, sentBytes: info.lastPayload?.sentBytes ?? null, resolvedAt: null } });
    },
  };
}
