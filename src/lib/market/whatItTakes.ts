// ---------------------------------------------------------------------------
// "What it takes" for one keyword: how the client's target page compares with
// the competitors that rank above it, and the links that would close the gap
// (docs/COMPETITOR-PLAN.md, Phase 5 stage D — the off-site numbers).
//
// Compared, page by page and site by site, from real (spam-free) links:
//   - referring domains to the RANKING PAGE (what Google weighs for this
//     keyword) and to the whole site (its authority), strong ones (DR 40+);
//   - dofollow share; anchor mix by referring domain (one anchor per site, so a
//     sitewide link doesn't count a thousand times);
//   - pace: new referring domains a month over the last 90 days.
// The basis is the chosen competitors that rank ABOVE the client in the latest
// check (the top 3 of them), with link data. Then:
//   - need = the basis' median page referring domains − the client's;
//   - pace = their median pace, between 2 and 8 a month (never a sudden burst);
//   - the anchor plan for those links, moving the page toward the basis' mix,
//     with the exact-match rule the Link Plan already enforces (≤ 20% of the
//     page's referring domains from 5 of them; below 5, one a month) and
//     partial-match ≤ 35%;
//   - sites first: sites linking to the basis' ranking pages, then to their
//     sites, not to the client — most competitors first, then DR.
// Indicative, not a promise: links are one input; content and the map pack
// are others. Every number says what it was worked out from.
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import type { AnchorType } from "../backlinks/anchors.ts";
import { canonicalUrlKey, lenientUrlKey } from "../backlinks/urlKey.ts";
import { MAX_EXACT_PER_MONTH, MAX_EXACT_SHARE, SHARE_RULE_FROM } from "../placement/checks.ts";

export interface WitLink {
  sourceDomain: string;
  targetUrl?: string | null;
  anchor?: string;
  nofollow?: boolean;
  firstSeen?: string | null;
  dr?: number | null;
}

export interface WitSiteInput {
  domain: string;
  /** Organic position in the latest check (null: not in the results read). */
  position: number | null;
  /** Position in the map pack in the latest map check (null: not listed, or no map check). */
  mapsPosition?: number | null;
  /** The page that ranks (from the check), or for the client its target page. */
  page?: string | null;
  links: readonly WitLink[];
  /** Has this site's link data been imported or pulled at all? */
  hasLinkData: boolean;
  classify: (anchor: string | undefined) => AnchorType;
}

export type Mix = Record<"branded" | "naked" | "exact" | "partial" | "generic" | "other", number>;

export interface WitSite {
  domain: string;
  position: number | null;
  mapsPosition: number | null;
  page: string | null;
  hasLinkData: boolean;
  /** Referring domains linking to the ranking / target page. */
  pageDomains: number;
  /** Referring domains linking anywhere on the site. */
  siteDomains: number;
  /** Of the page's referring domains, those with DR 40+ (when DR is known). */
  strongPageDomains: number;
  dofollowShare: number | null;
  /** Page anchor mix by referring domain, as shares (0–1). */
  pageMix: Mix | null;
  /** New referring domains a month, over the last 90 days (site-wide). */
  perMonth: number;
}

export interface WitPlanItem {
  month: string;
  anchorType: "branded" | "naked" | "exact" | "partial" | "generic";
  vendorDomain?: string;
  why: string;
}

export interface WhatItTakes {
  keyword: string;
  client: WitSite;
  competitors: WitSite[];
  /** The map pack, when a map check exists for the keyword: where the client is and who is above it. */
  mapPack: { clientPosition: number | null; above: { domain: string; position: number; inOrganic: number | null }[] } | null;
  /** The competitors the targets come from. */
  basis: string[];
  target: { pageDomains: number; siteDomains: number; strongPageDomains: number; dofollowShare: number | null; perMonth: number; mix: Mix | null } | null;
  need: { pageDomains: number; perMonth: number; months: number } | null;
  anchorPlan: Partial<Record<WitPlanItem["anchorType"], number>>;
  anchorIdeas: { anchor: string; type: "exact" | "partial"; sites: number }[];
  sitesFirst: { domain: string; dr: number | null; linksTo: string[]; toRankingPage: boolean }[];
  plan: WitPlanItem[];
  notes: string[];
}

const TYPES = ["branded", "naked", "exact", "partial", "generic", "other"] as const;
const zero = (): Mix => ({ branded: 0, naked: 0, exact: 0, partial: 0, generic: 0, other: 0 });
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const keys = (u: string | null | undefined) => {
  if (!u) return null;
  const k = canonicalUrlKey(u);
  return k ? { strict: k, loose: lenientUrlKey(u) ?? k } : null;
};
const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** The page of `domain` that ranks best in a check's organic results (null: it isn't in them). One rule for What it takes and the backlink gap. */
export function rankingPageOf(items: readonly { type?: string; url?: string | null; domain?: string | null; rankGroup?: number | null }[], domain: string): string | null {
  const bare = domain.replace(/^www\./, "");
  return items.filter((i) => i.type === "organic" && i.url && String(i.domain ?? "").replace(/^www\./, "").endsWith(bare)).sort((a, b) => (a.rankGroup ?? 99) - (b.rankGroup ?? 99))[0]?.url ?? null;
}

export function measureSite(s: WitSiteInput, today: string): WitSite {
  const page = keys(s.page);
  const onPage = page
    ? s.links.filter((l) => {
        const k = keys(l.targetUrl);
        return !!k && (k.strict === page.strict || k.loose === page.loose);
      })
    : [];
  // One anchor per referring domain: its first link to the page.
  const firstPerDomain = new Map<string, WitLink>();
  for (const l of onPage) if (!firstPerDomain.has(l.sourceDomain)) firstPerDomain.set(l.sourceDomain, l);
  const counts = zero();
  for (const l of firstPerDomain.values()) {
    const t = s.classify(l.anchor);
    counts[t === "empty" ? "other" : (t as keyof Mix)]++;
  }
  const pageDomains = firstPerDomain.size;
  const relLinks = (pageDomains >= 3 ? onPage : s.links).filter((l) => l.nofollow !== undefined);
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
  const firstSeenByDomain = new Map<string, string>();
  for (const l of s.links) {
    if (!l.firstSeen) continue;
    const cur = firstSeenByDomain.get(l.sourceDomain);
    if (!cur || l.firstSeen < cur) firstSeenByDomain.set(l.sourceDomain, l.firstSeen);
  }
  const new90 = [...firstSeenByDomain.values()].filter((d) => d >= since).length;
  const bestDr = new Map<string, number>();
  for (const l of onPage) if (typeof l.dr === "number") bestDr.set(l.sourceDomain, Math.max(bestDr.get(l.sourceDomain) ?? 0, l.dr));
  return {
    domain: s.domain,
    position: s.position,
    mapsPosition: s.mapsPosition ?? null,
    page: s.page ?? null,
    hasLinkData: s.hasLinkData,
    pageDomains,
    siteDomains: new Set(s.links.map((l) => l.sourceDomain)).size,
    strongPageDomains: [...bestDr.values()].filter((d) => d >= 40).length,
    dofollowShare: relLinks.length ? relLinks.filter((l) => !l.nofollow).length / relLinks.length : null,
    pageMix: pageDomains ? (Object.fromEntries(TYPES.map((t) => [t, counts[t] / pageDomains])) as Mix) : null,
    perMonth: +(new90 / 3).toFixed(1),
  };
}

/** "organic #4 · map pack #1" for a site, from what the checks show. */
const whereRanks = (c: { position: number | null; mapsPosition: number | null }, mapsChecked: boolean) =>
  [c.position != null ? `organic #${c.position}` : "not in the organic results", ...(mapsChecked ? [c.mapsPosition != null ? `Google Maps #${c.mapsPosition}` : "not on Google Maps"] : [])].join(" · ");

export function whatItTakes(input: { keyword: string; today: string; client: WitSiteInput; competitors: readonly WitSiteInput[]; maxPlanItems?: number; /** A map check exists for this keyword: its positions count too. */ mapsChecked?: boolean }): WhatItTakes {
  const notes: string[] = [];
  const client = measureSite(input.client, input.today);
  const competitors = input.competitors.map((c) => measureSite(c, input.today));
  const mapsChecked = !!input.mapsChecked;
  // Above you in Google's organic results, or (local keywords) in the map pack: both belong in the comparison.
  const organicAbove = (c: WitSite) => c.position != null && (client.position == null || c.position < client.position);
  const mapsAbove = (c: WitSite) => mapsChecked && c.mapsPosition != null && (client.mapsPosition == null || c.mapsPosition < client.mapsPosition);
  const bestRank = (c: WitSite) => Math.min(c.position ?? 999, c.mapsPosition ?? 999);
  const above = competitors.filter((c) => organicAbove(c) || mapsAbove(c)).sort((a, b) => bestRank(a) - bestRank(b));
  const mapPack = mapsChecked
    ? {
        clientPosition: client.mapsPosition,
        above: competitors
          .filter(mapsAbove)
          .sort((a, b) => (a.mapsPosition as number) - (b.mapsPosition as number))
          .map((c) => ({ domain: c.domain, position: c.mapsPosition as number, inOrganic: c.position })),
      }
    : null;
  if (mapPack) {
    notes.push(
      mapPack.above.length
        ? `Google Maps: you are ${client.mapsPosition != null ? `#${client.mapsPosition}` : "not listed"}; above you: ${mapPack.above.map((c) => `${c.domain} (#${c.position})`).join(", ")}. Google Maps follows the Business Profile (categories, reviews, distance) more than page links, so links alone won't move it.`
        : client.mapsPosition != null
          ? `Google Maps: you are #${client.mapsPosition}; no chosen competitor is above you there.`
          : "Google Maps: you are not listed, and none of the chosen competitors is listed above you.",
    );
  }
  const noData = above.filter((c) => !c.hasLinkData);
  if (noData.length) {
    const list = noData.map((c) => `${c.domain} (${mapsChecked ? whereRanks(c, true) : `#${c.position}`})`).join(", ");
    notes.push(noData.length === 1 ? `${list} ranks above you but has no link data yet: pull or import its links to count it.` : `${list} rank above you but have no link data yet: pull or import their links to count them.`);
  }
  // Links are compared page against page: a competitor above you only in the map pack has no ranking page in Google's
  // results to compare, so it adds to the picture (the table, the notes) but not to the page numbers.
  const mapOnly = above.filter((c) => c.hasLinkData && !c.page);
  const basis = above.filter((c) => c.hasLinkData && !!c.page).slice(0, 3);
  if (mapOnly.length) notes.push(`${mapOnly.map((c) => c.domain).join(", ")} ${mapOnly.length === 1 ? "is" : "are"} above you on Google Maps but ${mapOnly.length === 1 ? "has" : "have"} no page in Google's organic results, so ${mapOnly.length === 1 ? "its" : "their"} links aren't counted into the page numbers.`);
  const empty = { keyword: input.keyword, client, competitors, mapPack, basis: basis.map((b) => b.domain), anchorPlan: {}, anchorIdeas: [], sitesFirst: [], plan: [], notes };
  if (!client.page) notes.push("This keyword has no target page: set one (SERP Tracker → Target page) so links are counted to the page that should win.");
  if (!basis.length) {
    if (!above.length) notes.push(client.position != null ? `Nothing to close: no chosen competitor ranks above you (#${client.position}).` : "No chosen competitor appears in the latest check.");
    return { ...empty, target: null, need: null };
  }
  const withMix = basis.filter((b) => b.pageMix);
  const mix = withMix.length ? (Object.fromEntries(TYPES.map((t) => [t, withMix.reduce((n, b) => n + (b.pageMix as Mix)[t], 0) / withMix.length])) as Mix) : null;
  const dfs = basis.map((b) => b.dofollowShare).filter((x): x is number => x != null);
  const target = {
    pageDomains: Math.round(median(basis.map((b) => b.pageDomains))),
    siteDomains: Math.round(median(basis.map((b) => b.siteDomains))),
    strongPageDomains: Math.round(median(basis.map((b) => b.strongPageDomains))),
    dofollowShare: dfs.length ? median(dfs) : null,
    perMonth: +median(basis.map((b) => b.perMonth)).toFixed(1),
    mix,
  };
  const needDomains = Math.max(0, target.pageDomains - client.pageDomains);
  const perMonth = needDomains ? Math.min(8, Math.max(2, Math.round(target.perMonth))) : 0;
  const months = needDomains ? Math.ceil(needDomains / perMonth) : 0;
  const need = { pageDomains: needDomains, perMonth, months };
  if (!needDomains) notes.push(`The target page already has as many referring domains as the median of ${basis.map((b) => b.domain).join(", ")} (${client.pageDomains} vs ${target.pageDomains}): links are not the gap here. Look at the page itself and the map pack.`);
  if (target.siteDomains > client.siteDomains * 1.5) notes.push(`Site-wide they also lead (${target.siteDomains} referring domains vs ${client.siteDomains}): links to the home page and other service pages help the whole site.`);

  // The anchor plan: move the page toward the basis' mix after the new links land.
  const anchorPlan: WhatItTakes["anchorPlan"] = {};
  if (needDomains) {
    const cur = client.pageMix ? Object.fromEntries(TYPES.map((t) => [t, Math.round((client.pageMix as Mix)[t] * client.pageDomains)])) : zero();
    const total = client.pageDomains + needDomains;
    const want = mix ?? { branded: 0.5, naked: 0.3, exact: 0.05, partial: 0.1, generic: 0.05, other: 0 };
    const share = { ...want, branded: want.branded + want.other, other: 0 };
    share.partial = Math.min(share.partial, 0.35);
    const exactCap = total >= SHARE_RULE_FROM ? Math.floor(MAX_EXACT_SHARE * total) - (cur as Mix).exact : MAX_EXACT_PER_MONTH * months;
    const raw = (["exact", "partial", "naked", "generic", "branded"] as const).map((t) => [t, Math.max(0, Math.round(share[t] * total) - ((cur as Mix)[t] ?? 0))] as const);
    let left = needDomains;
    for (const [t, n] of raw) {
      const k = Math.min(left, t === "exact" ? Math.max(0, Math.min(n, exactCap)) : n);
      if (k > 0) anchorPlan[t] = k;
      left -= k;
    }
    if (left > 0) anchorPlan.branded = (anchorPlan.branded ?? 0) + left;
  }

  // Keyword anchors the basis earned (exact / partial), for anchor text ideas.
  const ideas = new Map<string, { type: "exact" | "partial"; sites: Set<string> }>();
  for (const c of input.competitors.filter((x) => basis.some((b) => b.domain === x.domain))) {
    const page = keys(c.page);
    for (const l of c.links) {
      const k = keys(l.targetUrl);
      if (!page || !k || (k.strict !== page.strict && k.loose !== page.loose)) continue;
      const t = c.classify(l.anchor);
      if (t !== "exact" && t !== "partial") continue;
      const a = (l.anchor ?? "").trim().toLowerCase();
      if (!a || a.length > 80) continue;
      const e = ideas.get(a) ?? { type: t, sites: new Set<string>() };
      e.sites.add(l.sourceDomain);
      ideas.set(a, e);
    }
  }
  const anchorIdeas = [...ideas.entries()].map(([anchor, e]) => ({ anchor, type: e.type, sites: e.sites.size })).sort((a, b) => b.sites - a.sites).slice(0, 8);

  // Sites first: linking to the basis, not to the client.
  const clientDomains = new Set(input.client.links.map((l) => l.sourceDomain));
  const cand = new Map<string, { dr: number | null; linksTo: Set<string>; toRankingPage: boolean }>();
  for (const c of input.competitors.filter((x) => basis.some((b) => b.domain === x.domain))) {
    const page = keys(c.page);
    for (const l of c.links) {
      if (clientDomains.has(l.sourceDomain) || l.sourceDomain === input.client.domain) continue;
      const e = cand.get(l.sourceDomain) ?? { dr: null, linksTo: new Set<string>(), toRankingPage: false };
      e.linksTo.add(c.domain);
      const k = keys(l.targetUrl);
      if (page && k && (k.strict === page.strict || k.loose === page.loose)) e.toRankingPage = true;
      if (typeof l.dr === "number") e.dr = Math.max(e.dr ?? 0, l.dr);
      cand.set(l.sourceDomain, e);
    }
  }
  const sitesFirst = [...cand.entries()]
    .map(([domain, e]) => ({ domain, dr: e.dr, linksTo: [...e.linksTo].sort(), toRankingPage: e.toRankingPage }))
    .sort((a, b) => Number(b.toRankingPage) - Number(a.toRankingPage) || b.linksTo.length - a.linksTo.length || (b.dr ?? -1) - (a.dr ?? -1) || a.domain.localeCompare(b.domain))
    .slice(0, 15);

  // The plan: the needed links spread over the months at the pace, anchors in order, sites first where there are any.
  const plan: WitPlanItem[] = [];
  // Each month a mix; exact-match spaced evenly through the plan (never two in a row).
  const others: WitPlanItem["anchorType"][] = [];
  const kinds = (["branded", "partial", "naked", "generic"] as const).map((t) => ({ t, left: anchorPlan[t] ?? 0 }));
  while (kinds.some((k) => k.left > 0)) for (const k of kinds) if (k.left > 0) (others.push(k.t), k.left--);
  const exactN = anchorPlan.exact ?? 0;
  const anchorsInOrder: WitPlanItem["anchorType"][] = [...others];
  for (let k = 0; k < exactN; k++) anchorsInOrder.splice(Math.min(anchorsInOrder.length, Math.round(((k + 1) * (others.length + exactN)) / (exactN + 1)) - 1), 0, "exact");
  const maxItems = input.maxPlanItems ?? 24;
  const startMonth = input.today.slice(0, 7);
  for (let i = 0; i < Math.min(needDomains, maxItems); i++) {
    const site = sitesFirst[i];
    const anchorType = anchorsInOrder[i] ?? "branded";
    plan.push({
      month: addMonths(startMonth, Math.floor(i / Math.max(1, perMonth))),
      anchorType,
      ...(site ? { vendorDomain: site.domain } : {}),
      why: `"${input.keyword}": ${basis.map((b) => `${b.domain} (#${b.position})`).join(", ")} ${basis.length === 1 ? `has ${target.pageDomains}` : `have a median ${target.pageDomains}`} referring domains to the ranking page; yours has ${client.pageDomains}.${site ? ` ${site.domain} links to ${site.linksTo.join(" and ")}${site.toRankingPage ? " (to the ranking page)" : ""}.` : ""}`,
    });
  }
  if (needDomains > maxItems) notes.push(`The plan lists the first ${maxItems} of ${needDomains} links; the rest follow at the same pace.`);
  return { keyword: input.keyword, client, competitors, mapPack, basis: basis.map((b) => b.domain), target, need, anchorPlan, anchorIdeas, sitesFirst, plan, notes };
}
