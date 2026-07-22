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
const SAVE_DEBOUNCE_MS = 1500;
const POLL_MS = 4000;

/** Tables to mirror to the folder (everything except the UI-cursor table). */
function syncTables() {
  return db.tables.filter((t) => t.name !== "viewState");
}

// --- status (for a small UI indicator) --------------------------------------

export type SyncStatus = "off" | "synced" | "saving" | "loading";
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
let dirty = false;
let lastMtime = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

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
        await t.clear();
        const rows = data[t.name];
        if (Array.isArray(rows) && rows.length) await t.bulkPut(rows);
      }
    });
  } finally {
    suspend = false;
  }
}

// --- save / hydrate ---------------------------------------------------------

async function saveNow(): Promise<void> {
  if (!enabled) return;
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
  } catch {
    // leave dirty=true; a later change or the visibility handler retries.
  } finally {
    saving = false;
    setStatus("synced");
  }
}

async function hydrate(): Promise<void> {
  setStatus("loading");
  try {
    const r = await api<SnapResp>(`${BASE}/snapshot`);
    if (r.ok && r.data) {
      await restoreData(r.data);
      if (typeof r.mtimeMs === "number") lastMtime = r.mtimeMs;
    }
  } finally {
    setStatus("synced");
  }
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
  if (!enabled || suspend || saving || dirty) return; // don't clobber unsaved local edits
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
  if (meta.exists) {
    await hydrate(); // folder is the shared source of truth
    if (typeof meta.mtimeMs === "number") lastMtime = meta.mtimeMs;
  } else {
    await saveNow(); // first run in this vault → seed from local (may be empty)
  }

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
