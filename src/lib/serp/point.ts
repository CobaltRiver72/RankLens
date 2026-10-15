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

import { toSerpLocation } from "./location.ts";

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

/**
 * The point a keyword is checked from, or null (then the check uses the city's location code).
 *   1. The keyword's own `checkFrom`: a point or a city's point as given; "home" means the confirmed shop pin.
 *   2. Otherwise the confirmed shop pin, for "near me" keywords and for the client's own city.
 *   3. Otherwise null: another city with no point, or a shop pin nobody has confirmed yet.
 */
export function resolveCheckPoint(
  project: { homePoint?: HomePoint | null; business?: { addressLocality?: string } | null } | null | undefined,
  keyword: { query?: string; location?: string; checkFrom?: CheckFrom | null } | null | undefined,
): ResolvedPoint | null {
  const home = confirmedHome(project);
  const cf = keyword?.checkFrom;
  if (cf) {
    if (cf.kind === "home") return home ? { lat: home.lat, lng: home.lng, kind: "home", label: cf.label || "Shop", why: "you chose the shop" } : null;
    const p = validPoint(cf.lat, cf.lng);
    if (p) return { ...p, kind: cf.kind, label: cf.label || (cf.kind === "city" ? "City center" : "Custom point"), why: cf.kind === "city" ? "you chose this city's point" : "you chose this point" };
    return null;
  }
  if (!home) return null;
  // A keyword checked across its state or the whole country is never moved to the shop: that was chosen to see the wider results.
  const scope = toSerpLocation(keyword?.location)?.scope;
  if (scope === "state" || scope === "national") return null;
  if (NEAR_ME_RE.test(String(keyword?.query ?? ""))) return { lat: home.lat, lng: home.lng, kind: "home", label: "Shop", why: "a “near me” search is checked from the shop" };
  const own = ownCity(project);
  const kwCity = cityOf(keyword?.location);
  if (own && kwCity && own === kwCity) return { lat: home.lat, lng: home.lng, kind: "home", label: "Shop", why: "the shop's own city is checked from the shop" };
  return null;
}

/** The label the app shows for where a keyword is checked from, with no point resolved ("Naples (city)"). */
export function checkedFromLabel(r: ResolvedPoint | null, location?: string): string {
  if (r) return r.label;
  const loc = toSerpLocation(location);
  if (loc?.scope === "national") return "The whole country";
  if (loc?.scope === "state") return `${loc.locationName.split(",")[0]} (the whole state)`;
  const c = String(location ?? "").split(",")[0]?.trim();
  return c ? `${c} (city center)` : "The whole country";
}
