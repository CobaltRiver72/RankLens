// What the monthly client report reads from the market store for one client and one month (docs/REPORTS-PLAN.md §2): where the tracked keywords
// stood on Google and in the map pack at the start of the month against the end (src/lib/report/rankings.ts), and the changes in Google's results
// that were notable (the page types it shows, a new AI answer box). Read-only; nothing here spends or writes.

import { profileRanks } from "../src/lib/report/profiles.ts";
import { settingsOf, reportDevices } from "../src/lib/report/settings.ts";
import { eligibleChecks } from "../src/lib/rank/checkEligibility.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { buildRankings, googlePosition, mapPosition } from "../src/lib/report/rankings.ts";
import { safeLine } from "../src/lib/report/evidence.ts";
import { startedDay } from "../src/lib/report/startDate.ts";
import { clientZone, dayIn, monthWindow } from "../src/lib/report/clientZone.ts";
import { clientCid } from "../src/lib/client/listingId.ts";
import { THIN_ANSWER_MIN } from "../src/lib/grid/metrics.ts";

const DAY = 86_400_000;
const MARKET_KINDS = new Set(["page-type-change", "feature-appear", "feature-gone"]);

/** The days a report's choices name (a section default and each row's own), so the checks of those days are read too. */
function chosenDays(sel) {
  const out = [];
  const add = (c) => c && ["before", "after"].forEach((k) => /^\d{4}-\d{2}-\d{2}$/.test(c[k] ?? "") && out.push(Date.parse(`${c[k]}T00:00:00Z`)));
  add(sel?.compare);
  for (const c of Object.values(sel?.items ?? {})) add(c);
  return out;
}

/**
 * Who the client is in a stored map result: its website, its own listing id and its name. The listing id is the pin's, else the saved listing
 * link's (clientCid): with it, another branch on the same website is never "you" (Eclipse: Sturgis and Elkhart were reported at the better of the
 * two). Without one, every listing found on the client's website or by its name stands in, as before.
 */
export function clientIdentity(store, project) {
  const domain = projectDomain(project) ?? null;
  const cid = clientCid(project);
  let cids = [];
  if (cid) cids = [cid];
  else {
    try {
      cids = store.mapsListings(project.id, { domains: domain ? [domain] : [], names: [project.name], limit: 5 }).map((l) => l.cid).filter(Boolean);
    } catch {
      /* no map data */
    }
  }
  return { domain, cids, cid, names: [project.name] };
}

/** `selection` is the rankings section's choices (src/lib/report/selection.ts), or null. */
export function reportData(store, project, month, selection = null, tracked = [], profiles = []) {
  const activeTracked = tracked.filter(k => k.status === "active" && k.track !== false);
  // FIX 21 item 1: the month is the client's own (a check run the evening of 31 Oct in Florida is October, not 1 Nov UTC).
  const zone = clientZone({ ga4: project.ga4, homePoint: project.homePoint, locations: [...activeTracked.map((k) => k.location), ...(project.cities ?? [])] }).zone; // the same list the MCP votes over (mcp/tools/clientReport.mjs zoneOfClient)
  const { start, end } = monthWindow(month, zone);
  const days = chosenDays(selection);
  // A year-ago comparison reads back a year; a chosen day reads its own day.
  const from = Math.min(start - 12 * DAY, ...days.map((d) => d - DAY), ...(selection?.compare?.vs === "year-ago" ? [end - 380 * DAY] : []));
  const to = Math.max(end, ...days.map((d) => d + 2 * DAY));
  // includeSetAside: the store hides a check set aside as broken from every read by default; the report build must SEE them (`asideAt`) so a phone check set aside hands its day to the computer check and a
  // search broken on every device reads "No clean reading" (rankings.ts). buildRankings itself never reads a set-aside check as a rank.
  const read = (kind) => eligibleChecks(store.checksBetween(project.id, { from, to, kind, items: 100, limit: 8000, includeSetAside: true }), project, activeTracked, true);
  // The checks nearest the day the SEO work began (14 days either side), so each keyword can say where it stood then. Only when a start day is set.
  // Either field: older clients carry only `startedAt` (ms).
  const startedOn = startedDay(project) || null;
  const startMs = startedOn ? Date.parse(`${startedOn}T00:00:00Z`) : null;
  const readStart = (kind) => (startMs == null ? [] : store.checksBetween(project.id, { from: startMs - 14 * DAY, to: startMs + 14 * DAY + DAY, kind, items: 100, limit: 8000, includeSetAside: true }));
  const merge = (a, b) => {
    const seen = new Set(a.map((c) => `${c.keyword}|${c.location}|${c.device}|${c.checkedAt}`));
    return [...a, ...b.filter((c) => !seen.has(`${c.keyword}|${c.location}|${c.device}|${c.checkedAt}`))];
  };
  const organic = eligibleChecks(merge(read("organic"), readStart("organic")), project, activeTracked, true);
  const maps = eligibleChecks(merge(read("maps"), readStart("maps")), project, activeTracked, true);
  const id = clientIdentity(store, project);
  const settings = settingsOf({ settings: project.reportSettings });
  const rankings = buildRankings(organic, maps, id, month, { zone, startedOn, selection, trackedRoster:activeTracked });
  if (rankings && settings.profiles) rankings.profiles = profileRanks(organic.filter((c) => c.asideAt == null), profiles, month, selection?.devices ?? reportDevices(settings), zone);
  // Notable changes in Google's results for this client's keywords, in words a client reads (RankLens's own wording of what changed; guarded).
  const market = store
    .events(project.id, { from: start, to: end, limit: 500 })
    .filter((e) => MARKET_KINDS.has(e.kind) && e.severity !== "info")
    .slice(0, 40)
    // The kind and the feature ride along so the report can word each change plainly and keep only the ones a shop owner cares about (monthly.ts `marketLines`).
    .map((e) => ({ keyword: e.keyword, day: e.day, kind: e.kind, ...(e.who ? { who: e.who } : {}), text: safeLine(e.summary, `Google's results for "${e.keyword}" changed.`) }));
  return { rankings, market };
}

/**
 * What exists to choose from, for the rankings section: every tracked search with the days a check was made (a computer, a phone, the map) and where the client stood each
 * day. Read-only; nothing is bought. The newest `perKeyword` days of each.
 */
export function reportOptions(store, project, month, { perKeyword = 90, days = 400, tracked = [] } = {}) {
  // the days listed are the client's own days, the same ones the report prints (FIX 21 item 1)
  const zone = clientZone({ ga4: project.ga4, homePoint: project.homePoint, locations: [...tracked.filter((k) => k.status === "active" && k.track !== false).map((k) => k.location), ...(project.cities ?? [])] }).zone;
  const end = monthWindow(month, zone).end + 40 * DAY;
  const from = end - days * DAY;
  const read = (kind) => eligibleChecks(store.checksBetween(project.id, { from, to: end, kind, items: 100, limit: 20000 }), project, tracked);
  const id = clientIdentity(store, project);
  const domain = id.domain;
  const byKey = new Map();
  const put = (c, field, val) => {
    const key = `${String(c.keyword).trim().toLowerCase().replace(/\s+/g, " ")}|${String(c.location ?? "").toLowerCase()}`;
    const e = byKey.get(key) ?? { keyword: c.keyword, location: c.location ?? null, days: new Map() };
    const day = dayIn(c.checkedAt, zone);
    const d = e.days.get(day) ?? { day, google: null, phone: null, map: null };
    d[field] = val;
    e.days.set(day, d);
    byKey.set(key, e);
  };
  for (const c of read("organic")) put(c, (c.device ?? "desktop") === "mobile" ? "phone" : "google", googlePosition(c.items, domain));
  for (const c of read("maps")) put(c, "map", mapPosition(c.items, id));
  return {
    rankings: [...byKey.values()].map((e) => ({ keyword: e.keyword, location: e.location, days: [...e.days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, perKeyword) })).sort((a, b) => a.keyword.localeCompare(b.keyword)),
  };
}

/** Report picker summaries, without loading business lists or predecessor scans.
 * Keep eligibility and top-3 maths identical to scanPoints + clientMetrics. */
export function reportGridOptions(store, client) {
 const rows=store.db.prepare(`
   WITH chosen AS (
     SELECT id, keyword, size, spacing, source, status, started_at, finished_at
     FROM grid_scan WHERE client = ? AND aside_at IS NULL ORDER BY started_at DESC LIMIT 1000
   ), counted AS (
     SELECT c.id, COUNT(p.row) AS points, SUM(CASE WHEN p.rank IS NOT NULL AND p.rank <= 3 THEN 1 ELSE 0 END) AS top3
     FROM chosen c JOIN grid_point p ON p.scan_id=c.id
     WHERE COALESCE(p.suspect,'')='' AND CASE
       WHEN json_valid(COALESCE(NULLIF(p.top,''),'[]')) THEN CASE
         WHEN json_type(COALESCE(NULLIF(p.top,''),'[]'))='array' THEN (
           json_array_length(COALESCE(NULLIF(p.top,''),'[]'))=0 OR
           (SELECT COUNT(*) FROM json_each(COALESCE(NULLIF(p.top,''),'[]')) j
            WHERE j.type IN ('array','object','true') OR (j.type='text' AND j.value <> '') OR (j.type IN ('integer','real') AND j.value <> 0)) >= ?
         ) ELSE 0 END
       ELSE 0 END
     GROUP BY c.id
   )
   SELECT c.*, COALESCE(t.points,0) AS points, COALESCE(t.top3,0) AS top3
   FROM chosen c LEFT JOIN counted t ON t.id=c.id ORDER BY c.started_at DESC
 `).all(String(client), THIN_ANSWER_MIN);
 return rows.map(r=>{const points=r.status==='running'?0:Number(r.points);return {id:r.id,keyword:r.keyword,day:new Date(r.finished_at??r.started_at).toISOString().slice(0,10),size:r.size,spacingMiles:r.spacing,source:r.source??'manual',status:r.status,points,shareTop3:points?Math.round(Number(r.top3)*100/points):null};});
}
