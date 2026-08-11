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

/** Tables to mirror to the folder (everything except the UI-cursor table). */
function syncTables() {
  return db.tables.filter((t) => t.name !== "viewState");
}

// --- status (for a small UI indicator) --------------------------------------

export type SyncStatus = "off" | "synced" | "saving" | "loading" | "error";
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
let suspend = false; // true while hydrating, so restore writes don't trigger a save
let saving = false;
let hydrating = false;
let dirty = false;
let lastMtime = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let consecutiveFailures = 0;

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

/** fetch + strict JSON guard (a missing middleware returns index.html, not JSON). */
async function api<T>(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) throw new Error("vault: non-JSON response");
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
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
  suspend = true;
  try {
    await db.transaction("rw", tables, async () => {
      for (const t of tables) {
        const rows = data[t.name];
        // Deliberately NEVER t.clear() here. This used to clear() before
        // bulkPut()-ing the incoming snapshot — a straight replace. That
        // meant any browser/dev-server instance that ever hydrated or saved
        // with a smaller (or empty) local copy — a fresh tab, a brand-new
        // worktree's vault file, anything — could push that smaller state
        // to the shared file, and every OTHER browser polling it would then
        // silently wipe its own larger, real dataset down to match on its
        // very next poll (this is exactly what happened to a real vendor
        // list once). bulkPut()-only is a pure upsert-by-primary-key: rows
        // present in the incoming snapshot are added/updated, rows already
        // here but absent from the snapshot are left alone. A smaller or
        // stale snapshot can now only ever ADD data, never erase it.
        // Trade-off: a genuine delete in one browser no longer propagates
        // to others via this sync path — acceptable; silent, unrecoverable
        // data loss is far worse than a stale row surviving in a browser
        // that hasn't independently deleted it too.
        if (Array.isArray(rows) && rows.length) await t.bulkPut(rows);
      }
    });
  } finally {
    suspend = false;
  }
}

// --- save / hydrate ---------------------------------------------------------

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
    const data = await dumpData();
    const r = await api<SnapResp>(`${BASE}/snapshot`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    });
    if (typeof r.mtimeMs === "number") lastMtime = r.mtimeMs;
    dirty = false;
    consecutiveFailures = 0;
    setStatus("synced");
    return true;
  } catch {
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
    const r = await api<SnapResp>(`${BASE}/snapshot`);
    if (r.ok && r.data) {
      await restoreData(r.data);
      if (typeof r.mtimeMs === "number") lastMtime = r.mtimeMs;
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
  if (!enabled || suspend) return;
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

async function poll(): Promise<void> {
  if (!enabled || suspend || saving || dirty || hydrating) return; // don't clobber unsaved local edits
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
    meta = await api<MetaResp>(`${BASE}/meta`, {}, 2500);
  } catch {
    enabled = false;
    setStatus("off");
    return;
  }
  if (meta.ok !== true) {
    enabled = false;
    setStatus("off");
    return;
  }

  enabled = true;
  const hadExisting = meta.exists === true;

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
  setInterval(() => void poll(), POLL_MS);

  // Safety net: flush pending changes when the tab is hidden/closed.
  if (typeof window !== "undefined") {
    window.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && dirty) void saveNow();
    });
  }
}
