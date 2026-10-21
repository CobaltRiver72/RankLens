// ---------------------------------------------------------------------------
// Analytics alerts: what needs attention across every connected client, worked out from the lifetime GA4 store (the pattern of gscAlerts.mjs).
//
//   GET /api/ga4/alerts[?client=&fresh=1]   (ga4Api.mjs)
//
//   tracking-stopped  visits under 10% of the 28-day daily median for 2 days, on a client that had 20+ a day
//                     (the tag fell off after a site edit)
//   leads-stopped     lead events at 0 for 7 days where the 28 days before them had 5+
//                     (a form or a call button broke)
//   new-host          a host that is not the client's sends more than 5% of the visits
//   permission-lost   the Google login can no longer read the property (or Analytics is not ticked)
//   sync-failing      the last fetch failed, or none has worked for 24 hours
//
// Each says what to check, in plain words. A client whose last 35 days are not all stored yet (a backfill in progress) gets no data
// alerts: a half-stored baseline would read as a stop. Worked out on request and kept for 30 minutes.
// ---------------------------------------------------------------------------

import { toDay, fromDay } from "./gscStore.mjs";
import { leadEventsOf } from "../src/lib/ga4/leads.ts";

export const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const CACHE_MS = 30 * 60_000;
const PERMISSION_CODES = new Set(["no-permission", "expired", "not-enabled", "not-found"]);

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sum = (xs) => xs.reduce((t, x) => t + x, 0);

/**
 * The alerts for one client, from its reads. Pure: every threshold is here.
 * @param {{
 *   daily: Array<{ day: string, sessions: number, leads: number }>,  // oldest first, ending on the last stored day
 *   leadEvents: string[],
 *   foreign: { host: string | null, sessions: number, total: number },  // the biggest host that is not the client's, over the last 28 days
 *   complete: boolean,   // the last 35 days are all stored
 *   permission: { granted: boolean },
 *   lastPass: { ok: boolean, code?: string | null, error?: string | null, at?: number, lastOkAt?: number | null } | null,
 *   now: number,
 * }} d
 */
export function ga4AlertsFor(d) {
  const out = [];
  if (d.lastPass) {
    if (!d.permission.granted || (!d.lastPass.ok && PERMISSION_CODES.has(d.lastPass.code))) {
      out.push({
        kind: "permission-lost",
        severity: "high",
        title: d.permission.granted ? "Analytics can't read this property" : "Analytics permission not granted",
        detail: d.permission.granted
          ? "The Google login RankLens uses can't see this property any more. On the client's Google Analytics, add that login as Viewer (Admin → Property access management), then press Refresh in Imports."
          : "Google was connected without the Analytics permission. In Imports press Reconnect Google and leave Analytics ticked.",
      });
    } else if (!d.lastPass.ok) {
      out.push({ kind: "sync-failing", severity: "medium", title: "Analytics fetch is failing", detail: d.lastPass.error || "The last fetch did not finish. RankLens tries again every six hours." });
    } else if (d.lastPass.lastOkAt && d.now - d.lastPass.lastOkAt > 24 * 3_600_000) {
      out.push({ kind: "sync-failing", severity: "medium", title: `No Analytics fetch has worked for ${Math.round((d.now - d.lastPass.lastOkAt) / 3_600_000)} hours`, detail: "RankLens fetches every six hours. Check that the server is running and Google is still connected in Imports." });
    }
  }
  if (!d.complete || d.daily.length < 35) return out;
  const n = d.daily.length;
  const last2 = d.daily.slice(n - 2);
  const base28 = d.daily.slice(n - 30, n - 2);
  const med = median(base28.map((x) => x.sessions));
  if (med >= 20 && last2.every((x) => x.sessions < med * 0.1)) {
    out.push({
      kind: "tracking-stopped",
      severity: "high",
      title: "Analytics stopped seeing visits",
      detail: `${last2[0].sessions} and ${last2[1].sessions} visits on the last two days, against about ${Math.round(med)} a day before. The Google tag may have come off the site after an edit. Open the site and check the tag in Google Analytics → Admin → Data streams, or the Realtime report.`,
      data: { median: Math.round(med), last2: last2.map((x) => x.sessions) },
    });
  }
  const lastWeek = d.daily.slice(n - 7);
  const before = d.daily.slice(n - 35, n - 7);
  if (d.leadEvents.length && sum(lastWeek.map((x) => x.leads)) === 0 && sum(before.map((x) => x.leads)) >= 5 && sum(lastWeek.map((x) => x.sessions)) > 0) {
    out.push({
      kind: "leads-stopped",
      severity: "high",
      title: "No leads for 7 days",
      detail: `No call, form or booking events in the last 7 days, where the 28 days before had ${sum(before.map((x) => x.leads))}. A form or a call button may have broken: test them on the site, and check the lead events are still firing in Google Analytics.`,
      data: { before28: sum(before.map((x) => x.leads)) },
    });
  }
  if (d.foreign.total > 0 && d.foreign.sessions / d.foreign.total > 0.05) {
    out.push({
      kind: "new-host",
      severity: "medium",
      title: `Another site sends ${Math.round((d.foreign.sessions / d.foreign.total) * 100)}% of the visits`,
      detail: `${d.foreign.host} is not this client's site but reports into its Analytics (${d.foreign.sessions} of ${d.foreign.total} visits in 28 days). It may be a booking page, a staging copy, or spam: check the tag on it, and filter it out in Google Analytics if it is not wanted.`,
      data: { host: d.foreign.host },
    });
  }
  return out;
}

/**
 * @param {{
 *   read: (fn: string, ...args: any[]) => Promise<any>,
 *   listClients: () => Promise<Array<{ client: string, name: string, propertyId: string, project: object }>>,
 *   analyticsGranted: () => boolean,
 *   now?: () => number,
 * }} o
 */
export function createGa4Alerts({ read, listClients, analyticsGranted, now = Date.now }) {
  let cache = null;
  let building = null;

  async function forClient(c) {
    const cov = await read("coverage", c.client);
    const info = await read("info", c.client);
    const base = { client: c.client, clientName: c.name, propertyId: c.propertyId };
    const granted = analyticsGranted();
    if (!cov.lastPass && !info) return granted ? [] : ga4AlertsFor({ daily: [], leadEvents: [], foreign: { host: null, sessions: 0, total: 0 }, complete: false, permission: { granted }, lastPass: { ok: false, code: "no-permission" }, now: now() }).map((a) => ({ ...base, ...a }));
    const leadEvents = leadEventsOf(c.project, info?.keyEvents ?? []);
    let daily = [];
    let foreign = { host: null, sessions: 0, total: 0 };
    let complete = false;
    if (cov.fetchedThrough && cov.firstDay) {
      const end = cov.fetchedThrough;
      const start = fromDay(toDay(end) - 39);
      daily = await read("dailyForAlerts", c.client, start, end, leadEvents);
      // 35 days stored, and the last 35 all fetched
      complete = cov.daysFetched >= 40 && cov.fetchedFrom <= fromDay(toDay(end) - 38);
      const hosts = await read("hosts", c.client, fromDay(toDay(end) - 27), end, info?.hosts ?? []);
      const total = hosts.reduce((t, h) => t + h.sessions, 0);
      const top = hosts.filter((h) => !h.ownHost).sort((a, b) => b.sessions - a.sessions)[0];
      foreign = { host: top?.host ?? null, sessions: top?.sessions ?? 0, total };
    }
    return ga4AlertsFor({ daily, leadEvents, foreign, complete, permission: { granted }, lastPass: cov.lastPass, now: now() }).map((a) => ({ ...base, ...a, since: cov.fetchedThrough ?? null }));
  }

  async function build() {
    const alerts = [];
    for (const c of await listClients()) alerts.push(...(await forClient(c)));
    alerts.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.clientName.localeCompare(b.clientName));
    return { at: now(), alerts };
  }

  return {
    /** Every connected client's alerts (cached 30 min); `fresh` rebuilds. */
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
