// ---------------------------------------------------------------------------
// One tracked keyword's positions over a range, from Search Console's daily
// rows: where it ranks, which URL ranks for it, how often that URL changed,
// and whether it is the page the keyword is meant to win.
//
// Shared by the SERP Tracker screen and the MCP's rank_history, so the two
// can never tell the operator different stories about the same keyword. Both
// feed it the same thing: the lifetime store's day-by-day series for the
// keyword and its per-day keyword × page rows.
//
// Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

export interface DayPoint {
  date: string;
  position: number;
  clicks: number;
  impressions: number;
}

export interface DayPages {
  date: string;
  /** Every page with impressions for the keyword that day, most impressions first. */
  pages: { page: string; clicks: number; impressions: number; position: number }[];
}

/** host + path, lowercased host, no www, no trailing slash, no query or hash: enough to say "same page". */
export function pageKey(url: string | null | undefined): string {
  if (!url) return "";
  const m = /^(?:[a-z]+:\/\/)?([^/?#]+)([^?#]*)/i.exec(String(url).trim());
  if (!m) return String(url).toLowerCase();
  const host = m[1].toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");
  const path = (m[2] || "/").replace(/\/+$/, "") || "/";
  return host + path;
}

export interface UrlShare {
  page: string;
  impressions: number;
  clicks: number;
  /** Impression-weighted average position of this page for the keyword. */
  position: number;
  isTarget: boolean;
}

export interface TrackedSummary {
  days: number;
  clicks: number;
  impressions: number;
  /** Impression-weighted over the whole range. */
  avgPosition: number | null;
  /** Impression-weighted over the last 7 days that have data. */
  latestPosition: number | null;
  /** The same, for the 7 days before those, for a trend. */
  previousPosition: number | null;
  /** The page with the most impressions for the keyword over the range. */
  rankingUrl: string | null;
  byUrl: UrlShare[];
  /** Days on which the top page differs from the previous day's. */
  urlSwaps: { date: string; from: string; to: string }[];
  /** Days on which a page other than the target was the top page… */
  daysOffTarget: number;
  /** …out of this many days with any page ranking. */
  daysWithPages: number;
  /** The top page over the last 7 days with pages: what ranks NOW, as opposed to over the whole range. */
  recentRankingUrl: string | null;
  /** A target is set and it is the page ranking now (the history may still say otherwise). */
  targetRanksNow: boolean;
  targetPosition: number | null;
  /** A target is set and something else is winning it (on some days, or overall). */
  cannibalization: boolean;
}

function weighted(points: { position: number; impressions: number }[]): number | null {
  let w = 0;
  let s = 0;
  for (const p of points) {
    const iw = p.impressions > 0 ? p.impressions : 0;
    w += iw;
    s += p.position * iw;
  }
  return w ? s / w : null;
}

export function summarizeTracked(series: readonly DayPoint[], days: readonly DayPages[], targetPage?: string | null): TrackedSummary {
  const target = targetPage ? pageKey(targetPage) : null;
  const withData = series.filter((p) => p.impressions > 0).sort((a, b) => a.date.localeCompare(b.date));
  const last7 = withData.slice(-7);
  const prev7 = withData.slice(-14, -7);

  const urls = new Map<string, { page: string; impressions: number; clicks: number; posW: number }>();
  const swaps: TrackedSummary["urlSwaps"] = [];
  let offTarget = 0;
  let prevTop: string | null = null;
  const sortedDays = [...days].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of sortedDays) {
    for (const p of d.pages) {
      const k = pageKey(p.page);
      const u = urls.get(k) ?? { page: p.page, impressions: 0, clicks: 0, posW: 0 };
      u.impressions += p.impressions;
      u.clicks += p.clicks;
      u.posW += p.position * p.impressions;
      urls.set(k, u);
    }
    const top = d.pages[0]?.page ?? null;
    if (top && prevTop && pageKey(top) !== pageKey(prevTop)) swaps.push({ date: d.date, from: prevTop, to: top });
    if (top) prevTop = top;
    if (target && top && pageKey(top) !== target) offTarget++;
  }
  const byUrl: UrlShare[] = [...urls.entries()]
    .map(([k, u]) => ({ page: u.page, impressions: u.impressions, clicks: u.clicks, position: u.impressions ? u.posW / u.impressions : 0, isTarget: !!target && k === target }))
    .sort((a, b) => b.impressions - a.impressions);
  const rankingUrl = byUrl[0]?.page ?? null;
  const withPages = sortedDays.filter((d) => d.pages.length);
  const recent = new Map<string, { page: string; impressions: number }>();
  for (const d of withPages.slice(-7))
    for (const p of d.pages) {
      const k = pageKey(p.page);
      const r = recent.get(k) ?? { page: p.page, impressions: 0 };
      r.impressions += p.impressions;
      recent.set(k, r);
    }
  const recentRankingUrl = [...recent.values()].sort((a, b) => b.impressions - a.impressions)[0]?.page ?? null;
  const targetRow = byUrl.find((u) => u.isTarget);
  return {
    days: withData.length,
    clicks: series.reduce((n, p) => n + p.clicks, 0),
    impressions: series.reduce((n, p) => n + p.impressions, 0),
    avgPosition: weighted(withData),
    latestPosition: weighted(last7),
    previousPosition: prev7.length ? weighted(prev7) : null,
    rankingUrl,
    byUrl,
    urlSwaps: swaps,
    daysOffTarget: offTarget,
    daysWithPages: withPages.length,
    recentRankingUrl,
    targetRanksNow: !!target && !!recentRankingUrl && pageKey(recentRankingUrl) === target,
    targetPosition: targetRow ? targetRow.position : null,
    cannibalization: !!target && !!rankingUrl && (offTarget > 0 || pageKey(rankingUrl) !== target),
  };
}
