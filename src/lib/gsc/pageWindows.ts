// ---------------------------------------------------------------------------
// Search Console per page, in four windows (docs/LINKMAP-API-CONTRACT.md §10.1): the last 28 days, 90 days, 12 months and everything stored.
//
// Pure. The windows end at the last SETTLED day of the usable range (src/lib/gsc/coverage.ts); a window that begins before the stored
// history does is clamped to it and says so (`partial`), so a "12 months" number never quietly covers 7. URL variants (www, http/https,
// case, a query string, a fragment, /index.html) are folded into one page.
// ---------------------------------------------------------------------------

import { parseUrl, hostForKey } from "../backlinks/urlKey.ts";

export const WINDOW_NAMES = ["d28", "d90", "m12", "lifetime"] as const;
export type WindowName = (typeof WINDOW_NAMES)[number];

export interface PageMetrics {
  clicks: number;
  impressions: number;
  /** 0–1. */
  ctr: number;
  /** Impression-weighted average position; null when there are no impressions. */
  position: number | null;
}

export interface WindowSpec {
  name: WindowName;
  start: string;
  end: string;
  days: number;
  /** Fewer days than the name says: the stored history begins after the window would. */
  partial: boolean;
  note?: string;
}

const DAY = 86_400_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;

const SIZE: Record<Exclude<WindowName, "lifetime">, number> = { d28: 28, d90: 90, m12: 365 };

/** The four windows over a usable range [from, to]. */
export function windowsFor(range: { from: string; to: string }): WindowSpec[] {
  return WINDOW_NAMES.map((name) => {
    if (name === "lifetime") return { name, start: range.from, end: range.to, days: daysBetween(range.from, range.to), partial: false, note: `Everything stored, from ${range.from} (Search Console keeps about 16 months).` };
    const want = SIZE[name];
    const start = addDays(range.to, -(want - 1));
    if (start >= range.from) return { name, start, end: range.to, days: want, partial: false };
    const days = daysBetween(range.from, range.to);
    return { name, start: range.from, end: range.to, days, partial: true, note: `Stored history starts ${range.from}, so this window covers ${days} of ${want} days.` };
  });
}

/**
 * One page's identity across its URL variants: `host/path`, lowercase, no www, no scheme, no query, no fragment, no trailing slash, no
 * /index.html (or .htm, .php). Null when the text is not a web address.
 */
export function foldKey(raw: string): string | null {
  const u = parseUrl(raw);
  if (!u) return null;
  let path = u.pathname.replace(/\/{2,}/g, "/").toLowerCase();
  path = path.replace(/\/index\.(?:html?|php)$/, "/");
  if (path !== "/") path = path.replace(/\/+$/, "");
  return `${hostForKey(u).toLowerCase()}${u.port ? `:${u.port}` : ""}${path === "" ? "/" : path}`;
}

/** The sum of rows, position weighted by impressions. */
export function mergeMetrics(rows: readonly { clicks: number; impressions: number; position?: number | null }[]): PageMetrics {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    if (r.position != null && r.impressions > 0) weighted += r.position * r.impressions;
  }
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? Math.round((weighted / impressions) * 10) / 10 : null };
}

export const ZERO: PageMetrics = { clicks: 0, impressions: 0, ctr: 0, position: null };
