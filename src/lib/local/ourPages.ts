// ---------------------------------------------------------------------------
// Which of the client's real pages (db.sitePage) is "the" page for a
// place×service cell — the join the Local grid needs between its own cells
// and the site's actual inventory, for the "our page" field and the
// wrong-page/demand-no-page flags.
//
// Reuses learnPrefixes() (src/lib/schema/pageKinds.ts), the same
// location-page-prefix learning placesForProject() already uses, rather than
// re-deriving it. Pure — usable from the app and, once its inputs are
// fetched over HTTP, from the MCP.
// ---------------------------------------------------------------------------

// Relative — see matchPlace.ts's own note: this module is loaded directly by
// plain Node from the MCP, which does not resolve "@/..." aliases.
import { learnPrefixes } from "../schema/pageKinds.ts";
import { STATE_ABBR } from "../geo/usStates.ts";
import type { LocalService } from "./enrichLocal.ts";
import type { OurPageInfo } from "./grid.ts";
import type { CuratedPlace, GazetteerPlace } from "./matchPlace.ts";

export interface OurPagesSitePage {
  url: string;
  kind?: string;
}

export function pathSegments(url: string): string[] {
  try {
    return new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return [];
  }
}

/** "estero-fl" -> {name: "estero", state: "FL"}. "estero" (no suffix) -> {name: "estero"}. A real slug convention ("/area-we-serve/estero-fl/") puts the state right on the place segment — the gazetteer's own name doesn't include it, so it has to come off before the lookup, not after. */
export function splitTrailingState(seg: string): { name: string; state?: string } {
  const m = /^(.*)-([a-z]{2})$/i.exec(seg);
  const abbr = m?.[2]?.toLowerCase();
  if (m && abbr && STATE_ABBR[abbr]) return { name: m[1], state: abbr.toUpperCase() };
  return { name: seg };
}

function matchService(text: string, services: readonly LocalService[]): string | undefined {
  const norm = text.replace(/-/g, " ").toLowerCase();
  let best: string | undefined;
  let bestLen = 0;
  for (const s of services) {
    for (const syn of s.synonyms) {
      if (syn.length > bestLen && norm.includes(syn.toLowerCase())) {
        bestLen = syn.length;
        best = s.name;
      }
    }
  }
  return best;
}

/**
 * A location HUB page with no trailing service segment ("/estero/") is
 * deliberately never an OurPageInfo entry — it isn't the right page for any
 * ONE service, which is exactly why Google showing it for a service query is
 * a real wrong-page flag (acceptance criterion 4's Estero-hub case), not a
 * false positive from this function guessing too eagerly.
 */
export function deriveOurPages(
  sitePages: readonly OurPagesSitePage[],
  services: readonly LocalService[],
  places: readonly { name: string; region: string }[],
): OurPageInfo[] {
  const prefixes = learnPrefixes(sitePages.map((p) => p.url));
  const placeByNorm = new Map(places.map((p) => [p.name.toLowerCase(), p]));
  const out: OurPageInfo[] = [];

  for (const page of sitePages) {
    const segs = pathSegments(page.url);
    if (!segs.length) continue;

    if (page.kind === "location" && prefixes.location) {
      const at = segs.indexOf(prefixes.location);
      const placeSeg = at >= 0 ? segs[at + 1] : undefined;
      const serviceSeg = at >= 0 ? segs[at + 2] : undefined;
      if (!placeSeg || !serviceSeg) continue;
      // "estero-fl" (state on the same segment) and "estero" (a separate
      // segment breaks it out, or there is no state in the slug at all) are
      // both real conventions — strip a trailing state before the lookup,
      // not after, since the gazetteer's own name never includes it.
      const place = placeByNorm.get(splitTrailingState(placeSeg).name.replace(/-/g, " ").toLowerCase());
      const service = matchService(serviceSeg, services);
      if (place && service) out.push({ service, place: place.name, region: place.region, url: page.url });
      continue;
    }

    if (page.kind === "service") {
      const service = matchService(segs[segs.length - 1] ?? "", services);
      if (service) out.push({ service, url: page.url }); // place-less: the canonical page
    }
  }
  return out;
}

/**
 * Every place named by one of the client's own location pages — round-5
 * report rule 6: "places that have one of the client's own city pages... are
 * IN the service area." Unlike deriveOurPages() above, this does NOT require
 * the place to already be on a known list — it looks the page's place
 * segment up in the gazetteer directly, so a page for a city nobody has
 * curated yet still counts (e.g. SFSC's real site has pages for Naples and
 * Marco Island, neither of which was ever added to its curated place list).
 * A HUB page with no service segment still counts here, unlike
 * deriveOurPages() — a page naming the city at all is real evidence the
 * business serves it, whether or not it breaks the city down by service.
 */
export function deriveServiceAreaPlaces(
  sitePages: readonly OurPagesSitePage[],
  gazetteer: ReadonlyMap<string, GazetteerPlace[]>,
  clientState: string | undefined,
): CuratedPlace[] {
  const prefixes = learnPrefixes(sitePages.map((p) => p.url));
  const out = new Map<string, CuratedPlace>(); // dedupe by name|region
  for (const page of sitePages) {
    if (page.kind !== "location" || !prefixes.location) continue;
    const segs = pathSegments(page.url);
    const at = segs.indexOf(prefixes.location);
    const placeSeg = at >= 0 ? segs[at + 1] : undefined;
    if (!placeSeg) continue;
    // "estero-fl" (state on the same segment, as SFSC's own site actually
    // does it) and "estero" (a separate segment breaks it out, or there is
    // no state in the slug) are both real conventions.
    const split = splitTrailingState(placeSeg);
    const norm = split.name.replace(/-/g, " ").toLowerCase();
    const hits = gazetteer.get(norm);
    if (!hits || hits.length === 0) continue;
    const preferState = split.state || clientState;
    const hit = hits.length === 1 ? hits[0] : (preferState && hits.find((h) => h.state === preferState)) || undefined;
    if (!hit) continue; // ambiguous nationwide and not resolvable to a known state — skip rather than guess
    out.set(`${hit.name.toLowerCase()}|${hit.state.toLowerCase()}`, { name: hit.name, region: hit.state });
  }
  return [...out.values()];
}
