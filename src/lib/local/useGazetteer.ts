// ---------------------------------------------------------------------------
// The Census gazetteer slice a client needs (its own state + neighbors),
// fetched from the new /api/places endpoint and cached in memory for the
// session — a client's state set rarely changes mid-session, and the
// dataset itself only changes once a year when Census publishes a new
// vintage, so there is no need for the heavier Dexie/TTL cache a sync-time
// caller would want (see server/placesApi.mjs's own header).
// ---------------------------------------------------------------------------

import * as React from "react";
import { STATE_NEIGHBORS } from "@/lib/geo/usStates";
import type { GazetteerPlace } from "@/lib/local/matchPlace";

const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; map: Map<string, GazetteerPlace[]> }>();

async function fetchPlaces(states: string[]): Promise<Map<string, GazetteerPlace[]>> {
  const key = [...new Set(states)].sort().join(",");
  if (!key) return new Map();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.map;
  const res = await fetch(`/api/places?states=${encodeURIComponent(key)}`, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.code || `HTTP ${res.status}`);
  const map = new Map<string, GazetteerPlace[]>();
  for (const p of (body?.places as { name: string; name_norm: string; state: string }[]) ?? []) {
    const entry = { name: p.name, state: p.state };
    const list = map.get(p.name_norm);
    if (list) list.push(entry);
    else map.set(p.name_norm, [entry]);
  }
  cache.set(key, { at: Date.now(), map });
  return map;
}

export function useGazetteer(clientState: string | undefined): Map<string, GazetteerPlace[]> {
  const [map, setMap] = React.useState<Map<string, GazetteerPlace[]>>(new Map());
  React.useEffect(() => {
    if (!clientState) {
      setMap(new Map());
      return;
    }
    let cancelled = false;
    const states = [clientState, ...(STATE_NEIGHBORS[clientState] ?? [])];
    fetchPlaces(states)
      .then((m) => {
        if (!cancelled) setMap(m);
      })
      .catch(() => {
        if (!cancelled) setMap(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [clientState]);
  return map;
}
