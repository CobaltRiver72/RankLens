// ---------------------------------------------------------------------------
// Where a client's keywords are checked (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 3): local by default, the state or the whole
// country only when chosen.
//
// Service keywords (window tinting, PPF, ceramic coating) bring leads only from local searches, so they are checked in the client's
// city. The client's KEYWORD LOCATION (Client → Location) is that default: pre-filled from the business address ("Wilmington, NC"),
// with State and Nationwide as choices. A keyword keeps its own location on its row (TrackedKeyword.location, what every check and
// the MCP read): new keywords are given the client's default when they are added, the SERP Tracker's banner gives it to keywords that
// have none in one click, and the keyword panel can choose another city, the state or the whole country.
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import { stateAbbr, stateFullName, toSerpLocation, type SerpLocation } from "../serp/location.ts";

export type KeywordScope = "local" | "state" | "nationwide";

/** project.keywordLocation: the scope, and the place for it ("Wilmington, NC" for a city, "North Carolina" for the state). */
export interface KeywordLocationSetting {
  scope: KeywordScope;
  place?: string;
}

interface ProjectLike {
  keywordLocation?: KeywordLocationSetting | null;
  business?: { addressLocality?: string; addressRegion?: string } | null;
}

/** "Wilmington, NC" from the business address, when its city and state can be read. */
export function addressLocation(business: ProjectLike["business"]): string | null {
  const city = business?.addressLocality?.trim();
  const region = business?.addressRegion?.trim();
  if (!city) return null;
  const st = stateFullName(region);
  const typed = st ? `${city}, ${stateAbbr(st)}` : region ? `${city}, ${region}` : city;
  return toSerpLocation(typed) ? typed : null;
}

/** The state a place is in ("Wilmington, NC" → "North Carolina"; a state is its own), or null. */
export function stateOf(place: string | null | undefined): string | null {
  const l = toSerpLocation(place);
  if (!l || l.scope === "national") return null;
  return l.locationName.split(",")[l.scope === "state" ? 0 : 1] ?? null;
}

export interface ResolvedKeywordLocation {
  /** What is written on a keyword ("Wilmington, NC", "North Carolina", "United States"). */
  location: string;
  scope: KeywordScope;
  /** Where the checks run (DataForSEO's place). */
  serp: SerpLocation;
  /** True when it comes from the business address because nothing was saved. */
  fromAddress: boolean;
}

/**
 * A keyword location setting as the string a keyword carries, or an error: a city must be readable, a state is the place's state
 * (or the business address's), the whole country needs nothing.
 */
export function resolveKeywordLocation(setting: KeywordLocationSetting, business?: ProjectLike["business"]): { ok: true; value: Omit<ResolvedKeywordLocation, "fromAddress"> } | { ok: false; error: string } {
  if (setting.scope === "nationwide") return { ok: true, value: { location: "United States", scope: "nationwide", serp: toSerpLocation("United States") as SerpLocation } };
  if (setting.scope === "state") {
    const st = stateFullName(setting.place) ?? stateOf(setting.place) ?? stateOf(addressLocation(business));
    if (!st) return { ok: false, error: "Which state? Type it (\"North Carolina\" or \"NC\")." };
    return { ok: true, value: { location: st, scope: "state", serp: toSerpLocation(st) as SerpLocation } };
  }
  const place = setting.place?.trim() || addressLocation(business);
  if (!place) return { ok: false, error: "Type the city (\"Wilmington, NC\"): the business address has none to start from." };
  const serp = toSerpLocation(place);
  if (!serp) return { ok: false, error: `"${place}" can't be read as a place: use "City, ST" ("Wilmington, NC").` };
  if (serp.scope !== "local") return { ok: false, error: `"${place}" is not a city: choose State or Nationwide for that.` };
  return { ok: true, value: { location: place, scope: "local", serp } };
}

/** The client's keyword location: the saved setting, else the business address as a city; null when neither can be read. */
export function clientKeywordLocation(project: ProjectLike | null | undefined): ResolvedKeywordLocation | null {
  if (!project) return null;
  if (project.keywordLocation) {
    const r = resolveKeywordLocation(project.keywordLocation, project.business);
    return r.ok ? { ...r.value, fromAddress: false } : null;
  }
  const a = addressLocation(project.business);
  const serp = a ? toSerpLocation(a) : null;
  return a && serp ? { location: a, scope: "local", serp, fromAddress: true } : null;
}

/** Two locations are the same place to Google (same DataForSEO place), whatever their spelling. */
export function samePlace(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = toSerpLocation(a);
  const y = toSerpLocation(b);
  return !!x && !!y && x.locationName.toLowerCase() === y.locationName.toLowerCase();
}

/** The scope of a keyword's own location, or null when it has none it can be checked at. */
export function keywordScopeOf(location: string | null | undefined): KeywordScope | null {
  const l = toSerpLocation(location);
  return !l ? null : l.scope === "national" ? "nationwide" : l.scope === "state" ? "state" : "local";
}
