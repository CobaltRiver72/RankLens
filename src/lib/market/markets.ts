// ---------------------------------------------------------------------------
// Markets: a market is ONE INTENT in ONE AREA ("PPF in Naples"), not a keyword (docs/MARKET-PLAN.md, rule 3).
//
//   - the variants collapse by the core service (`coreService`, with the client's own cities) plus the city: "ppf naples",
//     "paint protection film naples fl" and "naples ppf near me" are one market when the service reads the same;
//   - the area is the city in the query, else the city the keyword is checked in, else "near me";
//   - demand is the MAX of the variants' monthly searches, never the sum (they are the same people asking differently);
//   - without volumes, markets weigh the same, and the page says so.
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { coreService, parseLocation } from "../engine/enrich.ts";
import { rosterKey } from "../rank/types.ts";
import { areaLabel, volumeFor, worthPerMonth } from "../volumes/volumes.ts";
import type { Demand, MarketTier } from "./types.ts";

export interface MarketKeyword {
  query: string;
  status?: "active" | "retired";
  tier?: "money" | "supporting";
  pageUrl?: string;
  /** Where the keyword is checked ("Naples, FL", "lat,long"...). */
  location?: string;
}

export interface StoredVolumeIn {
  keyword: string;
  place?: string;
  locationName: string;
  volume: number | null;
  cpc: number | null;
}

export interface Intent {
  id: string;
  service: string;
  area: string;
  tier: MarketTier;
  keywords: string[];
  targetPage: string | null;
  demand: Demand | null;
}

const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** "Naples, FL" → "Naples"; a coordinate or nothing → null. */
const cityOfLocation = (location: string | undefined): string | null => {
  const first = String(location ?? "").split(",")[0].trim();
  return first && !/^-?\d/.test(first) ? title(first.toLowerCase()) : null;
};

/** The service and the area of one query. `cities` are the client's own cities (project.cities). */
export function intentOf(k: Pick<MarketKeyword, "query" | "location">, cities: string[] = []): { service: string; area: string } {
  // The city the keyword is checked in is a city of the query too ("ceramic coating naples" with no state and a project that never listed Naples).
  const checkedIn = cityOfLocation(k.location);
  const known = checkedIn && !cities.some((c) => c.trim().toLowerCase() === checkedIn.toLowerCase()) ? [...cities, checkedIn.toLowerCase()] : cities;
  const loc = parseLocation(k.query, known);
  const fromQuery = loc?.city ? title(loc.city) : null;
  return { service: coreService(k.query, known), area: fromQuery ?? checkedIn ?? "near me" };
}

const TIER_ORDER: Record<MarketTier, number> = { money: 0, supporting: 1, unsorted: 2 };

/** The tracked keywords collapsed into markets, money markets first, then the biggest demand. */
export function groupMarkets(keywords: readonly MarketKeyword[], opts: { cities?: string[]; volumes?: readonly StoredVolumeIn[] } = {}): Intent[] {
  const by = new Map<string, { service: string; area: string; ks: MarketKeyword[] }>();
  for (const k of keywords) {
    if (!k || k.status === "retired" || !k.query) continue;
    const { service, area } = intentOf(k, opts.cities);
    const id = `${service}|${area.toLowerCase()}`;
    const e = by.get(id) ?? { service, area, ks: [] };
    e.ks.push(k);
    by.set(id, e);
  }
  const out: Intent[] = [...by.entries()].map(([id, e]) => {
    const tier: MarketTier = e.ks.some((k) => k.tier === "money") ? "money" : e.ks.some((k) => k.tier === "supporting") ? "supporting" : "unsorted";
    // The page meant to win it: a money keyword's first, else any.
    const page = e.ks.find((k) => k.tier === "money" && k.pageUrl)?.pageUrl ?? e.ks.find((k) => k.pageUrl)?.pageUrl ?? null;
    return { id, service: e.service, area: e.area, tier, keywords: e.ks.map((k) => k.query).sort(), targetPage: page, demand: demandOf(e.ks, opts.volumes ?? []) };
  });
  return out.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (b.demand?.searches ?? 0) - (a.demand?.searches ?? 0) || a.id.localeCompare(b.id));
}

/** The MAX monthly searches over the variants that have a number; its worth is the max too (never a sum). Null when no variant has one. */
export function demandOf(ks: readonly MarketKeyword[], volumes: readonly StoredVolumeIn[]): Demand | null {
  let best: { searches: number; area: string } | null = null;
  let worth: number | null = null;
  for (const k of ks) {
    const v = volumeFor(volumes, { query: k.query, location: k.location }, rosterKey);
    if (!v || v.volume == null) continue;
    if (!best || v.volume > best.searches) best = { searches: v.volume, area: areaLabel(v.locationName) };
    const w = worthPerMonth(v.volume, v.cpc);
    if (w != null && (worth == null || w > worth)) worth = w;
  }
  return best ? { searches: best.searches, worthUsd: worth, source: best.area } : null;
}

/** Which market a keyword belongs to. */
export function marketIdOf(query: string, cities: string[] = [], location?: string): string {
  const { service, area } = intentOf({ query, location }, cities);
  return `${service}|${area.toLowerCase()}`;
}
