// ---------------------------------------------------------------------------
// The Census gazetteer, for the MCP — over HTTP, like gscSource.mjs, not a
// direct import of server/placesStore.mjs. The MCP's authedFetch talks to the
// hosted deploy; the gazetteer's SQLite file lives on THAT server's disk, not
// necessarily on the machine running this MCP process (see the header on
// gscSource.mjs: the same reasoning applies here).
// ---------------------------------------------------------------------------

import { authedFetch } from "./vaultSource.mjs";

const TTL_MS = 60 * 60 * 1000; // a static, once-a-year-published dataset — cache generously
const cache = new Map(); // states-key -> { at, places }

async function placesForStates(states) {
  const key = [...new Set((states || []).filter(Boolean).map((s) => s.toUpperCase()))].sort().join(",");
  if (!key) return [];
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.places;
  const res = await authedFetch(`/api/places?states=${encodeURIComponent(key)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`RankLens places store: ${body?.message || body?.code || `HTTP ${res.status}`}`);
  const places = body.places || [];
  cache.set(key, { at: Date.now(), places });
  return places;
}

/** Map<name_norm, {name, state}[]> for matchPlace() — the client's own state plus its neighbors. */
export async function gazetteerFor(clientState) {
  if (!clientState) return new Map();
  const { STATE_NEIGHBORS } = await import("../src/lib/geo/usStates.ts");
  const places = await placesForStates([clientState, ...(STATE_NEIGHBORS[clientState.toUpperCase()] ?? [])]);
  const map = new Map();
  for (const p of places) {
    const entry = { name: p.name, state: p.state };
    const list = map.get(p.name_norm);
    if (list) list.push(entry);
    else map.set(p.name_norm, [entry]);
  }
  return map;
}
