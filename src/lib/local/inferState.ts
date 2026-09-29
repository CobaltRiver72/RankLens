// ---------------------------------------------------------------------------
// The client's own state, when nothing was ever configured for it (round-5
// report rule 5) — real production testing found SFSC, an obviously
// Naples/Estero/Fort Myers, FL business, coming back with clientState: null,
// because it has no business address on file at all. Two signals, in order:
//
//   1. Its own city-page URLs — a deliberate choice by whoever built the
//      site ("/area-we-serve/estero-fl/" names the state right in the slug).
//   2. Failing that, which state the client's OWN local search demand
//      actually clusters in — a first pass over its queries with no known
//      state (so only explicit-state and nationwide-unambiguous matches
//      resolve), tallied by impressions.
//
// Relative imports with explicit ".ts" — this module is loaded directly by
// plain Node from the MCP, which does not resolve "@/..." aliases (see
// matchPlace.ts's own note).
// ---------------------------------------------------------------------------

import { learnPrefixes } from "../schema/pageKinds.ts";
import { matchPlace, type GazetteerPlace } from "./matchPlace.ts";
import { STATE_ABBR } from "../geo/usStates.ts";

export interface InferStateSitePage {
  url: string;
  kind?: string;
}

export interface InferStateQueryRow {
  query: string;
  impressions: number;
}

function pathSegments(url: string): string[] {
  try {
    return new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return [];
  }
}

function topEntry(votes: ReadonlyMap<string, number>): string | undefined {
  let best: string | undefined;
  let bestN = 0;
  for (const [k, n] of votes) {
    if (n > bestN) {
      bestN = n;
      best = k;
    }
  }
  return best;
}

export function inferClientState(
  sitePages: readonly InferStateSitePage[],
  queryRows: readonly InferStateQueryRow[],
  gazetteer: ReadonlyMap<string, GazetteerPlace[]>,
  serviceSynonymWords: ReadonlySet<string>,
  modifierWords: ReadonlySet<string>,
): string | undefined {
  // Signal 1: a trailing "-<state>" on the location page's own place segment.
  const prefixes = learnPrefixes(sitePages.map((p) => p.url));
  const urlVotes = new Map<string, number>();
  for (const page of sitePages) {
    if (page.kind !== "location" || !prefixes.location) continue;
    const segs = pathSegments(page.url);
    const at = segs.indexOf(prefixes.location);
    const seg = at >= 0 ? segs[at + 1] : undefined;
    if (!seg) continue;
    const m = /-([a-z]{2})$/i.exec(seg);
    const abbr = m?.[1]?.toLowerCase();
    if (abbr && STATE_ABBR[abbr]) urlVotes.set(abbr.toUpperCase(), (urlVotes.get(abbr.toUpperCase()) ?? 0) + 1);
  }
  const fromUrls = topEntry(urlVotes);
  if (fromUrls) return fromUrls;

  // Signal 2: a first pass with no known state — only explicit-state and
  // nationwide-unambiguous matches resolve at all — tallied by impressions.
  const impressionVotes = new Map<string, number>();
  for (const row of queryRows) {
    const matches = matchPlace(row.query, {
      curated: [],
      gazetteer: gazetteer as Map<string, GazetteerPlace[]>,
      clientState: undefined,
      serviceSynonymWords: serviceSynonymWords as Set<string>,
      modifierWords: modifierWords as Set<string>,
    });
    for (const m of matches) if (m.region) impressionVotes.set(m.region, (impressionVotes.get(m.region) ?? 0) + row.impressions);
  }
  return topEntry(impressionVotes);
}
