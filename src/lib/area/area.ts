// ---------------------------------------------------------------------------
// Every shop in the area (docs/LOCAL-AND-AI-PLAN.md, phase L3, PAID, per client switch "All shops nearby", OFF).
//
// DataForSEO's Business Listings API is a database of Google businesses. Once a month it is searched for the categories a
// client's competitors are in (car detailing, window tinting, paint protection film, auto restyling), within 25 km of the
// shop's confirmed pin: one live call, $0.012 plus $0.00036 for each business it returns. The result is kept (a shop keeps
// its first-seen date, so a shop that is NEW since the first pull is flagged, and a change-log event says so).
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { listingsSearchCost, usd } from "../dataforseo/prices.ts";
import { distanceKm, type LatLng } from "../serp/point.ts";

export interface AreaConfig {
  on: boolean;
  /** Category ids (from DataForSEO's free list); absent = found from the phrases below. */
  categories?: string[];
  /** Search radius around the shop, km (default 25). */
  radiusKm?: number;
  /** When it was switched on (ms). */
  since?: number;
}

export const DEFAULT_RADIUS_KM = 25;
export const MAX_RADIUS_KM = 100;
/** The most businesses one pull reads (the busiest by review count first). */
export const AREA_LIMIT = 150;
/** A shop first seen within this long of now, and not in the first pull, is "new". */
export const NEW_FOR_DAYS = 60;
/** How often it is read: once a month. */
export const EVERY_DAYS = 28;
/** The categories looked for, as phrases matched against DataForSEO's category names. */
export const DEFAULT_PHRASES = ["car detailing", "auto detailing", "window tinting", "paint protection film", "auto restyling", "car detailer"] as const;
export const MAX_CATEGORIES = 10;

export function normalizeArea(a: Partial<AreaConfig> | null | undefined): AreaConfig {
  const r = Number(a?.radiusKm);
  return {
    on: !!a?.on,
    ...(a?.categories?.length ? { categories: [...new Set(a.categories.map(String))].slice(0, MAX_CATEGORIES) } : {}),
    radiusKm: Number.isFinite(r) ? Math.min(MAX_RADIUS_KM, Math.max(1, Math.round(r))) : DEFAULT_RADIUS_KM,
    ...(a?.since ? { since: a.since } : {}),
  };
}

/** What one pull costs at most (the call and every business it is allowed to return); the real cost is the call plus what came back. */
export const areaCostMax = (limit: number = AREA_LIMIT) => listingsSearchCost(limit);
/** What a pull that returned `count` businesses cost. */
export const areaCostFor = (count: number) => listingsSearchCost(count);
/** A month (one pull every 28 days). */
export const areaCostPerMonth = (limit: number = AREA_LIMIT) => usd(areaCostMax(limit) * (30 / EVERY_DAYS));

/** Normalise a category name for matching: "Window tinting service" → "window tinting service". */
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Pick category ids from DataForSEO's list ({ id: name } or [{ id, name }]) whose names contain one of the phrases, best matches first:
 * an exact name, then a name that starts with the phrase, then one that contains it. At most `MAX_CATEGORIES`.
 */
export function resolveCategories(list: Record<string, string> | readonly { id: string; name: string }[] | null | undefined, phrases: readonly string[] = DEFAULT_PHRASES): { id: string; name: string }[] {
  if (!list) return [];
  const all = Array.isArray(list) ? [...list] : Object.entries(list as Record<string, string>).map(([id, name]) => ({ id, name }));
  const scored = new Map<string, { id: string; name: string; score: number }>();
  for (const c of all) {
    const n = norm(String(c.name ?? ""));
    if (!n) continue;
    for (const ph of phrases) {
      const p = norm(ph);
      const score = n === p || n === `${p} service` ? 3 : n.startsWith(p) ? 2 : n.includes(p) ? 1 : 0;
      if (score && (scored.get(c.id)?.score ?? 0) < score) scored.set(c.id, { id: c.id, name: c.name, score });
    }
  }
  return [...scored.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, MAX_CATEGORIES).map(({ id, name }) => ({ id, name }));
}

export interface AreaShop {
  cid: string;
  title: string;
  category?: string;
  categories: string[];
  rating?: number;
  reviews?: number;
  claimed?: boolean;
  domain?: string | null;
  phone?: string;
  address?: string;
  lat?: number;
  lng?: number;
  /** When Google first listed it, as DataForSEO says (yyyy-mm-dd), when it does. */
  listedSince?: string | null;
  /** When RankLens first stored it / last saw it (ms). */
  firstSeen: number;
  lastSeen: number;
}

export interface AreaRow extends AreaShop {
  /** Straight-line km from the shop. */
  km: number | null;
  /** Keywords on which it is in the map pack's top 10 (from the stored map checks). */
  mapKeywords: number;
  bestMaps: number | null;
  /** First seen after the first pull and within NEW_FOR_DAYS: a shop that has opened (or been listed) since. */
  isNew: boolean;
  /** Already on the client's competitor list. */
  watched: boolean;
}

/**
 * The pull every later shop is measured against: the FIRST ONE THAT FOUND SHOPS. A first pull that returned nothing (the categories were wrong, a
 * bad day at DataForSEO) used to be the baseline, so every shop in the next pull counted as new: dozens of "new shop" events for shops that had
 * been there for years. Null when no pull has found a shop yet.
 */
export function baselinePullAt(pulls: readonly { at: number; found?: number | null }[]): number | null {
  const withShops = pulls.filter((p) => (p.found ?? 0) > 0).map((p) => p.at);
  return withShops.length ? Math.min(...withShops) : null;
}

/** A shop is new when the first pull did not have it and it appeared within the last NEW_FOR_DAYS. */
export function isNewShop(s: Pick<AreaShop, "firstSeen">, firstPullAt: number | null | undefined, now: number): boolean {
  if (firstPullAt == null) return false;
  return s.firstSeen > firstPullAt && now - s.firstSeen <= NEW_FOR_DAYS * 86_400_000;
}

/**
 * Stored first by a pull that searched further out than every pull before it, and beyond what those pulls reached: the radius
 * was widened, so the shop is newly IN RANGE, not newly opened. Widening 25 → 50 km used to flag every shop in the new ring "new".
 */
export function newlyInRange(s: Pick<AreaRow, "firstSeen" | "km">, pulls: readonly { at: number; radiusKm: number | null }[]): boolean {
  if (s.km == null) return false;
  const reach = pulls.filter((p) => p.at < s.firstSeen && p.radiusKm != null).map((p) => p.radiusKm as number);
  return reach.length > 0 && s.km > Math.max(...reach);
}

/** "New tint shop opened 4 km away: Acme Tint". */
export function newShopSummary(s: Pick<AreaShop, "title" | "category">, km: number | null): string {
  const kind = (s.category ?? "shop").toLowerCase().replace(/ service$/, "");
  return `New ${kind} listed${km != null ? ` ${km < 10 ? km.toFixed(1) : Math.round(km)} km away` : " nearby"}: ${s.title}.`;
}

export const kmFrom = (home: LatLng | null | undefined, s: { lat?: number; lng?: number }): number | null => (home && s.lat != null && s.lng != null ? Math.round(distanceKm(home, { lat: s.lat, lng: s.lng }) * 10) / 10 : null);
