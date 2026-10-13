// Where the Market page gets its numbers. ONE function, so the switch from the fixture to the server is one line (SOURCE below).
//
// "fixture": test/fixtures/market-overview.json, SFSC's state on 13 Oct, loaded on demand (its own chunk, never in the main bundle).
// "route":   GET /api/market/overview?client= (MK-DATA, docs/MARKET-PLAN.md "How it's built"). Same shape either way: src/lib/market/types.ts.

import * as React from "react";
import type { MarketOverview } from "@/lib/market/types";

const SOURCE: "fixture" | "route" = "fixture";

const fixtureFiles = import.meta.glob<string>("../../../test/fixtures/market-overview.json", { query: "?raw", import: "default" });

async function load(clientId: string): Promise<MarketOverview> {
  if (SOURCE === "fixture") {
    const read = Object.values(fixtureFiles)[0];
    if (!read) throw new Error("The sample Market data is missing (test/fixtures/market-overview.json).");
    return JSON.parse(await read()) as MarketOverview;
  }
  const res = await fetch(`/api/market/overview?client=${encodeURIComponent(clientId)}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; overview?: MarketOverview } & Partial<MarketOverview>) | null;
  if (!res.ok || !body || body.ok === false) throw new Error(body?.message || `Market overview: HTTP ${res.status}`);
  // The route may answer the overview itself or wrap it as { ok, overview }.
  return (body.overview ?? body) as MarketOverview;
}

export interface MarketOverviewState {
  data: MarketOverview | null;
  error: string | null;
  loading: boolean;
  /** "fixture" = sample data, shown as such on the page. */
  source: "fixture" | "route";
  reload: () => void;
}

export function useMarketOverview(clientId: string | null): MarketOverviewState {
  const [data, setData] = React.useState<MarketOverview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    if (!clientId) return;
    let live = true;
    setLoading(true);
    setError(null);
    load(clientId).then(
      (d) => {
        if (!live) return;
        setData(d);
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
  }, [clientId, tick]);

  const reload = React.useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading, source: SOURCE, reload };
}
