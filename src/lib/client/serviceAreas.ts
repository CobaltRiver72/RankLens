// ---------------------------------------------------------------------------
// Client → Service areas (2026-10-20: "So where the heck did the city keywords go?"). A keyword filed on a city page ("ceramic coating
// buford" → /service-areas/buford/) is on no service, so it showed nowhere with a Track switch. This groups every filed keyword that is
// not a service's under the page it targets:
// - cities: the site's location pages, each city page with its service pages under it (/service-areas/milton/ → /…/milton/window-tinting/);
// - other: keywords aimed at any other page (home, a blog post, the FAQ), or at a page the sitemap no longer lists;
// - noPage: keywords with no target page yet that no service lists (a city the site has no page for: "car ceramic coating atlanta").
// Pure, for the test. The page kinds are the sitemap read's (run_site_inventory / the Schema screen's crawl).
// ---------------------------------------------------------------------------

import { pageKey } from "../rank/trackedPositions.ts";
import { rosterKey, type TrackedKeyword } from "../rank/types.ts";
import { STATE_ABBR } from "../geo/usStates.ts";

export interface AreaPageIn {
  url: string;
  kind?: string;
}
export interface AreaPage {
  url: string;
  key: string;
  label: string;
  keywords: TrackedKeyword[];
  children: AreaPage[];
}
export interface OtherPage {
  url: string;
  label: string;
  kind: string | null;
  /** The sitemap no longer lists it (or never did). */
  missing: boolean;
  keywords: TrackedKeyword[];
}
export interface ServiceAreas {
  cities: AreaPage[];
  other: OtherPage[];
  noPage: TrackedKeyword[];
}

const pathOf = (url: string) => {
  const k = pageKey(url);
  const i = k.indexOf("/");
  return i < 0 ? "/" : k.slice(i);
};
const segments = (url: string) => pathOf(url).split("/").filter(Boolean);
/** A slug with a stray % (a malformed sitemap address) stays as written. */
const decoded = (slug: string) => {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
};
/** "sandy-springs" → "Sandy Springs"; "jacksonville-nc" → "Jacksonville, NC"; "ceramic-coatings" → "Ceramic coatings". */
export function slugLabel(slug: string, titleCase = true): string {
  const words = decoded(slug).replace(/[-_]+/g, " ").trim().split(/\s+/);
  const last = words[words.length - 1]?.toLowerCase() ?? "";
  const state = titleCase && words.length > 1 && last.length === 2 && STATE_ABBR[last] ? last.toUpperCase() : null;
  const name = (state ? words.slice(0, -1) : words).map((w, i) => (titleCase || i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
  return state ? `${name}, ${state}` : name;
}

export function serviceAreas(input: { sitePages: AreaPageIn[]; roster: TrackedKeyword[]; services: { url?: string; keywords?: string[] }[] }): ServiceAreas {
  // A target page typed as a path ("/service-areas/buford/", add_tracked_keyword takes free text) is the client's own page: resolved against
  // the site's host, and compared without case, so it finds its city card like a full address does.
  const host = input.sitePages.map((p) => /^(?:[a-z]+:)?\/\/([^/?#]+)/i.exec(p.url)?.[1]).find(Boolean) ?? null;
  const pk = (url: string | null | undefined): string => {
    const u = (url ?? "").trim();
    return pageKey(host && u.startsWith("/") && !u.startsWith("//") ? `https://${host}${u}` : u).toLowerCase();
  };
  const servicePages = new Set(input.services.map((s) => pk(s.url)).filter(Boolean));
  const serviceKeywords = new Set(input.services.flatMap((s) => s.keywords ?? []).map((k) => rosterKey(k)));
  const kindOf = new Map(input.sitePages.map((p) => [pk(p.url), p.kind ?? null]));
  // One row per keyword (the roster can hold a keyword more than once: per location or device); the active one wins.
  const byQuery = new Map<string, TrackedKeyword>();
  for (const k of input.roster) {
    const q = rosterKey(k.query);
    const cur = byQuery.get(q);
    if (!cur || (k.status === "active" && cur.status !== "active")) byQuery.set(q, k);
  }
  const keywords = [...byQuery.values()].sort((a, b) => a.query.localeCompare(b.query));

  // City pages: each location page under the longest other location page its path starts with.
  const locations = input.sitePages
    .filter((p) => p.kind === "location")
    .map((p) => ({ url: p.url, key: pk(p.url), segs: segments(p.url) }))
    .sort((a, b) => a.segs.length - b.segs.length || a.key.localeCompare(b.key));
  const nodes = new Map<string, AreaPage>();
  const roots: AreaPage[] = [];
  for (const l of locations) {
    if (nodes.has(l.key)) continue;
    let parent: AreaPage | undefined;
    for (let n = l.segs.length - 1; n > 0 && !parent; n--) {
      const prefix = `/${l.segs.slice(0, n).join("/")}`;
      parent = [...nodes.values()].find((x) => pathOf(x.url) === prefix);
    }
    const last = l.segs[l.segs.length - 1] ?? "";
    const node: AreaPage = { url: l.url, key: l.key, label: slugLabel(last, !parent), keywords: [], children: [] };
    nodes.set(l.key, node);
    (parent ? parent.children : roots).push(node);
  }

  const otherMap = new Map<string, OtherPage>();
  const noPage: TrackedKeyword[] = [];
  for (const k of keywords) {
    const key = pk(k.pageUrl);
    if (!key) {
      if (!serviceKeywords.has(rosterKey(k.query))) noPage.push(k);
      continue;
    }
    if (servicePages.has(key)) continue; // the Services tab shows it
    const node = nodes.get(key);
    if (node) {
      node.keywords.push(k);
      continue;
    }
    const shown = k.pageUrl!.replace(/^https?:\/\/[^/]+/i, "") || "/";
    const o = otherMap.get(key) ?? { url: k.pageUrl!, label: shown, kind: kindOf.get(key) ?? null, missing: !kindOf.has(key), keywords: [] };
    o.keywords.push(k);
    otherMap.set(key, o);
  }
  roots.sort((a, b) => a.label.localeCompare(b.label));
  for (const r of roots) r.children.sort((a, b) => a.label.localeCompare(b.label));
  return { cities: roots, other: [...otherMap.values()].sort((a, b) => a.label.localeCompare(b.label)), noPage };
}

/** Every keyword on a city card: the city page's and its service pages'. */
export const cityKeywordCount = (c: AreaPage): number => c.keywords.length + c.children.reduce((n, x) => n + cityKeywordCount(x), 0);
