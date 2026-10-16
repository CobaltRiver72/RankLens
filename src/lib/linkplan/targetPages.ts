// ---------------------------------------------------------------------------
// The client's pages to aim a link at, by kind, for Plan a link's "Target page" (2026-10-16: "first it asks for the category, blogs,
// location, services, utility…, I click it and it gives me the pages in it"). Read from what RankLens already holds, free:
//   Keyword targets  the pages tracked keywords are meant to win (TrackedKeyword.pageUrl), with those keywords: where links usually go
//   Services         the Client → Services pages, and site pages read as a service or the services hub
//   Locations        location pages and the locations index
//   Blog             blog posts and the blog listing
//   Main pages       home, about, contact, FAQ, gallery, reviews, booking
//   Other            the rest (legal, resources, custom, not sorted yet)
// A page's kind from the sitemap is a guess until someone confirms it (schema/pageKinds.ts): such a page says "kind guessed".
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

import type { PageKind } from "../schema/pageKinds.ts";

export type TargetGroup = "keywords" | "services" | "locations" | "blog" | "main" | "other";
export const TARGET_GROUP_LABEL: Record<TargetGroup, string> = {
  keywords: "Keyword targets",
  services: "Services",
  locations: "Locations",
  blog: "Blog",
  main: "Main pages",
  other: "Other",
};
const ORDER: TargetGroup[] = ["keywords", "services", "locations", "blog", "main", "other"];

const KIND_GROUP: Partial<Record<PageKind, TargetGroup>> = {
  service: "services",
  serviceshub: "services",
  location: "locations",
  locindex: "locations",
  blogpost: "blog",
  blog: "blog",
  home: "main",
  about: "main",
  contact: "main",
  faq: "main",
  gallery: "main",
  reviews: "main",
  forms: "main",
};

export interface TargetPage {
  url: string;
  /** "/window-tinting/" — what the list shows. */
  path: string;
  /** What else is known: the service's name, the keywords aimed at it. */
  note?: string;
  /** The kind came from the sitemap and no one has confirmed it. */
  guessed?: boolean;
}

/** One URL whatever its spelling: no scheme, no www, no query or hash, no trailing slash, lower case. */
export const pageKey = (url: string) =>
  url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";

export function targetPageGroups(input: {
  sitePages: readonly { url: string; kind?: PageKind; kindConfirmed?: boolean }[];
  services: readonly { name: string; url?: string }[];
  keywords: readonly { query: string; pageUrl?: string; status?: string }[];
}): { group: TargetGroup; label: string; pages: TargetPage[] }[] {
  const groups = new Map<TargetGroup, Map<string, TargetPage>>(ORDER.map((g) => [g, new Map()]));
  const put = (g: TargetGroup, url: string, extra: Partial<TargetPage> = {}) => {
    const k = pageKey(url);
    if (!k) return;
    const m = groups.get(g)!;
    const had = m.get(k);
    m.set(k, { url: had?.url ?? url, path: pathOf(had?.url ?? url), ...(had ?? {}), ...extra, ...(had?.note && extra.note && had.note !== extra.note ? { note: `${had.note}; ${extra.note}` } : {}) });
  };
  // Keyword targets: each page with the active keywords aimed at it.
  const byPage = new Map<string, { url: string; kws: string[] }>();
  for (const k of input.keywords) {
    if (!k.pageUrl || (k.status && k.status !== "active")) continue;
    const key = pageKey(k.pageUrl);
    const e = byPage.get(key) ?? { url: k.pageUrl, kws: [] };
    e.kws.push(k.query);
    byPage.set(key, e);
  }
  for (const e of byPage.values()) put("keywords", e.url, { note: e.kws.length <= 2 ? e.kws.join(", ") : `${e.kws.slice(0, 2).join(", ")} + ${e.kws.length - 2} more` });
  for (const s of input.services) if (s.url) put("services", s.url, { note: s.name });
  const inServices = new Set(groups.get("services")!.keys());
  for (const p of input.sitePages) {
    const g = (p.kind && KIND_GROUP[p.kind]) ?? "other";
    if (g === "services" && inServices.has(pageKey(p.url))) continue; // already there, by its service name
    put(g, p.url, p.kind && !p.kindConfirmed ? { guessed: true } : {});
  }
  return ORDER.map((g) => ({ group: g, label: TARGET_GROUP_LABEL[g], pages: [...groups.get(g)!.values()].sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true })) })).filter((g) => g.pages.length);
}
