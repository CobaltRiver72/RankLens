// The DataForSEO account balance (GET /api/dataforseo/balance: the server reads DataForSEO's free user_data call and keeps it a
// minute). Shown on the SERP pages, and read again after a check so the owner sees the balance before and after.

import * as React from "react";
import { serpCheckQueryCost } from "@/lib/serp/serpCheck";
import { LEGACY_SERP_DEPTH } from "@/lib/serp/depth";
import type { SerpCheck } from "@/lib/serp/types";

export interface DfsBalance {
  ok: boolean;
  balanceUsd: number | null;
  at: string;
  message?: string;
}

export async function fetchDfsBalance(fresh = false): Promise<DfsBalance> {
  const r = await fetch(`/api/dataforseo/balance${fresh ? "?fresh=1" : ""}`, { credentials: "same-origin" });
  if (!r.ok) throw new Error(`balance: HTTP ${r.status}`);
  return (await r.json()) as DfsBalance;
}

/** The balance, read once on mount; `refresh()` asks DataForSEO again (after a check). Null while unknown (a local dev server has no route). */
export function useDfsBalance(): { balance: DfsBalance | null; refresh: () => Promise<DfsBalance | null> } {
  const [balance, setBalance] = React.useState<DfsBalance | null>(null);
  const refresh = React.useCallback(async () => {
    try {
      const b = await fetchDfsBalance(true);
      setBalance(b);
      return b;
    } catch {
      return null;
    }
  }, []);
  React.useEffect(() => {
    let live = true;
    fetchDfsBalance().then(
      (b) => live && setBalance(b),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return { balance, refresh };
}

/** What a check cost: DataForSEO's own price when it said one, else the list price for its depth, marked as an estimate. */
export function checkCost(c: Pick<SerpCheck, "costUsd" | "depth" | "error">): { usd: number; exact: boolean } {
  if (c.costUsd != null) return { usd: c.costUsd, exact: true };
  return { usd: serpCheckQueryCost(c.depth ?? LEGACY_SERP_DEPTH), exact: false };
}

export const fmtUsd = (n: number | null | undefined) => (n == null ? "—" : n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
