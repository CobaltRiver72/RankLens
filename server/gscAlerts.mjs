// ---------------------------------------------------------------------------
// Alerts: what needs attention across every client, worked out from the
// lifetime GSC store — no one has to open sixty dashboards to find the one
// whose traffic fell off a cliff last week.
//
//   GET /api/gsc/alerts[?client=]   (gscApi.mjs)
//
// The last settled week (Google lags about two days; the last 3 are left out)
// is compared with the four weeks before it, averaged to a week:
//   traffic-drop     clicks down 30%+ (high at 50%+), on a week of 20+ clicks
//   impressions-drop impressions down 40%+, on a week of 500+
//   keywords-lost    top-10 keywords (8+ clicks in the four weeks) now 5+
//                    places lower or gone
//   pages-drop       pages that had 5+ clicks a week, now at half or less
//   traffic-up       clicks up 30%+ — good news worth telling the client
//   sync-failing     the fetcher's last try for this property failed
//   sync-stale       nothing new stored for 7+ days
// A client whose four weeks are not all stored yet (a backfill in progress)
// gets no data alerts: a half-stored baseline would read as a surge.
//
// Worked out on request and kept for 30 minutes; reads go through the read
// worker like every other range read.
// ---------------------------------------------------------------------------

import { toDay, fromDay } from "./gscStore.mjs";
import { FINAL_AFTER_DAYS } from "./gscIngest.mjs";

export const SEVERITY_RANK = { high: 0, medium: 1, low: 2, good: 3 };
const CACHE_MS = 30 * 60_000;

/** The windows alerts compare: the last settled 7 days and the 28 before. */
export function alertWindows(now = Date.now()) {
  const end = Math.floor(now / 86_400_000) - 3;
  return {
    recent: { start: fromDay(end - 6), end: fromDay(end) },
    base: { start: fromDay(end - 34), end: fromDay(end - 7) },
  };
}

const pct = (x) => Math.round(x * 100);

/**
 * The alerts for one client, from its reads. Pure: every threshold is here.
 * @param {{
 *   name: string,
 *   recent: { clicks: number, impressions: number },
 *   base: { clicks: number, impressions: number },   // 28 days, summed
 *   recentQueries: Array<{ query: string, clicks: number, impressions: number, position: number }>,
 *   baseQueries: Array<{ query: string, clicks: number, impressions: number, position: number }>,
 *   recentPages: Array<{ page: string, clicks: number }>,
 *   basePages: Array<{ page: string, clicks: number }>,
 * }} d
 */
export function alertsFor(d) {
  const out = [];
  const weekClicks = d.base.clicks / 4;
  const weekImpr = d.base.impressions / 4;

  if (weekClicks >= 20) {
    const change = (d.recent.clicks - weekClicks) / weekClicks;
    if (change <= -0.3) {
      out.push({
        kind: "traffic-drop",
        severity: change <= -0.5 ? "high" : "medium",
        title: `Clicks down ${pct(-change)}% last week`,
        detail: `${d.recent.clicks} clicks, against ${Math.round(weekClicks)} a week over the four weeks before.`,
      });
    } else if (change >= 0.3) {
      out.push({
        kind: "traffic-up",
        severity: "good",
        title: `Clicks up ${pct(change)}% last week`,
        detail: `${d.recent.clicks} clicks, against ${Math.round(weekClicks)} a week over the four weeks before.`,
      });
    }
  }
  if (weekImpr >= 500) {
    const change = (d.recent.impressions - weekImpr) / weekImpr;
    if (change <= -0.4) {
      out.push({
        kind: "impressions-drop",
        severity: "medium",
        title: `Impressions down ${pct(-change)}% last week`,
        detail: `${d.recent.impressions.toLocaleString("en-US")} impressions, against ${Math.round(weekImpr).toLocaleString("en-US")} a week before.`,
      });
    }
  }

  const recentQ = new Map(d.recentQueries.map((r) => [r.query, r]));
  const lost = [];
  for (const b of d.baseQueries) {
    if (b.clicks < 8 || !(b.position > 0 && b.position <= 10)) continue;
    const r = recentQ.get(b.query);
    if (!r || !r.impressions) lost.push({ query: b.query, was: +b.position.toFixed(1), now: null, clicksBefore: b.clicks });
    else if (r.position >= b.position + 5) lost.push({ query: b.query, was: +b.position.toFixed(1), now: +r.position.toFixed(1), clicksBefore: b.clicks });
  }
  if (lost.length) {
    lost.sort((a, b) => b.clicksBefore - a.clicksBefore);
    out.push({
      kind: "keywords-lost",
      severity: lost.some((k) => k.clicksBefore >= 40) ? "high" : "medium",
      title: `${lost.length} top-10 keyword${lost.length === 1 ? "" : "s"} slipped`,
      detail: lost
        .slice(0, 3)
        .map((k) => `"${k.query}" ${k.was} → ${k.now ?? "gone"}`)
        .join("; "),
      items: lost.slice(0, 10),
    });
  }

  const recentP = new Map(d.recentPages.map((r) => [r.page, r]));
  const pages = [];
  for (const b of d.basePages) {
    const week = b.clicks / 4;
    if (week < 5) continue;
    const now = recentP.get(b.page)?.clicks ?? 0;
    if (now <= week * 0.5) pages.push({ page: b.page, weekBefore: Math.round(week), lastWeek: now });
  }
  if (pages.length) {
    pages.sort((a, b) => b.weekBefore - b.lastWeek - (a.weekBefore - a.lastWeek));
    out.push({
      kind: "pages-drop",
      severity: pages.some((p) => p.weekBefore >= 25) ? "high" : "medium",
      title: pages.length === 1 ? "1 page lost half its clicks" : `${pages.length} pages lost half their clicks`,
      detail: pages
        .slice(0, 3)
        .map((p) => `${p.page.replace(/^https?:\/\/[^/]+/, "") || "/"} ${p.weekBefore} → ${p.lastWeek}/wk`)
        .join("; "),
      items: pages.slice(0, 10),
    });
  }
  return out;
}

/**
 * @param {{
 *   store: any,
 *   read: (fn: string, ...args: any[]) => Promise<any>,
 *   getClients: () => Promise<any[]>,
 *   ingest?: { status(): { sites: Record<string, { lastError?: string | null, running?: boolean }> } } | null,
 *   now?: () => number,
 * }} o
 */
export function createGscAlerts({ store, read, getClients, ingest = null, now = Date.now }) {
  let cache = null; // { at, alerts, windows }
  let building = null;

  async function build() {
    const w = alertWindows(now());
    const tracked = new Set(store.trackedSites());
    const fetcher = ingest?.status().sites ?? {};
    const today = Math.floor(now() / 86_400_000);
    const alerts = [];
    // One client per property: several clients sharing a property share its alerts.
    const seen = new Map();
    for (const c of await getClients()) {
      const url = c.gscProperty;
      if (!url || !tracked.has(url)) continue;
      const who = { clientId: c.clientId, projectId: c.projectId ?? null, name: c.name, property: url };
      const f = fetcher[url];
      if (f?.lastError && !f.running) {
        alerts.push({ ...who, kind: "sync-failing", severity: "high", title: "Search Console fetch is failing", detail: f.lastError });
      }
      const cov = store.coverage(url);
      if (cov.lastDay && today - toDay(cov.lastDay) >= 7) {
        alerts.push({ ...who, kind: "sync-stale", severity: "medium", title: `No new Search Console data for ${today - toDay(cov.lastDay)} days`, detail: `Last day stored: ${cov.lastDay}.` });
      }
      // The whole baseline must be stored, or a backfill in progress reads as
      // a surge. Only up to the last day Google no longer revises: the days
      // after it are never final (they are re-fetched every run), so asking
      // for them too skipped every client, always.
      if (store.daysToFetch(url, toDay(w.base.start), today - FINAL_AFTER_DAYS - 1).length > 0) continue;
      if (!seen.has(url)) {
        const [recent, base, rq, bq, rp, bp] = await Promise.all([
          read("summary", url, w.recent.start, w.recent.end),
          read("summary", url, w.base.start, w.base.end),
          read("queries", url, w.recent.start, w.recent.end, { limit: 3000, order: "impressions" }),
          read("queries", url, w.base.start, w.base.end, { limit: 300 }),
          read("pages", url, w.recent.start, w.recent.end, { limit: 2000 }),
          read("pages", url, w.base.start, w.base.end, { limit: 300 }),
        ]);
        seen.set(
          url,
          alertsFor({ name: c.name, recent, base, recentQueries: rq.rows, baseQueries: bq.rows, recentPages: rp.rows, basePages: bp.rows }),
        );
      }
      for (const a of seen.get(url)) alerts.push({ ...who, ...a });
    }
    alerts.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.name.localeCompare(b.name));
    return { at: now(), windows: w, alerts };
  }

  return {
    /** Every client's alerts (cached 30 min); `fresh` rebuilds. */
    async all({ fresh = false } = {}) {
      if (!fresh && cache && now() - cache.at < CACHE_MS) return cache;
      building ??= build()
        .then((r) => (cache = r))
        .finally(() => {
          building = null;
        });
      return building;
    },
    invalidate() {
      cache = null;
    },
  };
}
