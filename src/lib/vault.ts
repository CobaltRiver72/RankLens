// ---------------------------------------------------------------------------
// Folder-backed sync client.
//
// Pairs with the dev-server vault plugin (vite-vault.ts). Makes an on-disk
// folder the shared source of truth so the SAME data appears in every browser
// hitting this dev server (Chrome, the in-app browser, …):
//
//   boot     → if the folder has a snapshot, hydrate IndexedDB from it;
//              otherwise seed the folder from whatever is local (first run).
//   on write → debounced full-DB snapshot pushed back to the folder.
//   poll     → every few seconds, if the folder is newer than what we last
//              saw (another browser wrote), re-hydrate.
//
// IndexedDB stays the working store (fast, offline); the folder is the mirror.
// `viewState` is intentionally NOT synced — each browser keeps its own cursor
// (selected project / filters) so switching filters doesn't churn the folder or
// yank the other browser's view around.
//
// Degrades silently: if the vault endpoint isn't a dev server with the plugin
// (e.g. a production build), sync stays off and the app runs pure-IndexedDB.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

const BASE = "/__vault";
// Short on purpose — "even a single vendor edit should be saved instantly"
// is an explicit requirement, not a nice-to-have. 400ms of quiet after the
// LAST write in a burst is imperceptible to a human but still coalesces a
// big batch (e.g. a 300-row CSV import) into one save instead of 300.
const SAVE_DEBOUNCE_MS = 400;
const POLL_MS = 4000;
const RETRY_DELAY_MS = 5000; // a failed save retries on its own, not just on the next edit

/**
 * Tables to mirror to the folder.
 *
 * `viewState` is the per-browser UI cursor (see the header comment).
 * `marketplaceImportRun` is excluded for a sharper reason: it's the resume
 * checkpoint for a run that SPENDS MONEY. Mirrored, a second browser would
 * hydrate it, see an unfinished run, and offer to resume the same queue — two
 * browsers then race the same cursor and double-spend LinkDetective quota. Run
 * state is per-browser by nature; the vendor rows it produces are what belongs
 * in the shared file, and those sync normally.
 */
/*
 * `rankFact` is excluded for a third reason again: SIZE, against a table whose
 * every row is free to re-fetch.
 *
 * One client backfilled a year of per-day-per-keyword rows is ~50k records;
 * eighteen clients is over a million. The vault is a whole-database JSON
 * snapshot pushed through a single PUT with a 64 MiB *compressed* ceiling, and
 * the measured growth already runs close to it — so mirroring a rank cache
 * would spend the remaining headroom on data Google hands back for nothing.
 *
 * This exclusion is also what makes the backfill cheap: registerHooks() below
 * iterates syncTables(), so writes to an unsynced table arm no save at all. A
 * million-row import therefore costs the vault zero bytes and zero PUTs,
 * instead of one full-database gzip per 400 ms gap in the write stream.
 *
 * The roster (`trackedKeyword`) is small, hand-made and irreplaceable, so it
 * syncs normally — the judgement is worth mirroring even though the
 * observations are not.
 */
const UNSYNCED_TABLES = new Set(["viewState", "marketplaceImportRun", "rankFact"]);
function syncTables() {
  return db.tables.filter((t) => !UNSYNCED_TABLES.has(t.name));
}

// --- status (for a small UI indicator) --------------------------------------

/**
 * "off" means this build has no vault at all (a dev build without the plugin) —
 * the sidebar renders nothing for it, correctly. Every other non-green state is
 * a real problem that MUST be visible: "signed-out" and "blocked" keep the
 * change pending and stop the retry loop, because retrying cannot help either.
 */
/**
 * Resolves once the vault has reached a FIRST verdict: hydrated, seeded, or
 * definitively unavailable. Created at import time so a consumer can await it
 * without caring whether initVault() has been called yet.
 *
 * Exists because the app's bootstrap asks "are there any projects?" and, on a
 * hosted first load, was asking before the snapshot arrived — seeing zero and
 * helpfully creating an empty "My First Project" that then sat there next to
 * the real ones. Reading an empty database mid-hydrate and concluding anything
 * from it is the general bug; this is the general fix.
 */
let settleVault: () => void;
const settled = new Promise<void>((resolve) => {
  settleVault = resolve;
});
export function vaultSettled(timeoutMs = 20000): Promise<void> {
  // Never hang the UI on a vault that is wedged retrying: the caller gets a
  // verdict either way, and "still unknown after 20s" is itself a verdict.
  return Promise.race([settled, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}

export type SyncStatus =
  | "off"
  | "synced"
  | "saving"
  | "loading"
  | "error"
  | "signed-out"
  | "blocked"
  | "unavailable";
let status: SyncStatus = "off";
let statusAt = 0;
const listeners = new Set<(s: SyncStatus, at: number) => void>();

function setStatus(s: SyncStatus): void {
  status = s;
  statusAt = Date.now();
  for (const l of listeners) l(s, statusAt);
}

export function subscribeSync(fn: (s: SyncStatus, at: number) => void): () => void {
  listeners.add(fn);
  fn(status, statusAt);
  return () => listeners.delete(fn);
}

// --- internal state ---------------------------------------------------------

let enabled = false;
let saving = false;
let hydrating = false;
let dirty = false;
let lastMtime = 0;

/**
 * The server mtime this browser last successfully hydrated, kept across reloads.
 *
 * Without it, initVault() re-downloaded the ENTIRE snapshot and re-wrote every
 * row on every single page load. At 23.9 MB / 55k rows that was merely wasteful.
 * At 81.8 MB / 235k rows it hung the app: Dexie serialises on one connection, so
 * the bootstrap's first read queued behind a 235,000-row bulkPut and the UI sat
 * on "Loading your workspace…" indefinitely.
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
    /* private mode — falls back to hydrating every load, which still works */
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
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let consecutiveFailures = 0;

// --- sync suspension -------------------------------------------------------
//
// One save is a FULL-DATABASE snapshot: dumpData() reads ~39k rows across 18
// tables, JSON.stringify's ~15MB, PUTs it, and the dev-server plugin then
// re-parses it, reads the previous 15MB file, and runs maybeBackup()'s further
// full parses — all on Vite's single event loop. Fine for a single vendor edit
// (the 400ms debounce coalesces a burst into one). Ruinous during a bulk
// import that commits 250 times.

const SUSPEND_DEFAULT_MAX_MS = 60 * 60 * 1000; // an hour: past any plausible 25k run, short of "forever"

let suspendDepth = 0;
let suspendUntil = 0; // absolute deadline; 0 = no active suspension
let suspendMarksDirty = false;

/**
 * True while writes should NOT arm the debounced snapshot.
 *
 * Reads the DEADLINE as well as the depth, which is what makes a lost release
 * survivable: once `suspendUntil` passes, the guard is force-dropped and
 * normal save-on-write resumes. A permanently-suspended sync is silent data
 * loss (every edit stays browser-local while the sidebar says "synced"), so it
 * must not be reachable by any single bug.
 */
function syncSuspended(): boolean {
  if (suspendDepth === 0) return false;
  if (Date.now() > suspendUntil) {
    suspendDepth = 0;
    suspendUntil = 0;
    if (suspendMarksDirty) {
      suspendMarksDirty = false;
      dirty = true;
      // Deferred out of the current task, NOT called inline. The only caller of
      // this predicate is scheduleSave(), which runs from Dexie's
      // creating/updating/deleting hooks — inside the caller's transaction zone.
      // saveNow() starts with dumpData(), an 18-table toArray(), and tables
      // outside that transaction's rw scope reject. saveNow() catches it, so the
      // symptom was a spurious "error" status and a retry loop rather than an
      // aborted write, but issuing database reads from inside a write hook is
      // not something to leave in. A setTimeout leaves the zone.
      setTimeout(() => void saveNow(), 0);
    }
    return false;
  }
  return true;
}

/**
 * Hold off the debounced full-DB snapshot for the duration of a bulk write.
 * Returns the release — always call it from a `finally`.
 *
 * DEPTH-counted, not a boolean, and that is load-bearing: the poll loop's
 * hydrate also suspends, so a hydrate landing mid-import and clearing a shared
 * boolean in its own `finally` would silently re-arm save-on-write for the rest
 * of the import — thousands of 15MB snapshots.
 *
 * Self-healing three ways, because a stuck suspension loses data silently:
 *   1. the returned release is idempotent and called from a `finally`;
 *   2. `maxMs` is an absolute deadline — past it the guard is ignored AND the
 *      pending work is flushed, so a lost release costs one late save rather
 *      than every future save;
 *   3. all of this is module-level in-memory state, so a crash, reload, or
 *      closed tab clears it by construction. Nothing is persisted that a crash
 *      could leave stuck.
 *
 * `markDirty` distinguishes the two callers: a bulk import CHANGES data and
 * must flush when it finishes, while a hydrate is writing data that came FROM
 * the folder and must not push it straight back.
 */
export function suspendSync(opts: { maxMs?: number; markDirty?: boolean } = {}): () => void {
  const deadline = Date.now() + (opts.maxMs ?? SUSPEND_DEFAULT_MAX_MS);
  // Longest-deadline-wins, so a short hydrate nested inside a long import
  // can't shorten the import's window.
  suspendUntil = Math.max(suspendUntil, deadline);
  if (opts.markDirty) suspendMarksDirty = true;
  suspendDepth += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    suspendDepth = Math.max(0, suspendDepth - 1);
    if (suspendDepth === 0) {
      suspendUntil = 0;
      if (suspendMarksDirty) {
        suspendMarksDirty = false;
        dirty = true; // the caller's writes never armed a save; make sure flushSync/poll sees them
      }
    }
  };
}

/**
 * Force the pending snapshot out NOW rather than waiting on the debounce —
 * the end-of-run save for a bulk import, and its periodic safety flush.
 * Resolves false when sync is off or the PUT failed (which self-retries).
 */
export async function flushSync(): Promise<boolean> {
  return saveNow();
}

interface MetaResp {
  ok?: boolean;
  exists?: boolean;
  mtimeMs?: number | null;
}
interface SnapResp {
  ok?: boolean;
  mtimeMs?: number;
  data?: Record<string, unknown[]>;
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
  ) {
    super(`vault: HTTP ${status}${code ? ` ${code}` : ""}`);
  }
}

/**
 * fetch + strict JSON guard + STATUS guard.
 *
 * The status check is not defensive tidiness. Without it, any JSON error body
 * counted as success: a 500 or a 401 made saveNow() clear `dirty`, report
 * "Synced to folder", and discard the change. Against a dev-only plugin that
 * never returned an error status it was invisible; against a real server with
 * sessions that expire it silently eats edits.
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
      throw new VaultHttpError(res.status, "non-json");
    }
    const body = (await res.json()) as T & { code?: string };
    if (!res.ok) throw new VaultHttpError(res.status, body?.code, body);
    return body;
  } finally {
    clearTimeout(timer);
  }
}

/** Per-route timeouts. 8s was the default for everything, including a 24 MB PUT. */
const T_META = 5000;
const T_SNAPSHOT = 120000;

/**
 * gzip a JSON string in the browser. 6.9x on the real vault (23.9 MB → 3.5 MB),
 * which is the difference between a save that needs 24 Mbps of upstream and one
 * that finishes in a couple of seconds on a normal line.
 *
 * Blob, not a stream: streaming request bodies need `duplex: "half"`, which
 * Safari and Firefox do not support.
 */
async function gzipBody(text: string): Promise<Blob | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    return await new Response(stream).blob();
  } catch {
    return null;
  }
}

// --- dump / restore ---------------------------------------------------------

async function dumpData(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of syncTables()) out[t.name] = await t.toArray();
  return out;
}

async function restoreData(data: Record<string, unknown[]>): Promise<void> {
  const tables = syncTables();
  // markDirty deliberately omitted: these writes came FROM the folder, so
  // pushing them back would be a pointless round-trip.
  const release = suspendSync({ maxMs: 10 * 60 * 1000 });
  try {
    // ONE TRANSACTION PER TABLE, with a yield between them — not one
    // transaction for the whole snapshot.
    //
    // Dexie serialises on a single connection, so a single 235,000-row
    // transaction blocks every other read for its entire duration. The app's
    // bootstrap does exactly such a read (viewState, then project) before it
    // flips `ready`, so a whole-snapshot transaction left the UI on "Loading
    // your workspace…" until the write finished — which at 81.8 MB is long
    // enough to look like a hang, and got worse with every client added.
    //
    // Per-table transactions give those small reads a gap to land in, so the
    // app paints while the rest of the data continues to arrive. Splitting is
    // safe here precisely BECAUSE this is upsert-only (see the never-clear()
    // note below): there is no window in which a partially-applied restore has
    // removed anything. The worst case is a browser that briefly holds some
    // tables at the new version and some at the old — which is what a poll
    // arriving mid-write already produced.
    for (const t of tables) {
      const rows = data[t.name];
      if (!Array.isArray(rows) || rows.length === 0) continue;

      // Deliberately NEVER t.clear() here. This used to clear() before
      // bulkPut()-ing the incoming snapshot — a straight replace. That meant
      // any browser/dev-server instance that ever hydrated or saved with a
      // smaller (or empty) local copy — a fresh tab, a brand-new worktree's
      // vault file, anything — could push that smaller state to the shared
      // file, and every OTHER browser polling it would then silently wipe its
      // own larger, real dataset down to match on its very next poll (this is
      // exactly what happened to a real vendor list once). bulkPut()-only is a
      // pure upsert-by-primary-key: rows present in the incoming snapshot are
      // added/updated, rows already here but absent from the snapshot are left
      // alone. A smaller or stale snapshot can now only ever ADD data, never
      // erase it. Trade-off: a genuine delete in one browser no longer
      // propagates to others via this sync path — acceptable; silent,
      // unrecoverable data loss is far worse than a stale row surviving in a
      // browser that hasn't independently deleted it too.
      await db.transaction("rw", t, async () => {
        // Chunked inside the table too: one 119,000-row bulkPut is itself long
        // enough to stall a frame badly.
        const CHUNK = 5000;
        for (let i = 0; i < rows.length; i += CHUNK) {
          await t.bulkPut(rows.slice(i, i + CHUNK));
        }
      });

      // Hand the event loop back so pending reads and a paint can run.
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    release();
  }
}

// --- save / hydrate ---------------------------------------------------------

/** Details of a refused write, for the banner to explain. */
let lastBlock: unknown = null;
export function getLastBlock(): unknown {
  return lastBlock;
}
/** Set once by the banner's override button; cleared after one use. */
let allowShrinkOnce = false;
export function allowShrinkOnNextSave(): void {
  allowShrinkOnce = true;
  lastBlock = null;
  void saveNow();
}

/**
 * One PUT of the whole snapshot.
 *
 * Sends per-table counts in a header so the server never has to parse the
 * payload to know what it is receiving, and the base mtime it believes it is
 * writing on top of. On a 412 the server has newer data: hydrate it (which is
 * upsert-only, so it can only ADD rows) and retry once. That single exchange is
 * the entire multi-device conflict resolution — the client is the merge engine
 * precisely because restoreData() can never remove anything.
 */
async function putSnapshot(isRetry = false): Promise<boolean> {
  const data = await dumpData();
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(data)) counts[k] = v.length;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  headers["X-Vault-Counts"] = JSON.stringify(counts);
  if (lastMtime > 0) headers["X-Vault-Base-Mtime"] = String(lastMtime);
  if (allowShrinkOnce) headers["X-Vault-Allow-Shrink"] = "1";

  const text = JSON.stringify(data);
  const gz = await gzipBody(text);
  if (gz) headers["Content-Encoding"] = "gzip";

  try {
    const r = await api<SnapResp>(
      `${BASE}/snapshot`,
      { method: "PUT", headers, body: gz ?? text },
      T_SNAPSHOT,
    );
    if (typeof r.mtimeMs === "number") {
      lastMtime = r.mtimeMs;
      writeSeenMtime(r.mtimeMs);
    }
    allowShrinkOnce = false;
    return true;
  } catch (e) {
    if (e instanceof VaultHttpError && (e.status === 412 || e.status === 428) && !isRetry) {
      // Another device wrote since we last read. Pull theirs (additive), then
      // publish the union exactly once. A second 412 means genuine contention
      // and falls through to the normal retry loop rather than looping here.
      const pulled = await hydrate();
      if (!pulled) throw e;
      return putSnapshot(true);
    }
    throw e;
  }
}

async function saveNow(): Promise<boolean> {
  if (!enabled) return false;
  if (saving) {
    // A save is already in flight (a large dataset can plausibly outlast the
    // 400ms debounce window, or the retry timer can fire mid-save). Starting
    // a second overlapping PUT here would race the first one's tmp-file
    // write/rename server-side. Don't — just make sure this change still
    // gets flushed once the in-flight save finishes.
    dirty = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveNow();
    }, SAVE_DEBOUNCE_MS);
    return false;
  }
  saving = true;
  setStatus("saving");
  try {
    const ok = await putSnapshot();
    if (!ok) return false;
    dirty = false;
    consecutiveFailures = 0;
    setStatus("synced");
    return true;
  } catch (e) {
    // Classify before falling through to the generic retry. Two states cannot
    // be fixed by retrying, so retrying them just burns the loop and hides the
    // cause: a dead session needs a login, a refused shrink needs a decision.
    if (e instanceof VaultHttpError) {
      if (e.status === 401 || e.status === 403) {
        setStatus("signed-out"); // dirty stays true — the change is NOT lost
        return false;
      }
      if (e.status === 409 && e.code === "shrink-refused") {
        lastBlock = e.detail;
        setStatus("blocked");
        return false;
      }
    }
    // A failed save is a real, visible problem now — it used to report
    // "synced" here regardless, which meant a genuinely unsaved change could
    // sit unsaved indefinitely while the sidebar quietly claimed otherwise.
    // Keep dirty=true and self-heal with a retry rather than waiting for the
    // next edit or a tab-hide to try again.
    consecutiveFailures += 1;
    setStatus("error");
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (dirty) void saveNow();
    }, RETRY_DELAY_MS);
    return false;
  } finally {
    saving = false;
  }
}

async function hydrate(): Promise<boolean> {
  if (hydrating) {
    // A hydrate is already in flight (poll() tick landing while the initial
    // boot hydrate — a potentially multi-MB GET — hasn't resolved yet).
    // Letting a second one start would run two concurrent restoreData()
    // transactions, each flipping `suspend` independently on completion.
    return false;
  }
  hydrating = true;
  setStatus("loading");
  try {
    const r = await api<SnapResp>(`${BASE}/snapshot`, {}, T_SNAPSHOT);
    if (r.ok && r.data) {
      await restoreData(r.data);
      if (typeof r.mtimeMs === "number") {
        lastMtime = r.mtimeMs;
        writeSeenMtime(r.mtimeMs); // so the next load can skip this entirely
      }
    }
    setStatus("synced");
    return true;
  } catch {
    // Didn't manage to pull the shared file this round — local data is
    // untouched (restoreData never ran), so this is a transient annoyance,
    // not data loss. Surface it anyway rather than falsely claiming synced;
    // the next poll tick or a future edit will retry on its own.
    setStatus("error");
    return false;
  } finally {
    hydrating = false;
  }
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
 * Roll the shared file back to an older snapshot, then pull it in locally.
 * Safe by construction: restoreData() is upsert-only, so this can only ever
 * ADD rows the backup has that are currently missing — it can't delete
 * anything the live database already has, even if the backup is smaller.
 */
export async function restoreBackup(name: string): Promise<void> {
  if (!enabled) throw new Error("Vault sync is off — nothing to restore from.");
  await api(`${BASE}/backups/restore`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  await hydrate();
}

function scheduleSave(): void {
  if (!enabled || syncSuspended()) return;
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveNow();
  }, SAVE_DEBOUNCE_MS);
}

function registerHooks(): void {
  for (const t of syncTables()) {
    t.hook("creating", () => scheduleSave());
    t.hook("updating", () => scheduleSave());
    t.hook("deleting", () => scheduleSave());
  }
}

// Gating poll() on the suspension is not decoration — it closes a live
// data-loss path. restoreData() bulkPuts WHOLE records, so if a second browser
// saves mid-import, an unguarded poll would hydrate its pre-import snapshot and
// overwrite the tags/prices this run just wrote onto thousands of existing rows.
async function poll(): Promise<void> {
  if (!enabled || syncSuspended() || saving || dirty || hydrating) return; // don't clobber unsaved local edits
  try {
    const m = await api<MetaResp>(`${BASE}/meta`);
    // +1ms guard against float mtime jitter equal to our own last write.
    if (m.ok && m.exists && typeof m.mtimeMs === "number" && m.mtimeMs > lastMtime + 1) {
      await hydrate();
    }
  } catch {
    // transient — ignore, try again next tick.
  }
}

/**
 * Probe the vault; if present, hydrate (or seed) and start the save/poll loop.
 * Never throws — on any failure sync simply stays off and the app runs as
 * pure-IndexedDB. Safe to await before first render.
 *
 * Note: if the vault IS present but the initial hydrate/seed keeps failing
 * (server flaky, timeout, …), this retries indefinitely and does not resolve
 * until it succeeds — intentionally, since the hooks that push local writes
 * back to the shared file must not arm before we know IndexedDB genuinely
 * reflects it. Nothing currently awaits this call (see main.tsx), so an
 * unresolved promise here doesn't block anything; the app runs fine on local
 * IndexedDB in the meantime and the sidebar shows the retry via "error".
 */
export async function initVault(): Promise<void> {
  let meta: MetaResp;
  try {
    meta = await api<MetaResp>(`${BASE}/meta`, {}, T_META);
  } catch (e) {
    // 401 means there IS a vault, we are just not signed in — that must not
    // look like "this build has no vault", which renders nothing at all.
    if (e instanceof VaultHttpError && (e.status === 401 || e.status === 403)) {
      enabled = false;
      setStatus("signed-out");
      settleVault();
      return;
    }
    if (e instanceof VaultHttpError && e.status >= 500) {
      enabled = false;
      setStatus("unavailable");
      settleVault();
      return;
    }
    enabled = false;
    setStatus("off");
    settleVault();
    return;
  }
  if (meta.ok !== true) {
    // The server answered but says it is not usable — e.g. the file is gone and
    // the virgin sentinel is absent, meaning the DISK lost it. Seeding here
    // would publish an empty snapshot over everything.
    enabled = false;
    setStatus("unavailable");
    settleVault();
    return;
  }

  enabled = true;
  const hadExisting = meta.exists === true;

  // Skip the hydrate when this browser is already at the server's version.
  //
  // Guarded on hasLocalRows() as well as the mtime: a matching mtime with an
  // EMPTY database means a fresh browser (or cleared site data) that has never
  // actually pulled, and skipping there would leave the app blank while claiming
  // to be synced.
  if (hadExisting && typeof meta.mtimeMs === "number" && meta.mtimeMs === readSeenMtime() && (await hasLocalRows())) {
    lastMtime = meta.mtimeMs;
    registerHooks();
    setStatus("synced");
    settleVault();
    setInterval(() => void poll(), POLL_MS);
    registerHiddenFlush();
    return;
  }

  // Keep retrying the initial sync step until it actually succeeds, and only
  // THEN register the save hooks / start polling. Registering hooks first and
  // just hoping hydrate() worked is exactly the bug this durability pass
  // exists to kill: a transient failure on the very first hydrate would leave
  // IndexedDB empty while save-on-write was already armed, and the app's own
  // bootstrap (creating a default project when it sees none) would then fire
  // a save that overwrites the real on-disk file with near-empty data. Until
  // this resolves, local reads/writes still work fine (pure IndexedDB); they
  // just aren't mirrored to the folder yet, and the sidebar's "error" status
  // says so instead of falsely claiming synced.
  for (;;) {
    const ok = hadExisting ? await hydrate() : await saveNow(); // hydrate: folder is the shared source of truth; else: first run → seed from local (may be empty)
    if (ok) break;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  if (hadExisting && typeof meta.mtimeMs === "number") lastMtime = meta.mtimeMs;

  registerHooks();
  setStatus("synced");
  settleVault();
  setInterval(() => void poll(), POLL_MS);

  registerHiddenFlush();
}

/** Flush pending changes when the tab is hidden/closed. Both init paths need it. */
function registerHiddenFlush(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && dirty) void saveNow();
  });
}
