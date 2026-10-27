// ---------------------------------------------------------------------------
// Where the backlink ROWS live — one door for every reader and writer.
//
// The rows of an import (338,000 of them on one agency's vault, ~540 MB) are far too big for the vault JSON the browser uploads whole,
// so they live in the server's backlink store (server/backlinkStore.mjs, API: server/backlinkApi.mjs) and `backlinkRow` is an unsynced
// table. The small tables (backlinkImport, linkEntity, domainEntity, backlinkMeta, verificationResult, linkVerdict) stay in Dexie.
//
// Two backends, chosen once by probing GET /api/backlinks/status:
//   "server"  the rows go to / come from /api/backlinks/*.
//   "local"   Dexie's `backlinkRow`, exactly as before: `vite dev` (no server store), tests (fake-indexeddb), a server that is down.
// The answer is cached; a failed server call forgets it, and a "local" answer is re-checked after a minute, so a server that
// was down at load is picked up later without a reload. An operation reads the mode once at its start and sticks to it.
//
// A server import is invisible to every server read until it is committed: beginImport → addRows (chunks) → commitImport. Rows are keyed
// by id (sending twice = replace). Nothing is ever deleted on the server: a replaced or removed import is "retired" (its rows stay stored).
//
// Reads in server mode also look at this browser's own Dexie rows (an indexed count or lookup, cheap) and, where Dexie holds rows the
// server lacks (not uploaded yet — see syncLocalRowsToServer), add them: a recompute must never see fewer rows than the browser has.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import type { BacklinkImport, BacklinkRow } from "@/lib/backlinks/types";

export type RowBackend = "server" | "local";

/** Rows per request, up and down. */
export const ROW_CHUNK = 2000;
const PAGE = 5000;
const RETRIES = 3;
/** A "local" probe result is trusted this long before the server is asked again. */
const LOCAL_REPROBE_MS = 60_000;

export class RowStoreError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = "RowStoreError";
  }
}

// --- configuration (tests) --------------------------------------------------

interface Config {
  baseUrl: string;
  fetchImpl: typeof fetch | null;
  forced: RowBackend | null;
}
const cfg: Config = { baseUrl: "", fetchImpl: null, forced: null };
let probe: { mode: RowBackend; at: number } | null = null;
let probing: Promise<RowBackend> | null = null;

/** For tests: a base URL (default same-origin), a fetch to use, or a forced backend. Resets the cached probe. */
export function configureRowStore(opts: { baseUrl?: string; fetch?: typeof fetch | null; mode?: RowBackend | null } = {}): void {
  cfg.baseUrl = opts.baseUrl ?? "";
  cfg.fetchImpl = opts.fetch ?? null;
  cfg.forced = opts.mode ?? null;
  probe = null;
  probing = null;
}

function forgetProbe(): void {
  probe = null;
  probing = null;
}

function doFetch(url: string, init: RequestInit): Promise<Response> {
  return (cfg.fetchImpl ?? globalThis.fetch)(cfg.baseUrl + url, init);
}

// --- http -------------------------------------------------------------------

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await doFetch(path, { credentials: "same-origin", cache: "no-store", ...init, signal: ctrl.signal });
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) throw new RowStoreError(`the server did not answer ${path} with JSON`, res.status, "non-json");
    const body = (await res.json()) as T & { ok?: boolean; code?: string; message?: string };
    if (!res.ok || body?.ok === false) throw new RowStoreError(body?.message || `${path} answered ${res.status}`, res.status, body?.code);
    return body;
  } catch (e) {
    // A dead server or a gateway error: the next call probes again.
    if (!(e instanceof RowStoreError) || e.status === undefined || e.status >= 500) forgetProbe();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const qs = (o: Record<string, string | number | null | undefined>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v != null && v !== "") q.set(k, String(v));
  return q.toString();
};

async function postJson<T>(path: string, payload: unknown, gzip = false): Promise<T> {
  const json = JSON.stringify(payload);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  let body: BodyInit = json;
  const CS = (globalThis as { CompressionStream?: new (f: string) => GenericTransformStream }).CompressionStream;
  if (gzip && typeof CS === "function" && typeof Blob !== "undefined" && typeof Response !== "undefined" && json.length > 4096) {
    try {
      body = await new Response(new Blob([json]).stream().pipeThrough(new CS("gzip"))).blob();
      headers["Content-Encoding"] = "gzip";
    } catch {
      body = json; // no compression: plain JSON is accepted too
    }
  }
  return request<T>(path, { method: "POST", headers, body });
}

const nap = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// --- which backend ----------------------------------------------------------

async function probeServer(): Promise<RowBackend> {
  try {
    const body = await request<{ ok?: boolean; rows?: unknown }>("/api/backlinks/status", {}, 8000);
    return body?.ok === true && typeof body.rows === "number" ? "server" : "local";
  } catch {
    return "local";
  }
}

/** Which backend an operation should use now. */
export async function rowBackend(): Promise<RowBackend> {
  if (cfg.forced) return cfg.forced;
  if (probe && (probe.mode === "server" || Date.now() - probe.at < LOCAL_REPROBE_MS)) return probe.mode;
  if (!probing) {
    const p: Promise<RowBackend> = probeServer().then((mode) => {
      if (probing === p) probe = { mode, at: Date.now() };
      return mode;
    });
    probing = p;
    void p.finally(() => {
      if (probing === p) probing = null;
    });
  }
  return probing;
}

// --- writes -----------------------------------------------------------------

/** Server: record (or update) the import there, invisible until committed. Local: nothing (the importer writes backlinkImport itself). */
export async function beginImport(rec: BacklinkImport, mode?: RowBackend): Promise<void> {
  if ((mode ?? (await rowBackend())) !== "server") return;
  await postJson("/api/backlinks/import", { import: rec });
}

/**
 * Store an import's rows, ROW_CHUNK at a time (each chunk retried up to 3 times). Returns how many rows the import holds now
 * (server: the store's count, which includes rows sent earlier; local: rows written by this call).
 */
export async function addRows(
  importId: string,
  rows: readonly BacklinkRow[],
  opts: { onProgress?: (done: number, total: number) => void; mode?: RowBackend } = {},
): Promise<number> {
  const mode = opts.mode ?? (await rowBackend());
  let stored = 0;
  if (mode !== "server") {
    for (let i = 0; i < rows.length; i += ROW_CHUNK) {
      await db.backlinkRow.bulkPut(rows.slice(i, i + ROW_CHUNK) as BacklinkRow[]);
      opts.onProgress?.(Math.min(rows.length, i + ROW_CHUNK), rows.length);
    }
    // Rows that exist only in this browser: the next start uploads them (a "done" flag from before no longer holds).
    if (rows.length) forgetSynced(importId);
    return rows.length;
  }
  opts.onProgress?.(0, rows.length);
  for (let i = 0; i < rows.length; i += ROW_CHUNK) {
    const chunk = rows.slice(i, i + ROW_CHUNK);
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await postJson<{ stored?: number }>(`/api/backlinks/rows?${qs({ import: importId })}`, { rows: chunk }, true);
        stored = Number(r.stored ?? stored);
        break;
      } catch (e) {
        const status = e instanceof RowStoreError ? e.status : undefined;
        const retryable = status === undefined || status >= 500 || status === 429 || status === 408;
        if (attempt >= RETRIES || !retryable) throw e;
        await nap(250 * attempt * attempt);
      }
    }
    opts.onProgress?.(Math.min(rows.length, i + ROW_CHUNK), rows.length);
  }
  return stored;
}

/** Server: mark the import complete (the store checks its rowCount) and retire the imports it replaces. Returns the rows stored. */
export async function commitImport(importId: string, rowCount: number, retireIds: readonly string[] = [], mode?: RowBackend): Promise<number> {
  if ((mode ?? (await rowBackend())) !== "server") return rowCount;
  const r = await postJson<{ stored?: number }>(`/api/backlinks/commit?${qs({ import: importId })}`, { rowCount, retire: [...retireIds] });
  return Number(r.stored ?? rowCount);
}

/** Server: retire an import (its rows stay stored, reads skip them). Local: nothing. */
export async function retireImport(importId: string, mode?: RowBackend): Promise<void> {
  if ((mode ?? (await rowBackend())) !== "server") return;
  await postJson(`/api/backlinks/retire?${qs({ import: importId })}`, {});
}

// --- reads ------------------------------------------------------------------

async function* ndjson(res: Response): AsyncGenerator<BacklinkRow> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let tail = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const parts = (tail + dec.decode(value, { stream: true })).split("\n");
      tail = parts.pop() ?? "";
      for (const line of parts) if (line) yield JSON.parse(line) as BacklinkRow;
    }
    tail += dec.decode();
    if (tail.trim()) yield JSON.parse(tail) as BacklinkRow;
  } finally {
    reader.releaseLock?.();
  }
}

/** The rows of the given imports (any state), one at a time off the NDJSON stream: never one giant string. */
async function* streamImports(projectId: string, importIds: readonly string[]): AsyncGenerator<BacklinkRow> {
  if (importIds.length === 0) return;
  const ctrl = new AbortController();
  const res = await doFetch(`/api/backlinks/stream?${qs({ client: projectId, imports: importIds.join(",") })}`, { credentials: "same-origin", cache: "no-store", signal: ctrl.signal }).catch((e) => {
    forgetProbe();
    throw e;
  });
  if (!res.ok) {
    if (res.status >= 500) forgetProbe();
    throw new RowStoreError(`the row stream answered ${res.status}`, res.status);
  }
  if (!res.body?.getReader) {
    // No streaming body in this runtime: page through the same rows.
    for (const id of importIds) yield* pagedRows(projectId, { import: id, retired: 1 });
    return;
  }
  try {
    yield* ndjson(res);
  } finally {
    ctrl.abort();
  }
}

/** Rows page by page (keyset `after`), as the server serves them. */
async function* pagedRows(projectId: string, filter: Record<string, string | number | undefined>): AsyncGenerator<BacklinkRow> {
  let after: number | null = 0;
  while (after !== null) {
    const page: { rows: BacklinkRow[]; next: number | null } = await request(`/api/backlinks/rows?${qs({ client: projectId, ...filter, after, limit: PAGE })}`);
    for (const r of page.rows) yield r;
    after = page.next;
  }
}

/** Every row of one import, one at a time (server: the stream; local: a Dexie cursor's keys, then batches). */
export async function* iterRowsByImport(projectId: string, importId: string): AsyncGenerator<BacklinkRow> {
  if ((await rowBackend()) === "server") {
    yield* streamImports(projectId, [importId]);
    return;
  }
  const keys = await db.backlinkRow.where("importId").equals(importId).primaryKeys();
  for (let i = 0; i < keys.length; i += ROW_CHUNK) {
    for (const r of await db.backlinkRow.bulkGet(keys.slice(i, i + ROW_CHUNK))) if (r) yield r;
  }
}

async function collect(it: AsyncIterable<BacklinkRow>, into: BacklinkRow[] = []): Promise<BacklinkRow[]> {
  for await (const r of it) into.push(r);
  return into;
}

/** `rows` plus the Dexie rows `local` that are not in it (by id). */
function withLocal(rows: BacklinkRow[], local: BacklinkRow[]): BacklinkRow[] {
  if (local.length === 0) return rows;
  const have = new Set(rows.map((r) => r.id));
  for (const r of local) if (!have.has(r.id)) rows.push(r);
  return rows;
}

/** All rows of one import. */
export async function rowsByImport(projectId: string, importId: string): Promise<BacklinkRow[]> {
  if ((await rowBackend()) !== "server") return db.backlinkRow.where("importId").equals(importId).toArray();
  // Dexie first (its index count is cheap): a browser that holds rows the server lacks must not lose them in a recompute.
  const localN = await db.backlinkRow.where("importId").equals(importId).count();
  const rows = await collect(streamImports(projectId, [importId]));
  if (localN > rows.length) return withLocal(rows, await db.backlinkRow.where("importId").equals(importId).toArray());
  return rows;
}

/** The rows of several imports, one array (the same peak a reconcile always had). */
export async function rowsOfImports(projectId: string, importIds: readonly string[]): Promise<BacklinkRow[]> {
  const out: BacklinkRow[] = [];
  for (const id of importIds) {
    const rows = await rowsByImport(projectId, id);
    for (const r of rows) out.push(r); // not push(...rows): 100k+ rows overflow the stack
  }
  return out;
}

/**
 * Every row of a client. With `importIds`: those imports' rows. Without: every import this browser knows for the client (server mode),
 * or every row Dexie holds for the project (local mode, as before).
 */
export async function rowsByProject(projectId: string, importIds?: readonly string[]): Promise<BacklinkRow[]> {
  if (importIds) return rowsOfImports(projectId, importIds);
  if ((await rowBackend()) !== "server") return db.backlinkRow.where("projectId").equals(projectId).toArray();
  const ids = (await db.backlinkImport.where("projectId").equals(projectId).toArray()).map((i) => i.id);
  return rowsOfImports(projectId, ids);
}

/** Rows of one referring page (its source URL key). */
export async function rowsBySourceUrlKey(projectId: string, key: string): Promise<BacklinkRow[]> {
  const m = await rowsBySourceUrlKeys(projectId, [key]);
  return m.get(key) ?? [];
}

/** Rows of several referring pages, grouped by source URL key. */
export async function rowsBySourceUrlKeys(projectId: string, keys: readonly string[]): Promise<Map<string, BacklinkRow[]>> {
  const out = new Map<string, BacklinkRow[]>();
  const add = (r: BacklinkRow, seen: Set<string>): void => {
    if (!r.sourceUrlKey || seen.has(r.id)) return;
    seen.add(r.id);
    const list = out.get(r.sourceUrlKey) ?? [];
    list.push(r);
    out.set(r.sourceUrlKey, list);
  };
  const seen = new Set<string>();
  if (keys.length === 0) return out;
  // Dexie first (also what "local" mode is).
  const local = await db.backlinkRow
    .where("[projectId+sourceUrlKey]")
    .anyOf(keys.map((k) => [projectId, k]))
    .toArray();
  if ((await rowBackend()) !== "server") {
    for (const r of local) add(r, seen);
    return out;
  }
  const want = new Set(keys);
  if (keys.length <= 60) {
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const k = keys[next++];
        if (k === undefined) return;
        for await (const r of pagedRows(projectId, { source_url_key: k })) add(r, seen);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, keys.length) }, worker));
  } else {
    // Many keys: one pass over the client's live rows beats hundreds of requests; only the matches are kept.
    for await (const r of pagedRows(projectId, {})) if (r.sourceUrlKey && want.has(r.sourceUrlKey)) add(r, seen);
  }
  for (const r of local) add(r, seen);
  return out;
}

/** The server's write counter for a client's backlink rows (changes with every import, retirement or row write); null without a server store. */
export async function serverRev(projectId: string): Promise<number | null> {
  if ((await rowBackend()) !== "server") return null;
  try {
    const r = await request<{ rev?: number }>(`/api/backlinks/rev?${qs({ client: projectId })}`);
    return typeof r.rev === "number" ? r.rev : null;
  } catch {
    return null;
  }
}

/** How many rows an import holds (server: stored rows; the larger of that and this browser's own copy). */
export async function countByImport(projectId: string, importId: string): Promise<number> {
  const localN = await db.backlinkRow.where("importId").equals(importId).count();
  if ((await rowBackend()) !== "server") return localN;
  try {
    const r = await request<{ imports: { id: string; storedRows?: number }[] }>(`/api/backlinks/imports?${qs({ client: projectId, all: 1 })}`);
    return Math.max(localN, r.imports.find((i) => i.id === importId)?.storedRows ?? 0);
  } catch {
    return localN;
  }
}

// --- one-time upload of this browser's own rows -----------------------------

const FLAG = "ranklens:backlinkRowsOnServer:";
function readSynced(importId: string): number | null {
  try {
    const v = localStorage.getItem(FLAG + importId);
    return v == null ? null : Number(v);
  } catch {
    return null;
  }
}
function markSynced(importId: string, n: number): void {
  try {
    localStorage.setItem(FLAG + importId, String(n));
  } catch {
    /* no storage: the next start re-checks */
  }
}
function forgetSynced(importId: string): void {
  try {
    localStorage.removeItem(FLAG + importId);
  } catch {
    /* fine */
  }
}

interface ServerState {
  id: string;
  storedRows: number;
  complete: boolean;
  retired: boolean;
}

/**
 * Send this browser's Dexie rows of one import to the server (the record first when the server does not know it), then commit.
 * Idempotent: rows are keyed by id. Returns the rows the server holds after, or null when the import has no local rows to send.
 */
async function uploadLocalImport(
  imp: BacklinkImport,
  server: ServerState | undefined,
  opts: { onProgress?: (done: number, total: number) => void } = {},
): Promise<number | null> {
  const keys = await db.backlinkRow.where("importId").equals(imp.id).primaryKeys();
  if (keys.length === 0) return null;
  if (server && server.storedRows >= keys.length && server.complete) return server.storedRows;
  // Only an import the server has never heard of gets its record sent: a known one may carry newer details from another device.
  if (!server) await beginImport(imp, "server");
  let stored = server?.storedRows ?? 0;
  for (let i = 0; i < keys.length; i += ROW_CHUNK) {
    const rows = (await db.backlinkRow.bulkGet(keys.slice(i, i + ROW_CHUNK))).filter((r): r is BacklinkRow => !!r);
    stored = await addRows(imp.id, rows, { mode: "server" });
    opts.onProgress?.(Math.min(keys.length, i + ROW_CHUNK), keys.length);
  }
  if (stored < keys.length) throw new RowStoreError(`import ${imp.id}: the server holds ${stored} of ${keys.length} rows`, undefined, "short");
  // Commit what the server holds: it can hold more than this browser (rows another device added).
  return commitImport(imp.id, stored, [], "server");
}

/**
 * Make sure one import's rows are on the server before something is ADDED to it (hand-entered links): record, and any rows this browser
 * holds that the server lacks. Returns the rows the server holds. A no-op (null) in local mode.
 */
export async function ensureImportOnServer(imp: BacklinkImport): Promise<number | null> {
  if ((await rowBackend()) !== "server") return null;
  const r = await request<{ imports: ServerState[] }>(`/api/backlinks/imports?${qs({ client: imp.projectId, all: 1 })}`);
  const server = r.imports.find((i) => i.id === imp.id);
  const n = await uploadLocalImport(imp, server);
  if (n != null) return n;
  if (!server) {
    await beginImport(imp, "server");
    return commitImport(imp.id, 0, [], "server");
  }
  return server.storedRows;
}

let syncing: Promise<SyncResult> | null = null;
export interface SyncResult {
  imports: number;
  rows: number;
  skipped: number;
  failed: number;
}

/**
 * Upload the rows this browser holds in Dexie that the server lacks, import by import. Server mode only.
 * Local rows are never deleted. A per-import flag in localStorage ("these N local rows are on the server") spares the Dexie count on later
 * starts; the server's /state is always asked, so rows lost on the server are noticed. Never throws.
 */
export function syncLocalRowsToServer(opts: { onProgress?: (msg: string) => void } = {}): Promise<SyncResult> {
  if (syncing) return syncing;
  const p = (async (): Promise<SyncResult> => {
    const res: SyncResult = { imports: 0, rows: 0, skipped: 0, failed: 0 };
    try {
      if ((await rowBackend()) !== "server") return res;
      const state = await request<{ imports: ServerState[] }>("/api/backlinks/state");
      const byId = new Map(state.imports.map((s) => [s.id, s]));
      const local = await db.backlinkImport.toArray();
      for (const imp of local) {
        try {
          const server = byId.get(imp.id);
          if (server?.retired) {
            res.skipped++;
            continue;
          }
          const flagged = readSynced(imp.id);
          if (flagged !== null && server && server.complete && server.storedRows >= flagged) {
            res.skipped++;
            continue;
          }
          const localN = await db.backlinkRow.where("importId").equals(imp.id).count();
          if (localN === 0) {
            markSynced(imp.id, 0);
            res.skipped++;
            continue;
          }
          if (server && server.complete && server.storedRows >= localN) {
            markSynced(imp.id, localN);
            res.skipped++;
            continue;
          }
          opts.onProgress?.(`Sending ${imp.label || imp.id} to the server…`);
          const stored = await uploadLocalImport(imp, server);
          if (stored != null) {
            markSynced(imp.id, localN);
            res.imports++;
            res.rows += localN;
          }
        } catch (e) {
          res.failed++;
          console.warn(`[backlinks] could not send ${imp.id} to the server`, e);
        }
      }
    } catch (e) {
      console.warn("[backlinks] the row upload could not start", e);
    }
    return res;
  })().finally(() => {
    syncing = null;
  });
  syncing = p;
  return p;
}
