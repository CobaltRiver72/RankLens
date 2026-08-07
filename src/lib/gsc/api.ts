// Thin client for the Search Console API — proxied through the local
// companion (see companion/gsc.mjs), which holds the refresh token so this
// never needs a browser-held access token or a reconnect popup. The 1,000-row
// limit is a UI/export constraint only — here we paginate (rowLimit 25,000 +
// startRow) with no cap.
import { companionGet, companionPost } from "@/lib/backlinks/companionClient";

export const MAX_ROWS = 25000;

export interface SiteEntry {
  siteUrl: string;
  permissionLevel: string;
}

export type Dimension = "date" | "query" | "page" | "country" | "device" | "searchAppearance";

export interface DimensionFilter {
  dimension: Dimension;
  operator?: "equals" | "contains" | "notContains" | "includingRegex" | "excludingRegex";
  expression: string;
}
export interface SearchAnalyticsBody {
  startDate: string;
  endDate: string;
  dimensions: Dimension[];
  rowLimit?: number;
  startRow?: number;
  type?: "web" | "image" | "video" | "news" | "discover" | "googleNews";
  dataState?: "all" | "final";
  dimensionFilterGroups?: { groupType?: "and"; filters: DimensionFilter[] }[];
}
export interface SaRow {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export async function listSites(): Promise<SiteEntry[]> {
  const data = await companionGet<{ sites?: SiteEntry[] }>("/v1/gsc/sites");
  return (data.sites ?? []).slice().sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

export async function searchAnalytics(siteUrl: string, body: SearchAnalyticsBody): Promise<SaRow[]> {
  const data = await companionPost<{ rows?: SaRow[] }>("/v1/gsc/query", {
    siteUrl,
    type: "web",
    dataState: "all",
    ...body,
  });
  return data.rows ?? [];
}

/** Page through every row for a query (no 1,000 cap). `onPage` reports running total. */
export async function queryAll(
  siteUrl: string,
  body: Omit<SearchAnalyticsBody, "rowLimit" | "startRow">,
  onPage?: (total: number) => void,
): Promise<SaRow[]> {
  const out: SaRow[] = [];
  let startRow = 0;
  // Hard ceiling so a pathological property can't loop forever.
  for (let i = 0; i < 200; i++) {
    const rows = await searchAnalytics(siteUrl, { ...body, rowLimit: MAX_ROWS, startRow });
    out.push(...rows);
    onPage?.(out.length);
    if (rows.length < MAX_ROWS) break;
    startRow += MAX_ROWS;
  }
  return out;
}
