// ---------------------------------------------------------------------------
// The competitor backlink gap (docs/COMP-GAP-PLAN.md Part B, contract §14.1): for one keyword, the client's target page and each chosen
// competitor's ranking page, measured the same way from the links that are stored:
//
//   - linking domains to the whole site and to the page; strong ones (DR 40+, or DataForSEO rank 400+); dofollow share;
//   - the anchor mix, ONE ANCHOR PER LINKING DOMAIN (its first link by first seen), in RankLens's classes, and the four classes of
//     LinkMap's method 8.6 (naked folded into branded);
//   - the page spread: how many pages get links, by kind (home / service / city / blog / other), the 10 most-linked pages;
//   - the weight: External Authority v0 (linkWeight.ts), for the page and the site, with the inputs behind it;
//   - the gap: the median of the competitors against the client, and the sites that link to the competitors' pages and not to the
//     client, ranked by their weight (spam left out).
//
// Spam and lost links count 0 and are counted apart. A competitor with only a referring-domains export has domains and no pages,
// anchors or rel: its page numbers are null, never 0. `pageRank` and `placement` are shown beside the weight, not in it.
// Indicative, not proof: links are one input.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import type { AnchorType } from "../backlinks/anchors.ts";
import { canonicalUrlKey, lenientUrlKey } from "../backlinks/urlKey.ts";
import { classifyOne, classifySite, learnPrefixes, type PageKind } from "../schema/pageKinds.ts";
import { linkGap } from "./linkGap.ts";
import { authority, WEIGHT_VERSION, type Authority, type DomainWeight } from "./linkWeight.ts";

export const STRONG_DR = 40;
/** DataForSEO's domain rank is 0–1000: 400 is the same bar as DR 40. */
export const STRONG_RANK = 400;

export type Placement = "article" | "sidebar" | "footer" | "menu" | "other";

export interface BgLink {
  sourceDomain: string;
  /** A referring-domains export gives domain-only rows: no target, anchor or rel. */
  domainOnly?: boolean;
  targetUrl?: string | null;
  anchor?: string | null;
  nofollow?: boolean | null;
  firstSeen?: string | null;
  dr?: number | null;
  /** DataForSEO's 0–1000 rank of the linking domain. */
  rank?: number | null;
  /** DataForSEO's 0–1000 rank of the linking page; null = not judged. */
  pageRank?: number | null;
  placement?: Placement | null;
  lost?: boolean | null;
  spam?: boolean | null;
}

export interface BgSiteInput {
  domain: string;
  /** Organic position in the newest good check (null: not in the results read). */
  position?: number | null;
  /** The ranking page (from the check), or for the client its target page. */
  page?: string | null;
  hasLinkData: boolean;
  links: readonly BgLink[];
  classify: (anchor: string | undefined) => AnchorType;
  /** The client's page kinds from its inventory, keyed by the page's lenient URL key; other pages are guessed from the URL. */
  kinds?: ReadonlyMap<string, PageKind>;
  /** How fresh the data is: the pull or import date, and where it came from. */
  asOf?: string | null;
  source?: string | null;
}

const ANCHOR_KEYS = ["branded", "naked", "exact", "partial", "generic", "other", "empty"] as const;
export type AnchorShares = Record<(typeof ANCHOR_KEYS)[number], number>;
/** Method 8.6's four classes, as shares of all linking domains (the rest is other / empty). */
export interface Mix4 {
  branded: number;
  partial: number;
  generic: number;
  exact: number;
}
export interface PageSpread {
  count: number;
  home: number;
  service: number;
  city: number;
  blog: number;
  other: number;
}
export interface TopPage {
  url: string;
  kind: PageKind;
  linkingDomains: number;
  /** Of the site's linking domains. */
  share: number;
  weight: number;
  isRankingPage: boolean;
  isHome: boolean;
}
export interface TopLink {
  sourceDomain: string;
  dr: number | null;
  rank: number | null;
  pageRank: number | null;
  placement: Placement | null;
}

export interface BgSite {
  domain: string;
  position: number | null;
  page: string | null;
  hasLinkData: boolean;
  /** "links": every link; "domains": a referring-domains export (domains only); "none". */
  linkLevel: "links" | "domains" | "none";
  asOf: string | null;
  source: string | null;
  linkingDomains: number;
  links: number;
  pageLinkingDomains: number | null;
  strongDomains: number;
  /** Of the linking domains that say it: those with a followed link. */
  dofollowShare: number | null;
  pageDofollowShare: number | null;
  anchorMix: AnchorShares | null;
  siteAnchorMix: AnchorShares | null;
  mix: Mix4 | null;
  siteMix: Mix4 | null;
  pagesWithBacklinks: PageSpread | null;
  topPages: TopPage[];
  weight: { weightVersion: typeof WEIGHT_VERSION; page: number | null; site: number; confirmation: number };
  /** How the weight was worked out: the heaviest domains with their inputs, for the page and the site. */
  weightInputs: { page: DomainWeight[]; site: DomainWeight[]; excluded: Authority["excluded"] };
  /** pageRank and placement of the page's links, beside the weight (not in it). null counts: "not judged". */
  alongside: { page: { links: number; withPageRank: number; withPlacement: number; placements: Partial<Record<Placement, number>> } | null };
  /** The heaviest domains linking to the page, with what is known about each. */
  topLinks: TopLink[];
  excluded: Authority["excluded"];
}

const looseKey = (u: string | null | undefined): string | null => (u ? (lenientUrlKey(u) ?? canonicalUrlKey(u)) : null);
const midOf = (xs: readonly number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const bucketOf = (k: PageKind): keyof Omit<PageSpread, "count"> => (k === "home" ? "home" : k === "service" || k === "serviceshub" ? "service" : k === "location" || k === "locindex" ? "city" : k === "blog" || k === "blogpost" ? "blog" : "other");
const isHomeKey = (key: string) => !key.includes("/") || key.replace(/^[^/]+/, "") === "/" || key.replace(/^[^/]+/, "") === "";

/** One anchor per linking domain: its first link by first seen (no date last). */
function firstLinkPerDomain<T extends BgLink>(links: readonly T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const l of links) {
    const cur = out.get(l.sourceDomain);
    if (!cur || (l.firstSeen ?? "9999") < (cur.firstSeen ?? "9999")) out.set(l.sourceDomain, l);
  }
  return out;
}

function sharesOf(links: readonly BgLink[], classify: BgSiteInput["classify"]): { anchorMix: AnchorShares; mix: Mix4 } | null {
  const first = [...firstLinkPerDomain(links.filter((l) => !l.domainOnly)).values()];
  if (!first.length) return null;
  const c = Object.fromEntries(ANCHOR_KEYS.map((k) => [k, 0])) as AnchorShares;
  for (const l of first) c[classify(l.anchor ?? undefined)]++;
  const anchorMix = Object.fromEntries(ANCHOR_KEYS.map((k) => [k, r3(c[k] / first.length)])) as AnchorShares;
  return { anchorMix, mix: { branded: r3((c.branded + c.naked) / first.length), partial: anchorMix.partial, generic: anchorMix.generic, exact: anchorMix.exact } };
}

/** Of the linking domains that say it (a rel on at least one link), the share with a followed link. */
function dofollowOf(links: readonly BgLink[]): number | null {
  const by = new Map<string, { known: boolean; followed: boolean }>();
  for (const l of links) {
    if (l.domainOnly) continue;
    const e = by.get(l.sourceDomain) ?? { known: false, followed: false };
    if (l.nofollow === true || l.nofollow === false) e.known = true;
    if (l.nofollow === false) e.followed = true;
    by.set(l.sourceDomain, e);
  }
  const known = [...by.values()].filter((e) => e.known);
  return known.length ? r3(known.filter((e) => e.followed).length / known.length) : null;
}

const strongDomainsOf = (links: readonly BgLink[]): number => {
  const best = new Map<string, boolean>();
  for (const l of links) best.set(l.sourceDomain, !!best.get(l.sourceDomain) || (l.dr ?? -1) >= STRONG_DR || (l.rank ?? -1) >= STRONG_RANK);
  return [...best.values()].filter(Boolean).length;
};

/** Measure one site: the client's, or a competitor's. `confirmation` is the weight's (0.7 in a comparison). */
export function measureBacklinkSite(s: BgSiteInput, o: { confirmation?: number; topPages?: number; topLinks?: number } = {}): BgSite {
  const confirmation = o.confirmation ?? 0.7;
  const all = s.links;
  const live = all.filter((l) => !l.spam && !l.lost);
  const excluded = { spam: all.filter((l) => l.spam).length, lost: all.filter((l) => !l.spam && l.lost).length };
  const hasPages = live.some((l) => !l.domainOnly && l.targetUrl);
  const linkLevel: BgSite["linkLevel"] = !s.hasLinkData || !all.length ? "none" : all.every((l) => l.domainOnly) ? "domains" : "links";
  const ranking = looseKey(s.page);
  const onPage = ranking ? live.filter((l) => !l.domainOnly && looseKey(l.targetUrl) === ranking) : [];
  const siteAuth = authority(all, { confirmation });
  const pageAuth = ranking && hasPages ? authority(all.filter((l) => !l.domainOnly && looseKey(l.targetUrl) === ranking), { confirmation }) : null;
  const siteShares = hasPages ? sharesOf(live, s.classify) : null;
  const pageShares = ranking && hasPages ? sharesOf(onPage, s.classify) : null;

  // The page spread: each page that gets links, by kind. The client's kinds come from its inventory, the rest from the URLs.
  let pagesWithBacklinks: PageSpread | null = null;
  let topPages: TopPage[] = [];
  if (hasPages) {
    const urls = [...new Set(live.filter((l) => !l.domainOnly && l.targetUrl).map((l) => l.targetUrl as string))];
    const guessed = classifySite(urls);
    const prefixes = learnPrefixes(urls);
    const kindOf = (u: string): PageKind => guessed.get(u) ?? classifyOne(u, prefixes);
    const byPage = new Map<string, { url: string; links: BgLink[] }>();
    for (const l of live) {
      if (l.domainOnly || !l.targetUrl) continue;
      const k = looseKey(l.targetUrl);
      if (!k) continue;
      const e = byPage.get(k) ?? { url: l.targetUrl, links: [] };
      e.links.push(l);
      byPage.set(k, e);
    }
    const spread: PageSpread = { count: byPage.size, home: 0, service: 0, city: 0, blog: 0, other: 0 };
    const rows: TopPage[] = [];
    const siteDomains = Math.max(1, new Set(live.map((l) => l.sourceDomain)).size);
    for (const [k, e] of byPage) {
      const kind = isHomeKey(k) ? "home" : (s.kinds?.get(k) ?? kindOf(e.url));
      spread[bucketOf(kind)]++;
      const a = authority(e.links, { confirmation });
      rows.push({ url: e.url, kind, linkingDomains: a.domains, share: r3(a.domains / siteDomains), weight: a.total, isRankingPage: k === ranking, isHome: kind === "home" });
    }
    pagesWithBacklinks = spread;
    topPages = rows.sort((a, b) => b.linkingDomains - a.linkingDomains || b.weight - a.weight || a.url.localeCompare(b.url)).slice(0, o.topPages ?? 10);
  }

  // pageRank and placement of the page's links: shown beside the weight, never inside it ("not judged" is not 0).
  const placements: Partial<Record<Placement, number>> = {};
  for (const l of onPage) if (l.placement) placements[l.placement] = (placements[l.placement] ?? 0) + 1;
  const dr = new Map<string, TopLink>();
  for (const l of onPage) {
    const e = dr.get(l.sourceDomain);
    if (!e) dr.set(l.sourceDomain, { sourceDomain: l.sourceDomain, dr: l.dr ?? null, rank: l.rank ?? null, pageRank: l.pageRank ?? null, placement: l.placement ?? null });
    else {
      e.dr = Math.max(e.dr ?? -1, l.dr ?? -1) < 0 ? null : Math.max(e.dr ?? -1, l.dr ?? -1);
      e.rank = Math.max(e.rank ?? -1, l.rank ?? -1) < 0 ? null : Math.max(e.rank ?? -1, l.rank ?? -1);
      e.pageRank = e.pageRank ?? l.pageRank ?? null;
      e.placement = e.placement ?? l.placement ?? null;
    }
  }
  const heavy = new Map((pageAuth?.perDomain ?? []).map((d, i) => [d.domain, i]));
  return {
    domain: s.domain,
    position: s.position ?? null,
    page: s.page ?? null,
    hasLinkData: s.hasLinkData,
    linkLevel,
    asOf: s.asOf ?? null,
    source: s.source ?? null,
    linkingDomains: siteAuth.domains,
    links: live.filter((l) => !l.domainOnly).length || (linkLevel === "domains" ? siteAuth.domains : 0),
    pageLinkingDomains: pageAuth ? pageAuth.domains : null,
    strongDomains: strongDomainsOf(live),
    dofollowShare: dofollowOf(live),
    pageDofollowShare: pageAuth ? dofollowOf(onPage) : null,
    anchorMix: pageShares?.anchorMix ?? null,
    siteAnchorMix: siteShares?.anchorMix ?? null,
    mix: pageShares?.mix ?? null,
    siteMix: siteShares?.mix ?? null,
    pagesWithBacklinks,
    topPages,
    weight: { weightVersion: WEIGHT_VERSION, page: pageAuth ? pageAuth.total : null, site: siteAuth.total, confirmation },
    weightInputs: { page: (pageAuth?.perDomain ?? []).slice(0, o.topLinks ?? 10), site: siteAuth.perDomain.slice(0, o.topLinks ?? 10), excluded: siteAuth.excluded },
    alongside: { page: pageAuth ? { links: onPage.length, withPageRank: onPage.filter((l) => l.pageRank != null).length, withPlacement: onPage.filter((l) => l.placement != null).length, placements } : null },
    topLinks: [...dr.values()].sort((a, b) => (heavy.get(a.sourceDomain) ?? 1e9) - (heavy.get(b.sourceDomain) ?? 1e9) || a.sourceDomain.localeCompare(b.sourceDomain)).slice(0, o.topLinks ?? 10),
    excluded,
  };
}

export interface GapSite {
  domain: string;
  dr: number | null;
  dataforseoRank: number | null;
  firstSeen: string | null;
  /** The sum of its weight on the competitors' pages (or sites, when none has a page). */
  weight: number;
  /** Of all the weight the client lacks. */
  share: number;
  cumulativeShare: number;
  linksTo: { competitor: string; links: number; weight: number }[];
}

export interface MedianSide {
  /** The competitors the median is of: they have a ranking page and their links. */
  basis: string[];
  linkingDomains: number | null;
  pageLinkingDomains: number | null;
  strongDomains: number | null;
  dofollowShare: number | null;
  pageDofollowShare: number | null;
  weightPage: number | null;
  weightSite: number | null;
  mix: Mix4 | null;
}

export interface BacklinkGap {
  keyword: string;
  weightVersion: typeof WEIGHT_VERSION;
  client: BgSite;
  competitors: BgSite[];
  median: MedianSide;
  /** The client against the median: positive = behind, negative = ahead. null when there is nothing to compare. */
  behind: { pageLinkingDomains: number | null; weightPage: number | null; weightSite: number | null; weightPct: number | null; dofollowPoints: number | null; mixPoints: Mix4 | null } | null;
  gapSites: { scope: "page" | "site"; total: number; missingWeight: number; items: GapSite[] };
  notes: string[];
}

const medianOf = (xs: (number | null)[]) => midOf(xs.filter((x): x is number => x != null));

/**
 * The gap for one keyword. `ours` is the client's linking domains as the link gap reads them (clientDomainSet: spam-quarantined ones
 * count as linking, so they are never suggested). `rankOf` and `drOf` give a domain's DataForSEO rank / DR for the gap sites.
 */
export function backlinkGap(input: {
  keyword: string;
  client: BgSiteInput;
  competitors: readonly BgSiteInput[];
  ours: ReadonlySet<string>;
  maxGapSites?: number;
}): BacklinkGap {
  const notes: string[] = [];
  const client = measureBacklinkSite(input.client);
  const competitors = input.competitors.map((c) => measureBacklinkSite(c));
  const basisIn = input.competitors.filter((c) => c.page && c.hasLinkData && c.links.some((l) => !l.domainOnly));
  const basis = competitors.filter((c) => c.page && c.linkLevel === "links");
  for (const c of competitors) {
    if (c.linkLevel === "none") notes.push(`${c.domain} has no link data yet: pull or import its links to count it.`);
    else if (c.linkLevel === "domains") notes.push(`${c.domain} has only a referring-domains export: its linking domains count, its pages, anchors and weight can't be worked out.`);
    else if (!c.page) notes.push(`${c.domain} has no ranking page in the newest check: only its whole-site numbers count.`);
  }
  if (!client.page) notes.push("This keyword has no target page: set one (Rank Tracker → Target page) so links are counted to the page that should win.");
  if (client.linkLevel === "none") notes.push("The client has no backlink data imported.");

  const median: MedianSide = {
    basis: basis.map((b) => b.domain),
    linkingDomains: medianOf(competitors.filter((c) => c.linkLevel !== "none").map((c) => c.linkingDomains)),
    pageLinkingDomains: medianOf(basis.map((b) => b.pageLinkingDomains)),
    strongDomains: medianOf(competitors.filter((c) => c.linkLevel !== "none").map((c) => c.strongDomains)),
    dofollowShare: medianOf(competitors.map((c) => c.dofollowShare)),
    pageDofollowShare: medianOf(basis.map((b) => b.pageDofollowShare)),
    weightPage: medianOf(basis.map((b) => b.weight.page)),
    weightSite: medianOf(competitors.filter((c) => c.linkLevel === "links").map((c) => c.weight.site)),
    mix: ((): Mix4 | null => {
      const ms = basis.map((b) => b.mix).filter((m): m is Mix4 => !!m);
      if (!ms.length) return null;
      return { branded: r3(midOf(ms.map((m) => m.branded)) as number), partial: r3(midOf(ms.map((m) => m.partial)) as number), generic: r3(midOf(ms.map((m) => m.generic)) as number), exact: r3(midOf(ms.map((m) => m.exact)) as number) };
    })(),
  };
  const sub = (a: number | null, b: number | null) => (a != null && b != null ? r3(a - b) : null);
  const behind: BacklinkGap["behind"] = basis.length
    ? {
        pageLinkingDomains: sub(median.pageLinkingDomains, client.pageLinkingDomains),
        weightPage: sub(median.weightPage, client.weight.page),
        weightSite: sub(median.weightSite, client.weight.site),
        weightPct: median.weightPage && client.weight.page != null ? Math.round((client.weight.page / median.weightPage) * 100) : null,
        dofollowPoints: median.pageDofollowShare != null && client.pageDofollowShare != null ? Math.round((median.pageDofollowShare - client.pageDofollowShare) * 100) : null,
        mixPoints: median.mix && client.mix ? { branded: pts(median.mix.branded, client.mix.branded), partial: pts(median.mix.partial, client.mix.partial), generic: pts(median.mix.generic, client.mix.generic), exact: pts(median.mix.exact, client.mix.exact) } : null,
      }
    : null;
  if (!basis.length && competitors.length) notes.push("No chosen competitor has both a ranking page and its links, so there is no page median.");

  // The gap sites: domains linking to the competitors' pages (their sites when none has a page) and not to the client, by weight.
  const scope: "page" | "site" = basisIn.length ? "page" : "site";
  const pool = (basisIn.length ? basisIn : input.competitors.filter((c) => c.hasLinkData)) as BgSiteInput[];
  const per = new Map<string, { dr: number | null; rank: number | null; firstSeen: string | null; linksTo: Map<string, { links: number; weight: number }> }>();
  for (const c of pool) {
    const ranking = looseKey(c.page);
    const links = c.links.filter((l) => (scope === "site" || (ranking && !l.domainOnly && looseKey(l.targetUrl) === ranking)));
    const a = authority(links);
    const byDomain = new Map(a.perDomain.map((d) => [d.domain, d]));
    for (const l of links) {
      if (l.spam || l.lost) continue;
      const e = per.get(l.sourceDomain) ?? { dr: null, rank: null, firstSeen: null, linksTo: new Map() };
      if (l.dr != null) e.dr = Math.max(e.dr ?? 0, l.dr);
      if (l.rank != null) e.rank = Math.max(e.rank ?? 0, l.rank);
      if (l.firstSeen && (!e.firstSeen || l.firstSeen < e.firstSeen)) e.firstSeen = l.firstSeen;
      const t = e.linksTo.get(c.domain) ?? { links: 0, weight: byDomain.get(l.sourceDomain)?.weight ?? 0 };
      t.links++;
      e.linksTo.set(c.domain, t);
      per.set(l.sourceDomain, e);
    }
  }
  // The same rule as link_gap: not already linking to the client (min 1 competitor).
  const rows = [...per.entries()].map(([domain, e]) => ({ domain, competitors: [...e.linksTo.keys()].map((d) => ({ domain: d })) }));
  const lacking = linkGap(rows, input.ours, { min: 1 });
  const items = lacking
    .map((d) => {
      const e = per.get(d.domain)!;
      const linksTo = [...e.linksTo.entries()].map(([competitor, t]) => ({ competitor, links: t.links, weight: t.weight })).sort((a, b) => b.weight - a.weight || a.competitor.localeCompare(b.competitor));
      return { domain: d.domain, dr: e.dr, dataforseoRank: e.rank, firstSeen: e.firstSeen, weight: r3(linksTo.reduce((n, t) => n + t.weight, 0)), linksTo };
    })
    .sort((a, b) => b.weight - a.weight || (b.dr ?? -1) - (a.dr ?? -1) || a.domain.localeCompare(b.domain));
  const missing = r3(items.reduce((n, i) => n + i.weight, 0));
  let run = 0;
  const gapItems: GapSite[] = items.slice(0, input.maxGapSites ?? 25).map((i) => {
    run += i.weight;
    return { ...i, share: missing ? r3(i.weight / missing) : 0, cumulativeShare: missing ? r3(run / missing) : 0 };
  });
  return { keyword: input.keyword, weightVersion: WEIGHT_VERSION, client, competitors, median, behind, gapSites: { scope, total: items.length, missingWeight: missing, items: gapItems }, notes };
}

const pts = (a: number, b: number) => Math.round((a - b) * 100);
