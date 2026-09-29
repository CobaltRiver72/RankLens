// ---------------------------------------------------------------------------
// Place detection for the Local grid (round-5 spec, Steps 1–2) — a pure,
// dependency-free module (no Dexie, no DOM, no Node built-ins), so it can run
// in the browser's parse worker, in the main thread, and under Node from the
// MCP the same way src/lib/engine/enrich.ts already does. It does NOT replace
// parseLocation() there: that function stays exactly as it is (too many
// existing callers read its .geo shape) — this is an additive, independent
// pass with its own, richer rules, read only by the new Local pipeline.
//
// The problem this solves: many real place names are also ordinary words in
// this industry — "Mobile" (AL) vs. "mobile detailing", "Marine" (MN/IL) vs. a
// "marine detailing" service group, "Naples" (also a town in NY, and a city
// in Italy) when the client is a Naples, FL detailer. A name only becomes a
// place match when one of three things vouches for it:
//   (a) it is in the client's own state, or a state that borders it, with no
//       state word needed in the query, or
//   (b) it has an explicit state attached ("naples fl", "mobile al"), or
//   (c) it is literally on the client's own curated place list — which always
//       wins outright, no state needed, and is the only rule allowed to
//       override the guard below.
// A candidate whose every word is also a service-synonym or modifier word
// (e.g. the bare word "mobile") is rejected before it ever reaches the
// gazetteer, UNLESS it has an explicit state attached — so "mobile detailing
// naples fl" resolves to Naples, FL with "mobile" left as a modifier, never
// to Mobile, AL, while "mobile detailing mobile al" (a client who really does
// mean Mobile, AL) still resolves correctly because of the attached state.
// ---------------------------------------------------------------------------

// Relative, not "@/..." — this module is loaded directly by plain Node from
// the MCP (mcp/tools/local.mjs), which has no bundler/tsconfig path mapping
// to resolve an alias. A real (non-type-only) "@/" import here throws at
// runtime under Node even though it works fine in the Vite-built app.
import { STATE_ABBR, STATE_NAME_TO_ABBR, STATE_NEIGHBORS } from "../geo/usStates.ts";
import { COMMON_PLACE_WORDS } from "./commonWords.ts";

export interface GazetteerPlace {
  name: string; // canonical display form, e.g. "Estero"
  state: string; // uppercase 2-letter
  /** Latest Census population estimate, when known — undefined for a CDP (no annual estimate exists for one). Undefined is treated as failing the population floor, same as a real 0. */
  population?: number;
}

export interface CuratedPlace {
  name: string;
  region?: string; // uppercase 2-letter, when known
}

export type PlaceMatchVia = "curated" | "explicit-state" | "gazetteer-neighbor-state";

export interface PlaceMatch {
  name: string;
  region?: string;
  matchedVia: PlaceMatchVia;
  /** [start, end) token indices into the stop-word-stripped word list this match was found in — see tokenizeForPlaceMatch(). */
  span: [number, number];
}

export interface MatchPlaceOptions {
  curated: CuratedPlace[];
  /** Normalized place name ("estero", "fort myers") -> every state it exists in. Built once per client from the Census gazetteer slice, reused across every query in a sync/read. */
  gazetteer: Map<string, GazetteerPlace[]>;
  /** The client's own state, uppercase 2-letter — enables rule (a) and the "prefer the client's own state" tie-break. */
  clientState?: string;
  /** Every word appearing in any of the client's service synonym groups — part of the guard in step 3. */
  serviceSynonymWords: Set<string>;
  /** LOCAL_MODIFIER_WORDS (src/lib/local/modifiers.ts), or a superset including confirmed product-brand words — the rest of the guard in step 3. */
  modifierWords: Set<string>;
}

const STOPWORDS = new Set(["in", "near"]);

// Round-5 bugfix rule 3: a real city a searcher types with no state still has
// to clear a population floor to resolve on its own — "Estero" (~38k) does,
// "Hull, GA" (pop. 248) or "Protection, KS" don't. Only applies to a match
// that isn't itself vouched for another way (curated list, or an explicit
// "<place>, <state>" in the query) — those two always win regardless, same as
// before. A place with no population on file (a CDP; Census's annual
// estimates only cover incorporated places and county subdivisions) is
// treated as failing the floor, not passing it.
const POPULATION_FLOOR = 10_000;
function clearsFloor(p: GazetteerPlace): boolean {
  return (p.population ?? 0) >= POPULATION_FLOOR;
}

/** "ft myers" / "st pete" / "mt vernon" — Census's own place names spell these out in full ("Fort Myers"), so a span starting with one of these is also checked under its expanded form. */
const ABBR_PREFIX: Record<string, string> = { ft: "fort", st: "saint", mt: "mount" };

/** Lowercase, strip punctuation, drop "in"/"near" — so "ceramic coating in naples" and "ceramic coating naples" tokenize identically (spec: both count as that city). */
export function tokenizeForPlaceMatch(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w));
}

function normalizeSpan(words: string[]): string {
  return words.join(" ");
}

/** The span's normalized text, plus its "ft"/"st"/"mt"-expanded form when it starts with one of those — Census's own place names spell them out in full. */
function spanNormsToTry(spanWords: string[]): string[] {
  const norms = [normalizeSpan(spanWords)];
  const expanded = ABBR_PREFIX[spanWords[0]];
  if (expanded && spanWords.length > 1) norms.push(normalizeSpan([expanded, ...spanWords.slice(1)]));
  return norms;
}

/** Does a state name/abbreviation start at words[idx]? Tries the longest phrase first (multi-word names: "new york", "north carolina"). */
function matchStateAt(words: string[], idx: number): { abbr: string; len: number } | null {
  for (let len = Math.min(3, words.length - idx); len >= 1; len--) {
    const phrase = words.slice(idx, idx + len).join(" ");
    if (len === 1 && STATE_ABBR[phrase]) return { abbr: phrase.toUpperCase(), len: 1 };
    if (STATE_NAME_TO_ABBR[phrase]) return { abbr: STATE_NAME_TO_ABBR[phrase], len };
  }
  return null;
}

const MAX_SPAN_WORDS = 4;

/**
 * Find every place mentioned in `query`, applying the priority order above.
 * Overlapping candidates are resolved by longest matched place-name first,
 * then curated > explicit-state > gazetteer-neighbor-state.
 */
export function matchPlace(query: string, opts: MatchPlaceOptions): PlaceMatch[] {
  const words = tokenizeForPlaceMatch(query);
  const curatedByName = new Map<string, CuratedPlace>();
  for (const c of opts.curated) curatedByName.set(normalizeSpan(tokenizeForPlaceMatch(c.name)), c);

  interface Candidate extends PlaceMatch {
    priority: number;
  }
  const candidates: Candidate[] = [];

  for (let start = 0; start < words.length; start++) {
    for (let len = Math.min(MAX_SPAN_WORDS, words.length - start); len >= 1; len--) {
      const end = start + len;
      const spanWords = words.slice(start, end);
      const norms = spanNormsToTry(spanWords); // [literal, abbreviation-expanded?] — "ft myers" also tries "fort myers"
      const stateAfter = matchStateAt(words, end);

      // Rule (c): the curated list always wins, unconditionally — skip
      // everything else for this exact window.
      const curatedHit = norms.map((n) => curatedByName.get(n)).find(Boolean);
      if (curatedHit) {
        candidates.push({ name: curatedHit.name, region: curatedHit.region, matchedVia: "curated", span: [start, end], priority: len * 100 + 3 });
        continue;
      }

      // Guard: every word in this span is a service-synonym word, a modifier
      // word (e.g. the bare word "mobile"), or an ordinary English word that
      // also happens to be a gazetteer place name ("protection", "marine",
      // "how" — real false positives on real client data) — and there is no
      // state attached. This window can never become a gazetteer place.
      const allGuardWords = spanWords.every(
        (w) => opts.serviceSynonymWords.has(w) || opts.modifierWords.has(w) || COMMON_PLACE_WORDS.has(w),
      );
      if (allGuardWords && !stateAfter) continue;

      const gazHits = norms.map((n) => opts.gazetteer.get(n)).find((h) => h && h.length > 0);
      if (!gazHits || gazHits.length === 0) continue;

      if (stateAfter) {
        // Rule (b): explicit state attached — must match that exact state.
        const hit = gazHits.find((g) => g.state === stateAfter.abbr);
        if (hit) {
          candidates.push({ name: hit.name, region: hit.state, matchedVia: "explicit-state", span: [start, end + stateAfter.len], priority: len * 100 + 2 });
        }
        continue;
      }

      if (allGuardWords) continue; // no state to rescue a guarded word

      // Rule (a): no explicit state — the client's own state or a neighbor,
      // preferring the client's own state on a tie; otherwise ambiguous, so
      // no match (under-detect rather than mis-tag).
      //
      // The client's own state is often genuinely unknown (no address, no
      // service pages recorded yet — the common case on real, freshly-added
      // clients, not the exception). When it is, a name that exists in
      // exactly ONE state nationwide ("Estero" only exists in FL) still
      // resolves — there is no ambiguity to have a state opinion about, so
      // "clientState unknown" isn't a reason to drop it. A name that exists
      // in several states with no clientState to prefer between them stays
      // unmatched, same as always.
      if (!opts.clientState) {
        const nationwide = gazHits.filter(clearsFloor);
        if (nationwide.length === 1) {
          candidates.push({ name: nationwide[0].name, region: nationwide[0].state, matchedVia: "gazetteer-neighbor-state", span: [start, end], priority: len * 100 + 1 });
        }
        continue;
      }
      const inOwnState = gazHits.filter((g) => g.state === opts.clientState && clearsFloor(g));
      if (inOwnState.length === 1) {
        candidates.push({ name: inOwnState[0].name, region: inOwnState[0].state, matchedVia: "gazetteer-neighbor-state", span: [start, end], priority: len * 100 + 1 });
        continue;
      }
      if (inOwnState.length > 1) continue; // ambiguous even within the client's own state
      const neighbors = STATE_NEIGHBORS[opts.clientState] ?? [];
      const inNeighborState = gazHits.filter((g) => neighbors.includes(g.state) && clearsFloor(g));
      if (inNeighborState.length === 1) {
        candidates.push({ name: inNeighborState[0].name, region: inNeighborState[0].state, matchedVia: "gazetteer-neighbor-state", span: [start, end], priority: len * 100 + 1 });
      }
      // 0 or 2+ candidates in-state-or-neighbor: no match.
    }
  }

  // An explicit, state-qualified place always wins the whole query: if the
  // searcher named a state, that is the query's place and nothing else in it
  // counts — a query naming a real place ("naples, fl") must not also grow a
  // second, spurious place from an unrelated word elsewhere in the same
  // query (the nationwide-unambiguous fallback is the usual source of that).
  // Two explicit-state mentions in one query (rare — two named locations)
  // both still count, since they don't compete with each other.
  const explicitOnly = candidates.filter((c) => c.matchedVia === "explicit-state");
  let pool = explicitOnly;
  if (pool.length === 0) {
    // No explicit state anywhere in the query: at most ONE place total,
    // still the single best-priority candidate (longest span, then curated
    // over the gazetteer fallback) — not every non-overlapping match.
    const best = candidates.slice().sort((a, b) => b.priority - a.priority || a.span[0] - b.span[0])[0];
    pool = best ? [best] : [];
  }

  // Resolve overlaps within the pool: highest priority (longest span, then
  // rule order) wins; a chosen span marks its words used so nothing else can
  // claim them (only matters for 2+ explicit-state mentions).
  pool.sort((a, b) => b.priority - a.priority || a.span[0] - b.span[0]);
  const used = new Array(words.length).fill(false);
  const chosen: PlaceMatch[] = [];
  for (const c of pool) {
    let overlaps = false;
    for (let i = c.span[0]; i < Math.min(c.span[1], words.length); i++) {
      if (used[i]) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;
    chosen.push({ name: c.name, region: c.region, matchedVia: c.matchedVia, span: c.span });
    for (let i = c.span[0]; i < Math.min(c.span[1], words.length); i++) used[i] = true;
  }
  chosen.sort((a, b) => a.span[0] - b.span[0]);
  return chosen;
}
