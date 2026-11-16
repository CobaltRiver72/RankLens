// ---------------------------------------------------------------------------
// Competitors per keyword (docs/COMPETITOR-PLAN.md, Phase 1).
//
// Competitors are CHOSEN, never assumed: RankLens suggests the domains that
// rank in the stored top 10 (directories and social sites marked as such, the
// client's own domain left out), and the user or Claude confirms. A domain
// chosen once is offered again for the client's other keywords.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";
import { wrappedDomain } from "../serp/goto.ts";

export interface KeywordCompetitor {
  domain: string;
  chosenBy: "user" | "claude";
  /** When it was chosen (ms). */
  since: number;
}

/** A result as the market store and serpCheck both hold it. */
export interface RankedItem {
  type: string;
  rankGroup?: number;
  domain?: string;
  url?: string;
  title?: string;
  /** Businesses (local pack, maps, Local Finder, Local Services Ads). */
  cid?: string;
  phone?: string;
  ratingValue?: number;
  ratingVotes?: number;
}

/**
 * Sites that rank for nearly every local keyword without being a business that
 * competes for the job: suggested last and marked, never left out (a user may
 * still want to beat Yelp's list page).
 */
const DIRECTORIES = [
  "yelp.com", "facebook.com", "instagram.com", "youtube.com", "tiktok.com", "reddit.com", "linkedin.com", "x.com", "twitter.com",
  "yellowpages.com", "bbb.org", "angi.com", "angieslist.com", "homeadvisor.com", "thumbtack.com", "nextdoor.com", "mapquest.com",
  "tripadvisor.com", "houzz.com", "porch.com", "bark.com", "manta.com", "superpages.com", "chamberofcommerce.com", "wikipedia.org",
  "amazon.com", "google.com", "apple.com", "expertise.com", "threebestrated.com", "birdeye.com", "groupon.com",
  // Job, gift-card, photo, Q&A and listing sites that rank for local service searches (seen on the SFSC pilot).
  "indeed.com", "giftly.com", "flickr.com", "pinterest.com", "quora.com", "bestcarwashfinders.com", "localcarwashes.net", "allisfast.com",
];
/** Enthusiast forums and owners' clubs: they rank, but nobody hires them. */
const FORUM_RE = /forum|motorsclub|ownersclub|bimmerpost|autogeek/;

/** The registrable-ish domain a result belongs to, normalised the way the app keys clients. */
export function domainOf(it: { domain?: string; url?: string }): string | undefined {
  // A result wrapped as google.com/goto?url=... belongs to the site it points to (FIX 21), not to google.com.
  return wrappedDomain(it) ?? normalizeDomain(it.domain) ?? normalizeDomain(it.url);
}

export function isDirectory(domain: string): boolean {
  const d = normalizeDomain(domain) ?? domain;
  return DIRECTORIES.some((x) => d === x || d.endsWith(`.${x}`)) || d.split(".").some((part) => FORUM_RE.test(part));
}

/** A domain's best organic position in a check, or null when it isn't in the results read. */
export function positionOf(items: readonly RankedItem[], domain: string): number | null {
  const want = normalizeDomain(domain);
  if (!want) return null;
  let best: number | null = null;
  for (const it of items) {
    if (it.type !== "organic" || it.rankGroup == null) continue;
    const d = domainOf(it);
    if (d === want || (d && d.endsWith(`.${want}`))) best = best === null ? it.rankGroup : Math.min(best, it.rankGroup);
  }
  return best;
}

/** The domains in the top `n` organic results, in order, each once. */
export function topDomains(items: readonly RankedItem[], n = 4): { domain: string; position: number; url?: string; title?: string }[] {
  const out: { domain: string; position: number; url?: string; title?: string }[] = [];
  const seen = new Set<string>();
  for (const it of [...items].filter((x) => x.type === "organic" && x.rankGroup != null).sort((a, b) => (a.rankGroup ?? 0) - (b.rankGroup ?? 0))) {
    const d = domainOf(it);
    if (!d || seen.has(d)) continue;
    seen.add(d);
    out.push({ domain: d, position: it.rankGroup as number, ...(it.url ? { url: it.url } : {}), ...(it.title ? { title: it.title } : {}) });
    if (out.length >= n) break;
  }
  return out;
}

export interface CompetitorSuggestion {
  domain: string;
  position: number;
  directory: boolean;
  /** Already chosen for another of the client's keywords. */
  knownForClient: boolean;
  chosen: boolean;
}

/**
 * Suggestions for one keyword from its latest check: the top 10's domains
 * without the client's own, real businesses first, then directories.
 */
export function suggestCompetitors(
  items: readonly RankedItem[],
  o: { clientDomain?: string; chosen?: readonly KeywordCompetitor[]; clientCompetitors?: readonly string[]; top?: number },
): CompetitorSuggestion[] {
  const own = normalizeDomain(o.clientDomain);
  const chosen = new Set((o.chosen ?? []).map((c) => c.domain));
  const known = new Set((o.clientCompetitors ?? []).map((d) => normalizeDomain(d) ?? d));
  return topDomains(items, o.top ?? 10)
    .filter((t) => !own || (t.domain !== own && !t.domain.endsWith(`.${own}`)))
    .map((t) => ({ domain: t.domain, position: t.position, directory: isDirectory(t.domain), knownForClient: known.has(t.domain), chosen: chosen.has(t.domain) }))
    .sort((a, b) => Number(a.directory) - Number(b.directory) || a.position - b.position);
}

/** The "use the top 5 organic" pick: the first `n` suggestions that are real businesses (no directory or social site, never the client), by position. */
export function topOrganicPick(suggestions: readonly CompetitorSuggestion[], n = 5): string[] {
  return suggestions.filter((s) => !s.directory).sort((a, b) => a.position - b.position).slice(0, n).map((s) => s.domain);
}

/** Set a keyword's competitors to exactly `domains` (normalised, each once, at most 10), keeping each kept one's `since` and `chosenBy`. */
export function withCompetitors(current: readonly KeywordCompetitor[] | undefined, domains: readonly string[], by: "user" | "claude", now: number, clientDomain?: string): KeywordCompetitor[] {
  const own = normalizeDomain(clientDomain);
  const out: KeywordCompetitor[] = [];
  for (const raw of domains) {
    const d = normalizeDomain(raw);
    if (!d) throw new Error(`"${raw}" is not a domain`);
    if (own && d === own) throw new Error(`${d} is the client's own site`);
    if (out.some((c) => c.domain === d)) continue;
    out.push((current ?? []).find((c) => c.domain === d) ?? { domain: d, chosenBy: by, since: now });
  }
  if (out.length > 10) throw new Error("at most 10 competitors per keyword (3–4 is what the plan reads)");
  return out;
}

/**
 * The client's competitor list and every keyword's list WITHOUT one domain: what "Stop watching" (app) and unchoose_competitor (MCP) write.
 * Nothing about the competitor is deleted: its checks, imported backlinks and history stay, and choosing it again brings it back.
 * Before 2026-10-29 nothing took a domain off the client's list: the MCP "removed" a competitor from keywords only, and every
 * Competitors screen (which reads the client's list) still showed it.
 */
export function withoutCompetitor<K extends { competitors?: KeywordCompetitor[] }>(
  clientList: readonly string[] | undefined,
  keywords: readonly K[],
  domain: string,
): { clientList: string[]; keywords: { keyword: K; competitors: KeywordCompetitor[] }[]; wasListed: boolean } {
  const want = normalizeDomain(domain) ?? domain.trim().toLowerCase();
  const same = (d: string) => (normalizeDomain(d) ?? d) === want;
  const list = clientList ?? [];
  return {
    clientList: list.filter((d) => !same(d)),
    keywords: keywords.filter((k) => (k.competitors ?? []).some((c) => same(c.domain))).map((k) => ({ keyword: k, competitors: (k.competitors ?? []).filter((c) => !same(c.domain)) })),
    wasListed: list.some(same),
  };
}
