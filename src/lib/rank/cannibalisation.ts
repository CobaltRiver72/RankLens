// ---------------------------------------------------------------------------
// Keyword cannibalisation: two or more of a client's pages competing for the
// same keyword, so Google splits the impressions between them (and often
// swaps which one it shows) instead of ranking one page well.
//
// Read from Search Console's keyword × page rows for a range, which only the
// lifetime store has: a standard export has no keyword ↔ page link.
//
// A page COMPETES for a keyword when it takes a real share of the keyword's
// impressions (minPageShare, default 10%, and at least minPageImpressions) at a
// position that is still in the running (maxPosition, default 30). A keyword
// is CANNIBALISED when two or more pages compete. Different spellings of one
// URL (a #fragment for a sitelink, a query string, www or not) are one page.
//
// A Google Business Profile's website link (the homepage tagged
// ?utm_source=GBP and the like) is not an organic page: it is the map-pack
// listing, usually at #1, reported by Search Console as its own URL. A service
// page ranking organically under it is not being cannibalised — both on one
// results page is more of the page, not less — so profile links are kept out
// of the competition (unless includeBusinessProfile) and the keyword just says
// it also shows in the map pack.
//
// For each keyword: how the impressions split, the best page, and — when the
// operator has said which page should win (a tracked keyword's or a Game Plan
// item's target page) — whether that page is the one winning. Across
// keywords: the PAIRS of pages that keep competing, which is the decision
// (merge them, or make them about different things).
//
// Shared by the Cannibalisation screen and the MCP's cannibalisation_report.
// Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

import { pageKey } from "./trackedPositions.ts";

export interface QueryPageInput {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  /** Impression-weighted average position of this page for this keyword over the range. */
  position: number;
}

export interface CannibalOptions {
  /** A keyword needs this many impressions in the range to be judged at all. Default 20. */
  minQueryImpressions?: number;
  /** A page competes when it has at least this share of the keyword's impressions. Default 0.1. */
  minPageShare?: number;
  /** …and at least this many impressions. Default 5. */
  minPageImpressions?: number;
  /** …at an average position no worse than this. Default 30. */
  maxPosition?: number;
  /** Branded keywords are left out unless includeBranded (a brand search reaching several pages is normal). */
  isBranded?: (query: string) => boolean;
  includeBranded?: boolean;
  isExcludedQuery?: (query: string) => boolean;
  isExcludedPage?: (page: string) => boolean;
  /** The page the operator intends to win this keyword, if one is set. */
  targetFor?: (query: string) => string | undefined;
  /** Count a Business Profile link (the map-pack listing) as a competing page. Default false. */
  includeBusinessProfile?: boolean;
}

/** utm values a Business Profile's website link is tagged with: GBP, GMB, google business (profile), google my business, maps. */
const PROFILE_TAG = /(?:^|[^a-z])(gbp|gmb|google[-_ +]?my[-_ +]?business|google[-_ +]?business(?:[-_ +]?profile)?|business[-_ +]?profile|google[-_ +]?maps|maps)(?:[^a-z]|$)/i;

/** A Google Business Profile website link: a utm_source/medium/campaign naming the profile. */
export function isBusinessProfileUrl(url: string): boolean {
  const q = url.indexOf("?");
  if (q === -1) return false;
  for (const part of url.slice(q + 1).split("#")[0].split("&")) {
    const [k, v = ""] = part.split("=");
    if (!/^utm_(source|medium|campaign)$/i.test(k)) continue;
    let val = v;
    try {
      val = decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      /* keep the raw value */
    }
    if (PROFILE_TAG.test(val)) return true;
  }
  return false;
}

export type CannibalSeverity = "high" | "medium" | "low";

export interface CompetingPage {
  page: string;
  key: string;
  clicks: number;
  impressions: number;
  position: number;
  /** Share of the keyword's impressions (all pages). */
  share: number;
  isTarget: boolean;
}

export interface CannibalKeyword {
  query: string;
  clicks: number;
  impressions: number;
  /** Competing pages, most impressions first. */
  pages: CompetingPage[];
  /** Pages with some impressions that did not reach the competing bar. */
  minorPages: number;
  /** The client's Business Profile link also showed for this keyword (the map pack), with this share. */
  mapPackShare?: number;
  /** The leading page's share among the competing pages (1 = no split). */
  topShare: number;
  /** Impressions that went to a competing page other than the leader: the size of the split. */
  splitImpressions: number;
  bestPosition: number;
  severity: CannibalSeverity;
  /** Why this severity, in words. */
  reason: string;
  target?: string;
  /** A target is set and it is the leading page. */
  targetLeads?: boolean;
}

export interface PagePair {
  a: string;
  b: string;
  /** Keywords both pages compete for. */
  keywords: number;
  impressions: number;
  clicks: number;
  /** The biggest shared keywords, by impressions. */
  topKeywords: string[];
}

export interface CannibalReport {
  keywords: CannibalKeyword[];
  pairs: PagePair[];
  totals: {
    /** Keywords that were judged (enough impressions, not branded or excluded). */
    keywordsChecked: number;
    cannibalised: number;
    bySeverity: Record<CannibalSeverity, number>;
    /** Impressions of the cannibalised keywords that went to a competing page other than the leader. */
    splitImpressions: number;
    brandedSkipped: number;
  };
}

const SEVERITY_ORDER: Record<CannibalSeverity, number> = { high: 0, medium: 1, low: 2 };

export function findCannibalisation(rows: readonly QueryPageInput[], opts: CannibalOptions = {}): CannibalReport {
  const minQ = opts.minQueryImpressions ?? 20;
  const minShare = opts.minPageShare ?? 0.1;
  const minPageImpr = opts.minPageImpressions ?? 5;
  const maxPos = opts.maxPosition ?? 30;

  // keyword → page key → summed row (spellings of one URL merged, position impression-weighted).
  const byQuery = new Map<string, Map<string, { page: string; clicks: number; impressions: number; posW: number; shown: number }>>();
  for (const r of rows) {
    if (!r.query || !r.page || !(r.impressions > 0)) continue;
    if (opts.isExcludedPage?.(r.page)) continue;
    let pages = byQuery.get(r.query);
    if (!pages) byQuery.set(r.query, (pages = new Map()));
    // A profile link is its own entry, never merged into the organic homepage.
    const k = (isBusinessProfileUrl(r.page) ? "gbp:" : "") + pageKey(r.page);
    const p = pages.get(k) ?? { page: r.page, clicks: 0, impressions: 0, posW: 0, shown: -1 };
    // Show the spelling with the most impressions, preferring one without a #fragment.
    const weight = r.page.includes("#") ? r.impressions / 1e6 : r.impressions;
    if (weight > p.shown) {
      p.page = r.page;
      p.shown = weight;
    }
    p.clicks += r.clicks;
    p.impressions += r.impressions;
    p.posW += r.position * r.impressions;
    pages.set(k, p);
  }

  const keywords: CannibalKeyword[] = [];
  let checked = 0;
  let brandedSkipped = 0;
  for (const [query, pageMap] of byQuery) {
    if (opts.isExcludedQuery?.(query)) continue;
    const all = [...pageMap.entries()].map(([key, p]) => ({ key, page: p.page, clicks: p.clicks, impressions: p.impressions, position: p.posW / p.impressions }));
    const impressions = all.reduce((n, p) => n + p.impressions, 0);
    if (impressions < minQ) continue;
    if (!opts.includeBranded && opts.isBranded?.(query)) {
      brandedSkipped++;
      continue;
    }
    checked++;
    if (all.length < 2) continue;
    const targetUrl = opts.targetFor?.(query);
    const targetKey = targetUrl ? pageKey(targetUrl) : null;
    const profile = all.filter((p) => p.key.startsWith("gbp:"));
    const mapPackImpr = profile.reduce((n, p) => n + p.impressions, 0);
    // Shares are of the ORGANIC impressions when the profile link is left out of the competing pages. Measured against everything, a local
    // keyword whose profile link takes most of the impressions (900 profile, 80 page A, 20 page B) made page A 8% — under the bar — so a
    // real split between two pages was never flagged, on exactly the local keywords that matter.
    const base = opts.includeBusinessProfile ? impressions : impressions - mapPackImpr;
    if (!(base > 0)) continue;
    const competing = all
      .filter((p) => opts.includeBusinessProfile || !p.key.startsWith("gbp:"))
      .filter((p) => p.impressions >= minPageImpr && p.impressions / base >= minShare && p.position <= maxPos)
      .sort((a, b) => b.impressions - a.impressions || a.position - b.position);
    if (competing.length < 2) continue;

    const compImpr = competing.reduce((n, p) => n + p.impressions, 0);
    const leader = competing[0];
    const second = competing[1];
    const topShare = leader.impressions / compImpr;
    const secondShare = second.impressions / compImpr;
    const pages: CompetingPage[] = competing.map((p) => ({
      page: p.page,
      key: p.key,
      clicks: p.clicks,
      impressions: p.impressions,
      position: p.position,
      share: p.impressions / base,
      isTarget: !!targetKey && p.key === targetKey,
    }));
    const targetLeads = targetKey ? leader.key === targetKey : undefined;

    let severity: CannibalSeverity;
    let reason: string;
    if (targetKey && !targetLeads) {
      severity = "high";
      reason = pages.some((p) => p.isTarget) ? "The page meant to win is competing but not leading." : "The page meant to win is not among the competing pages.";
    } else if (secondShare >= 0.3 && leader.position <= 20 && second.position <= 20) {
      severity = "high";
      reason = `A close split: the second page takes ${Math.round(secondShare * 100)}% and both rank in the top 20.`;
    } else if (secondShare >= 0.2) {
      severity = "medium";
      reason = `The second page takes ${Math.round(secondShare * 100)}% of the impressions.`;
    } else {
      severity = "low";
      reason = `A minor split: the second page takes ${Math.round(secondShare * 100)}%.`;
    }

    keywords.push({
      query,
      clicks: all.reduce((n, p) => n + p.clicks, 0),
      impressions,
      pages,
      minorPages: all.length - competing.length - (opts.includeBusinessProfile ? 0 : profile.length),
      ...(mapPackImpr ? { mapPackShare: mapPackImpr / impressions } : {}),
      topShare,
      splitImpressions: compImpr - leader.impressions,
      bestPosition: Math.min(...competing.map((p) => p.position)),
      severity,
      reason,
      ...(targetUrl ? { target: targetUrl, targetLeads } : {}),
    });
  }
  keywords.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.splitImpressions - a.splitImpressions || a.query.localeCompare(b.query),
  );

  // The pairs of pages that keep meeting.
  const pairMap = new Map<string, PagePair & { kw: { q: string; i: number }[] }>();
  for (const k of keywords) {
    for (let i = 0; i < k.pages.length; i++)
      for (let j = i + 1; j < k.pages.length; j++) {
        const [x, y] = [k.pages[i], k.pages[j]].sort((m, n) => m.key.localeCompare(n.key));
        const id = `${x.key}\u0000${y.key}`;
        const p = pairMap.get(id) ?? { a: x.page, b: y.page, keywords: 0, impressions: 0, clicks: 0, topKeywords: [], kw: [] };
        p.keywords++;
        p.impressions += x.impressions + y.impressions;
        p.clicks += x.clicks + y.clicks;
        p.kw.push({ q: k.query, i: k.impressions });
        pairMap.set(id, p);
      }
  }
  const pairs: PagePair[] = [...pairMap.values()]
    .map(({ kw, ...p }) => ({ ...p, topKeywords: kw.sort((m, n) => n.i - m.i).slice(0, 5).map((x) => x.q) }))
    .sort((a, b) => b.keywords - a.keywords || b.impressions - a.impressions || a.a.localeCompare(b.a));

  const bySeverity: Record<CannibalSeverity, number> = { high: 0, medium: 0, low: 0 };
  for (const k of keywords) bySeverity[k.severity]++;
  return {
    keywords,
    pairs,
    totals: {
      keywordsChecked: checked,
      cannibalised: keywords.length,
      bySeverity,
      splitImpressions: keywords.reduce((n, k) => n + k.splitImpressions, 0),
      brandedSkipped,
    },
  };
}

/** The dedupe key an Issue for this keyword is recorded under, so the app and the MCP never record it twice. */
export function cannibalIssueKey(query: string): string {
  return `cannibal:${query.trim().toLowerCase()}`;
}
