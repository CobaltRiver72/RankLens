// Thin client for the Search Console API — proxied through the local
// companion (see companion/gsc.mjs), which holds the refresh token so this
// never needs a browser-held access token or a reconnect popup. The 1,000-row
// limit is a UI/export constraint only — here we paginate (rowLimit 25,000 +
// startRow) with no cap.
import { CompanionHttpError, companionGet, companionPost } from "@/lib/backlinks/companionClient";

export const MAX_ROWS = 25000;

/**
 * Per page, not per sync. A 25,000-row keyword×page page over sixteen months
 * can take Google well past the client's 15s default, and at that default a
 * large property could never finish a full sync.
 */
const QUERY_TIMEOUT_MS = 120_000;

/**
 * Waits before retries 1..3. Search Analytics costs nothing to ask again, and
 * one throttled or dropped page used to fail the whole multi-minute sync and
 * throw away every page already fetched.
 */
const QUERY_RETRY_DELAYS_MS = [2_000, 8_000, 20_000];
const MAX_RETRY_WAIT_MS = 60_000;

/** How long to wait before retrying `e`, or null when retrying cannot help. */
function retryDelay(e: unknown, attempt: number): number | null {
  if (attempt >= QUERY_RETRY_DELAYS_MS.length) return null;
  const base = QUERY_RETRY_DELAYS_MS[attempt];
  // A 401 (not connected / Google revoked the token), 400 or 403 fails the
  // same way every time; a 429 or a 5xx usually does not.
  if (e instanceof CompanionHttpError) return e.retryable ? Math.min(MAX_RETRY_WAIT_MS, e.retryAfterMs ?? base) : null;
  // Our own timeout, or fetch's TypeError for a dropped connection.
  if ((e as { name?: string } | null)?.name === "AbortError" || e instanceof TypeError) return base;
  return null;
}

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
  const payload = { siteUrl, type: "web", dataState: "all", ...body };
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await companionPost<{ rows?: SaRow[] }>("/v1/gsc/query", payload, QUERY_TIMEOUT_MS);
      return data.rows ?? [];
    } catch (e) {
      const wait = retryDelay(e, attempt);
      if (wait === null) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Page through every row for a query (no 1,000 cap). `onPage` reports running total. */
export async function queryAll(
  siteUrl: string,
  body: Omit<SearchAnalyticsBody, "rowLimit" | "startRow">,
  onPage?: (total: number) => void,
): Promise<SaRow[]> {
  const out: SaRow[] = [];
  // dataState "all" includes today, and today's numbers move while we page, so
  // Google's clicks-descending order can shift between one page and the next:
  // a row near a page boundary can come back twice (and its sibling not at all).
  // A repeat would be stored as a second row for the same query and double its
  // clicks, so the first sighting wins.
  const seen = new Set<string>();
  let startRow = 0;
  // Hard ceiling so a pathological property can't loop forever.
  for (let i = 0; i < 200; i++) {
    const rows = await searchAnalytics(siteUrl, { ...body, rowLimit: MAX_ROWS, startRow });
    for (const r of rows) {
      const key = (r.keys ?? []).join("\u0000");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    onPage?.(out.length);
    if (rows.length < MAX_ROWS) break;
    startRow += MAX_ROWS;
  }
  return out;
}
