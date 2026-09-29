// ---------------------------------------------------------------------------
// Per-query enrichment for the Local grid (round-5 rebuild) — place, service,
// modifiers, competitor and brand tagging, all in one pass over one query
// string. Pure and dependency-free, same constraint as src/lib/engine/enrich.ts,
// so it can run in the browser worker, the main thread, and under Node from
// the MCP.
//
// Deliberately additive: does NOT touch parseLocation()/enrichQuery()/.geo in
// enrich.ts. Too many existing consumers (Keywords, DetailDrawer,
// keywords_by_city, every sync path) read that shape, and it has been
// hardened through several rounds of real-query bug fixes — this is an
// independent pass, read only by the Local pipeline, called at read time over
// whatever window is being viewed (like findCannibalisation()), not wired
// into sync/import.
// ---------------------------------------------------------------------------

// Relative — see matchPlace.ts's own note: this module is loaded directly by
// plain Node from the MCP, which does not resolve "@/..." aliases.
import { matchPlace, type CuratedPlace, type GazetteerPlace, type PlaceMatchVia } from "./matchPlace.ts";
import { LOCAL_MODIFIER_WORDS, matchModifiers, type ModifierCategory } from "./modifiers.ts";

// The spec's own closed set for the Implicit Local bucket — distinct from
// enrich.ts's NEAR_ME, which is broader (also "closest", "in my area") and
// serves a different purpose there (INTENT classification, not a grid bucket).
const IMPLICIT_LOCAL_RE = /\bnear\s?me\b|\bnearby\b|\bclose\s+to\s+me\b|\bopen\s?now\b/i;

export interface LocalService {
  name: string;
  synonyms: string[];
}

export interface LocalEnrichOptions {
  curatedPlaces: CuratedPlace[];
  /** Normalized place name -> every state it exists in — see matchPlace()'s MatchPlaceOptions. */
  gazetteer: Map<string, GazetteerPlace[]>;
  clientState?: string;
  services: LocalService[];
  /** e.g. makePhraseMatcher(project.competitorNames) — see matchModifiers-style helper in matchPlace's guard, reused generically. */
  competitorMatcher: (query: string) => boolean;
  /** The existing makeBrandMatcher(project.brandTerms) from enrich.ts, reused verbatim. */
  brandMatcher: (query: string) => boolean;
}

export interface LocalEnrichment {
  place?: { name: string; region?: string; matchedVia: PlaceMatchVia };
  implicitLocal: boolean;
  service?: string;
  modifiers: { category: ModifierCategory; key: string }[];
  competitor: boolean;
  branded: boolean;
  /** A real gazetteer place was matched, but it isn't on the client's own curated list yet. */
  outsideServiceArea: boolean;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function samePlace(a: { name: string; region?: string }, b: { name: string; region?: string }): boolean {
  if (a.name.trim().toLowerCase() !== b.name.trim().toLowerCase()) return false;
  if (!a.region) return true; // a curated entry with no recorded region matches by name alone
  return a.region.trim().toLowerCase() === (b.region ?? "").trim().toLowerCase();
}

export function enrichLocal(query: string, opts: LocalEnrichOptions): LocalEnrichment {
  const lower = query.toLowerCase();
  const implicitLocal = IMPLICIT_LOCAL_RE.test(lower);
  const competitor = opts.competitorMatcher(query);
  const branded = opts.brandMatcher(query);

  const serviceSynonymWords = new Set<string>();
  for (const s of opts.services) for (const syn of s.synonyms) for (const w of syn.toLowerCase().split(/\s+/).filter(Boolean)) serviceSynonymWords.add(w);

  const matches = matchPlace(query, {
    curated: opts.curatedPlaces,
    gazetteer: opts.gazetteer,
    clientState: opts.clientState,
    serviceSynonymWords,
    modifierWords: LOCAL_MODIFIER_WORDS,
  });
  // A query naming two places (rare in this industry's real query data) takes
  // its first, leftmost one — the grid buckets each query into exactly one
  // place×service cell, and the alternative (splitting one query across two
  // cells) would double-count its demand.
  const first = matches[0];
  const place = first ? { name: first.name, region: first.region, matchedVia: first.matchedVia } : undefined;
  const outsideServiceArea = !!place && !opts.curatedPlaces.some((c) => samePlace(c, place));

  // Longest matching synonym wins — "paint protection film" beats a shorter
  // accidental overlap, the same "most specific match wins" idea matchPlace()
  // already applies to place spans.
  let service: string | undefined;
  let bestLen = 0;
  for (const s of opts.services) {
    for (const syn of s.synonyms) {
      if (!syn.trim()) continue;
      const re = new RegExp(`\\b${escapeRegExp(syn.toLowerCase())}\\b`, "i");
      if (syn.length > bestLen && re.test(lower)) {
        bestLen = syn.length;
        service = s.name;
      }
    }
  }

  return {
    place,
    implicitLocal,
    service,
    modifiers: matchModifiers(query),
    competitor,
    branded,
    outsideServiceArea,
  };
}
