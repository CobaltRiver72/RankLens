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
// deeper organic results are kept as rank + domain only (plus the URL when it
// is the client's own page). Every organic result stays, so "Not in top 100"
// and "#23" both still read straight from the stored items.
//
// Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

import type { SerpResultItem } from "./types.ts";

/** The depths offered: one page, three, five, ten. */
export const SERP_DEPTHS = [10, 30, 50, 100] as const;
export const DEFAULT_SERP_DEPTH = 100;
/** A check with no depth recorded (made before 2026-09-25) asked for one page. */
export const LEGACY_SERP_DEPTH = 10;

/** DataForSEO Google Organic, per 10 results: the standard queue and live mode. */
export const SERP_COST_PER_PAGE = { standard: 0.0006, live: 0.002 } as const;

/** 10–100, rounded up to whole pages of 10 (DataForSEO bills a part page as a whole one). */
export function normalizeSerpDepth(n: unknown): number {
  const v = typeof n === "number" && Number.isFinite(n) ? n : DEFAULT_SERP_DEPTH;
  return Math.min(100, Math.max(10, Math.ceil(v / 10) * 10));
}

/** Dollars for one keyword checked at this depth. */
export function serpCheckCost(depth: number, mode: "standard" | "live" = "standard"): number {
  // Rounded to a hundredth of a cent: 10 × 0.0006 is 0.005999… in floating point.
  return +((normalizeSerpDepth(depth) / 10) * SERP_COST_PER_PAGE[mode === "live" ? "live" : "standard"]).toFixed(6);
}

const host = (raw: string | undefined) =>
  (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");

/**
 * Page one as it came; below it, organic results as rank + domain (the URL too
 * when it is `clientDomain`'s), and a local pack wherever it appears. Other
 * modules from deeper pages (more "People also ask", videos, related searches)
 * are dropped: nothing reads them, and they are most of the extra size.
 */
export function compactSerpItems(items: SerpResultItem[], clientDomain?: string): SerpResultItem[] {
  const client = host(clientDomain);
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
    if (client && it.url && host(d) === client) row.url = it.url;
    out.push(row);
  }
  return out;
}
