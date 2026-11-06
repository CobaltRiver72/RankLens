import { identityClassifier } from "../identity/classifier.ts";
import type { Project } from "@/lib/db";
import { writeParsedSnapshot, type ImportResult } from "@/lib/import/importer";
import { enrichQuery } from "@/lib/engine/enrich";
import { rulesFor } from "@/lib/rules";
import type { ParsedImport, ParsedQuery, ParsedPage, ParsedDate, ParsedQueryPage, ParsedBreakdown } from "@/lib/worker/messages";
import { normalizeUrl } from "@/lib/import/normalize";
import { queryAll, type DimensionFilter, type SaRow } from "./api";

export type Coverage = "queries" | "querypage";

export interface SyncOptions {
  project: Project;
  siteUrl: string;
  startDate: string; // yyyy-mm-dd
  endDate: string;
  coverage: Coverage;
  onProgress?: (pct: number, message: string) => void;
}

const k0 = (r: SaRow) => r.keys?.[0] ?? "";
const k1 = (r: SaRow) => r.keys?.[1] ?? "";

/**
 * Pull a date range from the Search Console API into a new API snapshot.
 * Uncapped (paginated). With coverage "querypage" it also fetches the real
 * query×page join, which fills queryPageRow and unlocks accurate keyword↔page.
 */
export async function syncGsc(opts: SyncOptions): Promise<ImportResult> {
  const { siteUrl, startDate, endDate, coverage, onProgress } = opts;
  const rules = rulesFor(opts.project);
  const classify=identityClassifier({...opts.project,brandTerms:rules.brandTerms});
  const isBranded=(q:string)=>classify(q)==="brand";

  onProgress?.(8, "Fetching daily totals…");
  const dateRows: ParsedDate[] = (await queryAll(siteUrl, { startDate, endDate, dimensions: ["date"] })).map((r) => ({
    date: k0(r),
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: r.ctr,
    position: r.position,
  }));
  dateRows.sort((a, b) => a.date.localeCompare(b.date));

  onProgress?.(25, "Fetching all keywords…");
  const queries: ParsedQuery[] = (
    await queryAll(siteUrl, { startDate, endDate, dimensions: ["query"] }, (n) =>
      onProgress?.(25, `Fetching all keywords… ${n.toLocaleString()}`),
    )
  ).map((r) => {
    const query = k0(r);
    const branded = isBranded(query);
    const e = enrichQuery(query, branded, { cities: rules.cities, services: rules.services });
    return {
      query,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
      branded: e.branded,
      intent: e.intent,
      geo: e.geo,
      modifier: e.modifier,
    };
  });

  onProgress?.(55, "Fetching pages…");
  const pages: ParsedPage[] = (await queryAll(siteUrl, { startDate, endDate, dimensions: ["page"] })).map((r) => ({
    page: k0(r),
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: r.ctr,
    position: r.position,
  }));

  let queryPages: ParsedQueryPage[] = [];
  if (coverage === "querypage") {
    onProgress?.(70, "Fetching keyword × page…");
    queryPages = (
      await queryAll(siteUrl, { startDate, endDate, dimensions: ["query", "page"] }, (n) =>
        onProgress?.(70, `Fetching keyword × page… ${n.toLocaleString()}`),
      )
    ).map((r) => ({
      query: k0(r),
      page: k1(r),
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));
  }

  // Completeness net: ensure the Pages table includes every page that shows up
  // in the keyword×page data, even if the page-dimension pull somehow omitted it.
  if (queryPages.length) {
    const have = new Set(pages.map((p) => p.page));
    const extra = new Map<string, { clicks: number; impressions: number; posW: number; w: number }>();
    for (const r of queryPages) {
      if (have.has(r.page)) continue;
      const cur = extra.get(r.page) ?? { clicks: 0, impressions: 0, posW: 0, w: 0 };
      cur.clicks += r.clicks;
      cur.impressions += r.impressions;
      const w = r.impressions > 0 ? r.impressions : 1;
      cur.posW += r.position * w;
      cur.w += w;
      extra.set(r.page, cur);
    }
    for (const [page, a] of extra) {
      pages.push({
        page,
        clicks: a.clicks,
        impressions: a.impressions,
        ctr: a.impressions > 0 ? a.clicks / a.impressions : 0,
        position: a.w > 0 ? a.posW / a.w : 0,
      });
    }
  }

  onProgress?.(86, "Fetching devices & countries…");
  const toBreakdown = (rows: SaRow[]): ParsedBreakdown[] =>
    rows.map((r) => ({ key: k0(r), clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
  const devices = toBreakdown(await queryAll(siteUrl, { startDate, endDate, dimensions: ["device"] }));
  const countries = toBreakdown(await queryAll(siteUrl, { startDate, endDate, dimensions: ["country"] })).sort(
    (a, b) => b.clicks - a.clicks,
  );

  const parsed: ParsedImport = {
    queries,
    pages,
    devices,
    countries,
    dates: dateRows,
    queryPages,
    detected: [
      { fileName: "GSC API", type: "queries", rows: queries.length },
      { fileName: "GSC API", type: "pages", rows: pages.length },
      { fileName: "GSC API", type: "dates", rows: dateRows.length },
      ...(queryPages.length ? [{ fileName: "GSC API", type: "queryPages" as const, rows: queryPages.length }] : []),
    ],
    rangeStart: startDate,
    rangeEnd: endDate,
    meta: { searchType: "Web", queriesCapped: false },
  };

  onProgress?.(94, "Saving to local database…");
  const result = await writeParsedSnapshot(
    {
      projectId: opts.project.id,
      label: `GSC API · ${startDate} → ${endDate}`,
      sourceType: "api",
      rangeStart: startDate,
      rangeEnd: endDate,
      urlsNormalized: false, // keep exact GSC URLs so per-page filters match
      gscProperty: siteUrl,
      replaceExisting: true, // re-syncing the same property+range updates in place
    },
    parsed,
  );
  onProgress?.(100, "Done");
  return result;
}

export interface PageKeyword {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An RE2 pattern for every raw GSC URL that normalizeUrl() folds into `page`:
 * either scheme, with or without "www.", with or without the trailing slash,
 * with any query string or fragment.
 */
export function pageVariantsPattern(page: string): string {
  let u: URL;
  try {
    u = new URL(page);
  } catch {
    return `^${escapeRe(page)}$`;
  }
  const host = u.hostname.replace(/^www\./, "");
  const path = u.pathname.replace(/\/+$/, "");
  return `^https?://(www\\.)?${escapeRe(host)}${escapeRe(path)}/?([?#].*)?$`;
}

/**
 * All keywords a single page ranked for over a date range — uncapped.
 *
 * `consolidated`: `page` came from a snapshot imported with "Consolidate URLs"
 * on, so it is a folded form ("https://ex.com/services") that no raw GSC URL
 * ("https://www.ex.com/services/") equals — the exact filter returned nothing,
 * every time. Those are matched by pattern instead. A page that merely LOOKS
 * folded and comes back empty gets the same second try, for drill-ins opened
 * from an all-snapshots list where the flag is not known.
 */
export async function fetchPageKeywords(
  siteUrl: string,
  page: string,
  startDate: string,
  endDate: string,
  onPage?: (total: number) => void,
  opts: { consolidated?: boolean } = {},
): Promise<PageKeyword[]> {
  const exact: DimensionFilter = { dimension: "page", operator: "equals", expression: page };
  const variants: DimensionFilter = { dimension: "page", operator: "includingRegex", expression: pageVariantsPattern(page) };
  const pull = (filter: DimensionFilter) =>
    queryAll(siteUrl, { startDate, endDate, dimensions: ["query"], dimensionFilterGroups: [{ filters: [filter] }] }, onPage);
  let rows = await pull(opts.consolidated ? variants : exact);
  if (!opts.consolidated && rows.length === 0 && normalizeUrl(page) === page) rows = await pull(variants);
  return rows
    .map((r) => ({ query: k0(r), clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }))
    .sort((a, b) => b.clicks - a.clicks);
}
