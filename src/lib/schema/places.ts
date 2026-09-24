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
import { companionPost } from "@/lib/backlinks/companionClient";
import { PartialJobError, pollDomainJob, type ProgressFn } from "@/lib/backlinks/domainMetrics";
import { learnPrefixes } from "@/lib/schema/pageKinds";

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

/**
 * Words that are never part of a place's name.
 *
 * A minimal copy of the idea behind NOT_CITY_WORDS in src/lib/engine/enrich.ts,
 * which that file does not export. Sixteen state codes are also English words,
 * and a location page's slug is often a phrase rather than a town: "tinting
 * near me" was read as the town "Tinting Near" in MAINE, and on a client with
 * no address such slugs can outvote its real state when the region is
 * inferred. Only words that cannot appear in a US town's name are listed —
 * enrich's own list has "mobile" and "price", and Mobile and Price are real
 * cities — so any one of these in front of a trailing code means the code is
 * not a state.
 */
const NOT_PLACE_WORDS = new Set([
  "near", "tint", "tinting", "detail", "detailing", "ceramic", "coating", "coatings", "ppf",
  "wrap", "wraps", "film", "films", "repair", "repairs", "service", "services", "best", "cheap",
  "cost", "pricing", "quote", "quotes", "reviews", "scratch", "scratches", "swirl", "swirls",
  "polish", "polishing", "correction", "headlight", "headlights", "windshield",
]);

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
    const before = tail[1].trim();
    const phrase = before.toLowerCase().split(/[\s-]+/).some((w) => NOT_PLACE_WORDS.has(w));
    if (STATE_ABBR[abbr] && before && !phrase) return { name: titleCase(before), region: STATE_ABBR[abbr] };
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

  // One transaction, because the read and the write together ARE the check.
  // This runs from a UI effect that can fire twice, and two callers that both
  // read an empty table would both insert — the second failing with a
  // ConstraintError. seedBrands had exactly this bug.
  await db.transaction("rw", db.placeRef, async () => {
    const existing = new Set((await db.placeRef.bulkGet([...wanted.keys()])).filter(Boolean).map((p) => p!.id));
    const now = Date.now();

    // Every new row starts unresolved — INCLUDING one whose region has only
    // just been learned.
    //
    // This used to carry a no-region row's resolution across to the new key
    // and delete the original, so that typing in a client's state would not
    // cost the places it had already resolved. But this table is SHARED, and
    // the no-region row was matched by name alone: a Missouri client could
    // inherit another client's "Springfield", picked by hand as Springfield,
    // Illinois — so merely opening one client's Schema tab moved Illinois's
    // Wikidata id and county onto the Missouri row and deleted the other
    // client's answer.
    // A pick made with no state is not evidence about the state now recorded,
    // for this client or any other. The lookup that replaces it is one request
    // for the whole state, and the old row stays with whoever it belongs to.
    const fresh: PlaceRef[] = [];
    for (const [id, { name, region }] of wanted) {
      if (existing.has(id)) continue;
      fresh.push({ id, name, region, resolution: "unresolved", updatedAt: now });
    }
    if (fresh.length > 0) await db.placeRef.bulkAdd(fresh);
  });
  return [...wanted.keys()];
}

/** Places still needing a lookup, oldest first. */
export async function unresolvedPlaces(): Promise<PlaceRef[]> {
  return db.placeRef.where("resolution").equals("unresolved").toArray();
}

// --- resolution --------------------------------------------------------------

/** What the companion answers for one place. */
interface ResolveResult {
  id: string;
  status: "resolved" | "ambiguous" | "none" | "error";
  qid?: string;
  containedIn?: string;
  counties?: string[];
  latitude?: number;
  longitude?: number;
  wikipedia?: string;
  candidates?: PlaceCandidate[];
  error?: string;
}

/**
 * Every place this client serves, as written, from both places it is recorded.
 *
 * The curated list is the operator's own spelling and is authoritative for
 * NAMES. Location-page slugs are included because a client often has pages for
 * towns nobody added to the list — but a slug only ever contributes a place
 * that the curated list does not already answer for, and matchKnownPlace keeps
 * the operator's spelling whenever the two describe the same town.
 */
export async function placesForProject(projectId: string): Promise<{ written: string[]; region: string }> {
  const project = await db.project.get(projectId);
  const curated = (project?.cities ?? []).filter(Boolean);

  const pages = await db.sitePage.where("projectId").equals(projectId).toArray();

  // The city is the segment immediately AFTER this site's location prefix, not
  // the last segment of the path. Real location pages nest:
  //     /locations/carolina-beach/
  //     /locations/carolina-beach/window-tinting/
  // and taking the last segment turns the second one into a town called "Window
  // Tinting" — the same mistake the old generator made, which is how service
  // phrases ended up published as Place entities. The prefix is learned from
  // the site's own URLs rather than hardcoded, because it is /locations/ on one
  // client and /location/ or /service-areas/ on the next.
  const prefixes = learnPrefixes(pages.map((p) => p.url));
  const slugs = pages
    .filter((p) => p.kind === "location")
    .map((p) => {
      let segs: string[];
      try {
        segs = new URL(p.url).pathname.split("/").filter(Boolean);
      } catch {
        return "";
      }
      const at = prefixes.location ? segs.indexOf(prefixes.location) : -1;
      const seg = at >= 0 ? segs[at + 1] : segs[segs.length - 1];
      return (seg ?? "").replace(/-/g, " ");
    })
    .filter(Boolean);

  // The state the client actually trades in: what they recorded, or failing
  // that what their own writing implies. Never invented.
  const region = expandRegion(project?.business?.addressRegion ?? "") || inferRegion([...curated, ...slugs]);

  // The curated entries are split first, so "McKinney, TX" is matched as
  // "McKinney" rather than as the literal string with its state attached —
  // which could never equal a slug and so let the slug win the name.
  const known = curated.map((c) => {
    const { name } = splitPlace(c);
    return { name: name || c };
  });
  const out = new Map<string, string>();
  for (const raw of [...curated, ...slugs]) {
    const m = matchKnownPlace(raw, known, region);
    if (!m.name) continue;
    out.set(placeId(m.name, m.region), m.region ? `${m.name}, ${m.region}` : m.name);
  }
  return { written: [...out.values()], region };
}

/**
 * Resolve a client's places against Wikidata, and store what comes back.
 *
 * Fill-only against what is already known: a row the operator resolved by hand
 * is "manual" and is left exactly as it is, because a lookup is not entitled to
 * overrule a person. Everything else is written with the status the companion
 * reported — "ambiguous" keeps its candidates so the choice can be made later,
 * and "none" is recorded as a real answer rather than retried forever.
 */
export async function resolveProjectPlaces(
  projectId: string,
  onProgress?: ProgressFn,
): Promise<{ asked: number; resolved: number; ambiguous: number; none: number; failed: number }> {
  const { written } = await placesForProject(projectId);
  if (written.length === 0) return { asked: 0, resolved: 0, ambiguous: 0, none: 0, failed: 0 };

  await notePlaces(written);

  const rows = (await db.placeRef.bulkGet(written.map((w) => placeIdOf(w)))).filter(Boolean) as PlaceRef[];
  // Already-resolved places are not re-asked. Only what has never been looked
  // up, what came back ambiguous, or what failed — re-querying a settled answer
  // costs a request and risks replacing a good value with a worse one.
  const pending = rows.filter((r) => r.resolution === "unresolved" || r.resolution === "ambiguous");
  if (pending.length === 0) return { asked: 0, resolved: 0, ambiguous: 0, none: 0, failed: 0 };

  onProgress?.(1, `Looking up ${pending.length} place(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "entity-resolve",
    items: pending.map((p) => ({ id: p.id, name: p.name, region: p.region })),
  });

  try {
    const status = await pollDomainJob<ResolveResult>(jobId, onProgress, "Resolving");
    return await storeResolutions(status.results);
  } catch (e) {
    if (e instanceof PartialJobError && e.results.length > 0) {
      const kept = await storeResolutions(e.results as ResolveResult[]);
      throw new PartialJobError(`${e.message} Kept ${kept.resolved} resolution(s).`, e.results, e.total);
    }
    throw e;
  }
}

async function storeResolutions(results: readonly ResolveResult[]) {
  const ids = results.map((r) => r.id);
  const current = await db.placeRef.bulkGet(ids);
  const now = Date.now();
  const updates: PlaceRef[] = [];
  const count = { asked: results.length, resolved: 0, ambiguous: 0, none: 0, failed: 0 };

  results.forEach((r, i) => {
    const was = current[i];
    if (!was || was.resolution === "manual") return;
    if (r.status === "error") { count.failed++; return; }
    if (r.status === "resolved") count.resolved++;
    else if (r.status === "ambiguous") count.ambiguous++;
    else count.none++;

    updates.push({
      ...was,
      resolution: r.status === "resolved" ? "resolved" : r.status === "ambiguous" ? "ambiguous" : "none",
      qid: r.qid,
      containedIn: r.containedIn,
      latitude: r.latitude,
      longitude: r.longitude,
      wikipedia: r.wikipedia,
      candidates: r.status === "ambiguous" ? r.candidates : undefined,
      checkedAt: now,
      updatedAt: now,
    });
  });

  if (updates.length > 0) await db.placeRef.bulkPut(updates);
  return count;
}

/**
 * Take a pick back.
 *
 * The undo for choosePlace, which had none: a pick is "manual", the one state
 * no lookup may overrule, so a mis-click on the wrong Springfield stayed
 * published until somebody edited the database. Back to unresolved — the next
 * lookup asks again and offers the choice again. The row is shared, so this
 * takes the pick back for every client that serves the place, exactly as the
 * pick itself was made for all of them.
 */
export async function resetPlace(id: string): Promise<void> {
  const row = await db.placeRef.get(id);
  if (!row || row.resolution !== "manual") return;
  await db.placeRef.put({
    id: row.id,
    name: row.name,
    region: row.region,
    country: row.country,
    resolution: "unresolved",
    updatedAt: Date.now(),
  });
}

/** The operator picking one of several candidates. Becomes "manual", so no
 *  later lookup may quietly overrule it. */
export async function choosePlace(id: string, qid: string): Promise<void> {
  const row = await db.placeRef.get(id);
  if (!row) return;
  const pick = (row.candidates ?? []).find((c) => c.qid === qid);
  await db.placeRef.put({
    ...row,
    resolution: "manual",
    qid,
    containedIn: pick?.containedIn ?? row.containedIn,
    latitude: pick?.latitude ?? row.latitude,
    longitude: pick?.longitude ?? row.longitude,
    wikipedia: pick?.wikipedia ?? row.wikipedia,
    candidates: undefined,
    updatedAt: Date.now(),
  });
}
