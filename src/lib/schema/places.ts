// ---------------------------------------------------------------------------
// Places, resolved once and shared.
//
// Written against a specific failure. The old tool identified a city by slicing
// its URL slug, which meant a place had no identity of its own: the same town
// became two entities on 195 of 210 location pages, two different towns
// collided on one id and one was silently deleted, and a correction applied to
// a page never reached the index row or the business's own areaServed. The city
// was not a thing; it was a string, recomputed everywhere and agreed nowhere.
//
// So a place is a ROW here, resolved once, referenced by every page that serves
// it. Correct the row and the location page, the index, the breadcrumb and
// areaServed all move together, because they were never separate claims.
//
// TWO IDS, DELIBERATELY. `id` is bookkeeping — how this app finds the row. It
// is derived from the name plus its region, because a place has to exist in the
// UI before anything has resolved it. `qid` is IDENTITY — what schema.org is
// told, and what sameAs is built from. Only the second is ever emitted, and
// only once it is real. Conflating them is what let a slug become an @id.
//
// The region is part of the key, always. "Englewood" is a city in Colorado, in
// Florida, in New Jersey and in Ohio; a key without the state is a collision
// waiting for the client who operates in the second one.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

/** How a place got its identity. Nothing unresolved is ever emitted. */
export type PlaceResolution =
  | "unresolved"   // seen, not yet looked up
  | "resolved"     // one confident gazetteer match
  | "ambiguous"    // several candidates; the operator has to choose
  | "none"         // looked up, nothing matched — emit no areaServed for it
  | "manual";      // the operator supplied or confirmed it

/** A candidate the operator picks between when a lookup is ambiguous. */
export interface PlaceCandidate {
  qid: string;
  label: string;
  description?: string;
  /** P31 instance-of label — "city", "town", "census-designated place". */
  kind?: string;
  /** P131 containing area — the county, usually. */
  containedIn?: string;
  latitude?: number;
  longitude?: number;
  wikipedia?: string;
}

export interface PlaceRef {
  /** `${nameSlug}|${regionSlug}` — bookkeeping only, NEVER emitted as an @id. */
  id: string;
  /** As it should be written: "Greenwood Village". */
  name: string;
  /** State or province as written: "Colorado". Empty only when truly unknown. */
  region: string;
  country?: string;
  resolution: PlaceResolution;
  /** Wikidata QID. The identity. Only this reaches the markup. */
  qid?: string;
  geonamesId?: number;
  /** The containing administrative area, for containedInPlace. */
  containedIn?: string;
  latitude?: number;
  longitude?: number;
  wikipedia?: string;
  /** Kept when resolution is "ambiguous", so the choice can be made later. */
  candidates?: PlaceCandidate[];
  checkedAt?: number;
  updatedAt: number;
}

const STATE_ABBR: Record<string, string> = {
  al: "Alabama", ak: "Alaska", az: "Arizona", ar: "Arkansas", ca: "California",
  co: "Colorado", ct: "Connecticut", de: "Delaware", fl: "Florida", ga: "Georgia",
  hi: "Hawaii", id: "Idaho", il: "Illinois", in: "Indiana", ia: "Iowa",
  ks: "Kansas", ky: "Kentucky", la: "Louisiana", me: "Maine", md: "Maryland",
  ma: "Massachusetts", mi: "Michigan", mn: "Minnesota", ms: "Mississippi",
  mo: "Missouri", mt: "Montana", ne: "Nebraska", nv: "Nevada", nh: "New Hampshire",
  nj: "New Jersey", nm: "New Mexico", ny: "New York", nc: "North Carolina",
  nd: "North Dakota", oh: "Ohio", ok: "Oklahoma", or: "Oregon", pa: "Pennsylvania",
  ri: "Rhode Island", sc: "South Carolina", sd: "South Dakota", tn: "Tennessee",
  tx: "Texas", ut: "Utah", vt: "Vermont", va: "Virginia", wa: "Washington",
  wv: "West Virginia", wi: "Wisconsin", wy: "Wyoming", dc: "District of Columbia",
};

const NAME_TO_ABBR = new Map(Object.entries(STATE_ABBR).map(([a, n]) => [n.toLowerCase(), a]));

function slug(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * Split a written place into its name and its region.
 *
 * The state travels attached to the name in every spelling the real data uses —
 * "Keller, TX", "Keller TX", "Keller Tx", "keller-tx" — and the old tool treated
 * each as a different city, which is how one town became two entities on nearly
 * every location page it built. All four have to collapse to the same answer.
 *
 * Only a trailing token is considered. "Washington" the state must not be
 * stripped out of "Washington, DC", and a city whose name merely contains two
 * letters that happen to be a state code is left alone.
 */
export function splitPlace(raw: string): { name: string; region: string } {
  const text = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!text) return { name: "", region: "" };

  // "Keller, TX" / "Keller, Texas" — an explicit comma is the least ambiguous.
  const comma = /^(.*?),\s*([A-Za-z][A-Za-z .]*)$/.exec(text);
  if (comma) {
    const region = expandRegion(comma[2]);
    if (region) return { name: comma[1].trim(), region };
  }

  // "Keller TX" / "keller-tx" — no comma, so only a trailing state ABBREVIATION
  // counts. A trailing full state name is too risky to strip: "Kansas City" ends
  // in a state name and is not in Kansas.
  const tail = /^(.*?)[\s-]+([A-Za-z]{2})$/.exec(text);
  if (tail) {
    const abbr = tail[2].toLowerCase();
    if (STATE_ABBR[abbr] && tail[1].trim()) return { name: titleCase(tail[1]), region: STATE_ABBR[abbr] };
  }

  return { name: titleCase(text), region: "" };
}

/** "TX" / "tx" / "Texas" / "texas" -> "Texas". Empty when it is not a region. */
export function expandRegion(raw: string): string {
  const s = String(raw ?? "").trim().replace(/\./g, "").toLowerCase();
  if (!s) return "";
  if (STATE_ABBR[s]) return STATE_ABBR[s];
  if (NAME_TO_ABBR.has(s)) return STATE_ABBR[NAME_TO_ABBR.get(s)!];
  return "";
}

function titleCase(s: string): string {
  return s
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 && w === w.toUpperCase() ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
}

/** The row key. Region is always part of it — see the header. */
export function placeId(name: string, region: string): string {
  return `${slug(name)}|${slug(region)}`;
}

/**
 * A key for MATCHING, with every separator thrown away.
 *
 * "Fort Worth", "fort-worth" and "fortworth" all reduce to `fortworth`. A URL
 * slug can therefore be matched against a name the operator typed, without the
 * slug ever becoming that name — which matters because the reverse is
 * impossible: nothing in "fortworth-tx" says where the space goes, and the old
 * tool's answer was to title-case the slug and publish "Fortworth" as a city.
 *
 * So the slug asks the question and the operator's list answers it.
 */
export function looseKey(s: string): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Work out which state a client operates in, from what it has already written.
 *
 * Needed because the state is missing from 51% of real place strings, and the
 * client record often has no address either. One measured case lists six
 * same-state suburbs and records no region at all — but its own location slugs
 * end in that state's abbreviation five times over, so the evidence is already
 * in the data and only needs counting.
 *
 * Majority wins, and a tie returns nothing rather than picking one. This infers
 * a DEFAULT for keying, never a published fact: the state that reaches markup
 * comes from the resolved gazetteer entry, not from counting slugs.
 */
export function inferRegion(written: readonly string[]): string {
  const tally = new Map<string, number>();
  for (const raw of written) {
    const { region } = splitPlace(raw);
    if (region) tally.set(region, (tally.get(region) ?? 0) + 1);
  }
  if (tally.size === 0) return "";
  const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return "";
  return ranked[0][0];
}

/**
 * Key a written place, borrowing a region when the string itself carries none.
 *
 * Without the fallback, one client's "Keller" and its own "/locations/keller-tx/"
 * key differently and become two City nodes in one graph — the exact defect
 * found on 195 of 210 location pages in the tool this replaces.
 */
export function placeIdOf(raw: string, fallbackRegion = ""): string {
  const { name, region } = splitPlace(raw);
  return placeId(name, region || fallbackRegion);
}

/**
 * Resolve a written place against the names the operator already curated.
 *
 * A hit returns the operator's spelling, because "Fort Worth" is theirs and
 * "fortworth" is an artefact of a URL. A miss returns `matched: false` and the
 * caller must treat the place as unresolved — NOT publish the fallback name.
 * That distinction is the whole point: a miss is a question, not an answer.
 */
export function matchKnownPlace(
  raw: string,
  known: readonly { name: string; region?: string }[],
  fallbackRegion = "",
): { name: string; region: string; matched: boolean } {
  const parsed = splitPlace(raw);
  const want = looseKey(parsed.name);
  for (const k of known) {
    if (looseKey(k.name) !== want) continue;
    const region = parsed.region || expandRegion(k.region ?? "") || fallbackRegion;
    return { name: k.name, region, matched: true };
  }
  return { name: parsed.name, region: parsed.region || fallbackRegion, matched: false };
}

/**
 * The @id a graph should use for a place.
 *
 * Wikidata's URI when the place resolved, and NOTHING otherwise — the caller
 * must then omit the reference rather than invent one. Returning a slug here
 * would quietly reintroduce the collision this module exists to prevent.
 */
export function placeSchemaId(p: PlaceRef): string | undefined {
  return p.qid ? `https://www.wikidata.org/wiki/${p.qid}` : undefined;
}

/** sameAs for a place: the two anchors a reviewer can actually check. */
export function placeSameAs(p: PlaceRef): string[] {
  const out: string[] = [];
  if (p.wikipedia) out.push(p.wikipedia);
  if (p.qid) out.push(`https://www.wikidata.org/wiki/${p.qid}`);
  return out;
}

/**
 * Record places without resolving them.
 *
 * Create-only on purpose: an existing row may carry a resolution the operator
 * made by hand, and re-running a crawl must never reset that to "unresolved".
 * Returns the ids touched, in input order, so a caller can attach pages to them.
 */
export async function notePlaces(written: readonly string[]): Promise<string[]> {
  const wanted = new Map<string, { name: string; region: string }>();
  for (const raw of written) {
    const { name, region } = splitPlace(raw);
    if (!name) continue;
    wanted.set(placeId(name, region), { name, region });
  }
  if (wanted.size === 0) return [];

  const existing = new Set((await db.placeRef.bulkGet([...wanted.keys()])).filter(Boolean).map((p) => p!.id));
  const now = Date.now();
  const fresh: PlaceRef[] = [];
  for (const [id, { name, region }] of wanted) {
    if (existing.has(id)) continue;
    fresh.push({ id, name, region, resolution: "unresolved", updatedAt: now });
  }
  if (fresh.length > 0) await db.placeRef.bulkAdd(fresh);
  return [...wanted.keys()];
}

/** Places still needing a lookup, oldest first. */
export async function unresolvedPlaces(): Promise<PlaceRef[]> {
  return db.placeRef.where("resolution").equals("unresolved").toArray();
}
