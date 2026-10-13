// Where the Market page gets its numbers: GET /api/market/overview?client= (docs/MARKET-PLAN.md), always. The sample file
// (test/fixtures/market-overview.json) is a developer's aid: it is read ONLY in a dev build AND with ?sample=1 in the address. A
// production build never has it, and a route that fails shows its error and a retry, never the sample.

import * as React from "react";
import type { MarketOverview } from "@/lib/market/types";

// In a production build `import.meta.env.DEV` is false, so this is an empty object and the fixture is not bundled.
const fixtureFiles: Record<string, () => Promise<string>> = import.meta.env.DEV
  ? import.meta.glob<string>("../../../test/fixtures/market-overview.json", { query: "?raw", import: "default" })
  : {};

const wantsSample = (): boolean => import.meta.env.DEV && new URLSearchParams(window.location.search).get("sample") === "1";

async function load(clientId: string, sample: boolean): Promise<MarketOverview> {
  if (sample) {
    const read = Object.values(fixtureFiles)[0];
    if (!read) throw new Error("The sample Market data is missing (test/fixtures/market-overview.json).");
    return JSON.parse(await read()) as MarketOverview;
  }
  const res = await fetch(`/api/market/overview?client=${encodeURIComponent(clientId)}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; overview?: MarketOverview } & Partial<MarketOverview>) | null;
  if (!res.ok || !body || body.ok === false) throw new Error(body?.message || `Market overview: HTTP ${res.status}`);
  // The route spreads the overview into the body ({ ok: true, ...overview }); a wrapped { overview } is read too.
  return (body.overview ?? body) as MarketOverview;
}

export interface MarketOverviewState {
  data: MarketOverview | null;
  error: string | null;
  loading: boolean;
  /** True only for the developer's sample (dev build, ?sample=1): the page says so and writes nothing. */
  sample: boolean;
  reload: () => void;
}

export function useMarketOverview(clientId: string | null): MarketOverviewState {
  // Kept with the client it was read for, so switching client never shows the previous client's markets while the new ones load.
  const [read, setData] = React.useState<{ clientId: string; overview: MarketOverview } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [tick, setTick] = React.useState(0);
  const sample = React.useMemo(wantsSample, []);

  React.useEffect(() => {
    if (!clientId) return;
    let live = true;
    setLoading(true);
    setError(null);
    load(clientId, sample).then(
      (d) => {
        if (!live) return;
        setData({ clientId, overview: d });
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
  }, [clientId, tick, sample]);

  const reload = React.useCallback(() => setTick((n) => n + 1), []);
  const data = read && read.clientId === clientId ? read.overview : null;
  return { data, error, loading, sample, reload };
}
