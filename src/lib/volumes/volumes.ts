// ---------------------------------------------------------------------------
// Demand and value (docs/LOCAL-AND-AI-PLAN.md, phase D, PAID, per client switch "Keyword volumes", OFF).
//
// How many people search each tracked keyword a month in the keyword's own city, and what a first-page click is worth: Google Ads'
// search volume (DataForSEO `keywords_data/google_ads/search_volume`, $0.06 a TASK of up to 1,000 keywords, so one task per city a
// month covers all of a client's keywords there; standard queue, the answer arrives in 1-3 hours) with its CPC.
//
// A small city can come back with nothing: then the county (the city's parent in Google's list), then the state is asked, and the number
// says which area it is for ("Florida"). It never shows a state number as if it were the city's.
//
// "Worth a month" is an ESTIMATE: searches × the typical share of clicks at #1 (28%) × the Google Ads CPC (what those clicks would cost
// to buy). It is a way to order keywords by value, not a revenue forecast, and it is labelled as such everywhere.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { KEYWORDS_DATA, usd } from "../dataforseo/prices.ts";
import { toSerpLocation } from "../serp/location.ts";

export interface VolumesConfig {
  on: boolean;
  since?: number;
  /**
   * Read ONCE: each tracked keyword is asked a single time, when it first has no stored number, and never refreshed (no monthly pull). The onboarding
   * profile switches volumes on this way: a one-time cost, not a monthly one. Google Ads gives one number for computer and phone together (no device split).
   */
  once?: boolean;
}

export const normalizeVolumes = (v: Partial<VolumesConfig> | null | undefined): VolumesConfig => ({ on: !!v?.on, ...(v?.since ? { since: v.since } : {}), ...(v?.once ? { once: true } : {}) });

/** A month's refresh: one pull every 28 days. */
export const EVERY_DAYS = 28;
/** Keywords one task carries at most. */
export const KEYWORDS_PER_TASK = 1000;
/** The typical share of clicks the #1 result gets (an industry curve; the estimate says so). */
export const CTR_AT_1 = 0.28;
/** How far a missing city number falls back: the city, its county (the parent in Google's list), then the state. */
export type Level = "city" | "county" | "state";

/** Dollars for `tasks` tasks. */
export const volumesCost = (tasks: number) => usd(Math.max(0, Math.floor(tasks)) * KEYWORDS_DATA.perTask);

/** What a keyword is worth a month at #1: searches × CTR × CPC. Null when either is missing. A rounded dollar figure. */
export function worthPerMonth(volume: number | null | undefined, cpc: number | null | undefined): number | null {
  if (volume == null || cpc == null || !Number.isFinite(volume) || !Number.isFinite(cpc) || volume <= 0 || cpc <= 0) return null;
  return Math.round(volume * CTR_AT_1 * cpc);
}

export interface AdsLocation {
  code: number;
  name: string;
  parent: number | null;
  type: string;
}

const key = (s: string) => String(s ?? "").toLowerCase().replace(/\s*,\s*/g, ",").replace(/\s+/g, " ").trim();

/** Index Google Ads' location list ([{ location_code, location_name, location_code_parent, location_type }]). */
export function indexLocations(rows: readonly { location_code?: number; location_name?: string; location_code_parent?: number | null; location_type?: string }[]): { byName: Map<string, AdsLocation>; byCode: Map<number, AdsLocation> } {
  const byName = new Map<string, AdsLocation>();
  const byCode = new Map<number, AdsLocation>();
  for (const r of rows) {
    if (typeof r.location_code !== "number" || typeof r.location_name !== "string") continue;
    const l: AdsLocation = { code: r.location_code, name: r.location_name, parent: typeof r.location_code_parent === "number" ? r.location_code_parent : null, type: String(r.location_type ?? "") };
    if (!byName.has(key(l.name))) byName.set(key(l.name), l);
    byCode.set(l.code, l);
  }
  return { byName, byCode };
}

/** The fallback chain for a place: itself, then each parent up to the state (a "State" type, or the last before the country). */
export function chainFor(idx: ReturnType<typeof indexLocations>, name: string): { level: Level; loc: AdsLocation }[] {
  const first = idx.byName.get(key(name));
  if (!first) return [];
  const out: { level: Level; loc: AdsLocation }[] = [];
  let cur: AdsLocation | undefined = first;
  const seen = new Set<number>();
  while (cur && !seen.has(cur.code) && out.length < 4) {
    seen.add(cur.code);
    if (/country/i.test(cur.type)) break;
    const type = cur.type.toLowerCase();
    out.push({ level: /state/.test(type) ? "state" : out.length === 0 ? "city" : "county", loc: cur });
    cur = cur.parent != null ? idx.byCode.get(cur.parent) : undefined;
  }
  // The chain's last entry is the state when it is one; a place with no county between keeps city → state.
  return out;
}

export interface TrackedLike {
  query: string;
  location?: string;
  status?: string;
}

/** Google Ads' limits on a keyword: at most 80 characters and 10 words. A longer one fails (or fails the whole task), so it is left out and listed. */
export const MAX_KEYWORD_CHARS = 80;
export const MAX_KEYWORD_WORDS = 10;
export function askable(keywords: readonly string[]): { ok: string[]; tooLong: string[] } {
  const ok: string[] = [];
  const tooLong: string[] = [];
  for (const k of keywords) (String(k).length > MAX_KEYWORD_CHARS || String(k).trim().split(/\s+/).length > MAX_KEYWORD_WORDS ? tooLong : ok).push(k);
  return { ok, tooLong };
}

/** The place a tracked keyword's location names ("Naples,Florida,United States"), or null when it has none readable: how a volume is matched to its keyword. */
export const placeOfLocation = (location: string | undefined | null): string | null => toSerpLocation(location ?? undefined)?.locationName ?? null;

/** A keyword's number: the one for ITS city (the same keyword in two cities has two), or a number read before the place was kept. */
export function volumeFor<V extends { keyword: string; place?: string }>(list: readonly V[] | undefined, k: { query: string; location?: string }, keyOf: (q: string) => string): V | undefined {
  const mine = (list ?? []).filter((v) => v.keyword === keyOf(k.query));
  const place = placeOfLocation(k.location);
  return mine.find((v) => !!v.place && v.place === place) ?? mine.find((v) => !v.place);
}

/** The tracked keywords grouped by the DataForSEO location name they are checked in ("Naples,Florida,United States"). Keywords with no readable place are listed apart. */
export function groupByPlace(tracked: readonly TrackedLike[]): { groups: { place: string; keywords: string[] }[]; noPlace: string[] } {
  const by = new Map<string, string[]>();
  const noPlace: string[] = [];
  for (const k of tracked) {
    if (k.status && k.status !== "active") continue;
    const loc = toSerpLocation(k.location);
    if (!loc) {
      noPlace.push(k.query);
      continue;
    }
    const list = by.get(loc.locationName) ?? [];
    list.push(k.query);
    by.set(loc.locationName, list);
  }
  return { groups: [...by.entries()].map(([place, keywords]) => ({ place, keywords })), noPlace };
}

/** What a month costs for these tracked keywords: one task per place (and up to two more per place if a small city has no number: the county, then the state). */
export function monthlyVolumesCost(tracked: readonly TrackedLike[]): { places: number; keywords: number; tasks: number; usd: number; worstUsd: number } {
  const g = groupByPlace(tracked);
  const keywords = g.groups.reduce((n, x) => n + x.keywords.length, 0);
  const tasks = g.groups.reduce((n, x) => n + Math.ceil(x.keywords.length / KEYWORDS_PER_TASK), 0);
  return { places: g.groups.length, keywords, tasks, usd: volumesCost(tasks), worstUsd: volumesCost(tasks * 3) };
}

/** The tracked keywords that have no stored number yet (a keyword already read, even with "no data", is not asked again): what a read-once switch still asks. */
export function keywordsNotRead<K extends TrackedLike & { query: string }>(tracked: readonly K[], stored: readonly { keyword: string; place?: string }[], keyOf: (q: string) => string): K[] {
  return tracked.filter((k) => !volumeFor(stored as { keyword: string; place?: string }[], k, keyOf));
}

export interface StoredVolume {
  keyword: string;
  volume: number | null;
  cpc: number | null;
  competition: string | null;
  /** The area the number is for. */
  locationName: string;
  level: Level;
  fetchedAt: number;
}

/** "Naples" for "Naples,Florida,United States"; "Florida" for a state; the label shown beside a number. */
export const areaLabel = (locationName: string) => String(locationName).split(",")[0].trim();
