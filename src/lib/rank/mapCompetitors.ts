// ---------------------------------------------------------------------------
// Map competitors per keyword (docs/COMP-GAP-PLAN.md, Part G): the businesses of the map pack the owner chose to compare the
// client's Google Business Profile with, for one keyword. Like the organic competitors, they are CHOSEN, never assumed:
// RankLens suggests the top 5 of the newest good map check (never the client), and the owner (or Claude, after the owner's
// yes) confirms. A business is keyed by its Google cid, so one with no website still counts.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { isOwnFamily, isOwnListing, type GbpIdentity } from "../gbp/compare.ts";
import type { GbpMapItem } from "../gbp/types.ts";

/** A map-pack business chosen for a keyword. */
export interface KeywordMapCompetitor {
  /** The business's Google listing id: what the GBP reads are keyed on. */
  cid: string;
  name: string;
  /** Its website's domain, when it has one. */
  domain?: string;
  chosenBy: "user" | "claude";
  /** When it was chosen (ms). */
  since: number;
}

/** The most map competitors one keyword keeps. */
export const MAX_MAP_COMPETITORS = 10;

/** A map-pack business as suggested: its place in the check and what it is. */
export interface MapSuggestion {
  cid: string;
  name: string;
  domain?: string;
  position: number;
  category?: string;
  rating?: number;
  reviews?: number;
}

const host = (d: string | null | undefined) => String(d ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "") || undefined;

/**
 * The map pack's businesses of one check in order, the client's own listing left out, each once. A listing without a cid can't be
 * read by GBP tracking, so it is left out too (`skippedNoCid` counts them).
 */
export function suggestMapCompetitors(items: readonly GbpMapItem[], identity: GbpIdentity = {}, { top = 10 } = {}): { suggestions: MapSuggestion[]; skippedNoCid: number } {
  const out: MapSuggestion[] = [];
  const seen = new Set<string>();
  let skippedNoCid = 0;
  for (const it of [...items].filter((x) => x.type === "maps" && x.rankGroup != null).sort((a, b) => (a.rankGroup ?? 0) - (b.rankGroup ?? 0))) {
    if ((it.rankGroup as number) > top) break;
    if (isOwnFamily(it, identity)) continue;
    if (!it.cid) {
      skippedNoCid++;
      continue;
    }
    if (seen.has(it.cid)) continue;
    seen.add(it.cid);
    const domain = host(it.domain ?? it.url);
    out.push({ cid: it.cid, name: it.title ?? domain ?? it.cid, ...(domain ? { domain } : {}), position: it.rankGroup as number, ...(it.category ? { category: it.category } : {}), ...(it.ratingValue != null ? { rating: it.ratingValue } : {}), ...(it.ratingVotes != null ? { reviews: it.ratingVotes } : {}) });
  }
  return { suggestions: out, skippedNoCid };
}

/** The "use the top 5 in the map pack" pick: the first `n` suggestions, by position. */
export function topMapsPick(suggestions: readonly MapSuggestion[], n = 5): MapSuggestion[] {
  return [...suggestions].sort((a, b) => a.position - b.position).slice(0, n);
}

/**
 * Set a keyword's map competitors to exactly `picks` (each once, at most 10), keeping each kept one's `since` and `chosenBy`. The
 * client's own listing is refused.
 */
export function withMapCompetitors(
  current: readonly KeywordMapCompetitor[] | undefined,
  picks: readonly { cid: string; name?: string; domain?: string }[],
  by: "user" | "claude",
  now: number,
  identity: GbpIdentity = {},
): KeywordMapCompetitor[] {
  const out: KeywordMapCompetitor[] = [];
  for (const raw of picks) {
    const cid = String(raw.cid ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(cid)) throw new Error(`"${raw.cid}" is not a Google listing id (the cid a map check gives)`);
    if (isOwnListing({ cid, domain: raw.domain ?? null, title: raw.name ?? "" }, identity)) throw new Error(`${raw.name ?? cid} is the client's own listing`);
    if (out.some((c) => c.cid === cid)) continue;
    const kept = (current ?? []).find((c) => c.cid === cid);
    const domain = host(raw.domain);
    out.push(kept ?? { cid, name: String(raw.name ?? "").trim().slice(0, 200) || cid, ...(domain ? { domain } : {}), chosenBy: by, since: now });
  }
  if (out.length > MAX_MAP_COMPETITORS) throw new Error(`at most ${MAX_MAP_COMPETITORS} map competitors per keyword (5 is what the gap reads)`);
  return out;
}

/** A tracked keyword as far as choosing map competitors needs it. */
export interface KeywordLike {
  projectId?: string;
  query: string;
  status?: string;
  tier?: string;
  mapCompetitors?: readonly KeywordMapCompetitor[];
}

/** The main keywords: active and marked `tier: "money"`. */
export const moneyKeywords = <K extends KeywordLike>(keywords: readonly K[]): K[] => keywords.filter((k) => k && k.status !== "retired" && k.tier === "money");

export interface ChosenMapBusiness extends KeywordMapCompetitor {
  /** The main keywords that chose it. */
  keywords: string[];
}

/**
 * The map competitors chosen on the main keywords, each business once (a business chosen on many keywords is read once): the
 * ones chosen on the most keywords first, then the earliest chosen. Reading starts with these.
 */
export function chosenForMoney(keywords: readonly KeywordLike[]): ChosenMapBusiness[] {
  const by = new Map<string, ChosenMapBusiness>();
  for (const k of moneyKeywords(keywords)) {
    for (const c of k.mapCompetitors ?? []) {
      const e = by.get(c.cid);
      if (e) {
        if (!e.keywords.includes(k.query)) e.keywords.push(k.query);
        e.since = Math.min(e.since, c.since);
      } else by.set(c.cid, { ...c, keywords: [k.query] });
    }
  }
  return [...by.values()].sort((a, b) => b.keywords.length - a.keywords.length || a.since - b.since || a.name.localeCompare(b.name));
}
