// ---------------------------------------------------------------------------
// How deep a SERP check looks, what that costs, and how much of it is kept.
//
// A check used to ask DataForSEO for one page (10 results), so a client that
// ranks #17–45 in Search Console only ever read "Not in top 10". It now asks
// for up to 100. DataForSEO bills per 10 results ("multiply for each 10 search
// engine results"), so depth 100 costs ten times depth 10: $0.006 a keyword on
// the standard queue instead of $0.0006, $0.02 instead of $0.002 live.
//
// Keeping all 100 results in full would also make every stored check about ten
// times bigger, and SERP checks live in the vault, which every browser syncs
// whole. So page one is kept as it came (it is what the SERP view shows), and
// deeper organic results are kept as rank + domain + URL (no title or snippet). Every organic result stays, so "Not in top 100"
// and "#23" both still read straight from the stored items.
//
// Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

import type { SerpResultItem } from "./types.ts";
import { ORGANIC_PER_10, MAPS_PER_100, organicCost, mapsCost } from "../dataforseo/prices.ts";

/** The depths offered: one page, three, five, ten. */
export const SERP_DEPTHS = [10, 30, 50, 100] as const;
export const DEFAULT_SERP_DEPTH = 100;
/** A check with no depth recorded (made before 2026-09-25) asked for one page. */
export const LEGACY_SERP_DEPTH = 10;

/** DataForSEO Google Organic, per 10 results: the standard queue and live mode. */
export const SERP_COST_PER_PAGE = { standard: ORGANIC_PER_10.standard, live: ORGANIC_PER_10.live } as const;

/** 10–100, rounded up to whole pages of 10 (DataForSEO bills a part page as a whole one). */
export function normalizeSerpDepth(n: unknown): number {
  const v = typeof n === "number" && Number.isFinite(n) ? n : DEFAULT_SERP_DEPTH;
  return Math.min(100, Math.max(10, Math.ceil(v / 10) * 10));
}

/** Dollars for one keyword checked at this depth. */
export function serpCheckCost(depth: number, mode: "standard" | "live" = "standard"): number {
  return organicCost(normalizeSerpDepth(depth), mode === "live" ? "live" : "standard");
}

/**
 * DataForSEO Google Maps SERP, per SERP of up to 100 results (dataforseo.com, checked 2026-10-06): $0.0006 on the
 * standard queue, $0.0012 priority, $0.002 live. A map check is billed per SERP of up to 100 results, so depth 100 costs the
 * same as depth 20 and finds more competitors (the default since 2026-10-06).
 */
export const MAPS_COST_PER_SERP = MAPS_PER_100;
export const DEFAULT_MAPS_DEPTH = 100;
export function mapsCheckCost(depth: number = DEFAULT_MAPS_DEPTH, mode: "standard" | "live" = "standard"): number {
  return mapsCost(depth, mode === "live" ? "live" : "standard");
}

const host = (raw: string | undefined) =>
  (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");

/**
 * Page one as it came; below it, organic results as rank + domain + URL, and a
 * local pack wherever it appears. (`clientDomain` is kept for callers; every
 * deeper URL is kept now, the client's included.) Other
 * modules from deeper pages (more "People also ask", videos, related searches)
 * are dropped: nothing reads them, and they are most of the extra size.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function compactSerpItems(items: SerpResultItem[], _clientDomain?: string): SerpResultItem[] {
  const out: SerpResultItem[] = [];
  let pastPageOne = false;
  for (const it of items) {
    if (it.type === "organic" && (it.rankGroup ?? 0) > 10) pastPageOne = true;
    if (!pastPageOne || it.type === "local_pack") {
      out.push(it);
      continue;
    }
    if (it.type !== "organic") continue;
    const d = it.domain || host(it.url);
    const row: SerpResultItem = { type: "organic", rankGroup: it.rankGroup };
    if (d) row.domain = d;
    // The full address too, so every ranking page can be read and opened (2026-10-05): a URL is small next
    // to the title and description left out, and scheduled history lives in the server's market store.
    if (it.url) row.url = it.url;
    out.push(row);
  }
  return out;
}
