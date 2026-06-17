// Thin client for the Search Console API. The 1,000-row limit is a UI/export
// constraint only — here we paginate (rowLimit 25,000 + startRow) with no cap.
import { ensureToken, signOut } from "./auth";

const BASE = "https://www.googleapis.com/webmasters/v3";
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

async function authedFetch(path: string, init: RequestInit, retry = true): Promise<unknown> {
  const token = await ensureToken();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  if (res.status === 401 && retry) {
    signOut(); // token rejected/expired — re-consent once
    return authedFetch(path, init, false);
  }
  if (!res.ok) {
    let msg = `GSC API ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) msg = body.error.message;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return res.json();
}

export async function listSites(): Promise<SiteEntry[]> {
  const data = (await authedFetch("/sites", { method: "GET" })) as { siteEntry?: SiteEntry[] };
  // Show everything the account can see; unverified entries simply can't be queried.
  return (data.siteEntry ?? []).slice().sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

export async function searchAnalytics(siteUrl: string, body: SearchAnalyticsBody): Promise<SaRow[]> {
  const data = (await authedFetch(`/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: "POST",
    body: JSON.stringify({ type: "web", dataState: "all", ...body }),
  })) as { rows?: SaRow[] };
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
