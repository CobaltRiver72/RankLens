// ---------------------------------------------------------------------------
// Links to a page: paste one of the client's URLs, get every backlink that
// reaches it.
//
// "Reaches" is three things, each said separately:
//   exact     — the link's target is this page, by the importer's own URL key
//               (scheme, one "www.", a trailing slash and tracking params do
//               not count);
//   variant   — the same page written another way: another letter case, a
//               query string, /index.html (the lenient key agrees);
//   redirect  — the link points at another URL that a redirect check traced
//               to this page (an old slug, http → https, a moved service page).
// Crawlers list a link under the URL it names, so without the last two a page
// that moved looked as if it had lost its links.
//
// Also: Google's own count for the page (Search Console "Top target pages"),
// the planned and bought links aimed at it (Link Plan), who links (one row per
// domain), and the anchor mix when a classifier is given.
//
// Shared by Backlinks → Links to a page and the MCP's links_to_page, so the
// two always give the same answer. Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

import { canonicalUrlKey, lenientUrlKey } from "./urlKey.ts";
import { anchorProfile, type AnchorClassifier, type AnchorLink, type AnchorProfile } from "./anchors.ts";

export type PageMatch = "exact" | "variant" | "redirect";

/** A reconciled link (LinkEntity in the app, reconcileBacklinks' output in the MCP). */
export interface PageLinkInput extends AnchorLink {
  sourceUrlKey: string;
  bucket?: string;
  quarantined?: boolean;
  inManual?: boolean;
  ahrefsLost?: boolean;
  semrushLost?: boolean;
  mangoolsLost?: boolean;
  dataforseoLost?: boolean;
  isSpam?: boolean;
  referringTitle?: string;
}

export interface RedirectHint {
  /** The starting URL's key (RedirectResult.id). */
  id: string;
  finalUrl?: string;
  finalStatus?: number;
  loop?: boolean;
  error?: string;
}

export interface PlanItemInput {
  id: string;
  month: string;
  targetPage: string;
  status: string;
  anchorType?: string;
  anchorText?: string;
  vendorDomain?: string;
  price?: number;
  currency?: string;
  liveUrl?: string;
  lastCheck?: { outcome?: string; checkedAt?: number };
}

export interface GscTargetInput {
  targetUrlKey?: string;
  linkCount?: number;
}

export type PageLink<L extends PageLinkInput = PageLinkInput> = L & {
  match: PageMatch;
  /** For a variant or a redirect: the URL the link actually names. */
  via?: string;
  /** Some crawler reports it gone, even if nobody has re-checked it. */
  reportedLost: boolean;
};

export interface PageDomain {
  domain: string;
  links: number;
  dofollow: number;
  bestDr: number | null;
  anchors: string[];
  firstSeen: string | null;
  lastSeen: string | null;
  /** Every one of this domain's links to the page is lost. */
  allLost: boolean;
  matches: PageMatch[];
}

export interface LinksToPageResult<L extends PageLinkInput = PageLinkInput> {
  pageKey: string;
  links: PageLink<L>[];
  domains: PageDomain[];
  summary: {
    links: number;
    referringDomains: number;
    dofollowLinks: number;
    dofollowDomains: number;
    exact: number;
    variant: number;
    viaRedirect: number;
    lost: number;
    reportedLost: number;
    /** First seen in the 90 days up to `today`. */
    newLast90Days: number;
    bestDr: number | null;
    byTool: { gsc: number; ahrefs: number; semrush: number; mangools: number; dataforseo: number; manual: number };
    /** Links left out because their domain is quarantined as spam (when excluded). */
    quarantinedHidden: number;
    /** Search Console's "incoming links" for this page, when a Top target pages export is imported. */
    gscIncomingLinks: number | null;
  };
  /** The other URLs that count as this page, and how many links name each. */
  otherForms: { url: string; match: Exclude<PageMatch, "exact">; links: number; redirectStatus?: number }[];
  planned: PlanItemInput[];
  anchors: AnchorProfile | null;
  /**
   * This URL itself redirects elsewhere (a redirect check says so): its links
   * now count for that page, and that page is the one to look at.
   */
  redirectsTo: { url: string; key: string; status?: number } | null;
}

/**
 * The key for what was pasted: a full URL, a bare host/path, or a path on the
 * client's own site ("/ceramic-coating/"), which needs `siteDomain`.
 */
export function pageKeyFor(input: string, siteDomain?: string): string | null {
  const s = String(input ?? "").trim();
  if (!s) return null;
  if (s.startsWith("/")) return siteDomain ? canonicalUrlKey(`https://${siteDomain.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}${s}`) : null;
  return canonicalUrlKey(s);
}

const looseKey = (key: string) => lenientUrlKey(key) ?? key;
const minStr = (a: string | null, b?: string) => (b && (!a || b < a) ? b : a);
const maxStr = (a: string | null, b?: string) => (b && (!a || b > a) ? b : a);

function daysBefore(today: string, n: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

export function linksToPage<L extends PageLinkInput>(input: {
  pageKey: string;
  links: readonly L[];
  redirects?: readonly RedirectHint[];
  planItems?: readonly PlanItemInput[];
  gscTargets?: readonly GscTargetInput[];
  classify?: AnchorClassifier;
  /** Leave out links from quarantined (spam) domains. Default true. */
  excludeQuarantined?: boolean;
  /** yyyy-mm-dd, for "new in the last 90 days". Default: now. */
  today?: string;
}): LinksToPageResult<L> {
  const { pageKey } = input;
  const loose = looseKey(pageKey);
  const excludeQuarantined = input.excludeQuarantined ?? true;
  const today = input.today ?? new Date().toISOString().slice(0, 10);

  // Link targets a redirect check traced here. A loop or an error is not a
  // redirect to anywhere; the chain's end must be this page (or a variant).
  const redirectsHere = new Map<string, RedirectHint>();
  for (const r of input.redirects ?? []) {
    if (!r.finalUrl || r.loop || r.error || r.id === pageKey) continue;
    const end = canonicalUrlKey(r.finalUrl);
    if (end && (end === pageKey || looseKey(end) === loose)) redirectsHere.set(r.id, r);
  }

  // Does the page itself redirect away?
  let redirectsTo: LinksToPageResult["redirectsTo"] = null;
  for (const r of input.redirects ?? []) {
    if (r.id !== pageKey || !r.finalUrl || r.loop || r.error) continue;
    const end = canonicalUrlKey(r.finalUrl);
    if (end && end !== pageKey && looseKey(end) !== loose) redirectsTo = { url: r.finalUrl, key: end, status: r.finalStatus };
  }

  const out: PageLink<L>[] = [];
  let quarantinedHidden = 0;
  for (const l of input.links) {
    const t = l.targetUrlKey;
    if (!t) continue;
    let match: PageMatch | null = null;
    if (t === pageKey) match = "exact";
    else if (looseKey(t) === loose) match = "variant";
    else if (redirectsHere.has(t)) match = "redirect";
    if (!match) continue;
    if (excludeQuarantined && l.quarantined) {
      quarantinedHidden++;
      continue;
    }
    out.push({
      ...l,
      match,
      ...(match === "exact" ? {} : { via: l.targetDisplayUrl ?? t }),
      reportedLost: !!(l.ahrefsLost || l.semrushLost || l.mangoolsLost || l.dataforseoLost),
    });
  }
  // Exact first, then the strongest links: dofollow, then DR.
  const order: Record<PageMatch, number> = { exact: 0, variant: 1, redirect: 2 };
  out.sort(
    (a, b) =>
      order[a.match] - order[b.match] ||
      Number(!!a.nofollow) - Number(!!b.nofollow) ||
      (b.domainRating ?? -1) - (a.domainRating ?? -1) ||
      a.sourceUrlKey.localeCompare(b.sourceUrlKey),
  );

  // One row per referring domain.
  const byDomain = new Map<string, PageDomain & { anchorCount: Map<string, number>; lostCount: number; matchSet: Set<PageMatch> }>();
  for (const l of out) {
    let d = byDomain.get(l.sourceDomainKey);
    if (!d) {
      d = { domain: l.sourceDomainKey, links: 0, dofollow: 0, bestDr: null, anchors: [], firstSeen: null, lastSeen: null, allLost: false, matches: [], anchorCount: new Map(), lostCount: 0, matchSet: new Set() };
      byDomain.set(l.sourceDomainKey, d);
    }
    d.links++;
    if (!l.nofollow && !l.ugc && !l.sponsored) d.dofollow++;
    if (l.domainRating != null) d.bestDr = Math.max(d.bestDr ?? -1, l.domainRating);
    const a = (l.anchor ?? "").trim();
    if (a) d.anchorCount.set(a, (d.anchorCount.get(a) ?? 0) + 1);
    d.firstSeen = minStr(d.firstSeen, l.firstSeen);
    d.lastSeen = maxStr(d.lastSeen, l.lastSeen);
    if (l.linkLive === "lost") d.lostCount++;
    d.matchSet.add(l.match);
  }
  const domains: PageDomain[] = [...byDomain.values()]
    .map(({ anchorCount, lostCount, matchSet, ...d }) => ({
      ...d,
      anchors: [...anchorCount.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([a]) => a),
      allLost: lostCount === d.links,
      matches: (["exact", "variant", "redirect"] as PageMatch[]).filter((m) => matchSet.has(m)),
    }))
    .sort((a, b) => b.dofollow - a.dofollow || (b.bestDr ?? -1) - (a.bestDr ?? -1) || b.links - a.links || a.domain.localeCompare(b.domain));

  const forms = new Map<string, { url: string; match: Exclude<PageMatch, "exact">; links: number; redirectStatus?: number }>();
  for (const l of out) {
    if (l.match === "exact") continue;
    const key = l.targetUrlKey!;
    const f = forms.get(key) ?? { url: l.via ?? key, match: l.match, links: 0, ...(l.match === "redirect" ? { redirectStatus: redirectsHere.get(key)?.finalStatus } : {}) };
    f.links++;
    forms.set(key, f);
  }

  const dofollow = (l: PageLinkInput) => !l.nofollow && !l.ugc && !l.sponsored;
  const since = daysBefore(today, 90);
  let gscIncomingLinks: number | null = null;
  for (const g of input.gscTargets ?? []) {
    if (!g.targetUrlKey || g.linkCount == null) continue;
    if (g.targetUrlKey === pageKey || looseKey(g.targetUrlKey) === loose) gscIncomingLinks = (gscIncomingLinks ?? 0) + g.linkCount;
  }

  const planned = (input.planItems ?? [])
    .filter((p) => {
      const k = canonicalUrlKey(p.targetPage);
      return !!k && (k === pageKey || looseKey(k) === loose);
    })
    .sort((a, b) => b.month.localeCompare(a.month));

  return {
    pageKey,
    links: out,
    domains,
    summary: {
      links: out.length,
      referringDomains: domains.length,
      dofollowLinks: out.filter(dofollow).length,
      dofollowDomains: domains.filter((d) => d.dofollow > 0).length,
      exact: out.filter((l) => l.match === "exact").length,
      variant: out.filter((l) => l.match === "variant").length,
      viaRedirect: out.filter((l) => l.match === "redirect").length,
      lost: out.filter((l) => l.linkLive === "lost").length,
      reportedLost: out.filter((l) => l.reportedLost).length,
      newLast90Days: out.filter((l) => !!l.firstSeen && l.firstSeen >= since).length,
      bestDr: out.reduce<number | null>((m, l) => (l.domainRating != null ? Math.max(m ?? -1, l.domainRating) : m), null),
      byTool: {
        gsc: out.filter((l) => l.gsc && l.gsc !== "none").length,
        ahrefs: out.filter((l) => l.inAhrefs).length,
        semrush: out.filter((l) => l.inSemrush).length,
        mangools: out.filter((l) => l.inMangools).length,
        dataforseo: out.filter((l) => l.inDataforseo).length,
        manual: out.filter((l) => l.inManual).length,
      },
      quarantinedHidden,
      gscIncomingLinks,
    },
    otherForms: [...forms.values()].sort((a, b) => b.links - a.links),
    planned,
    anchors: input.classify ? anchorProfile(out, input.classify) : null,
    redirectsTo,
  };
}

/**
 * The client's pages that have links, most referring domains first: the
 * picker's suggestions. Keyed like linksToPage, so picking one finds them all:
 * spellings of one page are one row, and a URL that redirects is counted under
 * the page it lands on (`viaRedirect` says how many links came that way).
 */
export function linkedPages(
  links: readonly PageLinkInput[],
  excludeQuarantined = true,
  redirects: readonly RedirectHint[] = [],
): { pageKey: string; url: string; links: number; domains: number; viaRedirect: number }[] {
  const landsOn = new Map<string, { key: string; url: string }>();
  for (const r of redirects) {
    if (!r.finalUrl || r.loop || r.error) continue;
    const end = canonicalUrlKey(r.finalUrl);
    if (end && looseKey(end) !== looseKey(r.id)) landsOn.set(r.id, { key: end, url: r.finalUrl });
  }
  const by = new Map<string, { pageKey: string; url: string; links: number; domains: Set<string>; viaRedirect: number; named: boolean }>();
  for (const l of links) {
    if (!l.targetUrlKey || (excludeQuarantined && l.quarantined)) continue;
    const moved = landsOn.get(l.targetUrlKey);
    const pageKey = moved?.key ?? l.targetUrlKey;
    const k = looseKey(pageKey);
    let p = by.get(k);
    if (!p) by.set(k, (p = { pageKey, url: moved?.url ?? l.targetDisplayUrl ?? l.targetUrlKey, links: 0, domains: new Set(), viaRedirect: 0, named: !moved }));
    // Prefer a spelling a link actually used over the redirect's end URL.
    if (!moved && !p.named) Object.assign(p, { pageKey, url: l.targetDisplayUrl ?? l.targetUrlKey, named: true });
    p.links++;
    if (moved) p.viaRedirect++;
    p.domains.add(l.sourceDomainKey);
  }
  return [...by.values()]
    .map((p) => ({ pageKey: p.pageKey, url: p.url, links: p.links, domains: p.domains.size, viaRedirect: p.viaRedirect }))
    .sort((a, b) => b.domains - a.domains || b.links - a.links || a.url.localeCompare(b.url));
}
