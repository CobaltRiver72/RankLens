// ---------------------------------------------------------------------------
// The Census gazetteer, fetched from /api/places and cached in memory for the
// session — a client's state set rarely changes mid-session, and the dataset
// itself only changes once a year when Census publishes a new vintage, so
// there is no need for the heavier Dexie/TTL cache a sync-time caller would
// want (see server/placesApi.mjs's own header).
//
// Most real clients have no address or service pages recorded yet (round-5
// testing: the common case, not the exception), so there is often no state
// to build a state+neighbors slice from. When that happens this fetches the
// WHOLE gazetteer (states=ALL — a few MB, not the per-state cost that makes
// a slice the right default) so an explicit "<city> <state>" in a query can
// still resolve before the client's own state is known.
// ---------------------------------------------------------------------------

import * as React from "react";
import { STATE_NEIGHBORS } from "@/lib/geo/usStates";
import type { GazetteerPlace } from "@/lib/local/matchPlace";

const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; map: Map<string, GazetteerPlace[]> }>();

async function fetchPlaces(query: string): Promise<Map<string, GazetteerPlace[]>> {
  const hit = cache.get(query);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.map;
  const res = await fetch(`/api/places?states=${encodeURIComponent(query)}`, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.code || `HTTP ${res.status}`);
  const map = new Map<string, GazetteerPlace[]>();
  for (const p of (body?.places as { name: string; name_norm: string; state: string; population?: number | null }[]) ?? []) {
    const entry = { name: p.name, state: p.state, population: p.population ?? undefined };
    const list = map.get(p.name_norm);
    if (list) list.push(entry);
    else map.set(p.name_norm, [entry]);
  }
  cache.set(query, { at: Date.now(), map });
  return map;
}

export interface GazetteerState {
  map: Map<string, GazetteerPlace[]>;
  /** Why the place list could not be read, or null. Without it few queries resolve to a place, which is not "no local demand". */
  error: string | null;
  retry: () => void;
}

export function useGazetteer(clientState: string | undefined): GazetteerState {
  const [map, setMap] = React.useState<Map<string, GazetteerPlace[]>>(new Map());
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    const query = clientState ? [...new Set([clientState, ...(STATE_NEIGHBORS[clientState] ?? [])])].sort().join(",") : "ALL";
    fetchPlaces(query)
      .then((m) => {
        if (cancelled) return;
        setError(null);
        setMap(m);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error && e.message ? e.message : "The place list could not be read.");
        setMap(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [clientState, attempt]);
  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  return { map, error, retry };
}
