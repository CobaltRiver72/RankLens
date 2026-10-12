// Google's indexed pages, from URL Inspection (docs/LINKMAP-API-CONTRACT.md §13.7). Google has no API listing a site's indexed pages,
// so RankLens asks Google about each page it knows (the site page inventory read from the sitemap, the service pages, the keywords'
// target pages) for clients the owner has connected to Search Console. The inspector (server/urlInspection.mjs) and the LinkMap read
// (GET /api/v1/clients/:id/indexing) both use these rules: which pages, which belong to the property, and what Google's answer means.
// A page is "indexed" or "not-indexed" only from Google's answer, never inferred from impressions; a page not inspected yet is "unknown".
//
// Pure: the server loads it through Node's type stripping.

import { foldKey } from "./pageWindows.ts";

export type IndexVerdict = "indexed" | "not-indexed" | "unknown";

/** A stored inspection (server/gscStore.mjs latestInspections). */
export interface InspectionRow {
  url: string;
  checkedAt: number;
  verdict: string | null;
  coverageState: string | null;
  lastCrawled: string | null;
  googleCanonical: string | null;
  error: string | null;
}

/**
 * Google's verdict as RankLens reads it: PASS (valid) and PARTIAL (valid with warnings) are on Google; FAIL (error) and NEUTRAL
 * (excluded: "Crawled - currently not indexed", "URL is unknown to Google", a noindex …) are not. A failed or unanswered inspection is unknown.
 */
export function indexVerdict(googleVerdict: string | null | undefined): IndexVerdict {
  switch (String(googleVerdict ?? "").toUpperCase()) {
    case "PASS":
    case "PARTIAL":
      return "indexed";
    case "FAIL":
    case "NEUTRAL":
      return "not-indexed";
    default:
      return "unknown";
  }
}

/** Whether a page belongs to a Search Console property: `sc-domain:x` covers x and its subdomains; a URL-prefix property its prefix. */
export function onProperty(url: string, property: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const host = u.hostname.toLowerCase();
  if (property.startsWith("sc-domain:")) {
    const d = property.slice("sc-domain:".length).toLowerCase().replace(/\.$/, "");
    return !!d && (host === d || host.endsWith(`.${d}`));
  }
  try {
    const pre = new URL(property);
    return u.protocol === pre.protocol && host === pre.hostname.toLowerCase() && `${u.pathname}${u.search}`.startsWith(pre.pathname);
  } catch {
    return false;
  }
}

/**
 * The pages RankLens knows for a client, once each (the same page written differently folds to one): the page inventory (the sitemap),
 * the service pages, then the tracked keywords' target pages. Only pages on the property, when one is given.
 */
export function knownPages(o: { sitePages?: readonly { url?: string | null }[]; servicePages?: readonly { url?: string | null }[]; targetPages?: readonly (string | null | undefined)[]; property?: string | null }): string[] {
  const seen = new Map<string, string>();
  const add = (u: string | null | undefined) => {
    if (!u) return;
    const k = foldKey(u);
    if (!k || seen.has(k)) return;
    if (o.property && !onProperty(u, o.property)) return;
    seen.set(k, u);
  };
  for (const s of o.sitePages ?? []) add(s.url);
  for (const s of o.servicePages ?? []) add(s.url);
  for (const u of o.targetPages ?? []) add(u);
  return [...seen.values()];
}

/** The pages due an inspection: never inspected first, then the oldest; one inspected within `everyDays` is not due. */
export function duePages(pages: readonly string[], latest: readonly Pick<InspectionRow, "url" | "checkedAt">[], now: number, everyDays = 7): string[] {
  const at = new Map(latest.map((r) => [foldKey(r.url), r.checkedAt]));
  const cutoff = now - everyDays * 86_400_000;
  return pages
    .map((u) => ({ u, t: at.get(foldKey(u)) ?? null }))
    .filter((x) => x.t == null || x.t < cutoff)
    .sort((a, b) => (a.t ?? -1) - (b.t ?? -1))
    .map((x) => x.u);
}

/** Each known page with Google's newest answer, or unknown. `checked` counts the pages Google answered for. */
export function indexingView(pages: readonly string[], latest: readonly InspectionRow[]) {
  const byKey = new Map(latest.map((r) => [foldKey(r.url), r]));
  const items = pages.map((url) => {
    const r = byKey.get(foldKey(url));
    const answered = !!r && !r.error;
    return {
      url,
      verdict: answered ? indexVerdict(r!.verdict) : ("unknown" as IndexVerdict),
      coverageState: answered ? (r!.coverageState ?? null) : null,
      lastCrawled: answered ? (r!.lastCrawled ?? null) : null,
      googleCanonical: answered ? (r!.googleCanonical ?? null) : null,
      checkedAt: r ? new Date(r.checkedAt).toISOString() : null,
      ...(r?.error ? { error: r.error } : {}),
    };
  });
  const checked = pages.filter((u) => {
    const r = byKey.get(foldKey(u));
    return !!r && !r.error;
  }).length;
  return { items, checked, total: items.length };
}
