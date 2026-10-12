// ---------------------------------------------------------------------------
// Anchor text: what the links pointing at a client actually say.
//
// Every backlink already carries its anchor (Ahrefs, Semrush and Mangools
// exports and DataForSEO pulls all have it; GSC link exports do not), but nothing in the app
// ever added them up — so "what is our anchor profile?", "which pages are
// over-optimised?" and "which spam network is linking with the same sentence?"
// had no answer short of exporting and pivoting by hand.
//
// This file is PURE on purpose: no app imports beyond types, no database, no
// DOM. The Backlinks → Anchors view and the MCP's anchor_report tool both call
// it, so the two can never classify the same anchor differently. (The MCP
// loads this .ts file directly with Node's type stripping, which is why brand
// matching arrives as a function rather than an import.)
//
// Nothing here is stored. Anchors are grouped and classified when someone
// looks, from the link entities that already exist.
// ---------------------------------------------------------------------------

import { coreService } from "../engine/enrich.ts";

export type AnchorType = "branded" | "naked" | "exact" | "partial" | "generic" | "empty" | "other";

/** Display order and labels — the conventional anchor-profile buckets. */
export const ANCHOR_TYPES: { type: AnchorType; label: string; hint: string }[] = [
  { type: "branded", label: "Branded", hint: "Uses the client's brand terms" },
  { type: "naked", label: "Naked URL", hint: "The address itself, e.g. example.com or https://…" },
  { type: "exact", label: "Exact match", hint: "Exactly one of the client's keywords" },
  { type: "partial", label: "Partial match", hint: "Contains one of the client's keywords or service terms" },
  { type: "generic", label: "Generic", hint: "“click here”, “visit website”, “read more”…" },
  { type: "empty", label: "Empty / image", hint: "No anchor text — usually an image link" },
  { type: "other", label: "Other", hint: "Everything else: sentences, names, random strings" },
];

export const ANCHOR_LABEL: Record<AnchorType, string> = Object.fromEntries(
  ANCHOR_TYPES.map((t) => [t.type, t.label]),
) as Record<AnchorType, string>;

/** The grouping key: case, spacing and wrapping quotes do not make a different anchor. */
export function anchorKey(anchor: string | undefined | null): string {
  return (anchor ?? "")
    .replace(/[ \s]+/g, " ")
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .toLowerCase();
}

const URL_LIKE = /^(https?:\/\/|www\.)\S+$|^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+(\/\S*)?$/i;

// Whole-anchor matches, after punctuation is dropped.
const GENERIC_EXACT = new Set(
  [
    "click here", "here", "click", "this", "this site", "this website", "this page", "this link", "this post",
    "website", "web site", "site", "webpage", "web page", "homepage", "home page", "home", "link", "url",
    "visit", "visit site", "visit website", "visit the website", "visit us", "visit our website", "visit page",
    "go", "go here", "go to site", "go to website", "go to this website", "go to this site",
    "read more", "read", "learn more", "more", "more info", "more information", "info", "information",
    "details", "see more", "see details", "view more", "view site", "view website", "view publisher site",
    "check it out", "check this out", "find out more", "continue reading", "continue", "source", "official site",
    "official website", "the website", "our website", "their website", "company website", "open", "next", "page",
    "article", "blog", "post", "view", "website link", "external link", "click to visit", "discover more",
  ].map((s) => s.toLowerCase()),
);
// Phrases that make a SHORT anchor generic wherever they appear
// ("Icon - external link Visit Website").
const GENERIC_PHRASES = ["click here", "visit website", "visit site", "read more", "learn more", "view site", "go to this website", "view publisher site"];

function words(s: string): string[] {
  return s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export interface AnchorContext {
  /** True when the text uses one of the client's brand terms. */
  isBranded: (text: string) => boolean;
  /**
   * The client's keywords, lower-case: non-branded Search Console queries it
   * has impressions for, and its service terms. Exact match = the anchor IS one
   * of these; partial = it contains one.
   */
  keywords: string[];
  /**
   * The client's cities (`project.cities`): a keyword's place is optional for partial match, so "ceramic coating" is partial for
   * "ceramic coating naples" (contract §14.4, the rule RankLens and LinkMap share).
   */
  cities?: string[];
}

export interface AnchorClassifier {
  (anchor: string | undefined | null): AnchorType;
}

/** A word with its plural folded ("coatings" → "coating", "services" → "service", "batteries" → "battery"). */
export function foldPlural(w: string): string {
  if (w.length <= 3 || /(ss|us|is)$/.test(w)) return w;
  if (w.endsWith("ies") && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(ches|shes|xes|zes|sses)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s")) return w.slice(0, -1);
  return w;
}

/**
 * Build a classifier for one client. Precedence, first match wins:
 * empty → naked URL → branded → generic → exact → partial → other.
 * Branded comes before keywords because "So Fresh ceramic coating" is the
 * brand speaking, and before generic because the brand is the signal.
 *
 * Partial (contract §14.4, agreed with LinkMap 2026-10-12): every word of a keyword's SERVICE phrase (the keyword without its
 * place, "near me" and modifiers such as "best" or "cost") appears in the anchor, plurals folded, in any order, and the anchor is
 * not exact. "ceramic coating" is partial for "ceramic coating naples"; "naples dentist" is not.
 */
export function makeAnchorClassifier(ctx: AnchorContext): AnchorClassifier {
  // Compared punctuation-free on both sides, so "ceramic coating naples, fl"
  // and "Ceramic Coating Naples FL" are the same phrase.
  const exact = new Set(ctx.keywords.map((k) => words(anchorKey(k)).join(" ")).filter(Boolean));
  // Each keyword's service phrase as a set of plural-folded words, once each. A phrase under 4 letters would "partially match"
  // half the internet, so it is left out.
  const services: string[][] = [];
  const seen = new Set<string>();
  for (const k of ctx.keywords) {
    const core = coreService(words(anchorKey(k)).join(" "), ctx.cities ?? []);
    if (core === "(other)") continue;
    const ws = [...new Set(words(core).map(foldPlural))].sort();
    const key = ws.join(" ");
    if (key.replace(/ /g, "").length < 4 || seen.has(key)) continue;
    seen.add(key);
    services.push(ws);
  }
  // Word → the phrases holding it, so an anchor only checks the phrases it could complete.
  const byWord = new Map<string, number[]>();
  services.forEach((ws, i) => ws.forEach((w) => byWord.set(w, [...(byWord.get(w) ?? []), i])));
  const isPartial = (bare: string) => {
    const have = new Set(words(bare).map(foldPlural));
    const hits = new Map<number, number>();
    for (const w of have) for (const i of byWord.get(w) ?? []) hits.set(i, (hits.get(i) ?? 0) + 1);
    for (const [i, n] of hits) if (n === services[i].length) return true;
    return false;
  };
  const cache = new Map<string, AnchorType>();

  return (anchor) => {
    const key = anchorKey(anchor);
    const hit = cache.get(key);
    if (hit) return hit;
    let t: AnchorType;
    const bare = words(key).join(" ");
    if (!bare) t = "empty";
    else if (URL_LIKE.test(key)) t = "naked";
    else if (ctx.isBranded(key)) t = "branded";
    else if (GENERIC_EXACT.has(bare) || (words(key).length <= 6 && GENERIC_PHRASES.some((p) => bare.includes(p)))) t = "generic";
    else if (exact.has(bare)) t = "exact";
    else if (isPartial(bare)) t = "partial";
    else t = "other";
    cache.set(key, t);
    return t;
  };
}

// --- aggregation -------------------------------------------------------------

/** The fields of a link the report reads. LinkEntity satisfies it. */
export interface AnchorLink {
  anchor?: string;
  sourceDomainKey: string;
  sourceUrlKey?: string;
  displayUrl?: string;
  targetUrlKey?: string;
  targetDisplayUrl?: string;
  nofollow?: boolean;
  ugc?: boolean;
  sponsored?: boolean;
  domainRating?: number;
  inAhrefs?: boolean;
  inSemrush?: boolean;
  inMangools?: boolean;
  inDataforseo?: boolean;
  gsc?: string;
  firstSeen?: string;
  lastSeen?: string;
  linkLive?: string;
}

export interface AnchorRow {
  key: string;
  /** The most common spelling, for display. */
  anchor: string;
  type: AnchorType;
  links: number;
  domains: number;
  dofollow: number;
  nofollow: number;
  ugc: number;
  sponsored: number;
  bestDr: number | null;
  /** Target pages, most-linked first. */
  targets: { url: string; links: number }[];
  tools: { ahrefs: number; semrush: number; mangools: number; dataforseo: number };
  lost: number;
  firstSeen: string | null;
  lastSeen: string | null;
}

export interface TargetRow {
  url: string;
  links: number;
  domains: number;
  anchors: number;
  topAnchors: { anchor: string; type: AnchorType; links: number }[];
  /** Links per anchor type, for the mix bar. */
  mix: Record<AnchorType, number>;
  /** Share of this page's links whose anchor is an exact keyword. */
  exactShare: number;
}

export interface AnchorProfile {
  links: number;
  /** Links left out because no tool reported their anchor (a Search Console link): not counted as "Empty / image". */
  noAnchorData?: number;
  domains: number;
  anchors: number;
  byType: Record<AnchorType, { anchors: number; links: number; domains: number }>;
}

const emptyMix = (): Record<AnchorType, number> =>
  ({ branded: 0, naked: 0, exact: 0, partial: 0, generic: 0, empty: 0, other: 0 }) as Record<AnchorType, number>;

const minStr = (a: string | null, b?: string) => (b && (!a || b < a) ? b : a);
const maxStr = (a: string | null, b?: string) => (b && (!a || b > a) ? b : a);
/**
 * A page is grouped by its CANONICAL key: tools write the same page as
 * http/https, www/bare and with or without a slash, and grouping by what they
 * wrote split one page into several rows. The commonest spelling is shown.
 */
const targetKey = (l: AnchorLink) => l.targetUrlKey ?? l.targetDisplayUrl ?? "(unknown)";
const targetShown = (l: AnchorLink) => l.targetDisplayUrl ?? l.targetUrlKey ?? "(unknown)";

/** The most frequent display spelling per key. */
function commonest(spellings: Map<string, number>): string {
  let best = "";
  let n = -1;
  for (const [s, c] of spellings) if (c > n) [best, n] = [s, c];
  return best;
}

/**
 * Whether a link's anchor is known. A link only Search Console reports has no anchor at all (its exports don't carry one): that is "no data",
 * not an empty or image anchor. A crawler's link with no text IS an empty / image anchor.
 */
export const hasAnchorData = (l: AnchorLink) => !!anchorKey(l.anchor) || !!(l.inAhrefs || l.inSemrush || l.inMangools || l.inDataforseo);

/** One row per anchor (grouped by anchorKey), most referring domains first. */
export function aggregateAnchors(all: AnchorLink[], classify: AnchorClassifier): AnchorRow[] {
  const links = all.filter(hasAnchorData);
  type Acc = AnchorRow & {
    spellings: Map<string, number>;
    domainSet: Set<string>;
    targetMap: Map<string, { links: number; shown: Map<string, number> }>;
  };
  const by = new Map<string, Acc>();
  for (const l of links) {
    const key = anchorKey(l.anchor);
    let a = by.get(key);
    if (!a) {
      a = {
        key,
        anchor: "",
        type: classify(l.anchor),
        links: 0,
        domains: 0,
        dofollow: 0,
        nofollow: 0,
        ugc: 0,
        sponsored: 0,
        bestDr: null,
        targets: [],
        tools: { ahrefs: 0, semrush: 0, mangools: 0, dataforseo: 0 },
        lost: 0,
        firstSeen: null,
        lastSeen: null,
        spellings: new Map(),
        domainSet: new Set(),
        targetMap: new Map(),
      };
      by.set(key, a);
    }
    a.links++;
    const spelled = (l.anchor ?? "").replace(/\s+/g, " ").trim();
    a.spellings.set(spelled, (a.spellings.get(spelled) ?? 0) + 1);
    a.domainSet.add(l.sourceDomainKey);
    if (l.nofollow) a.nofollow++;
    else a.dofollow++;
    if (l.ugc) a.ugc++;
    if (l.sponsored) a.sponsored++;
    if (typeof l.domainRating === "number" && (a.bestDr === null || l.domainRating > a.bestDr)) a.bestDr = l.domainRating;
    const tk = targetKey(l);
    const tm = a.targetMap.get(tk) ?? { links: 0, shown: new Map<string, number>() };
    tm.links++;
    const shown = targetShown(l);
    tm.shown.set(shown, (tm.shown.get(shown) ?? 0) + 1);
    a.targetMap.set(tk, tm);
    if (l.inAhrefs) a.tools.ahrefs++;
    if (l.inSemrush) a.tools.semrush++;
    if (l.inMangools) a.tools.mangools++;
    if (l.inDataforseo) a.tools.dataforseo++;
    if (l.linkLive === "lost") a.lost++;
    a.firstSeen = minStr(a.firstSeen, l.firstSeen);
    a.lastSeen = maxStr(a.lastSeen, l.lastSeen);
  }
  const out: AnchorRow[] = [];
  for (const a of by.values()) {
    const { spellings, domainSet, targetMap, ...row } = a;
    row.anchor = commonest(spellings);
    row.domains = domainSet.size;
    row.targets = [...targetMap.values()]
      .sort((x, y) => y.links - x.links)
      .map((t) => ({ url: commonest(t.shown), links: t.links }));
    out.push(row);
  }
  return out.sort((a, b) => b.domains - a.domains || b.links - a.links || a.key.localeCompare(b.key));
}

/** The anchor profile: how links, domains and distinct anchors split across types. */
export function anchorProfile(all: AnchorLink[], classify: AnchorClassifier): AnchorProfile {
  const links = all.filter(hasAnchorData);
  const byType = Object.fromEntries(
    ANCHOR_TYPES.map((t) => [t.type, { anchors: new Set<string>(), links: 0, domains: new Set<string>() }]),
  ) as Record<AnchorType, { anchors: Set<string>; links: number; domains: Set<string> }>;
  const allDomains = new Set<string>();
  const allAnchors = new Set<string>();
  for (const l of links) {
    const t = classify(l.anchor);
    const key = anchorKey(l.anchor);
    byType[t].links++;
    byType[t].anchors.add(key);
    byType[t].domains.add(l.sourceDomainKey);
    allDomains.add(l.sourceDomainKey);
    allAnchors.add(key);
  }
  return {
    links: links.length,
    ...(all.length > links.length ? { noAnchorData: all.length - links.length } : {}),
    domains: allDomains.size,
    anchors: allAnchors.size,
    byType: Object.fromEntries(
      Object.entries(byType).map(([t, v]) => [t, { anchors: v.anchors.size, links: v.links, domains: v.domains.size }]),
    ) as AnchorProfile["byType"],
  };
}

/** One row per target page: its anchor mix. Most-linked pages first. */
export function aggregateTargets(all: AnchorLink[], classify: AnchorClassifier): TargetRow[] {
  const links = all.filter(hasAnchorData);
  const by = new Map<
    string,
    { links: number; shown: Map<string, number>; domains: Set<string>; anchors: Map<string, { anchor: string; type: AnchorType; links: number }>; mix: Record<AnchorType, number> }
  >();
  for (const l of links) {
    const tk = targetKey(l);
    let a = by.get(tk);
    if (!a) by.set(tk, (a = { links: 0, shown: new Map(), domains: new Set(), anchors: new Map(), mix: emptyMix() }));
    const shown = targetShown(l);
    a.shown.set(shown, (a.shown.get(shown) ?? 0) + 1);
    const type = classify(l.anchor);
    const key = anchorKey(l.anchor);
    a.links++;
    a.domains.add(l.sourceDomainKey);
    a.mix[type]++;
    const an = a.anchors.get(key) ?? { anchor: (l.anchor ?? "").trim(), type, links: 0 };
    an.links++;
    a.anchors.set(key, an);
  }
  return [...by.values()]
    .map((a) => ({
      url: commonest(a.shown),
      links: a.links,
      domains: a.domains.size,
      anchors: a.anchors.size,
      topAnchors: [...a.anchors.values()].sort((x, y) => y.links - x.links).slice(0, 5),
      mix: a.mix,
      exactShare: a.links ? a.mix.exact / a.links : 0,
    }))
    .sort((a, b) => b.domains - a.domains || b.links - a.links);
}

/**
 * The client's keywords for classification: non-branded queries with at least
 * `minImpressions`, most-seen first, capped, plus service terms. Takes plain
 * query rows so the app (live store or snapshot) and the MCP can both feed it.
 */
export function keywordsForAnchors(
  queries: { query: string; impressions: number }[],
  isBranded: (text: string) => boolean,
  serviceTerms: string[] = [],
  { minImpressions = 5, max = 1500 } = {},
): string[] {
  const kw = queries
    .filter((q) => q.impressions >= minImpressions && !isBranded(q.query))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, max)
    .map((q) => anchorKey(q.query));
  return [...new Set([...kw, ...serviceTerms.map(anchorKey)])].filter(Boolean);
}
