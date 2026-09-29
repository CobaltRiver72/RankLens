// ---------------------------------------------------------------------------
// "Track all": keep every client's Search Console property synced, instead of
// one at a time as someone opens it.
//
// Syncing stays opt-in per property underneath (the store's `tracked` table);
// this is a standing switch on top of it. While it is on, every property a
// registered client points at is tracked — including a client added later —
// except the ones someone turned off by hand, which are remembered as opted
// out and left alone. Turning the switch off only stops ADDING properties:
// what is tracked stays tracked, and nothing is deleted.
//
// Its state is a small JSON file beside the store, not a table in it: it is a
// setting, not history, and writing it never touches the store's disk path.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/**
 * @param {{ file: string, store: { trackedSites(): string[], setTracked(url: string, on: boolean): void }, getClients: () => Promise<Array<{ name: string, gscProperty?: string | null }>> }} o
 */
export function createTrackAll({ file, store, getClients }) {
  let state = load();

  function load() {
    try {
      const s = JSON.parse(fs.readFileSync(file, "utf8"));
      return { on: !!s.on, since: s.since ?? null, optedOut: Array.isArray(s.optedOut) ? s.optedOut : [] };
    } catch {
      return { on: false, since: null, optedOut: [] };
    }
  }
  async function save() {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(state));
    await fsp.rename(tmp, file);
  }

  /** Track every registered property not tracked and not opted out. @returns the properties newly tracked */
  async function apply() {
    if (!state.on) return [];
    const tracked = new Set(store.trackedSites());
    const out = new Set(state.optedOut);
    const added = [];
    for (const c of await getClients()) {
      const url = c.gscProperty;
      if (!url || tracked.has(url) || out.has(url)) continue;
      store.setTracked(url, true);
      tracked.add(url);
      added.push(url);
    }
    return added;
  }

  return {
    status: () => ({ ...state, optedOut: [...state.optedOut] }),
    apply,

    /** Switch on; a fresh start clears earlier opt-outs, since "all" was asked for. */
    async enable() {
      state = { on: true, since: state.on ? state.since : new Date().toISOString(), optedOut: [] };
      await save();
      return apply();
    },

    async disable() {
      state = { ...state, on: false };
      await save();
    },

    /** A property switched by hand: off is remembered, so "all" does not switch it back on. */
    async noteManual(url, on) {
      const set = new Set(state.optedOut);
      if (on) set.delete(url);
      else set.add(url);
      state = { ...state, optedOut: [...set] };
      await save();
    },
  };
}
