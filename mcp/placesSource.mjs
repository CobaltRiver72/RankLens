// ---------------------------------------------------------------------------
// The Census gazetteer, for the MCP — over HTTP, like gscSource.mjs, not a
// direct import of server/placesStore.mjs. The MCP's authedFetch talks to the
// hosted deploy; the gazetteer's SQLite file lives on THAT server's disk, not
// necessarily on the machine running this MCP process (see the header on
// gscSource.mjs: the same reasoning applies here).
// ---------------------------------------------------------------------------

import { authedFetch } from "./vaultSource.mjs";

const TTL_MS = 60 * 60 * 1000; // a static, once-a-year-published dataset — cache generously
const cache = new Map(); // states-key (or "ALL") -> { at, places }

async function placesFor(query) {
  const hit = cache.get(query);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.places;
  const res = await authedFetch(`/api/places?states=${encodeURIComponent(query)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`RankLens places store: ${body?.message || body?.code || `HTTP ${res.status}`}`);
  const places = body.places || [];
  cache.set(query, { at: Date.now(), places });
  return places;
}

function toMap(places) {
  const map = new Map();
  for (const p of places) {
    const entry = { name: p.name, state: p.state, population: p.population ?? undefined };
    const list = map.get(p.name_norm);
    if (list) list.push(entry);
    else map.set(p.name_norm, [entry]);
  }
  return map;
}

/**
 * Map<name_norm, {name, state}[]> for matchPlace().
 *
 * Most real clients have no address or service pages recorded yet (round-5
 * testing: the common case across 38 real clients, not the exception), so
 * there is often no state to build a state+neighbors slice from at all. In
 * that case this fetches the WHOLE gazetteer — a few MB, not the >1MB-per-
 * state cost that would make the per-state slice the right default — so an
 * explicit "<city> <state>" in a query can still resolve even before the
 * client's own state is known.
 */
export async function gazetteerFor(clientState) {
  if (!clientState) return toMap(await placesFor("ALL"));
  const { STATE_NEIGHBORS } = await import("../src/lib/geo/usStates.ts");
  const key = [...new Set([clientState.toUpperCase(), ...(STATE_NEIGHBORS[clientState.toUpperCase()] ?? [])])].sort().join(",");
  return toMap(await placesFor(key));
}
