// SERP Tracker — tracked keywords, position history with provenance, movers,
// SERP snapshots, and target pages.
//
// Where positions come from, and what each source is:
//   gsc        — Search Console, per day, from the server's lifetime store:
//                the average position across every location and device
//                Google saw. Also says WHICH URL ranked each day.
//   dataforseo — a SERP check the app ran (SERP Tracker → SERP Explorer) for one
//                location and device, at one moment: the real results page.
//   ahrefs     — not stored by RankLens per day; never invented here.
// The browser's own per-day cache (rankFact) is never uploaded, so it is not a
// source here; Search Console is the same data, straight from the store.
import { z } from "zod";
import { rosterKey, trackedKeywordId } from "../../src/lib/rank/types.ts";
import { normalizeDomain, projectDomain } from "../../src/lib/projectDomain.ts";
import { gsc, gscClientForProject } from "../gscSource.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { CURSOR, DAY, DRY_RUN, EVIDENCE, PAGE_SIZE, PROJECT, guarded, json, paginate, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { annotationsInRange } from "./annotations.mjs";
import { toSerpLocation } from "../../src/lib/serp/location.ts";
import { authedFetch } from "../vaultSource.mjs";
import { mapsPositionOut, moversExtras, trackedWithPositions } from "./rankTable.mjs";
import { mapsIdentity, mapsPositionRead } from "../../src/lib/rank/mapsPosition.ts";
import { clientKeywordLocation } from "../../src/lib/rank/keywordLocation.ts";
import { market } from "./competitors.mjs";
import { organicCoordinate, resolveCheckPoint, checkedFromLabel } from "../../src/lib/serp/point.ts";
import { KEYWORD_CADENCES, addedRow, rosterPatch, withStatus } from "../../src/lib/rank/rosterRow.ts";
import { keywordState, SCHEDULED_CHECK_PREFIX } from "../../src/lib/rank/keywordState.ts";
import { rosterSummary } from "../../src/lib/rank/rosterSummary.ts";

import { lsaOf } from "../../src/lib/serp/lsa.ts";
import { devicesOf, effectiveSchedule, keywordDevices, monthlyCost } from "../../src/lib/rank/schedule.ts";
import { DEFAULT_SERP_DEPTH, LEGACY_SERP_DEPTH, compactSerpItems, normalizeSerpDepth, serpCheckCost } from "../../src/lib/serp/depth.ts";
/** A check this recent for the same keyword, location and device is not bought again unless asked. */
const SERP_FRESH_MS = 12 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Post one serp-check job to the hosted companion and wait for its results. The server adds the DataForSEO login. */
async function runSerpJob(items, meta) {
  const post = await authedFetch("/api/companion/v1/jobs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "serp-check", items, provider: { name: "dataforseo", mode: "standard" }, ...(meta ? { meta } : {}) }),
  });
  const started = await post.json().catch(() => null);
  if (!post.ok || !started?.jobId) throw new Error(`The SERP check could not start: HTTP ${post.status}${started?.error ? ` — ${started.error}` : ""}`);
  const deadline = Date.now() + 10 * 60 * 1000;
  for (;;) {
    await sleep(2000);
    const r = await authedFetch(`/api/companion/v1/jobs/${encodeURIComponent(started.jobId)}`);
    const body = await r.json().catch(() => null);
    if (r.ok && (body?.status === "done" || body?.status === "error")) return { jobId: started.jobId, ...body };
    if (r.status === 404) throw new Error("The companion lost the SERP job (it restarted); results already bought could not be collected.");
    if (Date.now() > deadline) throw new Error(`The SERP job ${started.jobId} is still running after 10 minutes; open SERP Explorer in the app to collect it.`);
  }
}

const DEVICE = z.enum(["desktop", "mobile"]);
/** What a keyword or a check run is on: a computer, a phone, or both (a check on each). */
const DEVICE_OR_BOTH = z.enum(["desktop", "mobile", "both"]);
const PRIORITY = z.enum(["low", "medium", "high"]);

// One definition of "same page", shared with the SERP Tracker screen.
export { pageKey } from "../../src/lib/rank/trackedPositions.ts";
import { pageKey, summarizeTracked } from "../../src/lib/rank/trackedPositions.ts";

const round1 = (n) => (n == null ? null : +n.toFixed(1));
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const daysAgo = (end, n) => new Date(Date.parse(`${end}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function defaultRange(start, end) {
  const e = end ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return { start: start ?? daysAgo(e, 89), end: e };
}

// ---- rank_history by week or month -------------------------------------------------------------------------------------------------
const rangeDays = (r) => Math.round((Date.parse(`${r.end}T00:00:00Z`) - Date.parse(`${r.start}T00:00:00Z`)) / 86_400_000) + 1;
/** The ISO week ("2026-W14") or month ("2026-03") a day falls in. */
export function periodOf(day, by) {
  if (by === "month") return day.slice(0, 7);
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)); // the week's Thursday decides its year
  const y = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-W${String(week).padStart(2, "0")}`;
}
const r1 = (n) => (n == null ? null : +n.toFixed(1));
/** One row per period: Search Console best / average (impression-weighted) / last, SERP checks best / last, clicks, impressions, the URL that ranked most. */
export function periodsOf(points, by) {
  const map = new Map();
  for (const x of points) {
    const k = periodOf(x.date, by);
    const g = map.get(k) ?? { period: k, from: x.date, to: x.date, gsc: [], serp: [], urls: new Map() };
    if (x.date < g.from) g.from = x.date;
    if (x.date > g.to) g.to = x.date;
    (x.source === "gsc" ? g.gsc : g.serp).push(x);
    if (x.source === "gsc" && x.rankingUrl) g.urls.set(x.rankingUrl, (g.urls.get(x.rankingUrl) ?? 0) + 1);
    map.set(k, g);
  }
  return [...map.values()]
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((g) => {
      const gsc = g.gsc.sort((a, b) => a.date.localeCompare(b.date));
      const impr = gsc.reduce((n, x) => n + (x.impressions ?? 0), 0);
      const avg = impr ? gsc.reduce((n, x) => n + x.position * (x.impressions ?? 0), 0) / impr : gsc.length ? gsc.reduce((n, x) => n + x.position, 0) / gsc.length : null;
      const serp = g.serp.sort((a, b) => a.date.localeCompare(b.date));
      const serpFound = serp.filter((x) => x.position != null);
      const topUrl = [...g.urls.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      return {
        period: g.period,
        from: g.from,
        to: g.to,
        ...(gsc.length
          ? { gsc: { days: gsc.length, best: r1(Math.min(...gsc.map((x) => x.position))), average: r1(avg), last: r1(gsc[gsc.length - 1].position), clicks: gsc.reduce((n, x) => n + (x.clicks ?? 0), 0), impressions: impr } }
          : {}),
        ...(serp.length ? { serp: { checks: serp.length, best: serpFound.length ? Math.min(...serpFound.map((x) => x.position)) : null, last: serp[serp.length - 1].position ?? null } } : {}),
        ...(topUrl ? { rankingUrl: topUrl, ...(g.urls.size > 1 ? { otherUrls: g.urls.size - 1 } : {}) } : {}),
      };
    });
}
/** The biggest period-to-period moves of the Search Console average (a lower number is higher on Google): up to 5 each way. */
export function movesOf(periods) {
  const moves = [];
  for (let i = 1; i < periods.length; i++) {
    const a = periods[i - 1].gsc?.average;
    const b = periods[i].gsc?.average;
    if (a == null || b == null) continue;
    moves.push({ from: periods[i - 1].period, to: periods[i].period, before: a, after: b, change: r1(a - b) });
  }
  const up = moves.filter((m) => m.change > 0).sort((a, b) => b.change - a.change).slice(0, 5);
  const down = moves.filter((m) => m.change < 0).sort((a, b) => a.change - b.change).slice(0, 5);
  return { up, down };
}
function mapsPeriods(history, by) {
  const map = new Map();
  for (const h of history) {
    const k = periodOf(h.date, by);
    const g = map.get(k) ?? { period: k, checks: 0, best: null, last: null };
    g.checks++;
    if (h.position != null && (g.best == null || h.position < g.best)) g.best = h.position;
    g.last = h.position;
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => a.period.localeCompare(b.period));
}

export const showTracked = (k, hasSerp, hadScheduled = false) => ({
  id: k.id,
  keyword: k.query,
  status: k.status,
  // The three states a person sees (lib/rank/keywordState.ts): tracking, filed (on the list, never tracked) or retired (tracking stopped).
  // `status` stays as it was: filed and retired are both "retired" there.
  state: keywordState(k, hadScheduled),
  ...(k.stoppedAt ? { stoppedAt: iso(k.stoppedAt) } : {}),
  // Its own cadence over the client's (null = the client's), saved on a filed keyword too.
  ownCadence: k.schedule ?? null,
  tier: k.tier ?? null,
  targetPage: k.pageUrl ?? null,
  location: k.location ?? null,
  // list_tracked_keywords is frozen for LinkMap: `device` stays one device (a keyword on both shows its first, the computer); the new
  // fields say the rest: deviceChoice is what is stored ("desktop" / "mobile" / "both" / null = the client's), devices every device.
  device: k.device === "both" ? "desktop" : k.device ?? null,
  deviceChoice: k.device ?? null,
  ...(k.device ? { devices: devicesOf(k.device) } : {}),
  /** Results its tracked checks read when not the client's (set_keyword_depth); null = the client's. */
  checkDepth: k.depth ?? null,
  priority: k.priority ?? null,
  tags: k.tags ?? [],
  sources: ["gsc", ...(hasSerp ? ["dataforseo"] : [])],
  addedAt: iso(k.addedAt),
  createdBy: k.createdBy ?? "operator",
});

/** The client's position in one SERP check: its best organic result and whether it is in the local pack. */
function positionInSerp(check, domain) {
  const own = (it) => domain && normalizeDomain(it.domain || it.url) === domain;
  const organic = (check.items || []).filter((it) => it.type === "organic").sort((a, b) => (a.rankGroup ?? 999) - (b.rankGroup ?? 999));
  const hit = organic.find(own);
  const pack = (check.items || []).filter((it) => it.type === "local_pack");
  const packHit = pack.findIndex(own);
  const depth = Math.max(organic.length, ...organic.map((it) => it.rankGroup ?? 0), 0);
  return {
    position: hit?.rankGroup ?? null,
    url: hit?.url ?? null,
    // Words, not a null, when looked for and not found — "not ranking" is a result, not missing data.
    ...(hit ? {} : { organic: depth ? `not in top ${depth}` : "no organic results" }),
    localPack: pack.length ? (packHit >= 0 ? packHit + 1 : "not in pack") : "no pack shown",
  };
}

const serpMatches = (c, keyword, o = {}) =>
  rosterKey(c.keyword) === rosterKey(keyword) &&
  !c.error &&
  (!o.device || c.device === o.device) &&
  (!o.location || (c.locationName || "").toLowerCase().includes(o.location.toLowerCase()));

/**
 * Every good Google check of one keyword since `fromDay`, from the history the SERP Tracker reads: the server's market store
 * (scheduled, by hand and Claude's, up to 100 result rows each), plus any check still only in the vault because the server has
 * not copied it into the store yet. The vault alone holds just the newest scheduled check per keyword.
 */
async function storedChecks(p, keyword, fromDay, vaultChecks) {
  const days = Math.max(1, Math.ceil((Date.now() - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000) + 1);
  const r = await market(`checks?client=${encodeURIComponent(p.id)}&kind=organic&keyword=${encodeURIComponent(rosterKey(keyword))}&days=${days}&items=100`);
  const mine = (vaultChecks || []).filter((c) => c.projectId === p.id && !String(c.id).startsWith("sched|"));
  // A check set aside as wrong in the app is shown with that flag: the vault's copy wins over a store copy made before it was flagged.
  const suspectIds = new Set(mine.filter((c) => c.suspect).map((c) => c.id));
  const out = (r.checks || []).filter((c) => !suspectIds.has(c.id)).map((c) => ({ ...c, projectId: p.id, locationName: c.location }));
  const have = new Set(out.map((c) => c.id));
  for (const c of mine) if (!have.has(c.id)) out.push(c);
  return out;
}
const placeOf = (c) => (c.locationScope ? `${c.locationName} (${c.locationScope})` : c.locationName);

/** The fields of a keyword's roster row the tracked-keyword tools set (single and bulk), on a filed keyword as on a tracked one. */
export const TRACK_FIELDS = {
  targetPage: z.string().max(2000).optional().describe("The page this keyword should rank with."),
  location: z.string().max(200).optional().describe('City, zip, or "lat,long".'),
  device: DEVICE_OR_BOTH.optional().describe('"desktop" (a computer), "mobile" (a phone) or "both": checked on each, twice the checks and the cost (Maps and More businesses follow). Omit to follow the client\'s device.'),
  cadence: z.enum(KEYWORD_CADENCES).optional().describe('How often THIS keyword is checked once tracked, over the client\'s: daily / weekly / biweekly (every 2 weeks) / monthly / custom (with everyDays) / "off" (paused) / "inherit" (the client\'s again). Saved on a filed keyword too: it waits there, nothing is checked or spent until tracking is switched on.'),
  everyDays: z.number().int().min(1).max(90).optional().describe('For cadence "custom".'),
  depth: z.number().int().min(10).max(100).nullable().optional().describe("How many Google results this keyword's checks read (10–100 in tens), over the client's; null = the client's. Saved on a filed keyword too."),
  priority: PRIORITY.optional(),
  tags: z.array(z.string().max(60)).max(20).optional(),
  tier: z.enum(["money", "supporting"]).optional(),
  evidence: EVIDENCE,
};
export const trackedPatch = rosterPatch;

export function registerRankTools(server) {
  server.registerTool(
    "list_tracked_keywords",
    {
      title: "List tracked keywords",
      description:
        "A client's tracked-keyword roster in ONE call: target page, location, device, priority, tags and which position sources exist, and (positions: true, the default) each keyword's rank table as the SERP Tracker shows it: 7-day position and its change, 28-day average, clicks, the URL ranking now and over 28 days, wrong-page and URL-swap flags (targetNotRanking when the target page doesn't rank at all), the latest Google check's position and move, the client's own Google Maps position (mapsPosition, 1–100, from the latest map check) and its move, the Local Finder position when that is on, the chosen competitors' positions in that check, where it is checked from, and its schedule. Every keyword says its `state`: tracking (checked on the schedule), filed (on the client's list, never tracked: nothing checked or spent) or retired (tracking was stopped, history kept); `status` is the table's two words (filed and retired are both \"retired\"). A keyword's own cadence, device and depth show on filed ones too. Read-only: it never runs a check (run_serp_check does). positions: false returns only the roster. summary: true returns counts instead of rows (by state, tier, service, cadence, device, depth, and the monthly cost, as the Tracking setup screen adds it): use it first on a big client.",
      inputSchema: {
        project: PROJECT,
        status: z.enum(["active", "retired", "all"]).optional().describe("Default active (the tracking ones). retired = filed AND retired; all = everything. Or use state."),
        state: z.enum(["tracking", "filed", "retired", "all"]).optional().describe("Pick one of the three states instead of status."),
        positions: z.boolean().optional().describe("Include the rank table fields (default true). false: the roster alone, no Search Console reads."),
        summary: z.boolean().optional().describe("Counts instead of rows: by state, tier, service, cadence, device, depth and the monthly cost (all states, whatever status or state says)."),
      },
    },
    guarded(async ({ project, status, state, positions = true, summary }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["trackedKeyword", "serpCheck", "project", "servicePage"]);
      const mine = (tables.serpCheck || []).filter((c) => c.projectId === p.id);
      const serpKeys = new Set(mine.map((c) => rosterKey(c.keyword)));
      // Tracked once: a scheduled check is stored (a one-off qualifying check is not scheduled). Reads a stop from before stoppedAt as retired.
      const scheduled = new Set(mine.filter((c) => String(c.id).startsWith(SCHEDULED_CHECK_PREFIX)).map((c) => rosterKey(c.keyword)));
      const fresh = (tables.project || []).find((x) => x.id === p.id) ?? p;
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
      if (summary) {
        const services = (tables.servicePage || []).filter((s) => s.projectId === p.id).map((s) => ({ name: s.name, page: s.url }));
        return json({ project: projectRef(p), ...rosterSummary(fresh, roster, services, scheduled) });
      }
      const stateOf = (k) => keywordState(k, scheduled.has(rosterKey(k.query)));
      const want = status ?? "active";
      const rows = roster
        .filter((k) => (state ? state === "all" || stateOf(k) === state : want === "all" || k.status === want))
        .sort((a, b) => (a.tier === "money" ? -1 : 0) - (b.tier === "money" ? -1 : 0) || a.query.localeCompare(b.query))
        .map((k) => ({ k, base: showTracked(k, serpKeys.has(rosterKey(k.query)), scheduled.has(rosterKey(k.query))) }));
      if (!positions) return json({ project: projectRef(p), total: rows.length, keywords: rows.map((r) => r.base) });
      const withPos = await trackedWithPositions(fresh, rows.map((r) => r.k), (k) => rows.find((r) => r.k === k).base);
      return json({ project: projectRef(p), total: rows.length, rankRange: withPos.rankRange, keywords: withPos.keywords, ...(withPos.notes.length ? { notes: withPos.notes } : {}), sources: withPos.sources });
    }),
  );

  server.registerTool(
    "rank_history",
    {
      title: "Rank history",
      description:
        "Day-by-day position for one keyword (or one page) over a range, every point with its source (gsc / dataforseo), fetchedAt and location. For a keyword it also says which URL ranked each day and flags URL swaps and days the ranking URL was not the target page, and gives mapsPosition: the client's own Google Maps position (1–100) in the latest map check with its move, and each map check in the range. Annotations inside the range are included.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string().optional(),
        page: z.string().optional().describe("Exact page URL, instead of a keyword."),
        start: DAY.optional().describe("Default 90 days before end."),
        end: DAY.optional().describe("Default yesterday."),
        location: z.string().optional().describe("Only SERP checks for this location (substring)."),
        device: DEVICE.optional().describe("Only SERP checks for this device."),
        summary: z
          .union([z.boolean(), z.enum(["week", "month"])])
          .optional()
          .describe("Instead of every day: one row per week or month (true picks week for ranges up to 180 days, else month): best, average (impression-weighted) and last position from Search Console, best and last SERP check, clicks, impressions, the URL that ranked most, and the moves. Use it for long ranges (a whole stored range can be 180,000 characters day by day)."),
        limit: z.number().int().min(1).max(5000).optional().describe("Day by day: only the newest N points (the answer says how many there were)."),
      },
    },
    guarded(async ({ project, keyword, page, start, end, location, device, summary: summaryBy, limit }) => {
      if (!keyword === !page) throw new Error("Pass exactly one of keyword or page.");
      const p = await resolveProject(project);
      const range = defaultRange(start, end);
      const client = await gscClientForProject(p.id);
      const { tables } = await readTables(["trackedKeyword", "serpCheck"]);
      const tracked = keyword ? (tables.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(keyword)) : null;
      const target = tracked?.pageUrl ? pageKey(tracked.pageUrl) : null;

      const points = [];
      let gscNote = null;
      let summary = null;
      if (client) {
        const fetchedAt = client.stored?.lastFetchAt ? iso(client.stored.lastFetchAt) : null;
        const series = await gsc.series(client, range.start, range.end, keyword ? { query: keyword.toLowerCase() } : { page });
        const urls = keyword ? await gsc.queryUrls(client, range.start, range.end, keyword.toLowerCase()) : { days: [] };
        const urlByDay = new Map(urls.days.map((d) => [d.date, d.pages]));
        if (keyword) summary = summarizeTracked(series.rows, urls.days, tracked?.pageUrl);
        for (const r of series.rows) {
          const pages = urlByDay.get(r.date) ?? [];
          const top = pages[0]?.page ?? null;
          const offTarget = !!(target && top && pageKey(top) !== target);
          points.push({
            date: r.date,
            source: "gsc",
            position: +r.position.toFixed(1),
            clicks: r.clicks,
            impressions: r.impressions,
            ...(keyword ? { rankingUrl: top, otherUrls: pages.length > 1 ? pages.slice(1, 4).map((x) => x.page) : undefined } : {}),
            ...(offTarget ? { notTargetPage: true } : {}),
            location: "all locations (Search Console)",
            fetchedAt,
          });
        }
      } else {
        gscNote = "This client has no Search Console history in the lifetime store (not synced, or no property).";
      }

      if (keyword) {
        const domain = projectDomain(p);
        for (const c of (await storedChecks(p, keyword, range.start, tables.serpCheck)).filter((c) => serpMatches(c, keyword, { device, location }))) {
          const day = new Date(c.checkedAt).toISOString().slice(0, 10);
          if (day < range.start || day > range.end) continue;
          const pos = positionInSerp(c, domain);
          points.push({
            date: day,
            source: "dataforseo",
            position: pos.position,
            rankingUrl: pos.url,
            localPack: pos.localPack,
            location: placeOf(c),
            device: c.device,
            fetchedAt: iso(c.checkedAt),
          });
        }
      }
      points.sort((a, b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source));

      // The client's own place on Google Maps (the map checks read 100 deep): the latest, with its move, and every map check in the range.
      let mapsPosition = null;
      if (keyword) {
        const id = mapsIdentity(p, projectDomain(p));
        try {
          const latest = (await market(`latest?client=${encodeURIComponent(p.id)}&items=100&kind=maps`)).checks.filter((c) => c.keyword === rosterKey(keyword) && (!device || c.device === device) && (!location || c.location.toLowerCase().includes(location.toLowerCase())));
          const newest = [...latest].sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null;
          const days = Math.max(1, Math.ceil((Date.now() - Date.parse(`${range.start}T00:00:00Z`)) / 86_400_000) + 1);
          const inRange = (await market(`checks?client=${encodeURIComponent(p.id)}&kind=maps&keyword=${encodeURIComponent(rosterKey(keyword))}&days=${days}&items=100`)).checks
            .filter((c) => (!device || c.device === device) && (!location || c.location.toLowerCase().includes(location.toLowerCase())))
            .map((c) => ({ c, day: new Date(c.checkedAt).toISOString().slice(0, 10) }))
            .filter((x) => x.day >= range.start && x.day <= range.end)
            .sort((a, b) => a.c.checkedAt - b.c.checkedAt);
          mapsPosition = {
            latest: mapsPositionOut(newest, id),
            history: inRange.map(({ c, day }) => {
              const r = mapsPositionRead(c, id);
              return { date: day, position: r?.position ?? null, ...(r?.position == null ? { notIn: `not in the top ${c.depth}` } : {}), location: c.location, device: c.device, fetchedAt: iso(c.checkedAt) };
            }),
            ...(newest || inRange.length ? {} : { note: "No map check stored for this keyword (the Map pack top 10 switch, set_maps_schedule)." }),
          };
        } catch (e) {
          mapsPosition = { error: `Map checks could not be read: ${String(e?.message || e)}` };
        }
      }

      // Long ranges (2026-10-19, asked by the LinkMap PM): periods instead of days, or only the newest N days.
      const by = summaryBy === true ? (rangeDays(range) <= 180 ? "week" : "month") : summaryBy || null;
      const periods = by ? periodsOf(points, by) : null;
      const shown = by ? null : limit && points.length > limit ? points.slice(-limit) : points;
      if (by && mapsPosition?.history) mapsPosition = { ...mapsPosition, history: undefined, historyByPeriod: mapsPeriods(mapsPosition.history, by) };

      return json({
        project: projectRef(p),
        ...(keyword ? { keyword, tracked: !!tracked, targetPage: tracked?.pageUrl ?? null } : { page }),
        range,
        ...(by ? { summaryBy: by, periods, moves: movesOf(periods), daysWithData: points.filter((x) => x.source === "gsc").length } : { points: shown }),
        ...(!by && shown.length < points.length ? { pointsTotal: points.length, pointsShown: shown.length, pointsNote: "Only the newest points (limit). summary: true gives the whole range by week or month." } : {}),
        ...(keyword ? { mapsPosition } : {}),
        ...(keyword && summary
          ? {
              position: { latest7Days: round1(summary.latestPosition), previous7Days: round1(summary.previousPosition), wholeRange: round1(summary.avgPosition) },
              rankingUrl: summary.rankingUrl,
              rankingUrlLast7Days: summary.recentRankingUrl,
              byUrl: summary.byUrl.slice(0, 5).map((u) => ({ page: u.page, position: round1(u.position), impressions: u.impressions, clicks: u.clicks, isTarget: u.isTarget })),
              ...(by && summary.urlSwaps.length > 10 ? { urlSwaps: summary.urlSwaps.slice(-10), urlSwapsTotal: summary.urlSwaps.length } : { urlSwaps: summary.urlSwaps }),
              ...(target
                ? {
                    daysRankingUrlWasNotTarget: summary.daysOffTarget,
                    daysWithRankingData: summary.daysWithPages,
                    targetRanksNow: summary.targetRanksNow,
                    targetPosition: round1(summary.targetPosition),
                    cannibalization: summary.cannibalization,
                  }
                : {}),
            }
          : {}),
        annotations: await annotationsInRange(p.id, range.start, range.end),
        sources: {
          gsc: gscNote ?? "Search Console daily average position across all locations and devices.",
          dataforseo: "A real SERP check for one location and device, when one was run.",
          ...(keyword ? { mapsPosition: "The client's own place on Google Maps (1–100) in the map checks (Map pack top 10, read 100 deep), matched by its confirmed listing id, website or business name. The 3-pack on the Google results page (localPack) is a different number." } : {}),
          ahrefs: "Not stored per day by RankLens.",
        },
      });
    }),
  );

  server.registerTool(
    "rank_movers",
    {
      title: "Rank movers",
      description:
        "Biggest position gains and losses between two periods (default: the range vs the same-length period before it), plus keywords that entered or left the top 3 / 10 / 20. Search Console data. scope tracked limits it to the roster. Also: mixAdjusted (portfolio position with both halves weighted by the earlier period's impressions, so a shift in traffic mix can't explain the change) and googleAnomaly (true when a period overlaps Google's 2025-05-13 → 2026-04-27 logging error, which skewed average position: lead with clicks then). table: true adds the full before/after table of every keyword in either period (paged), the SERP Tracker's comparison.",
      inputSchema: {
        project: PROJECT,
        start: DAY.optional().describe("Default 28 days before end."),
        end: DAY.optional().describe("Default yesterday."),
        compareStart: DAY.optional(),
        compareEnd: DAY.optional(),
        scope: z.enum(["all", "tracked"]).optional().describe("Default all."),
        minImpressions: z.number().int().min(0).optional().describe("Ignore keywords with fewer impressions in either period (default 10)."),
        limit: z.number().int().min(1).max(200).optional().describe("Rows per list (default 25)."),
        table: z.boolean().optional().describe("Add the full before/after table of every keyword in either period (status both / new / lost), paged with cursor and pageSize."),
        cursor: CURSOR,
        pageSize: PAGE_SIZE,
      },
    },
    guarded(async (a) => {
      const p = await resolveProject(a.project);
      const client = await gscClientForProject(p.id);
      if (!client) throw new Error(`${p.name} has no Search Console history in the lifetime store.`);
      const end = a.end ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const start = a.start ?? daysAgo(end, 27);
      const len = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
      const cEnd = a.compareEnd ?? daysAgo(start, 1);
      const cStart = a.compareStart ?? daysAgo(cEnd, len - 1);
      const [now, then] = await Promise.all([
        gsc.queries(client, start, end, { limit: 20000, order: "impressions" }),
        gsc.queries(client, cStart, cEnd, { limit: 20000, order: "impressions" }),
      ]);
      let roster = null;
      if (a.scope === "tracked") {
        const { tables } = await readTables(["trackedKeyword"]);
        roster = new Set((tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active").map((k) => rosterKey(k.query)));
      }
      const inScope = (q) => !roster || roster.has(rosterKey(q));
      const before = new Map(then.rows.filter((r) => inScope(r.query)).map((r) => [r.query, r]));
      const after = new Map(now.rows.filter((r) => inScope(r.query)).map((r) => [r.query, r]));
      const min = a.minImpressions ?? 10;
      const limit = a.limit ?? 25;
      const moves = [];
      for (const [q, r] of after) {
        const b = before.get(q);
        if (!b || r.impressions < min || b.impressions < min) continue;
        moves.push({ keyword: q, from: +b.position.toFixed(1), to: +r.position.toFixed(1), change: +(b.position - r.position).toFixed(1), clicks: r.clicks, clicksBefore: b.clicks, impressions: r.impressions });
      }
      const crossed = (n) => ({
        entered: [...after].filter(([q, r]) => r.position <= n && r.impressions >= min && (!before.get(q) || before.get(q).position > n)).map(([q, r]) => ({ keyword: q, position: +r.position.toFixed(1), was: before.get(q) ? +before.get(q).position.toFixed(1) : null })).slice(0, limit),
        left: [...before].filter(([q, b]) => b.position <= n && b.impressions >= min && (!after.get(q) || after.get(q).position > n)).map(([q, b]) => ({ keyword: q, was: +b.position.toFixed(1), position: after.get(q) ? +after.get(q).position.toFixed(1) : null })).slice(0, limit),
      });
      let trackedSet = roster;
      if (a.table && !trackedSet) {
        const { tables } = await readTables(["trackedKeyword"]);
        trackedSet = new Set((tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active").map((k) => rosterKey(k.query)));
      }
      const extras = moversExtras({ before, after, tracked: trackedSet, ranges: { now: { start, end }, then: { start: cStart, end: cEnd } } });
      const tablePage = a.table ? paginate(extras.table.sort((x, y) => (y.after?.impressions ?? 0) + (y.before?.impressions ?? 0) - ((x.after?.impressions ?? 0) + (x.before?.impressions ?? 0))), a.cursor, a.pageSize) : null;
      return json({
        project: projectRef(p),
        range: { start, end },
        comparedWith: { start: cStart, end: cEnd },
        scope: a.scope ?? "all",
        source: "gsc",
        mixAdjusted: extras.mixAdjusted,
        googleAnomaly: extras.googleAnomaly,
        ...(tablePage ? { table: { note: "Every keyword in either period, most impressions first. change = before − after position (positive = moved up).", ...tablePage } } : {}),
        gains: moves.filter((m) => m.change > 0).sort((x, y) => y.change - x.change).slice(0, limit),
        losses: moves.filter((m) => m.change < 0).sort((x, y) => x.change - y.change).slice(0, limit),
        top3: crossed(3),
        top10: crossed(10),
        top20: crossed(20),
        annotations: await annotationsInRange(p.id, cStart, end),
      });
    }),
  );

  server.registerTool(
    "serp_snapshot",
    {
      title: "SERP snapshot",
      description: "The results page from a SERP check (DataForSEO) for a keyword: top organic results, the local pack, where the client sits, and which competitor URLs rank. Nearest check on or before date (default: latest).",
      inputSchema: { project: PROJECT, keyword: z.string(), date: DAY.optional(), location: z.string().optional(), device: DEVICE.optional(), top: z.number().int().min(1).max(100).optional().describe("Organic results to return (default 20).") },
    },
    guarded(async ({ project, keyword, date, location, device, top }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["serpCheck"]);
      const cut = date ? Date.parse(`${date}T23:59:59Z`) : Infinity;
      // The whole stored history (the store answers up to ten years back), so a dated snapshot finds the check of that day.
      const all = await storedChecks(p, keyword, "2016-01-01", tables.serpCheck);
      const checks = all.filter((c) => serpMatches(c, keyword, { device, location }) && c.checkedAt <= cut).sort((a, b) => b.checkedAt - a.checkedAt);
      const check = checks[0];
      if (!check) {
        return json({ project: projectRef(p), keyword, found: false, note: "No SERP check for this keyword (and location/device) yet. Run one in RankLens → SERP Explorer." });
      }
      const domain = projectDomain(p);
      // A newer check of this keyword that looked wrong was set aside (kept, never deleted): say so beside the one shown.
      const aside = await authedFetch(`/api/market/latest?client=${encodeURIComponent(p.id)}&items=1`)
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => (b?.checks ?? []).find((c) => c.keyword === String(check.keyword).trim().replace(/\s+/g, " ").toLowerCase() && c.setAside)?.setAside)
        .catch(() => null);
      const organic = (check.items || []).filter((it) => it.type === "organic").sort((a, b) => (a.rankGroup ?? 999) - (b.rankGroup ?? 999));
      const own = (it) => domain && normalizeDomain(it.domain || it.url) === domain;
      return json({
        project: projectRef(p),
        keyword: check.keyword,
        checkedAt: iso(check.checkedAt),
        location: placeOf(check),
        // Where it was really run from and how to see the same search yourself (L0): open checkUrl in a private window.
        checkedFrom: check.checkedFrom ?? { kind: "city-center", label: checkedFromLabel(null, check.locationName) },
        ...(check.checkUrl ? { checkUrl: check.checkUrl } : {}),
        ...(check.resultsCount != null ? { googleReportedResults: check.resultsCount } : {}),
        // Same shape as /api/v1/clients/:id/serp: a set-aside check is flagged, never shown as a good one.
        ...(check.suspect ? { suspect: true, suspectReason: String(check.suspect) } : {}),
        ...(aside ? { newerCheckSetAside: { checkedAt: iso(aside.checkedAt), why: aside.suspect } } : {}),
        device: check.device,
        source: "dataforseo",
        client: positionInSerp(check, domain),
        organic: organic.slice(0, top ?? 20).map((it) => ({ position: it.rankGroup, url: it.url, domain: it.domain, title: it.title, isClient: !!own(it) })),
        localPack: (check.items || []).filter((it) => it.type === "local_pack").map((it, i) => ({ position: i + 1, title: it.title, domain: it.domain ?? null, rating: it.ratingValue ?? null, votes: it.ratingVotes ?? null, isClient: !!own(it) })),
        // Free with every check: who runs Local Services Ads (the "Google guaranteed" box) for this keyword.
        localServicesAds: (() => {
          const f = lsaOf(check.items, domain, { phone: p.business?.telephone, name: p.business?.gmbName }, check.itemTypes);
          return f.shown ? { text: f.text, advertisers: f.advertisers } : null;
        })(),
        competitors: [...new Set(organic.slice(0, 10).filter((it) => !own(it)).map((it) => it.domain))],
        serpFeatures: check.itemTypes ?? [],
        otherChecks: checks.slice(1, 6).map((c) => ({ checkedAt: iso(c.checkedAt), position: positionInSerp(c, domain).position })),
      });
    }),
  );

  // --- roster writes -------------------------------------------------------------

  /**
   * What a device, cadence or depth choice would add to the schedule's monthly cost: the keyword as it would be saved (active), with its
   * old device, cadence and depth against the new ones, everything else equal. Only a keyword that is (or becomes) active spends; a
   * filed one costs nothing until the owner tracks it, so there is nothing to confirm. `raises` is true when the new choice costs more
   * (both devices over one, a shorter wait between checks, a deeper read).
   */
  async function deviceCost(project, keyword, patch, { willBeActive }) {
    if (patch.device === undefined && patch.cadence === undefined && patch.depth === undefined) return null;
    const p0 = await resolveProject(project);
    const { tables } = await readTables(["project", "trackedKeyword"]);
    const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
    const cur = (tables.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(keyword));
    if (!willBeActive(cur)) return null;
    const location = patch.location ?? cur?.location ?? clientKeywordLocation(p)?.location;
    const next = { ...(cur ?? {}), ...trackedPatch(patch), status: "active", ...(location ? { location } : {}) };
    const before = monthlyCost(p, [{ ...next, device: cur?.device, schedule: cur?.schedule, depth: cur?.depth }]);
    const after = monthlyCost(p, [next]);
    return { before: before.usd, after: after.usd, checksBefore: before.checks, checksAfter: after.checks, raises: after.usd > before.usd + 1e-9 };
  }
  const costNote = (c) => (c ? ` About $${c.after} over 30 days (now $${c.before}).` : "");

  server.registerTool(
    "add_tracked_keyword",
    {
      title: "Track a keyword",
      description: "Add a keyword to a client's SERP Tracker roster (idempotent: an active one is returned as is; a retired one is reactivated). For more than a few keywords use add_tracked_keywords: one dry run, one total cost. It also takes the keyword's own cadence, device and depth, filed or not. A device, cadence or depth choice that makes a tracked keyword cost more (device \"both\": a check on each, twice the cost) answers the cost before → after and is saved only with confirm: true; one device, or a keyword filed with track: false, saves at once. Without a location it is given the client's keyword location (Client → Location; the business address's city until one is saved), as the app does, so it is checked locally rather than skipped. track: false puts it on the roster WITHOUT tracking it (its tier, target page, priority, location, tags saved; status stays not tracked): use it when filing keywords on services or marking money keywords. Tracking is the owner's switch (Client → Services → Track), unless he asks you to track; a keyword he already tracks stays tracked.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string().min(1).max(300),
        ...TRACK_FIELDS,
        track: z.boolean().optional().describe("Default true. false: on the roster, not tracked (the owner switches tracking on)."),
        confirm: z.boolean().optional().describe('Must be true to save a device choice that makes a tracked keyword cost more (device "both"). Without it you get the cost before → after.'),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keyword, dryRun, track = true, confirm, ...rest }) => {
      const p = await resolveProject(project);
      // A device that makes a tracked keyword cost more is a switch that spends on a schedule: its cost first, saved only with confirm: true.
      // (An already tracked keyword with track: true comes back as it is: nothing is changed, so nothing is gated.)
      const cost = await deviceCost(project, keyword, rest, { willBeActive: (cur) => (track || cur?.status === "active") && !(cur?.status === "active" && track) });
      if (cost?.raises && !confirm && !dryRun) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `"${rosterKey(keyword)}": that setting checks it more (more devices, more often or deeper), so it costs more.${costNote(cost)} Pass confirm: true to save it.`, costOver30Days: { before: cost.before, after: cost.after } });
      }
      const out = await writeTables(
        ["trackedKeyword", "project"],
        (t) => {
          const key = rosterKey(keyword);
          const prior = (t.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === key);
          const { now } = clock();
          if (prior && prior.status === "active" && track) return { ops: [{ op: "insert", table: "trackedKeyword", row: prior }] };
          // Not tracking: the keyword's facts are saved; an untracked one stays untracked, one the owner tracks stays tracked.
          // No location given and none on the old row: the client's keyword location (the app's trackKeyword does the same).
          const row = addedRow({ prior, projectId: p.id, key, patch: trackedPatch(rest), track, now, fallbackLocation: clientKeywordLocation((t.project || []).find((x) => x.id === p.id) ?? p)?.location, by: CLAUDE });
          return { ops: [{ op: "put", table: "trackedKeyword", row }] };
        },
        { dryRun },
      );
      const ch = out.changes[0];
      const tracking = ch.after?.status === "active";
      const trackingBefore = ch.before ? ch.before.status === "active" : null;
      return json({
        project: projectRef(p),
        ...writeReport(ch.status === "exists" ? "Already tracked." : dryRun ? (tracking ? "Would start tracking it." : "Would put it on the roster, not tracked (the owner switches tracking on).") : tracking ? "Tracking." : "On the roster, not tracked: the owner switches tracking on (Client → Services → Track).", out),
        keyword: showTracked(ch.after, false),
        // Said plainly (2026-10-19, asked by the LinkMap PM): what was asked, and whether the schedule checks it after this call (or would,
        // on a dry run). A filed keyword's status reads "retired", which only means "on the roster, not tracked".
        track,
        tracking,
        trackingBefore,
        ...(cost ? { costOver30Days: { before: cost.before, after: cost.after } } : {}),
        ...(tracking ? {} : { trackingNote: "Filed, not tracked: status \"retired\" here means on the roster without tracking. The owner switches tracking on." }),
      });
    }),
  );

  async function patchTracked(project, keyword, patch, dryRun, summary, status) {
    const p = await resolveProject(project);
    const out = await writeTables(
      ["trackedKeyword"],
      (t) => {
        const cur = (t.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(keyword));
        if (!cur) throw new Error(`"${keyword}" is not tracked for ${p.name}. Use add_tracked_keyword.`);
        const now = clock().now;
        return { ops: [{ op: "put", table: "trackedKeyword", row: withStatus({ ...cur, ...patch, updatedAt: now, updatedBy: CLAUDE }, status, now) }] };
      },
      { dryRun },
    );
    return { p, out, row: out.changes[0].after, summary };
  }

  server.registerTool(
    "update_tracked_keyword",
    {
      title: "Update a tracked keyword",
      description: "Change a keyword's target page, location, device (desktop, mobile or both: both is a check on each, so the keyword costs twice), cadence (its own, over the client's), depth, priority, tags or tier: on a FILED keyword too (the settings wait there, nothing is checked or spent until tracking is switched on). status retired stops tracking it (history is kept; it then reads \"retired\"). A device, cadence or depth that makes a tracked keyword cost more answers the cost before → after and is saved only with confirm: true; any change that does not raise the cost saves at once. For many keywords use update_tracked_keywords (one dry run, one total cost).",
      inputSchema: { project: PROJECT, keyword: z.string(), status: z.enum(["active", "retired"]).optional(), ...TRACK_FIELDS, confirm: z.boolean().optional().describe("Must be true to save a device choice that costs more."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, keyword, status, dryRun, confirm, ...rest }) => {
      const cost = await deviceCost(project, keyword, rest, { willBeActive: (cur) => (status ? status === "active" : cur?.status === "active") });
      if (cost?.raises && !confirm && !dryRun) {
        const p = await resolveProject(project);
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `"${rosterKey(keyword)}": that setting checks it more (more devices, more often or deeper), so it costs more.${costNote(cost)} Pass confirm: true to save it.`, costOver30Days: { before: cost.before, after: cost.after } });
      }
      const { p, out, row } = await patchTracked(project, keyword, trackedPatch(rest), dryRun, undefined, status);
      return json({ project: projectRef(p), ...writeReport(`${dryRun ? "Would set the keyword to" : "Keyword is now"} ${keywordState(row)}.`, out), keyword: showTracked(row, false), ...(cost ? { costOver30Days: { before: cost.before, after: cost.after } } : {}) });
    }),
  );

  server.registerTool(
    "set_keyword_depth",
    {
      title: "How many Google results one keyword's tracked checks read",
      description:
        "Set how deep ONE tracked keyword's scheduled SERP checks read (10–100 in tens), over the client's depth (set_rank_schedule), or null to follow the client again. For a keyword the client is not found for at the client's depth: check it once deeper first (run_serp_check with depth 30/50/100 and recheck: true), and if it shows up at #34, track it at 40 or 50; the other keywords stay as they are. DataForSEO bills per 10 results, so a deeper keyword costs more every check: anything that raises the monthly cost needs confirm: true (without it, only the cost before → after). Less, or null, saves at once. Agree it with the user first.",
      inputSchema: {
        project: PROJECT,
        keyword: z.string(),
        depth: z.number().int().min(10).max(100).nullable().describe("10–100 (rounded up to tens), or null for the client's depth."),
        confirm: z.boolean().optional().describe("Must be true to save a change that costs more."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, keyword, depth, confirm, dryRun }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const kw = (tables.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(keyword));
      if (!kw) throw new Error(`"${keyword}" is not tracked for ${p.name}. Use add_tracked_keyword.`);
      const next = depth == null ? undefined : normalizeSerpDepth(depth);
      const clientDepth = normalizeSerpDepth(p.rankSchedule?.depth ?? 20);
      const before = monthlyCost(p, [kw]).usd;
      const after = monthlyCost(p, [{ ...kw, depth: next }]).usd;
      const eff = effectiveSchedule(p, { ...kw, depth: next });
      const what = `"${kw.query}" ${next ? `reads the top ${next}` : `follows the client (top ${clientDepth})`}${eff ? `, checked every ${eff.everyDays} day(s): about $${after} over 30 days (now $${before})` : " (it is not checked on a schedule now: the depth applies once it is)"}.`;
      if (dryRun || (after > before + 1e-9 && !confirm)) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `${what}${after > before + 1e-9 ? " This spends more: pass confirm: true to save it." : ""}`, costOver30Days: { before, after } });
      }
      const { out, row } = await patchTracked(project, keyword, { depth: next }, false);
      return json({ project: projectRef(p), ...writeReport(what, out), keyword: showTracked(row, false), costOver30Days: { before, after } });
    }),
  );

  server.registerTool(
    "set_target_page",
    {
      title: "Set a keyword's target page",
      description:
        "Set the page a tracked keyword should rank with, then check which URL actually ranks for it in Search Console (last 28 days) and flag cannibalization when it is a different page.",
      inputSchema: { project: PROJECT, keyword: z.string(), targetPage: z.string().min(1).max(2000), dryRun: DRY_RUN },
    },
    guarded(async ({ project, keyword, targetPage, dryRun }) => {
      const { p, out, row } = await patchTracked(project, keyword, { pageUrl: targetPage }, dryRun);
      const client = await gscClientForProject(p.id);
      let ranking = null;
      if (client) {
        const end = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        const { rows } = await gsc.queryPages(client, daysAgo(end, 27), end, { query: rosterKey(keyword) });
        const pages = rows.sort((a, b) => b.impressions - a.impressions).slice(0, 5).map((r) => ({ page: r.page, impressions: r.impressions, clicks: r.clicks, position: +r.position.toFixed(1) }));
        const top = pages[0]?.page ?? null;
        ranking = {
          last28Days: pages,
          rankingUrl: top,
          cannibalization: !!(top && pageKey(top) !== pageKey(targetPage)),
          targetRanks: pages.some((x) => pageKey(x.page) === pageKey(targetPage)),
        };
      }
      return json({ project: projectRef(p), ...writeReport(dryRun ? "Would set the target page." : "Target page set.", out), keyword: showTracked(row, false), ranking: ranking ?? "No Search Console history in the store for this client." });
    }),
  );

  server.registerTool(
    "run_serp_check",
    {
      title: "Run a SERP check",
      description:
        'Check real Google results (DataForSEO) for a client\'s keywords — by default its tracked keywords, each at its saved location and device. Without confirm: true it only returns the plan and the estimated cost (it spends DataForSEO money). Keywords checked at the same location and device in the last 12 hours are skipped unless recheck. Results are saved as SERP checks, visible in SERP Explorer and serp_snapshot.',
      inputSchema: {
        project: PROJECT,
        keywords: z.union([z.literal("tracked"), z.array(z.string().min(1)).min(1).max(100)]).optional().describe('"tracked" (default) or a list of keywords.'),
        location: z.string().optional().describe('Override every keyword\'s location: "Naples, FL", "Florida", or DataForSEO\'s "Naples,Florida,United States".'),
        device: DEVICE_OR_BOTH.optional().describe('Override every keyword\'s device: "desktop", "mobile", or "both" (each keyword checked on a computer AND a phone: twice the checks and the cost). Default: the keyword\'s saved device, else the client\'s (set_rank_schedule), else desktop; a keyword saved as both is checked on both.'),
        depth: z.number().int().min(10).max(100).optional().describe("How many Google results to read, 10–100 in steps of 10. Default 100. DataForSEO bills per 10 results: 100 costs $0.006 a keyword, 10 costs $0.0006."),
        recheck: z.boolean().optional().describe("Also re-buy keywords checked in the last 12 hours."),
        dryRun: DRY_RUN.describe("true: return the plan and estimated cost only. Same as leaving confirm off."),
        confirm: z.boolean().optional().describe("Must be true to actually run: real checks cost money."),
      },
    },
    guarded(async ({ project, keywords, location, device, depth: depthIn, recheck, dryRun, confirm }) => {
      const depth = normalizeSerpDepth(depthIn ?? DEFAULT_SERP_DEPTH);
      const p = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword", "serpCheck"]);
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      // The devices a keyword is checked on: the caller's override, else its own device, else the CLIENT's (it was skipped here, so a phone
      // client's keywords were checked as computer ones), else a computer. "both" is a check on each.
      const client = (tables.project || []).find((x) => x.id === p.id) ?? p;
      const devicesFor = (t) => (device ? devicesOf(device) : keywordDevices(client, t));
      const wanted =
        !keywords || keywords === "tracked"
          ? roster.map((k) => ({ keyword: k.query, location: k.location, devices: devicesFor(k) }))
          : keywords.map((kw) => {
              const t = roster.find((k) => rosterKey(k.query) === rosterKey(kw));
              return { keyword: kw.trim(), location: t?.location, devices: devicesFor(t) };
            });
      if (!wanted.length) throw new Error(`${p.name} has no active tracked keywords. Add some with add_tracked_keyword, or pass keywords.`);
      const override = location ? toSerpLocation(location) : null;
      if (location && !override) throw new Error(`Cannot read the location "${location}". Use "City, ST", a state name, or "City,State,United States".`);

      // A keyword with a confirmed shop pin, or a point of its own, is checked from that exact spot, not the city's middle.
      // A location the caller names overrides this: they asked for that place.
      const pointFor = (kw) => (override ? null : resolveCheckPoint(tables.project?.find?.((x) => x.id === p.id) ?? p, roster.find((k) => rosterKey(k.query) === rosterKey(kw))));
      const since = Date.now() - SERP_FRESH_MS;
      const groups = new Map();
      const skipped = [];
      for (const w of wanted) {
        const loc = override ?? toSerpLocation(w.location);
        if (!loc) {
          skipped.push({ keyword: w.keyword, reason: w.location ? `cannot read the saved location "${w.location}"` : "no location saved — pass location" });
          continue;
        }
        for (const dev of w.devices) {
          const fresh = !recheck && (tables.serpCheck || []).some(
            // A shallower check does not answer a deeper question.
            (c) => c.projectId === p.id && !c.error && c.checkedAt >= since && c.device === dev && (c.depth ?? LEGACY_SERP_DEPTH) >= depth && rosterKey(c.keyword) === rosterKey(w.keyword) && (loc.locationCode != null ? c.locationCode === loc.locationCode : (c.locationName || "").toLowerCase() === loc.locationName.toLowerCase()),
          );
          if (fresh) {
            skipped.push({ keyword: w.keyword, device: dev, reason: `checked here on a ${dev === "mobile" ? "phone" : "computer"} to the top ${depth} or deeper in the last 12 hours (pass recheck to buy again)` });
            continue;
          }
          const key = `${loc.locationName}|${dev}`;
          if (!groups.has(key)) groups.set(key, { ...loc, device: dev, keywords: [] });
          groups.get(key).keywords.push(w.keyword);
        }
      }
      const count = [...groups.values()].reduce((n, g) => n + g.keywords.length, 0);
      const plan = {
        checks: count,
        depth,
        costPerKeywordUsd: serpCheckCost(depth),
        estimatedCostUsd: +(count * serpCheckCost(depth)).toFixed(4),
        groups: [...groups.values()].map((g) => ({ location: g.locationName, scope: g.scope, device: g.device, keywords: g.keywords, checkedFrom: Object.fromEntries(g.keywords.map((kw) => [kw, checkedFromLabel(pointFor(kw), g.locationName)])) })),
        skipped,
      };
      if (dryRun || !confirm || count === 0) {
        return json({
          project: projectRef(p),
          summary: count === 0 ? "Nothing to check." : `Would run ${count} SERP check(s) reading the top ${depth}, about $${plan.estimatedCostUsd} on DataForSEO's standard queue. Nothing was run — pass confirm: true to run it.`,
          dryRun: true,
          wrote: false,
          plan,
        });
      }

      const domain = projectDomain(p);
      const saved = [];
      const errors = [];
      for (const g of groups.values()) {
        const origins = {};
        const items = g.keywords.map((keyword, i) => {
          const pt = pointFor(keyword);
          origins[String(i)] = pt ? { kind: pt.kind, label: pt.label, lat: pt.lat, lng: pt.lng } : { kind: "city-center", label: checkedFromLabel(null, g.locationName) };
          return { id: String(i), keyword, ...(pt ? { locationCoordinate: organicCoordinate(pt) } : g.locationCode != null ? { locationCode: g.locationCode } : { locationName: g.locationName }), device: g.device, depth };
        });
        let job;
        try {
          job = await runSerpJob(items, { client: p.id, action: "Claude: run_serp_check", label: `Claude check: ${g.keywords.length} keyword${g.keywords.length === 1 ? "" : "s"}, ${g.locationName.split(",")[0]}` });
        } catch (e) {
          errors.push(`${g.locationName} (${g.device}): ${e?.message || e}`);
          continue;
        }
        const rows = (job.results || []).map((r) => ({
          id: `${job.jobId}|${r.id}`,
          projectId: p.id,
          keyword: r.keyword,
          locationScope: g.scope,
          locationCode: g.locationCode,
          locationName: g.locationName,
          device: g.device,
          checkedAt: r.checkedAt || Date.now(),
          // Page one in full, deeper pages as rank + domain: the vault syncs whole.
          items: compactSerpItems(r.items ?? [], domain),
          itemTypes: r.itemTypes ?? [],
          depth,
          ...(r.proof?.checkUrl ? { checkUrl: r.proof.checkUrl } : {}),
          ...(r.proof?.sent ? { askedLocation: r.proof.sent } : {}),
          ...(r.proof?.used ? { usedLocation: r.proof.used } : {}),
          ...(r.proof?.seDomain ? { seDomain: r.proof.seDomain } : {}),
          ...(r.proof?.resultsCount != null ? { resultsCount: r.proof.resultsCount } : {}),
          checkedFrom: origins[r.id],
          ...(r.taskId ? { taskId: r.taskId } : {}),
          ...(r.error ? { error: r.error } : {}),
          createdBy: CLAUDE,
        }));
        if (rows.length) {
          await writeTables(["serpCheck"], () => ({ ops: rows.map((row) => ({ op: "insert", table: "serpCheck", row })) }));
          for (const row of rows) saved.push({ keyword: row.keyword, location: row.locationName, device: row.device, ...(row.error ? { error: row.error } : positionInSerp(row, domain)) });
        }
        if (job.status === "error") errors.push(`${g.locationName}: ${job.error || "the job failed"}`);
      }
      return json({
        project: projectRef(p),
        summary: `Ran ${saved.length} SERP check(s)${errors.length ? `; ${errors.length} problem(s)` : ""}. Saved to SERP Explorer.`,
        dryRun: false,
        wrote: saved.length > 0,
        results: saved,
        ...(errors.length ? { errors } : {}),
        skipped,
      });
    }),
  );

  server.registerTool(
    "cannibalisation_report",
    {
      title: "Keyword cannibalisation",
      description:
        'Keywords where two or more of a client\'s pages compete for the same search, from Search Console\'s keyword × page rows in the lifetime store (a standard export has no keyword ↔ page link). A page competes when it takes at least 10% of the keyword\'s impressions (and 5+) at an average position in the top 30; spellings of one URL are one page; branded keywords and the Business Profile\'s website link (?utm_source=GBP etc., the map-pack listing, not an organic page) are left out by default. Per keyword: the competing pages with their share and position, the severity and why, the page meant to win (a tracked keyword\'s or Game Plan target) and whether it leads. Also the page PAIRS that compete on the most keywords (merge or differentiate candidates). Pass keyword for one keyword in detail, including how often the daily top page changed. Same rules as RankLens → Cannibalisation. To record findings, use create_issue with dedupeKey "cannibal:<keyword in lower case>" (what the app\'s "Record as an issue" uses).',
      inputSchema: {
        project: PROJECT,
        start: DAY.optional(),
        end: DAY.optional().describe("Default: the last 90 days to yesterday."),
        severity: z.enum(["high", "medium", "low"]).optional(),
        keyword: z.string().optional().describe("One keyword, in detail."),
        includeBranded: z.boolean().optional(),
        includeBusinessProfile: z.boolean().optional().describe("Count the Business Profile link as a competing page. Default false."),
        limit: z.number().int().min(1).max(500).optional().describe("Keywords and pairs to return (default 50)."),
      },
    },
    guarded(async (a) => {
      const p = await resolveProject(a.project);
      const client = await gscClientForProject(p.id);
      if (!client) throw new Error(`${p.name} has no Search Console history in the lifetime store, so there is no keyword × page data to read.`);
      const { start, end } = defaultRange(a.start, a.end);
      const C = await import("../../src/lib/rank/cannibalisation.ts");
      const { makeEnricher, excluderFor } = await import("../gscSource.mjs");
      const [{ rows }, enrich, extra] = await Promise.all([
        gsc.queryPages(client, start, end),
        makeEnricher(client),
        readTables(["trackedKeyword", "gamePlanItem"]),
      ]);
      const targets = new Map();
      for (const g of extra.tables.gamePlanItem || [])
        if (g.projectId === p.id && g.kind === "keyword" && g.targetPage && !g.archivedAt) targets.set(g.value.trim().toLowerCase(), g.targetPage);
      for (const t of extra.tables.trackedKeyword || [])
        if (t.projectId === p.id && t.pageUrl && t.status === "active") targets.set(t.query.trim().toLowerCase(), t.pageUrl);
      const report = C.findCannibalisation(rows, {
        isBranded: (q) => !!enrich({ query: q }).branded,
        includeBranded: !!a.includeBranded,
        includeBusinessProfile: !!a.includeBusinessProfile,
        isExcludedPage: excluderFor(client) ?? undefined,
        targetFor: (q) => targets.get(q.trim().toLowerCase()),
      });
      const limit = a.limit ?? 50;
      const r1 = (n) => +n.toFixed(1);
      const show = (k) => ({
        keyword: k.query,
        severity: k.severity,
        reason: k.reason,
        impressions: k.impressions,
        clicks: k.clicks,
        impressionsSplitOff: k.splitImpressions,
        pages: k.pages.map((pg) => ({ page: pg.page, sharePct: r1(pg.share * 100), position: r1(pg.position), impressions: pg.impressions, clicks: pg.clicks, ...(pg.isTarget ? { target: true } : {}) })),
        ...(k.target ? { targetPage: k.target, targetLeads: k.targetLeads } : {}),
        ...(k.mapPackShare ? { alsoInMapPackPct: r1(k.mapPackShare * 100) } : {}),
        issueDedupeKey: C.cannibalIssueKey(k.query),
      });
      if (a.keyword) {
        const k = report.keywords.find((x) => x.query.toLowerCase() === a.keyword.trim().toLowerCase());
        if (!k) return json({ project: projectRef(p), range: { start, end }, keyword: a.keyword, cannibalised: false, note: "Not cannibalised in this range: fewer than two of the client's pages take a real share of its impressions (or it is branded, or has under 20 impressions)." });
        const days = (await gsc.queryUrls(client, start, end, k.query)).days ?? [];
        const series = days.map((d) => ({ date: d.date, position: 0, clicks: 0, impressions: 0 }));
        const s = summarizeTracked(series, days, k.target);
        return json({ project: projectRef(p), range: { start, end }, cannibalised: true, ...show(k), dailyTopPageChanges: s.urlSwaps.length, daysWithData: s.daysWithPages, swaps: s.urlSwaps.slice(-10) });
      }
      const list = a.severity ? report.keywords.filter((k) => k.severity === a.severity) : report.keywords;
      return json({
        project: projectRef(p),
        range: { start, end },
        totals: report.totals,
        keywords: list.slice(0, limit).map(show),
        keywordsMatched: list.length,
        pairs: report.pairs.slice(0, limit).map((pr) => ({ pageA: pr.a, pageB: pr.b, sharedKeywords: pr.keywords, impressions: pr.impressions, clicks: pr.clicks, topKeywords: pr.topKeywords })),
        pairsTotal: report.pairs.length,
      });
    }),
  );
}
