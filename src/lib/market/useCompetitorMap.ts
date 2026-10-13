// Competitors by service, for any screen that lists competitors (docs/MARKET-PLAN-2.md §1): GET /api/market/competitor-map?client=. The server
// answers from the kept Market overview, so it is quick; the answer is kept here for a minute so a list, its sheet and the next row share one read.

import * as React from "react";
import type { CompetitorMap } from "@/lib/market/types";

const TTL = 60_000;
const kept = new Map<string, { at: number; map: CompetitorMap }>();
const pending = new Map<string, Promise<CompetitorMap>>();

export async function loadCompetitorMap(clientId: string, fresh = false): Promise<CompetitorMap> {
  const hit = kept.get(clientId);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit.map;
  const inflight = pending.get(clientId);
  if (inflight) return inflight;
  const p = (async () => {
    const res = await fetch(`/api/market/competitor-map?client=${encodeURIComponent(clientId)}`, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; competitorMap?: CompetitorMap } | null;
    if (!res.ok || !body || body.ok === false || !body.competitorMap) throw new Error(body?.message || `Competitor map: HTTP ${res.status}`);
    kept.set(clientId, { at: Date.now(), map: body.competitorMap });
    return body.competitorMap;
  })().finally(() => pending.delete(clientId));
  pending.set(clientId, p);
  return p;
}

export interface CompetitorMapState {
  map: CompetitorMap | null;
  loading: boolean;
  error: string | null;
}

/** The client's competitors by service. `enabled: false` reads nothing (a closed sheet). A failed read leaves `map` null: the list shows what it already did. */
export function useCompetitorMap(clientId: string | null | undefined, enabled = true): CompetitorMapState {
  const [state, setState] = React.useState<{ clientId: string; map: CompetitorMap } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  React.useEffect(() => {
    if (!clientId || !enabled) return;
    let live = true;
    setLoading(true);
    setError(null);
    loadCompetitorMap(clientId).then(
      (map) => {
        if (!live) return;
        setState({ clientId, map });
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [clientId, enabled]);
  return { map: state && state.clientId === clientId ? state.map : null, loading, error };
}
