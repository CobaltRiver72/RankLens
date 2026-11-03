// ---------------------------------------------------------------------------
// Where a check is run from (docs/LOCAL-AND-AI-PLAN.md, phase L0).
//
// A typed city name puts Google "somewhere in Naples"; a point puts it at the shop. DataForSEO takes a coordinate
// instead of a location name:
//   - organic: location_coordinate = "lat,lng,radius", the radius in MILLIMETRES (199–199,999). 200 is 0.2 m: an
//     exact point, not an area (research §1).
//   - maps / local finder: "lat,lng,zoom" with a `z` ("14z"; Maps 3z–21z, default 17z).
//
// The shop's own point is `project.homePoint`. It is found from the client's own Google listing and only counts once
// the USER has confirmed it (`confirmedAt`): until then checks keep using the city. A keyword may name its own
// start (`checkFrom`: the shop, a point, or another city's point).
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { stateAbbr, stateFullName, toSerpLocation } from "./location.ts";

/** The shop's pin: where rankings are checked from. */
export interface HomePoint {
  lat: number;
  lng: number;
  /** Google's ids for the listing the pin came from. */
  cid?: string;
  placeId?: string;
  /** The listing's name and address as Google showed them, for "Found from your Google listing: …". */
  title?: string;
  address?: string;
  /** "gbp": taken from the client's own Google listing. "manual": placed by hand. */
  source: "gbp" | "manual";
  /** When the USER confirmed it. Absent = a suggestion only: nothing uses it. */
  confirmedAt?: number;
}

/** Where one keyword is checked from, when it is not the default. */
export interface CheckFrom {
  /** "home": the shop. "point": a point placed by hand. "city": a city's point (e.g. Estero for Estero keywords). */
  kind: "home" | "point" | "city";
  lat?: number;
  lng?: number;
  /** What the person reads: "Shop", "Estero center", "Fort Myers Beach pier". */
  label?: string;
}

/**
 * Where the client's own-city and "near me" Google checks (organic) are made from, one choice per query type (2026-11-03, docs/RANK-ACCURACY.md):
 *   "city": the city name Google is asked about (DataForSEO location_name/code).
 *   "zip":  the shop's ZIP code as a DataForSEO location ("30004,Georgia,United States").
 *   "pin":  the shop's confirmed pin as an exact coordinate (what these checks used before 2026-11-03).
 * `mode` is for the client's own-city keywords (default "city"); `nearMe` for its "near me" keywords (default "pin": a city-name check of a
 * "near me" keyword came back statewide in organic, Tint Pros Fresno 3 Nov, so those stay on the pin until the comparison test says otherwise;
 * with no confirmed pin they use the city name). Other cities' keywords are always checked by city name, and Maps, the Local Finder and the
 * map grid always use the pin. A keyword's own `checkFrom` still wins over this.
 */
export type CheckLocationMode = "city" | "zip" | "pin";
export interface CheckLocationSetting {
  /** For the client's own-city keywords. */
  mode: CheckLocationMode;
  /** For its "near me" keywords. Absent: the default, the pin. */
  nearMe?: CheckLocationMode;
  /** The ZIP to check from in "zip" mode. Absent: the client's business postal code. */
  zip?: string;
  /** When and by whom it was set (the change log and the audit read it). */
  setAt?: number;
  by?: string;
}
export const CHECK_LOCATION_MODES: CheckLocationMode[] = ["city", "zip", "pin"];
export const DEFAULT_CHECK_LOCATION: CheckLocationMode = "city";
export const DEFAULT_NEAR_ME_LOCATION: CheckLocationMode = "pin";

export interface LatLng {
  lat: number;
  lng: number;
}

export const ORGANIC_RADIUS_MM = 200;
/**
 * Google Maps zoom for a check from a point. 12, not 14 (2026-10-15): at 14 Google lists only the businesses inside a small
 * window around the point (1–26 instead of up to 100), so the client read #1 where it was alone and "not found" where it wasn't.
 * Tested on NVS "tint wilmington nc": zoom 14 gave 1–3 businesses a point, zoom 12 a full 20 at every point (matching BrightLocal).
 */
export const DEFAULT_MAPS_ZOOM = 12;
/** The old default: a stored 14 was never chosen by a person (no screen sets it), so it reads as the new default. */
export const OLD_DEFAULT_MAPS_ZOOM = 14;
export const MIN_MAPS_ZOOM = 3;
export const MAX_MAPS_ZOOM = 21;

const round7 = (n: number) => Math.round(n * 1e7) / 1e7;

/** A coordinate pair that exists on Earth, rounded to the 7 decimals DataForSEO accepts; null otherwise. */
export function validPoint(lat: unknown, lng: unknown): LatLng | null {
  const a = typeof lat === "string" && lat.trim() ? Number(lat) : lat;
  const b = typeof lng === "string" && lng.trim() ? Number(lng) : lng;
  if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  // 0,0 is the "no value" default of many sources, in the sea off Africa: never a shop.
  if (a === 0 && b === 0) return null;
  return { lat: round7(a), lng: round7(b) };
}

/** Organic `location_coordinate`: an exact point. */
export function organicCoordinate(p: LatLng): string {
  return `${round7(p.lat)},${round7(p.lng)},${ORGANIC_RADIUS_MM}`;
}

/** Maps `location_coordinate`: the point and a zoom ("14z"). */
export function mapsCoordinate(p: LatLng, zoom: number = DEFAULT_MAPS_ZOOM): string {
  const z = Math.min(MAX_MAPS_ZOOM, Math.max(MIN_MAPS_ZOOM, Math.round(Number(zoom) || DEFAULT_MAPS_ZOOM)));
  return `${round7(p.lat)},${round7(p.lng)},${z}z`;
}

/** Read a coordinate string back ("26.14,-81.79,200" or "…,14z"): the point and the last part, as typed. */
export function parseCoordinate(raw: unknown): (LatLng & { last: string }) | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*(?:,\s*([0-9a-z.]+))?\s*$/i.exec(String(raw ?? ""));
  if (!m) return null;
  const p = validPoint(Number(m[1]), Number(m[2]));
  return p ? { ...p, last: m[3] ?? "" } : null;
}

/** Straight-line kilometres between two points (haversine). */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371.0088;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A home point that counts: it has a valid position AND the user confirmed it. */
export function confirmedHome(project: { homePoint?: HomePoint | null } | null | undefined): (HomePoint & LatLng) | null {
  const h = project?.homePoint;
  if (!h || !h.confirmedAt) return null;
  const p = validPoint(h.lat, h.lng);
  return p ? { ...h, ...p } : null;
}

const norm = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The city a DataForSEO location name or a typed place is in: "Naples,Florida,United States" → "naples"; "Naples, FL" → "naples". */
export function cityOf(place: string | undefined | null): string {
  const first = String(place ?? "").split(",")[0] ?? "";
  return norm(first.replace(/\s+(fl|florida)$/i, ""));
}

/** "near me" in any of its spellings. */
export const NEAR_ME_RE = /\bnear\s*(me|by)\b|\bnearby\b|\bclose to me\b|\baround me\b/i;

/** The client's own city, from its business facts: "naples". */
export function ownCity(project: { business?: { addressLocality?: string } | null } | null | undefined): string {
  return norm(project?.business?.addressLocality);
}

export type CheckPointKind = "home" | "point" | "city";

export interface ResolvedPoint extends LatLng {
  kind: CheckPointKind;
  /** What the person reads. */
  label: string;
  /** Why this point was chosen, in plain words. */
  why: string;
}

/** The mode a client's organic checks use for a type of keyword: its setting, or the default (the city name for its own city, the pin for "near me"). */
export function checkLocationMode(project: { checkLocation?: CheckLocationSetting | null } | null | undefined, kind: "ownCity" | "nearMe" = "ownCity"): CheckLocationMode {
  const m = kind === "nearMe" ? project?.checkLocation?.nearMe : project?.checkLocation?.mode;
  return m === "zip" || m === "pin" || m === "city" ? m : kind === "nearMe" ? DEFAULT_NEAR_ME_LOCATION : DEFAULT_CHECK_LOCATION;
}

/** The ZIP's five digits from "34741", "34741-1234" or "FL 34741"; null when there are none. */
export function zip5(raw: unknown): string | null {
  const m = /\b(\d{5})(?:-\d{4})?\b/.exec(String(raw ?? ""));
  return m ? m[1] : null;
}

/** The ZIP place of a client: its set ZIP (or the business postal code) as the DataForSEO location name; null when the ZIP or the state is unknown. */
export function homeZip(project: { checkLocation?: CheckLocationSetting | null; business?: { postalCode?: string; addressRegion?: string } | null } | null | undefined): { zip: string; locationName: string } | null {
  const zip = zip5(project?.checkLocation?.zip) ?? zip5(project?.business?.postalCode);
  const state = stateFullName(project?.business?.addressRegion);
  return zip && state ? { zip, locationName: `${zip},${state},United States` } : null;
}

/**
 * Where one organic check is made from, in the words the rest of the app uses.
 *   kind "home" | "point" | "city": a coordinate (`point` is set).
 *   kind "zip": a ZIP location (`zip` is set): sent as a DataForSEO location name, resolved to its code by the location list.
 *   kind "city-name": the keyword's city (`point` and `zip` are null): sent as the city's location code or name.
 */
export interface ResolvedPlace {
  kind: CheckPointKind | "zip" | "city-name";
  point: ResolvedPoint | null;
  zip: { zip: string; locationName: string } | null;
  /** What the person reads: "Shop pin", "ZIP 34741", "Kissimmee, FL". */
  label: string;
  /** Why this place was chosen, in plain words. */
  why: string;
}

type CheckProject = { homePoint?: HomePoint | null; checkLocation?: CheckLocationSetting | null; business?: { addressLocality?: string; addressRegion?: string; postalCode?: string } | null } | null | undefined;
type CheckKeyword = { query?: string; location?: string; checkFrom?: CheckFrom | null } | null | undefined;

/** The keyword's own start, when it set one: a point, a city's point, or the shop's pin. Null when it set none (or the one it set cannot be used). */
function ownStart(home: (HomePoint & LatLng) | null, cf: CheckFrom): ResolvedPoint | null {
  if (cf.kind === "home") return home ? { lat: home.lat, lng: home.lng, kind: "home", label: cf.label || "Shop pin", why: "you chose the shop pin" } : null;
  const p = validPoint(cf.lat, cf.lng);
  return p ? { ...p, kind: cf.kind, label: cf.label || (cf.kind === "city" ? "City center" : "Custom point"), why: cf.kind === "city" ? "you chose this city's point" : "you chose this point" } : null;
}

/** "Kissimmee, FL" from a keyword's saved location ("Kissimmee,Florida,United States", "Kissimmee, FL"); "the whole country" / "FL (the whole state)" for those scopes. */
export function cityNameLabel(location?: string | null): string {
  const loc = toSerpLocation(location);
  if (loc?.scope === "national") return "The whole country";
  if (loc?.scope === "state") return `${loc.locationName.split(",")[0]} (the whole state)`;
  if (loc) {
    const [city, state] = loc.locationName.split(",");
    return state ? `${city}, ${stateAbbr(state)}` : city;
  }
  const c = String(location ?? "").split(",")[0]?.trim();
  return c || "The whole country";
}

/**
 * The one decision: where an organic Google check of this keyword is made from.
 *   1. The keyword's own `checkFrom` (a point, a city's point, the shop pin): as given.
 *   2. A keyword checked across its state or the whole country is never moved: that was chosen to see the wider results.
 *   3. The client's own city follows the client's Check location (default: the city name) and its "near me" keywords follow
 *      the "near me" choice (default: the confirmed pin); either can be the city name, the shop's ZIP, or the confirmed pin. A ZIP or a pin that cannot be used (no ZIP saved, pin not confirmed) falls back to the city name.
 *   4. Every other city: the city name.
 */
export function organicPlace(project: CheckProject, keyword: CheckKeyword): ResolvedPlace {
  const home = confirmedHome(project);
  const city: ResolvedPlace = { kind: "city-name", point: null, zip: null, label: cityNameLabel(keyword?.location), why: "checked by the city name" };
  const cf = keyword?.checkFrom;
  if (cf) {
    const pt = ownStart(home, cf);
    return pt ? { kind: pt.kind, point: pt, zip: null, label: pt.label, why: pt.why } : city;
  }
  const scope = toSerpLocation(keyword?.location)?.scope;
  if (scope === "state" || scope === "national") return city;
  const nearMe = NEAR_ME_RE.test(String(keyword?.query ?? ""));
  const own = ownCity(project);
  const kwCity = cityOf(keyword?.location);
  const ownCityKeyword = !!own && !!kwCity && own === kwCity;
  if (!nearMe && !ownCityKeyword) return city;
  const mode = checkLocationMode(project, nearMe ? "nearMe" : "ownCity");
  const reason = nearMe ? "a “near me” search" : "the shop's own city";
  if (mode === "pin") {
    if (!home) return { ...city, why: `checked by the city name (the shop pin is not confirmed yet)` };
    const why = `${reason} is checked from the shop pin`;
    return { kind: "home", point: { lat: home.lat, lng: home.lng, kind: "home", label: "Shop pin", why }, zip: null, label: "Shop pin", why };
  }
  if (mode === "zip") {
    const z = homeZip(project);
    if (!z) return { ...city, why: "checked by the city name (no ZIP code saved for the shop)" };
    return { kind: "zip", point: null, zip: z, label: `ZIP ${z.zip}`, why: `${reason} is checked from the shop's ZIP code` };
  }
  return { ...city, why: `${reason} is checked by the city name` };
}

/**
 * The point a keyword is checked from, or null (then the check uses a place name: the city's, or a ZIP's).
 *   surface "organic" (default): organicPlace's point, so it follows the client's Check location.
 *   surface "maps": Maps, the Local Finder and the grid keep the shop pin whatever the Check location is:
 *     the keyword's own `checkFrom`, otherwise the confirmed pin for "near me" keywords and the client's own city.
 */
export function resolveCheckPoint(project: CheckProject, keyword: CheckKeyword, opts: { surface?: "organic" | "maps" } = {}): ResolvedPoint | null {
  if (opts.surface !== "maps") return organicPlace(project, keyword).point;
  const home = confirmedHome(project);
  const cf = keyword?.checkFrom;
  if (cf) return ownStart(home, cf);
  if (!home) return null;
  const scope = toSerpLocation(keyword?.location)?.scope;
  if (scope === "state" || scope === "national") return null;
  const pin = (why: string): ResolvedPoint => ({ lat: home.lat, lng: home.lng, kind: "home", label: "Shop pin", why });
  if (NEAR_ME_RE.test(String(keyword?.query ?? ""))) return pin("a “near me” search is checked from the shop");
  const own = ownCity(project);
  const kwCity = cityOf(keyword?.location);
  if (own && kwCity && own === kwCity) return pin("the shop's own city is checked from the shop");
  return null;
}

/** The label the app shows for where a keyword is checked from, with no point resolved ("Naples (city center)"). Kept as it was for the checks already stored. */
export function checkedFromLabel(r: ResolvedPoint | null, location?: string): string {
  if (r) return r.label;
  const loc = toSerpLocation(location);
  if (loc?.scope === "national") return "The whole country";
  if (loc?.scope === "state") return `${loc.locationName.split(",")[0]} (the whole state)`;
  const c = String(location ?? "").split(",")[0]?.trim();
  return c ? `${c} (city center)` : "The whole country";
}

/** The "checked from" note stored with a check and shown on every screen: where it was made from, in the app's words. */
export function placeFrom(place: ResolvedPlace): { kind: "home" | "point" | "city" | "zip" | "city-name"; label: string; lat?: number; lng?: number; zip?: string } {
  if (place.point) return { kind: place.point.kind, label: place.point.label, lat: place.point.lat, lng: place.point.lng };
  if (place.zip) return { kind: "zip", label: place.label, zip: place.zip.zip };
  return { kind: "city-name", label: place.label };
}
