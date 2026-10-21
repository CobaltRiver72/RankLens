// ---------------------------------------------------------------------------
// Link gap: which of the CLIENT's pages matches the competitor page a site links to (2026-10-21: "never everything to the home page").
// A competitor link is stored with its target page. This reads that page's slug (and, when the slug says nothing, its anchors) for a
// service and a city, and finds the client's page for it from what RankLens already holds, free:
//   1. a city's location page for that service  (/area-we-serve/bonita-springs-fl/ceramic-coatings/)
//   2. the city's location page                 (a city in the slug: it belongs on that city's page)
//   3. the service's page                       (Client → Services' page, else the page its tracked keywords aim at, else a site page of that service)
//   4. the home page, marked "home (no matching page)": a competitor's home page, a blog post, or nothing found.
// Nothing is guessed: a page that matches nothing says so. Pure: the app, the MCP and the tests load it (relative imports, `.ts` suffix).
// ---------------------------------------------------------------------------

import { STATE_ABBR } from "../geo/usStates.ts";
import { DEFAULT_SERVICE_RULES, canonicalService } from "../market/markets.ts";
import { keywordServiceOf, type ServiceLite } from "../rank/keywordService.ts";

export interface MatchSitePage {
  url: string;
  kind?: string;
}
export interface MatchService extends ServiceLite {
  url?: string;
}
export interface MatchKeyword {
  query: string;
  pageUrl?: string;
  status?: string;
  tags?: string[];
}
export interface ClientPagesIn {
  /** The client's home page as a URL. */
  home: string;
  sitePages: readonly MatchSitePage[];
  services: readonly MatchService[];
  keywords: readonly MatchKeyword[];
}
/** A competitor page a site links to, with the anchors used on it (the market store's `pages`). */
export interface CompetitorPageIn {
  url: string;
  anchors?: readonly string[];
}

export type MatchBy = "service-city" | "city" | "service" | "home";
export interface PageMatch {
  /** The client's page to aim the link at. */
  url: string;
  /** "/ceramic-coating/" */
  path: string;
  /** No matching page: this is the home page. */
  home: boolean;
  by: MatchBy;
  /** In words: what matched what ("Ceramic coating in Bonita Springs → …"), or why it is the home page. */
  reason: string;
  service?: string;
  city?: string;
  /** What the service and city were read from. */
  from?: "slug" | "anchor";
}

// --- small helpers -----------------------------------------------------------------------------------------------------------------------

const KNOWN = new Set(DEFAULT_SERVICE_RULES.synonyms.map((x) => x.label));
const words = (x: string) => x.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
const spaced = (x: string) => ` ${words(x).join(" ")} `;
/** One URL whatever its spelling: no scheme, no www, no query or hash, no trailing slash, lower case. */
export const pageKeyOf = (url: string) =>
  url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
/** "/ceramic-coating/" from any URL or path; "/" for the home page. */
export function pathOfUrl(url: string): string {
  const noQuery = url.trim().replace(/[?#].*$/, "");
  const p = noQuery.replace(/^(?:[a-z]+:)?\/\/[^/]+/i, "");
  return p ? (p.startsWith("/") ? p : `/${p}`) : "/";
}
const segmentsOf = (url: string) => pathOfUrl(url).split("/").filter(Boolean);
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** "ap3-ppf.com/ceramic-coating/": the host without www and the path, the query dropped. */
export function displayPage(url: string): string {
  const host = /^(?:[a-z]+:)?\/\/([^/?#]+)/i.exec(url.trim())?.[1]?.replace(/^www\./i, "") ?? "";
  const path = pathOfUrl(url);
  return path === "/" ? (host ? `${host}/` : "/") : `${host}${path}`;
}
/** The words of a path: "/Ceramic-Coating/naples-fl/" → "ceramic coating naples fl". */
const slugWords = (url: string) => words(segmentsOf(url).map(decoded).join(" "));
/** A location page's city words: "bonita-springs-fl" → "bonita springs" (a trailing state is not part of the name). */
function cityWordsOf(slug: string): string {
  const w = words(decoded(slug));
  const last = w[w.length - 1] ?? "";
  return (w.length > 1 && last.length === 2 && STATE_ABBR[last] ? w.slice(0, -1) : w).join(" ");
}
const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** The client's home page as a URL: the site field is sometimes saved without https:// ("acme.com"). "" when there is none. */
export function homeUrlOf(client: string | undefined, own: string | undefined): string {
  const raw = (client || own || "").trim();
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, "")}${raw.includes("/") ? "" : "/"}`;
}

// --- the client's pages, indexed once --------------------------------------------------------------------------------------------------

interface CityNode {
  url: string;
  key: string;
  /** "bonita springs" */
  words: string;
  /** The location pages under this city's page (a service page of that city). */
  children: { url: string; key: string; service: string | null }[];
}
interface ServiceEntry {
  service: MatchService;
  /** The canonical label(s) this service answers to: "Ceramic coating", or its own normalised name. */
  labels: Set<string>;
}
export interface ClientIndex {
  home: string;
  cities: CityNode[];
  services: ServiceEntry[];
  /** The service pages on the site by their label: a site page of kind service whose slug names it. */
  sitePagesByLabel: Map<string, string[]>;
  /** The page tracked keywords aim at, by service label (not location pages), the most-aimed-at first. */
  keywordPagesByLabel: Map<string, string[]>;
  /** The words a service can be read from, beyond the known labels: the client's own service names and synonyms. */
  extra: string[];
}

const labelOf = (text: string, extra: readonly string[]): string | null => {
  const l = canonicalService(text, DEFAULT_SERVICE_RULES, { contain: true, extra });
  return KNOWN.has(l) || extra.some((e) => e === l) ? l : null;
};

/** Everything the matcher needs from the client's pages, built once for a whole gap table. */
export function buildClientIndex(p: ClientPagesIn): ClientIndex {
  const extra = [...new Set(p.services.flatMap((s) => [s.name, ...(s.synonyms ?? [])]).map((x) => words(x).join(" ")).filter((x) => x.length > 2 && !canonicalServiceKnown(x)))];
  const services: ServiceEntry[] = p.services.map((s) => {
    const labels = new Set<string>();
    for (const t of [s.name, ...(s.synonyms ?? [])]) {
      const l = labelOf(t, extra);
      if (l) labels.add(l);
    }
    return { service: s, labels };
  });
  const lite: ServiceLite[] = p.services.map((s) => ({ name: s.name, keywords: s.keywords, mainKeyword: s.mainKeyword, synonyms: s.synonyms, core: s.core }));

  // City pages: each location page under the longest other location page its path starts with is that page's child (a service of that city).
  const locs = p.sitePages
    .filter((x) => x.kind === "location")
    .map((x) => ({ url: x.url, key: pageKeyOf(x.url), segs: segmentsOf(x.url) }))
    .sort((a, b) => a.segs.length - b.segs.length || a.key.localeCompare(b.key));
  const nodes = new Map<string, CityNode>();
  const parentOf = (segs: string[]): CityNode | undefined => {
    for (let n = segs.length - 1; n > 0; n--) {
      const prefix = `/${segs.slice(0, n).join("/")}`;
      for (const c of nodes.values()) if (pathOfUrl(c.url).replace(/\/$/, "") === prefix) return c;
    }
    return undefined;
  };
  for (const l of locs) {
    if (nodes.has(l.key)) continue;
    const parent = parentOf(l.segs);
    const last = l.segs[l.segs.length - 1] ?? "";
    if (parent) parent.children.push({ url: l.url, key: l.key, service: labelOf(words(decoded(last)).join(" "), extra) });
    else nodes.set(l.key, { url: l.url, key: l.key, words: cityWordsOf(last), children: [] });
  }
  const locationKeys = new Set(locs.map((l) => l.key));
  const homeKey = pageKeyOf(p.home);

  const sitePagesByLabel = new Map<string, string[]>();
  for (const x of p.sitePages) {
    if (x.kind !== "service" && x.kind !== "serviceshub") continue;
    const segs = segmentsOf(x.url);
    const l = labelOf(words(decoded(segs[segs.length - 1] ?? "")).join(" "), extra);
    if (l) sitePagesByLabel.set(l, [...(sitePagesByLabel.get(l) ?? []), x.url].sort((a, b) => segmentsOf(a).length - segmentsOf(b).length || a.localeCompare(b)));
  }

  const counts = new Map<string, Map<string, { url: string; n: number }>>();
  for (const k of p.keywords) {
    if (!k.pageUrl || (k.status && k.status !== "active")) continue;
    const key = pageKeyOf(k.pageUrl);
    if (!key || key === homeKey || locationKeys.has(key)) continue; // a city's keyword belongs to the city page, a home keyword says nothing of a service
    const svc = keywordServiceOf({ query: k.query, tags: k.tags }, lite).service;
    const entry = services.find((s) => s.service.name === svc);
    const l = (entry && [...entry.labels][0]) ?? labelOf(svc, extra) ?? labelOf(k.query, extra);
    if (!l) continue;
    const m = counts.get(l) ?? new Map();
    const cur = m.get(key) ?? { url: k.pageUrl, n: 0 };
    cur.n++;
    m.set(key, cur);
    counts.set(l, m);
  }
  const keywordPagesByLabel = new Map([...counts].map(([l, m]) => [l, [...m.values()].sort((a, b) => b.n - a.n || a.url.localeCompare(b.url)).map((x) => x.url)]));

  return { home: p.home.trim(), cities: [...nodes.values()], services, sitePagesByLabel, keywordPagesByLabel, extra };
}

function canonicalServiceKnown(x: string): boolean {
  return KNOWN.has(canonicalService(x, DEFAULT_SERVICE_RULES, { contain: true }));
}

/** The client's page for a service label: Client → Services' page, then the page its keywords aim at, then a site page of that service. */
function servicePageOf(label: string, idx: ClientIndex): { url: string; entry?: ServiceEntry } | null {
  const entries = idx.services.filter((s) => s.labels.has(label));
  const withUrl = entries.filter((e) => e.service.url).sort((a, b) => Number(!!b.service.core) - Number(!!a.service.core));
  if (withUrl[0]) return { url: withUrl[0].service.url!, entry: withUrl[0] };
  const kw = idx.keywordPagesByLabel.get(label)?.[0];
  if (kw) return { url: kw, entry: entries[0] };
  const site = idx.sitePagesByLabel.get(label)?.[0];
  if (site) return { url: site, entry: entries[0] };
  return null;
}

const serviceName = (label: string, idx: ClientIndex) => idx.services.find((s) => s.labels.has(label))?.service.name ?? (KNOWN.has(label) ? label : titleCase(label));
const cityName = (c: CityNode) => titleCase(c.words);

/** The service and the city a text names, and the client's page for it; null when neither is found or no page of the client has them. */
function matchWords(text: string, idx: ClientIndex): Omit<PageMatch, "from" | "home"> | null {
  const label = labelOf(text, idx.extra);
  const t = spaced(text);
  // The longest city name first ("port st lucie" before "lucie").
  const city = [...idx.cities].filter((c) => c.words && t.includes(` ${c.words} `)).sort((a, b) => b.words.length - a.words.length)[0] ?? null;
  const svcPage = label ? servicePageOf(label, idx) : null;

  if (city && label) {
    const sub = city.children.find((c) => c.service === label);
    if (sub) return { url: sub.url, path: pathOfUrl(sub.url), by: "service-city", service: serviceName(label, idx), city: cityName(city), reason: `${serviceName(label, idx)} in ${cityName(city)} → your ${cityName(city)} ${serviceName(label, idx).toLowerCase()} page` };
  }
  if (city) return { url: city.url, path: pathOfUrl(city.url), by: "city", city: cityName(city), ...(label ? { service: serviceName(label, idx) } : {}), reason: `${cityName(city)} → your ${cityName(city)} location page${label ? ` (no ${serviceName(label, idx).toLowerCase()} page for it)` : ""}` };
  if (label && svcPage) return { url: svcPage.url, path: pathOfUrl(svcPage.url), by: "service", service: serviceName(label, idx), reason: `${serviceName(label, idx)} → your ${serviceName(label, idx)} page` };
  return null;
}

// --- the competitor page -------------------------------------------------------------------------------------------------------------

/** A first segment that says the page is an article, not a service or a place. */
const BLOG_SEGMENTS = new Set(["blog", "blogs", "news", "article", "articles", "post", "posts", "insights", "journal", "press", "category", "tag", "tags", "author", "stories", "learn", "guides", "guide"]);
/** Whether a path is a blog post or a blog listing: /blog/…, /news/…, /2024/05/…, /category/…. */
export function isBlogPath(url: string): boolean {
  const segs = segmentsOf(url).map((s) => s.toLowerCase());
  return !!segs[0] && (BLOG_SEGMENTS.has(segs[0]) || /^(19|20)\d{2}$/.test(segs[0]));
}
export const isHomePath = (url: string): boolean => {
  const p = pathOfUrl(url).toLowerCase();
  return p === "/" || /^\/(?:index|home)(?:\.[a-z]+)?\/?$/.test(p);
};

/** The reason without the "home (no matching page)" lead-in the page cell already says. */
export const matchWhy = (m: PageMatch): string => (m.home ? m.reason.replace(/^home \(no matching page\): /, "") : m.reason);

function homeMatch(idx: ClientIndex, why: string): PageMatch {
  return { url: idx.home, path: idx.home ? pathOfUrl(idx.home) : "/", home: true, by: "home", reason: `home (no matching page): ${why}` };
}

/**
 * The client's page that matches one competitor page. The slug is read first (a service and a city); a slug that names neither falls back
 * to the anchors, most used first. A blog post and the competitor's home page never match a service: they go to the home page.
 */
export function matchClientPage(page: CompetitorPageIn, idx: ClientIndex): PageMatch {
  if (isHomePath(page.url)) return homeMatch(idx, "the competitor's home page");
  if (isBlogPath(page.url)) return homeMatch(idx, "a blog post, not a service or city page");
  const bySlug = matchWords(slugWords(page.url).join(" "), idx);
  if (bySlug) return { ...bySlug, home: false, from: "slug" };
  for (const a of page.anchors ?? []) {
    const byAnchor = matchWords(a, idx);
    if (byAnchor) return { ...byAnchor, home: false, from: "anchor", reason: `${byAnchor.reason} (read from the anchor "${a}")` };
  }
  return homeMatch(idx, "no service or city of yours is named");
}

// --- one gap row -----------------------------------------------------------------------------------------------------------------------

/** What the market store's gap read says about one site's links to one competitor (`pages`, `pageCount`, `pagesKnown`, `refdomainsOnly`). */
export interface GapCompetitorIn {
  domain: string;
  links: number;
  pages?: readonly { url: string; links: number; anchors?: readonly { anchor: string; links: number }[] }[];
  pageCount?: number;
  pagesKnown?: boolean;
  refdomainsOnly?: boolean;
}
export interface GapRowPage {
  competitor: string;
  url: string;
  /** "ap3-ppf.com/ceramic-coating/" */
  shown: string;
  links: number;
  anchors: string[];
  match: PageMatch;
}
export interface GapRowPages {
  /** Every known page: the ones that matched a page of yours first, each group most links first; at most what the store returned (5 a competitor). */
  pages: GapRowPage[];
  /** Pages the store counted beyond those listed. */
  more: number;
  /** A competitor whose links have no target: said as "page not known …", never guessed. */
  unknown: { competitor: string; why: string }[];
  /** The page to plan the link to: the first page that matched something, else the home page. */
  plan: { match: PageMatch; from: GapRowPage | null };
}

export const UNKNOWN_REFDOMAINS = "page not known (a referring-domains report)";
export const UNKNOWN_NO_TARGET = "page not known (these links have no target page)";

/** The competitor pages of one gap row, each with the client's matching page, and the page a "Plan a link" aims at. */
export function gapRowPages(competitors: readonly GapCompetitorIn[], idx: ClientIndex): GapRowPages {
  const pages: GapRowPage[] = [];
  const unknown: GapRowPages["unknown"] = [];
  let more = 0;
  for (const c of competitors) {
    const list = c.pages ?? [];
    if (!list.length) {
      unknown.push({ competitor: c.domain, why: c.refdomainsOnly ? UNKNOWN_REFDOMAINS : UNKNOWN_NO_TARGET });
      continue;
    }
    for (const pg of list) {
      pages.push({ competitor: c.domain, url: pg.url, shown: displayPage(pg.url), links: pg.links, anchors: (pg.anchors ?? []).map((a) => a.anchor), match: matchClientPage({ url: pg.url, anchors: (pg.anchors ?? []).map((a) => a.anchor) }, idx) });
    }
    more += Math.max(0, (c.pageCount ?? list.length) - list.length);
  }
  // The pages that matched something first (most links first), then the ones that fall back to the home page: the first is the one Plan a link aims at.
  pages.sort((a, b) => Number(a.match.home) - Number(b.match.home) || b.links - a.links);
  const best = pages[0] ?? null;
  return { pages, more, unknown, plan: { match: best?.match ?? homeMatch(idx, "the page they link to is not known"), from: best } };
}
