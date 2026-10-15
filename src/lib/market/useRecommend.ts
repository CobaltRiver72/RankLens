// Recommended competitors per service, for any screen that lists them (docs/PROMPT-COMP-RECOMMEND.md): GET /api/market/recommend?client=. The server reads
// the stored checks, scans and answers (it spends nothing); the answer is kept here for a minute so the Competitors page and a keyword's panel share one read.

import * as React from "react";
import type { ServiceRecommendation } from "@/lib/market/recommend";

export interface RecommendResponse {
  asOf: string;
  client: { id: string; name: string };
  services: ServiceRecommendation[];
}

const TTL = 60_000;
const kept = new Map<string, { at: number; data: RecommendResponse }>();
const pending = new Map<string, Promise<RecommendResponse>>();

export async function loadRecommend(clientId: string, fresh = false): Promise<RecommendResponse> {
  const hit = kept.get(clientId);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit.data;
  const inflight = pending.get(clientId);
  if (inflight) return inflight;
  const p = (async () => {
    const res = await fetch(`/api/market/recommend?client=${encodeURIComponent(clientId)}`, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string } & Partial<RecommendResponse>) | null;
    if (!res.ok || !body || body.ok === false || !body.services) throw new Error(body?.message || `Recommended competitors: HTTP ${res.status}`);
    const data: RecommendResponse = { asOf: body.asOf ?? "", client: body.client ?? { id: clientId, name: "" }, services: body.services };
    kept.set(clientId, { at: Date.now(), data });
    return data;
  })().finally(() => pending.delete(clientId));
  pending.set(clientId, p);
  return p;
}

export interface RecommendState {
  data: RecommendResponse | null;
  loading: boolean;
  error: string | null;
}

/** The client's recommended competitors. `enabled: false` reads nothing (a closed sheet). A failed read leaves `data` null and says why. */
export function useRecommend(clientId: string | null | undefined, enabled = true): RecommendState {
  const [state, setState] = React.useState<{ clientId: string; data: RecommendResponse } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  React.useEffect(() => {
    if (!clientId || !enabled) return;
    let live = true;
    setLoading(true);
    setError(null);
    loadRecommend(clientId).then(
      (data) => {
        if (!live) return;
        setState({ clientId, data });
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
  return { data: state && state.clientId === clientId ? state.data : null, loading, error };
}
