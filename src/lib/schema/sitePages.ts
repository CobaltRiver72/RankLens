// ---------------------------------------------------------------------------
// The client's own page inventory — every URL their site publishes.
//
// RankLens has always known about pages the OUTSIDE world told it about: pages
// GSC reported impressions for, pages a backlink points at, pages a service was
// mapped to. None of those is the same as "every page on the site". A page with
// no impressions and no links is invisible to all three, and those are exactly
// the pages worth finding.
//
// DISCOVERY, NOT CRAWLING. This reads robots.txt and the sitemaps it names; it
// does not fetch the pages themselves. That is a deliberate first step and also
// the safety story: a sitemap read is a handful of XML requests with a known
// end, while fetching every page is unbounded work — and on the hosted deploy
// the companion shares one process with the app server, so unbounded work there
// is the app going unresponsive.
//
// The urlKey is canonicalUrlKey's, the same key linkEntity.targetUrlKey and
// servicePage.urlKey use, so a page found here can be joined against a backlink
// target or a service page without anybody re-deciding what "the same URL"
// means.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { keysForUrl } from "@/lib/backlinks/canonical";
import { companionPost } from "@/lib/backlinks/companionClient";
import { PartialJobError, pollDomainJob, type ProgressFn } from "@/lib/backlinks/domainMetrics";

/** One URL the site's own sitemap claims exists. */
export interface SitePage {
  /** `${projectId}|${urlKey}` — a re-crawl corrects rows instead of stacking them. */
  id: string;
  projectId: string;
  /** canonicalUrlKey, shared with linkEntity.targetUrlKey and servicePage.urlKey. */
  urlKey: string;
  /** As the sitemap wrote it, scheme and all — what to open in a browser. */
  url: string;
  /** The sitemap's own <lastmod>, verbatim. Self-reported, often absent, and on
   *  some platforms simply the date of the last deploy — informative, not proof. */
  lastmod?: string;
  /** Which sitemap file listed it. The useful breadcrumb on a site whose index
   *  splits pages from posts from products. */
  sitemap?: string;
  discoveredAt: number;
}

/** What one sitemap file yielded. Kept so a run can be explained, not just counted. */
export interface SitemapHit {
  url: string;
  status: number;
  urls: number;
  index: boolean;
  error?: string;
}

/** The companion's answer for one site. */
export interface SiteInventoryResult {
  id: string;
  site: string;
  pages: { url: string; urlKey: string; lastmod?: string; sitemap?: string }[];
  sitemaps: SitemapHit[];
  robotsSitemaps: number;
  offSite: number;
  truncated: boolean;
  checkedAt: number;
  error?: string;
}

/** What the view needs to explain a run, beyond the rows themselves. */
export interface CrawlSummary {
  site: string;
  found: number;
  stored: number;
  sitemaps: SitemapHit[];
  robotsSitemaps: number;
  offSite: number;
  truncated: boolean;
  error?: string;
}

export function sitePageId(projectId: string, urlKey: string): string {
  return `${projectId}|${urlKey}`;
}

/**
 * Discover every page a site lists, and store them.
 *
 * Rows are replaced, never merged, for the pages this run found — but a row for
 * a URL the sitemap no longer lists is LEFT ALONE rather than deleted. A crawl
 * that half-succeeded must not be able to empty the inventory, and a page
 * dropping out of a sitemap is a fact worth seeing rather than one to act on
 * silently. Clearing is an explicit button, not a side effect of crawling.
 */
export async function crawlSite(
  projectId: string,
  siteUrl: string,
  onProgress?: ProgressFn,
): Promise<CrawlSummary> {
  const root = siteUrl.trim();
  if (!root) throw new Error("Enter the client's website first.");

  onProgress?.(1, "Reading robots.txt and sitemaps…");
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "site-inventory",
    items: [{ id: projectId, pageUrl: root }],
    settings: { perHostDelayMs: 300 },
  });

  try {
    const status = await pollDomainJob<SiteInventoryResult>(jobId, onProgress, "Crawling");
    return await store(projectId, status.results);
  } catch (e) {
    // Same bargain as the Ahrefs runs and the redirect tracer: whatever came
    // back is banked before the failure is re-raised, because a page already
    // discovered should not have to be discovered again.
    if (e instanceof PartialJobError && e.results.length > 0) {
      const summary = await store(projectId, e.results as SiteInventoryResult[]);
      throw new PartialJobError(`${e.message} Kept ${summary.stored} page(s).`, e.results, e.total);
    }
    throw e;
  }
}

async function store(
  projectId: string,
  results: readonly SiteInventoryResult[],
): Promise<CrawlSummary> {
  const r = results[0];
  if (!r) throw new Error("The crawl returned nothing at all.");

  const rows: SitePage[] = [];
  const seen = new Set<string>();
  const now = Date.now();
  for (const p of r.pages ?? []) {
    // The companion's key is recomputed here rather than trusted, so the row is
    // keyed by exactly what the rest of the app joins on.
    const k = keysForUrl(p.url);
    const urlKey = k?.urlKey ?? p.urlKey;
    if (!urlKey || seen.has(urlKey)) continue;
    seen.add(urlKey);
    rows.push({
      id: sitePageId(projectId, urlKey),
      projectId,
      urlKey,
      url: p.url,
      lastmod: p.lastmod,
      sitemap: p.sitemap,
      discoveredAt: now,
    });
  }
  if (rows.length > 0) await db.sitePage.bulkPut(rows);

  return {
    site: r.site,
    found: r.pages?.length ?? 0,
    stored: rows.length,
    sitemaps: r.sitemaps ?? [],
    robotsSitemaps: r.robotsSitemaps ?? 0,
    offSite: r.offSite ?? 0,
    truncated: !!r.truncated,
    error: r.error,
  };
}

/** Drop the whole inventory for one client. The deliberate counterpart to a
 *  crawl never deleting: emptying it has to be something the operator asks for. */
export async function clearSitePages(projectId: string): Promise<number> {
  return db.sitePage.where("projectId").equals(projectId).delete();
}
