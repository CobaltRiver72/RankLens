// ---------------------------------------------------------------------------
// SERP Explorer: the stored checks grouped by search (keyword + place + device), one line each, and the month's spend.
// Pure: derived from the stored rows when the page draws, never stored itself (serpCheck keeps its shape).
// ---------------------------------------------------------------------------

import { checkCost } from "@/lib/serp/balance";
import type { SerpCheck } from "@/lib/serp/types";
import type { DomainMatch } from "@/lib/serp/serpCheck";

/** A stored check with the client's match pre-computed (the same shape the history table uses). */
export type GroupableCheck = SerpCheck & { domainMatch: DomainMatch };

/** One search: every check of the same keyword, place and device, newest first. */
export interface SerpGroup {
  key: string;
  keyword: string;
  locationName: string;
  device: SerpCheck["device"];
  checks: GroupableCheck[];
  newest: GroupableCheck;
  /** The newest check that worked (a failed one has no answer about ranking). */
  latestGood: GroupableCheck | null;
  /** Where the client is in Google's results in the newest good check (null: looked for, not found). */
  position: number | null;
  /** Where the client is in the map pack in the newest good check (null: not in it, or none was shown). */
  mapPosition: number | null;
  /** Whether Google showed a map pack at all in the newest good check. */
  packShown: boolean;
  /** Places gained (+) or lost (−) against the good check before; null when either has no position. */
  moved: number | null;
  /** Positions oldest to newest (checks with a position only), for the trend line. */
  trend: number[];
  /** When each of those checks ran (ms), for the trend line's tooltip. */
  trendAt: number[];
  count: number;
  failed: number;
  usd: number;
  /** True when some of the total is the list price, not what DataForSEO charged. */
  estimated: boolean;
}

export const groupKey = (c: Pick<SerpCheck, "keyword" | "locationName" | "device">): string =>
  `${c.keyword.trim().toLowerCase()}|${c.locationName.trim().toLowerCase()}|${c.device}`;

/** The search without its device: keyword and place. A computer check and a phone check of one search share it. */
export const placeKey = (c: Pick<SerpCheck, "keyword" | "locationName">): string => `${c.keyword.trim().toLowerCase()}|${c.locationName.trim().toLowerCase()}`;

/**
 * The same search on the OTHER device: every check of the keyword and place that is not on the shown check's device, newest first. The
 * detail sheet shows the computer and the phone side by side from these (2026-11-03: a check ran on one device and nobody knew).
 */
export function otherDeviceChecks<T extends Pick<SerpCheck, "keyword" | "locationName" | "device" | "checkedAt">>(rows: readonly T[], shown: Pick<SerpCheck, "keyword" | "locationName" | "device">): T[] {
  const want = placeKey(shown);
  return rows.filter((r) => placeKey(r) === want && r.device !== shown.device).sort((a, b) => b.checkedAt - a.checkedAt);
}

/**
 * The newest check of a search that is newer than the one a sheet shows, or null. The sheet opens ONE check (the newest at the click); a check run from
 * the sheet lands in `history` afterwards, and the sheet used to go on showing the old one (2026-11-03: the 28 Oct check under a new "Check again").
 */
export function newerCheckOf<T extends { checkedAt: number }>(history: readonly T[], shown: { checkedAt: number }): T | null {
  let best: T | null = null;
  for (const c of history) if (c.checkedAt > shown.checkedAt && (!best || c.checkedAt > best.checkedAt)) best = c;
  return best;
}

const positionOf = (c: GroupableCheck): number | null => (c.domainMatch.featuredSnippet ? 0 : c.domainMatch.organicPosition ?? null);

export function groupChecks(rows: readonly GroupableCheck[]): SerpGroup[] {
  const by = new Map<string, GroupableCheck[]>();
  for (const r of rows) {
    const k = groupKey(r);
    const list = by.get(k);
    if (list) list.push(r);
    else by.set(k, [r]);
  }
  const out: SerpGroup[] = [];
  for (const [key, list] of by) {
    const checks = [...list].sort((a, b) => b.checkedAt - a.checkedAt);
    const good = checks.filter((c) => !c.error);
    const latestGood = good[0] ?? null;
    const before = good[1] ?? null;
    const now = latestGood ? positionOf(latestGood) : null;
    const was = before ? positionOf(before) : null;
    let usd = 0;
    let estimated = false;
    for (const c of checks) {
      const cost = checkCost(c);
      usd += cost.usd;
      if (!cost.exact) estimated = true;
    }
    out.push({
      key,
      keyword: checks[0].keyword,
      locationName: checks[0].locationName,
      device: checks[0].device,
      checks,
      newest: checks[0],
      latestGood,
      position: now,
      mapPosition: latestGood?.domainMatch.localPackPosition ?? null,
      packShown: !!latestGood?.itemTypes.includes("local_pack"),
      moved: now != null && was != null ? was - now : null,
      trend: good.map(positionOf).filter((p): p is number => p != null).reverse().slice(-14),
      trendAt: good.filter((c) => positionOf(c) != null).map((c) => c.checkedAt).reverse().slice(-14),
      count: checks.length,
      failed: checks.length - good.length,
      usd,
      estimated,
    });
  }
  return out.sort((a, b) => b.newest.checkedAt - a.newest.checkedAt);
}

/** What the stored checks of the calendar month holding `now` cost: DataForSEO's own price, the list price for older checks (marked). */
export function monthSpend(rows: readonly Pick<SerpCheck, "checkedAt" | "costUsd" | "depth" | "error">[], now = Date.now()): { usd: number; checks: number; estimated: boolean } {
  const d = new Date(now);
  const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  let usd = 0;
  let checks = 0;
  let estimated = false;
  for (const r of rows) {
    if (r.checkedAt < start) continue;
    const c = checkCost(r);
    usd += c.usd;
    checks++;
    if (!c.exact) estimated = true;
  }
  return { usd, checks, estimated };
}
