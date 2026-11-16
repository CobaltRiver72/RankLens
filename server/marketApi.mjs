// ---------------------------------------------------------------------------
// /api/market/* — the market store and the rank schedule, signed-in only
// (docs/COMPETITOR-PLAN.md, Phase 1). Read by the SERP Tracker and the MCP.
//
// GET  /api/market/status                         the schedule's last runs, the store's size
// GET  /api/market/health?client=[&fresh=1]       what quietly stopped measuring for one client (stale, failing, silent scheduler, grid gave up, a pass failing); GET /api/market/health/fleet for all (server/trackingHealthApi.mjs). Reads only.
// GET  /api/market/latest?client=[&kind=maps]     latest check per keyword (+ the one before), with results; kind=maps: the map pack's businesses
// GET  /api/market/history?client=&keyword=[&days=&location=&device=&kind=maps]   every check of one keyword
// GET  /api/market/positions?client=&keyword=&domains=a,b[&days=&location=&device=]   each domain's position per check
// GET  /api/market/checks?client=[&kind=maps&keyword=&days=&items=]   every good check in the last N days (default 30), with results
// GET  /api/market/changes?client=[&keyword=&from=&to=]      the SERP change log: days of dated changes (a day many keywords moved is a
//      probable Google update) with each person's note, reviewed state and action taken
// POST /api/market/changes/note?client=&id=   body { note?, reviewed?, action?, annotationId? }: write a note on a change or a day
// GET  /api/market/preview[?client=&force=1]      what is due now (force: every scheduled keyword) and what it would cost (spends nothing)
// POST /api/market/run?client=[&force=1]          run what is due for a client now (force: all its scheduled keywords). Spends.
// GET  /api/market/checks/one?[client=]&id=                       one stored check by id (any state), without its results
// POST /api/market/checks/aside?client=&id=&aside=1|0[&reason=]   set one Google check (organic or map) aside, or bring it back. Kept, never deleted; asideAt/asideReason/asideBy; logged. Every read drops set-aside checks unless includeSetAside=1.
// GET  /api/market/checks/broken?[client=]&from=&to=[&kind=]       DRY RUN: the checks the broken-check rule would set aside (Google reported 0 results, most results other states' shops), each with why; and the ones held back
// POST /api/market/checks/aside-broken?[client=]&from=&to=[&confirm=1]  body { ids?, reason? }: with ids = an EXACT list read from the store (shop found = skipped with its rank; setAside + alreadyAside + skippedShopFound + notInStore + failed = ids given; a dry run without confirm=1 says what each id would do). Without ids: the FIX 23 out-of-area rule (dry run unless confirm=1). Running it twice sets nothing twice.
// POST /api/market/checks/reread-goto?[client=]&from=&to=[&confirm=1]   FREE re-read of stored results wrapped as google.com/goto?url=...: the site each points to, and the client's rank before and after. Without confirm=1 only the list.
// POST /api/market/recover-checks[?confirm=1]      FREE: Google checks bought but lost (errored, task id kept, last 29 days): read again by task id and stored as good checks. Without confirm=1 only the count.
//
// Where checks are run from (docs/LOCAL-AND-AI-PLAN.md, L0):
// GET  /api/market/listings?client=&domain=&name=[&name=]   the client's own Google listing in the stored map checks, with its pin
// POST /api/market/find-listing?client=&query=&location=&domain=&name=[&confirm=1]
//      look for the client's listing with one Google Maps check (live queue, $0.002). Without confirm=1 only the cost. SPENDS.
// Google Business Profile (phase L1; the paid reads only for clients whose "GBP tracking" switch is on):
// GET  /api/market/gbp/compare?client=       the Business profiles table, "what to fix", the switch's state and cost
// GET  /api/market/gbp/gap?client=&keyword=  the profile gap of one keyword against the map competitors chosen for it (Part G)
// GET  /api/market/gbp/plan?client=[&reviews=0&posts=0&backfill=1&list=chosen&cap=N]   who would be read and the monthly cost of that choice. Spends nothing.
// GET  /api/market/gbp/reviews?client=&cid=[&unansweredOnly=1&limit=]   a business's stored reviews and their numbers
// GET  /api/market/gbp/history?client=&cid=  a business's profile snapshots, oldest first
// POST /api/market/gbp/run?client=[&confirm=1]   read what is due NOW (the switch must be on). Without confirm=1 only the cost. SPENDS.
// The local map grid (phase L2; each scan SPENDS, a person starts it):
// GET  /api/market/grid/plan?client=&keywords=a|b[&size=&spacing=&zoom=]   what a scan would be and cost. Spends nothing.
// POST /api/market/grid/scan?client=&keywords=a|b[&size=&spacing=&zoom=][&confirm=1]   start scans (they run in the background). Without confirm=1 only the cost.
// GET  /api/market/grid/scans?client=[&keyword=][&includeSetAside=1][&limit=]   the scans, newest first, each with the client's four numbers and the change since the scan before; scans SET ASIDE are left out unless asked for (and `setAsideCount` says how many)
// GET  /api/market/grid/overview?client=      one row per keyword: its newest scan, the four numbers and the change, a thumbnail of the grid, who owns it
// GET  /api/market/grid/businesses?client=&id=   where the businesses of a scan are (lat/lng) with their share of the top 3 and average rank, for "Show businesses"
// POST /api/market/grid/delete?client=&id=&confirm=DELETE   DELETE a map grid scan (the owner's own exception, grid scans only, the app only: refused from the MCP). Logged.
// GET  /api/market/grid/running?client=       every scan running for the client, each with its points answered of the grid's points (ONE light read: the Map grid table's per-row "Scanning 23/81" bars)
// POST /api/market/grid/seen?client=&keywords=a|b (or &all=1)   the owner opened these keywords on the Map grid screen: their "New" light goes out (a scan that finished after this moment is New again). The app only: refused from the MCP.
// POST /api/market/grid/rescore?client=[&id=|keyword=&cid=&placeId=&confirm=1|&undo=1]  body { scanIds?, cid?, placeId? }   FREE: re-score stored scans with the right "you" (listing id first, then website); a dry run lists before and after; undo puts the ranks back.
// POST /api/market/grid/aside?client=&id=&aside=1|0[&reason=]   set a scan aside (kept, hidden everywhere, with a reason) or bring it back. Never deletes. Logged in the Change Log.
// GET  /api/market/grid/scan?client=&id=            one scan: every point's rank, the businesses ranked, who owns the map
// Every shop in the area (phase L3; the monthly pull SPENDS, only for clients whose "All shops nearby" switch is on):
// GET  /api/market/area/shops?client=[&newOnly=1]   the shops of the newest pull: distance, map pack keywords, new, watched
// GET  /api/market/area/plan?client=   who would be searched for, and the most a pull costs
// POST /api/market/area/pull?client=[&confirm=1]    pull now (the switch must be on). Without confirm=1 only the cost. SPENDS.
// Report screenshots (phase R; a picture SPENDS $0.004, copied to the file store; the switch is off until turned on):
// GET  /api/market/shots?client=[&check=]   the client's pictures; with check: that check's picture, or whether (and for how much) one can be taken
// GET  /api/market/shots/plan?client=       the next monthly set: which keywords, the cost
// POST /api/market/shots/take?client=&check=[&confirm=1]   a picture of one stored check. Without confirm=1 only the cost. SPENDS.
// POST /api/market/shots/set?client=[&confirm=1]           take the monthly set now (the switch must be on). Without confirm=1 only the count and cost. SPENDS.
// /api/market/latest|history|checks also take ?kind=finder (the Local Finder lists).
// Search volume per city (phase D; a refresh SPENDS, only for clients whose "Keyword volumes" switch is on):
// GET  /api/market/volumes?client=   each tracked keyword's searches a month, CPC, the area the number is for, and what #1 is worth (an estimate)
// POST /api/market/volumes/pull?client=[&confirm=1]   post a month's tasks now (the switch must be on). Without confirm=1 only the cost. SPENDS.
// Market (docs/MARKET-PLAN.md): one page for winning local search; nothing here spends:
// GET  /api/market/overview?client=   the five places × the client's markets, coverage, who owns what, why losing, next moves, the timelines
// GET  /api/market/fleet              one row per client: markets won / lost, per service, with this week's changes
// GET  /api/market/competitor-map?client=   competitors by service: every competitor's footprint over service × place, its threat and chips
// GET  /api/market/recommend?client=[&service=]   recommended competitors per service (and all services): the businesses that keep showing up across a
//      service's keywords in every place, scored and cut at a natural break, with the reasons. Reads only; nothing is chosen, nothing is paid for.
// GET  /api/market/geocode?q=                               a place name → a point (OpenStreetMap), for "check from another city"
//
// Competitors' backlinks (Phase 2), never mixed with the client's own:
// POST /api/market/backlinks/import?client=&competitor=&tool=&report=[&fileName=&asOf=]   start an import → { importId }
// POST /api/market/backlinks/rows?import=          body { rows: [...] } (chunks of up to ~5,000)
// POST /api/market/backlinks/commit?import=        make it count (the newest per competitor + tool + report is current)
// GET  /api/market/backlinks/summary?client=        per competitor: referring domains, links, dofollow share, imports
// GET  /api/market/backlinks/domains?client=[&competitor=&limit=]   referring domains, which competitors each links to
// GET  /api/market/backlinks/links?client=&competitor=[&limit=]     one competitor's links (anchors), one row per import (a link two tools found is listed twice)
// GET  /api/market/backlinks/links?client=[&competitor=<domain>|all][&merge=1&view=links|sites&includeSpam=1&spamOnly=1&tool=&followed=1|0&minDr=&maxDr=
//      &target=&newDays=&lost=1|0&notToClient=1&sort=dr|firstSeen|lastSeen|anchor|links&dir=asc|desc&limit=&cursor=]
//      the merged answer (any of these parameters, or no competitor): each link once across tools with its tools, spam reason and whether the
//      client has a link from that site; view=sites groups by linking site; one competitor, or every competitor of the client combined.
//      Spam is hidden unless includeSpam=1 (hiddenSpam says how many). total, nextCursor, hiddenSpam, competitors.
// GET  /api/market/backlinks/imports?client=[&competitor=]   every complete competitor import (tool, report, rows, date, file or API), newest first; read-only
// GET  /api/market/backlinks/internal?client=[&keyword=]   the newest internal-link post LinkMap sent (that has the keyword, when given), or null
// GET  /api/market/backlinks/sources               which APIs this server has keys for
// POST /api/market/backlinks/pull?client=&competitor=&source=[&perDomain=1&limit=][&confirm=1]
//      pull from DataForSEO / Ahrefs / Semrush / Mangools (Phase 3). Without confirm=1 only the estimate. SPENDS.
//      Mangools is slow by design (500 links a request, 11 seconds between requests), so with confirm=1 it answers 202
//      { started, jobId } at once and runs in the background; the other sources answer when they are done.
// GET  /api/market/backlinks/pull-status?job=  (or ?client=&competitor= for that competitor's newest) a background pull:
//      { job: { state: running | done | stopped | failed, pages, expectedPages, rows, total, ... }, result }
// GET  /api/market/difficulty?client=            keyword difficulty (0-100) stored per keyword: the number, its source and the day it was read
// POST /api/market/difficulty/pull?client=&source=dataforseo|ahrefs[&force=1][&confirm=1]   body { keywords }. Without confirm=1 only the plan and the price;
//      with it, reads what is due (none stored, older than 30 days, or another source) through the daily spend ceiling. SPENDS. Never scheduled.
// POST /api/market/backlinks/fetch?target=&source=[&perDomain=1&limit=][&confirm=1]
//      the CLIENT's own links from an API, returned to the app, which imports them like an export
//      (Backlinks tables + reconcile). Nothing is stored here. Without confirm=1 only the estimate. SPENDS.
// ---------------------------------------------------------------------------

import { NEW_PARAMS, linkView, parseLinkQuery } from "./competitorLinks.mjs";
import { createCompetitorSpam } from "./competitorSpam.mjs";
import { competitorsOf } from "../src/lib/market/pullSchedule.ts";
import { estimatePull, estimatePullWithQuota, fetchBacklinks, lastApiPull, pullCompetitorBacklinks, pullSources } from "./backlinkPull.mjs";
import { createDifficultyStore, planDifficulty, pullDifficulty, rowOut as difficultyOut } from "./keywordDifficulty.mjs";
import { REUSE_DAYS as DIFFICULTY_REUSE_DAYS } from "../src/lib/difficulty/difficulty.ts";
import { groupByDay } from "../src/lib/serp/changes.ts";
import { mapsCheckCost } from "../src/lib/serp/depth.ts";
import { createGeocoder } from "./geocode.mjs";
import { gbpCompare, gbpGap, keywordsOf } from "./gbpTracker.mjs";
import { settingsOf, reportDevices } from "../src/lib/report/settings.ts";
import { eligibleLatest } from "./eligibleLatest.mjs";
import { applyCheckIds, findBrokenChecks, rereadGoto, setBrokenAside } from "./serpAside.mjs";
import { rescoreScans } from "./gridRescore.mjs";
import { clientCid } from "../src/lib/client/listingId.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { reportRankResults } from "./reportRankResults.mjs";
import {firstRankLook} from './reportFirstLook.mjs';
import { reportData, reportOptions, reportGridOptions } from "./reportData.mjs";
import { marketSnapshot, specFromQuery } from "./snapshotData.mjs";
import { reviewStats } from "../src/lib/gbp/tracking.ts";
import { gaveUpOf, scanSummary } from "./gridScanner.mjs";
import { fromMcp, priceOfEstimate } from "./paidConfirm.mjs";
import { openPlaceLookup } from "./outOfArea.mjs";
import { areaView } from "./areaShops.mjs";
import { areaLabel, worthPerMonth } from "../src/lib/volumes/volumes.ts";
import { monthlyShotsCost, normalizeReportShots, pickForSet, shotsCost } from "../src/lib/shots/shots.ts";
import { allMetrics, clientMetrics, deltaOf, sameGrid } from "../src/lib/grid/metrics.ts";
import { ownKeyOf } from "../src/lib/grid/compare.ts";
import { createRecommend } from "./marketRecommend.mjs";
import { pickService } from "../src/lib/market/recommend.ts";
import { gridConfigOut, hasOwnGrid, keywordGridOf } from "../src/lib/grid/schedule.ts";
import { isNewScan } from "../src/lib/grid/seen.ts";
import { noResultsClaudeText, noResultsHold, noResultsPageText } from "../src/lib/grid/noResults.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { confirmedHome } from "../src/lib/serp/point.ts";
import { importSummary, placeImportedPoints, validateGridImport } from "../src/lib/grid/import.ts";
import { createTrackingHealthApi } from "./trackingHealthApi.mjs";

const DAY = 86_400_000;
const MAX_BODY = 12 * 1024 * 1024;
/** A competitor's links are pulled from one API at most once in this long (files are not limited). */
const PULL_EVERY_MS = 24 * 3_600_000;
/** "3 h", "45 min": a wait or an age in words. */
const agoWords = (ms) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.max(1, Math.round(ms / 60_000))} min`);

async function readBody(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw Object.assign(new Error("body too large (send rows in smaller chunks)"), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("body is not JSON"), { status: 400 });
  }
}

export function createMarketApi({ store, scheduler, sendJson, spend = null, paid = null, now = Date.now, mapsLive = null, geocoder = createGeocoder(), gbp = null, grid = null, area = null, volumes = null, shots = null, readTables = null, readProject = null, overview = null, pullDeps = {}, competitorSpam = null, serpJobs = null, adaptDepths = null, reportPrefs = () => null }) {
  const days = (url, dflt) => {
    const n = Number(url.searchParams.get("days"));
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 3650) : dflt;
  };
  const opt = (url, k) => url.searchParams.get(k) || null;
  // From Claude's MCP, a paid route's dry run carries a quote and the confirmed call needs the token it gave (server/paidConfirm.mjs). A person in the app is not gated.
  const quoted = (req, body, spec) => (paid ? paid.withQuote(req, body, spec) : body);
  const held = (req, res, spec) => {
    const h = paid?.gate(req, spec);
    return h ? (sendJson(res, h.status, h.body), true) : false;
  };
  /** ?kind=maps reads the map pack checks (Google Maps' businesses), ?kind=finder the Local Finder lists; the default is the Google results page. */
  const kindOf = (url) => (["maps", "finder"].includes(url.searchParams.get("kind")) ? url.searchParams.get("kind") : "organic");
  /** Which competitor-linking sites are spam, and which sites the client already has links from (server/competitorSpam.mjs). Tests may replace it. */
  let placesP = null;
  const placesLookup = () => (placesP ??= openPlaceLookup());
  const spamFor = competitorSpam ?? (readTables ? createCompetitorSpam({ readTables }) : null);
  /** The client's competitors: the ones chosen for it and the ones chosen on its active keywords, one list (src/lib/market/pullSchedule.ts). */
  async function competitorList(clientId) {
    if (!readProject || !readTables) return [];
    const project = await readProject(clientId);
    if (!project) return [];
    return competitorsOf(project, ((await readTables(["trackedKeyword"])).trackedKeyword || []).filter((k) => k.projectId === clientId));
  }
  /** Background pulls (Mangools), newest last: in memory only. The rows are stored when a pull finishes, so a restart loses a running one and nothing half-stored. */
  const pullJobs = new Map();
  const jobView = (j) => ({ id: j.id, client: j.client, competitor: j.competitor, source: j.source, state: j.state, pages: j.pages, expectedPages: j.expectedPages, rows: j.rows, total: j.total, startedAt: j.startedAt, finishedAt: j.finishedAt });
  const hostOf = (raw) => String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "");
  /**
   * Paid pulls running right now, one per client + competitor + API (all sources, not just Mangools): a DataForSEO pull of 20,000 rows can
   * outlast the proxy's timeout (a 504 to the browser while the server goes on buying pages), and the retry would start a second paid pull
   * that no committed import yet blocks. In memory only: the server forgets it on a restart, which also ends the pull.
   */
  const pullsInFlight = new Set();
  const pullKey = (o) => `${o.project}|${hostOf(o.competitor)}|${o.source}`;
  /**
   * When this competitor was last pulled from this API, committed or not: a pull that was kept apart as partial (stopped at the ceiling, or
   * smaller than the import it would have replaced) is stored uncommitted and is not in competitorImports, but it was paid for, so it counts for the once-a-day rule.
   */
  function lastApiPullOf(clientId, competitor, source) {
    const kept = lastApiPull(store, clientId, competitor, source, now() - PULL_EVERY_MS);
    const done = store.competitorImports(clientId, competitor).find((i) => i.tool === source && i.source === "api" && now() - i.at < PULL_EVERY_MS);
    return done && (!kept || done.at >= kept.at) ? { at: done.at, rows: done.rows } : kept;
  }
  function startPullJob(o) {
    const competitor = hostOf(o.competitor);
    const running = [...pullJobs.values()].find((j) => j.state === "running" && j.client === o.project && j.competitor === competitor && j.source === o.source);
    if (running) return { job: running, already: true };
    const job = { id: `pj_${now()}_${Math.random().toString(36).slice(2, 8)}`, client: o.project, competitor, source: o.source, state: "running", pages: 0, expectedPages: Math.ceil((o.limit || 1000) / 500), rows: 0, total: null, startedAt: now(), finishedAt: null, result: null };
    pullJobs.set(job.id, job);
    // Keep the last 30 finished ones; a running one is never dropped.
    for (const [id, j] of pullJobs) if (pullJobs.size > 30 && j.state !== "running") pullJobs.delete(id);
    const onProgress = (pr) => Object.assign(job, { pages: pr.pages, expectedPages: pr.expectedPages, rows: pr.rows, total: pr.total });
    void pullCompetitorBacklinks({ store, spend, now, ...pullDeps }, { ...o, onProgress }).then(
      (r) => Object.assign(job, { state: r.ok ? "done" : "stopped", result: r, finishedAt: now(), ...(r.ok ? { rows: r.rows, pages: r.pages } : {}) }),
      (e) => Object.assign(job, { state: "failed", result: { ok: false, message: String(e?.message || e) }, finishedAt: now() }),
    );
    return { job, already: false };
  }
  const difficulty = store?.db ? createDifficultyStore(store.db) : null;
  const trackingHealth = readTables ? createTrackingHealthApi({ store, scheduler, readTables, sendJson, now }) : null;
  const recommender = createRecommend({ store, overview: async () => (overview ? overview() : null), readTables: async (names) => (readTables ? readTables(names) : {}), now });

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/market/")) return false;
    if (!store) return sendJson(res, 503, { ok: false, code: "market-store-unavailable", message: "The market store isn't available on this server." }), true;
    const client = url.searchParams.get("client");
    const needClient = () => {
      if (!client) {
        sendJson(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required" });
        return false;
      }
      return true;
    };
    try {
      if (trackingHealth && (await trackingHealth(req, res, url))) return true;
      if (req.method === "GET" && p === "/api/market/status") {
        return sendJson(res, 200, { ok: true, ...(scheduler ? await scheduler.status() : { on: false, store: store.stats() }) }), true;
      }
      if (req.method === "GET" && (p === "/api/market/overview" || p === "/api/market/fleet" || p === "/api/market/competitor-map")) {
        const o = overview ? await overview() : null;
        if (!o) return sendJson(res, 503, { ok: false, code: "market-overview-unavailable", message: "The Market overview isn't available on this server." }), true;
        if (p === "/api/market/fleet") return sendJson(res, 200, { ok: true, ...(await o.fleet()) }), true;
        if (!needClient()) return true;
        // Competitors by service: only the map, read from the kept overview (the same numbers the Market page shows).
        if (p === "/api/market/competitor-map") {
          const full = await o.overview(client);
          return sendJson(res, 200, { ok: true, asOf: full.asOf, client: full.client, competitorMap: full.competitorMap ?? { services: [], competitors: [] }, markets: full.markets.map((m) => ({ id: m.id, service: m.service, area: m.area, keywords: m.keywords })) }), true;
        }
        return sendJson(res, 200, { ok: true, ...(await o.overview(client)) }), true;
      }
      // Recommended competitors per service (src/lib/market/recommend.ts): read-only, from the stored checks, scans and answers.
      if (req.method === "GET" && p === "/api/market/recommend") {
        if (!needClient()) return true;
        const r = await recommender.recommend(client);
        const service = opt(url, "service");
        if (!service) return sendJson(res, 200, { ok: true, ...r }), true;
        const one = pickService(r, service);
        if (!one) return sendJson(res, 404, { ok: false, code: "no-such-service", message: `No service "${service}": the services are ${r.services.filter((x) => x.service).map((x) => x.service).join(", ") || "none yet"}.` }), true;
        return sendJson(res, 200, { ok: true, asOf: r.asOf, client: r.client, services: [one] }), true;
      }
      if (req.method === "GET" && p === "/api/market/latest") {
        if (!needClient()) return true;
        const project = readProject ? await readProject(client) : null;
        const tracked = readTables ? (await readTables(["trackedKeyword"])).trackedKeyword.filter((k) => k.projectId === client) : [];
        return sendJson(res, 200, { ok: true, checks: project ? eligibleLatest(store, project, tracked, { items: Number(url.searchParams.get("items")) || 30, kind: kindOf(url), includeSetAside: url.searchParams.get("includeSetAside") === "1" }) : [], setAsideCount: store.checkAsideCount(client) }), true;
      }
      if (req.method === "GET" && p === "/api/market/history") {
        if (!needClient()) return true;
        const keyword = url.searchParams.get("keyword");
        if (!keyword) return sendJson(res, 400, { ok: false, code: "keyword-required" }), true;
        return sendJson(res, 200, { ok: true, checks: store.history(client, keyword, { from: now() - days(url, 90) * DAY, to: now(), location: opt(url, "location"), device: opt(url, "device"), kind: kindOf(url), includeSetAside: url.searchParams.get("includeSetAside") === "1" }), setAsideCount: store.checkAsideCount(client) }), true;
      }
      if (req.method === "GET" && p === "/api/market/positions") {
        if (!needClient()) return true;
        const keyword = url.searchParams.get("keyword");
        const domains = (url.searchParams.get("domains") || "").split(",").map((d) => d.trim()).filter(Boolean).slice(0, 20);
        if (!keyword || !domains.length) return sendJson(res, 400, { ok: false, code: "keyword-and-domains-required" }), true;
        return sendJson(res, 200, { ok: true, points: store.positions(client, keyword, domains, { from: now() - days(url, 90) * DAY, to: now(), location: opt(url, "location"), device: opt(url, "device"), includeSetAside: url.searchParams.get("includeSetAside") === "1" }) }), true;
      }
      if (req.method === "GET" && p === "/api/market/checks") {
        if (!needClient()) return true;
        return sendJson(res, 200, { ok: true, checks: store.checksBetween(client, { from: now() - days(url, 30) * DAY, to: now(), kind: kindOf(url), keyword: opt(url, "keyword"), items: Math.min(Number(url.searchParams.get("items")) || 20, 100), includeSetAside: url.searchParams.get("includeSetAside") === "1" }), setAsideCount: store.checkAsideCount(client) }), true;
      }
      // --- Google checks set aside, broken checks, goto-wrapped results (FIX 21; server/serpAside.mjs, src/lib/serp/aside.ts). None of it spends or calls a provider. ---
      const rangeOf = () => ({ from: Number(url.searchParams.get("from")) || 0, to: Number(url.searchParams.get("to")) || now() });
      /** project id → the client's own domain, for the clients a range covers (one client, or all). */
      const domainsOf = async () => {
        const tables = readTables ? await readTables(["project"]) : {};
        return Object.fromEntries((tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!client || x.id === client)).map((x) => [x.id, projectDomain(x)]).filter(([, d]) => d));
      };
      /** project id → { domain, homePoint } for the clients a range covers: the broken-check rule's pin and shop-found guard. */
      const projectsOf = async () => {
        const tables = readTables ? await readTables(["project"]) : {};
        return Object.fromEntries((tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!client || x.id === client)).map((x) => [x.id, { domain: projectDomain(x), homePoint: x.homePoint ?? null }]));
      };
      /** Put the vault's latest row for each of these keywords back to the newest check that still counts (a set-aside check must not stay "latest" there). */
      const repairLatest = async (rows) => {
        if (!scheduler?.repairLatest) return null;
        const seen = new Set();
        const keys = rows.filter((r) => (r.kind ?? "organic") === "organic" && !seen.has(`${r.client}|${r.keyword}|${r.location}|${r.device}`) && seen.add(`${r.client}|${r.keyword}|${r.location}|${r.device}`));
        return keys.length ? await scheduler.repairLatest(keys.map((r) => ({ projectId: r.client, keyword: r.keyword, location: r.location, device: r.device }))).catch((e) => ({ error: String(e?.message || e) })) : null;
      };
      if (req.method === "GET" && p === "/api/market/checks/one") {
        const c = store.checkById(url.searchParams.get("id") || "", { items: 0 });
        if (!c || (client && c.project !== client)) return sendJson(res, 404, { ok: false, code: "no-such-check", message: "That check isn't in the store (for this client)." }), true;
        return sendJson(res, 200, { ok: true, check: c }), true;
      }
      if (req.method === "POST" && p === "/api/market/checks/aside") {
        const id = url.searchParams.get("id") || "";
        const aside = url.searchParams.get("aside") !== "0";
        const c0 = store.checkById(id, 0);
        if (c0 && client && c0.project !== client) return sendJson(res, 404, { ok: false, code: "no-such-check", message: "That check isn't in the store (for this client)." }), true;
        const r = store.setCheckAside(id, aside, { reason: url.searchParams.get("reason"), by: fromMcp(req) ? "claude" : "you", at: now() });
        if (r.error === "notfound") return sendJson(res, 404, { ok: false, code: "no-such-check", message: "That check isn't in the store." }), true;
        if (r.error === "errored") return sendJson(res, 409, { ok: false, code: "check-errored", message: "That check failed and has no answer to count: there is nothing to set aside." }), true;
        const c = store.checkById(id, 0);
        const vault = r.changed ? await repairLatest([{ client: c.project, keyword: c.keyword, location: c.location, device: c.device, kind: c.kind }]) : null;
        return sendJson(res, 200, { ok: true, changed: r.changed, aside, check: r.check, kind: c.kind, setAsideForClient: store.checkAsideCount(c.project), ...(vault ? { vault } : {}) }), true;
      }
      if (req.method === "GET" && p === "/api/market/checks/broken") {
        const { from, to } = rangeOf();
        const places = await placesLookup();
        if (!places.ok) return sendJson(res, 503, { ok: false, code: "no-places", message: `The places database is not available: ${places.reason}` }), true;
        return sendJson(res, 200, { ok: true, ...findBrokenChecks(store, { project: client, from, to, kind: kindOf(url), places, projects: await projectsOf() }) }), true;
      }
      if (req.method === "POST" && p === "/api/market/checks/aside-broken") {
        const body = await readBody(req);
        const confirm = url.searchParams.get("confirm") === "1";
        // An EXACT id list (a reviewed dry run): each id is read from the store directly, not through the detector; the shop-found guard and the reconciliation are in applyCheckIds.
        if (Array.isArray(body?.ids) && body.ids.length) {
          const domains = Object.fromEntries(Object.entries(await projectsOf()).map(([id, v]) => [id, v.domain]));
          const r = applyCheckIds(store, body.ids.map(String), { domains, reason: typeof body.reason === "string" ? body.reason : undefined, by: fromMcp(req) ? "claude" : "you", at: now(), dryRun: !confirm });
          const vault = confirm && r.applied.length ? await repairLatest(r.applied) : null;
          return sendJson(res, 200, { ok: true, exact: true, ...r, ...(vault ? { vault } : {}) }), true;
        }
        const { from, to } = rangeOf();
        const places = await placesLookup();
        if (!places.ok) return sendJson(res, 503, { ok: false, code: "no-places", message: `The places database is not available: ${places.reason}` }), true;
        const found = findBrokenChecks(store, { project: client, from, to, kind: kindOf(url), places, projects: await projectsOf() });
        if (!confirm) return sendJson(res, 200, { ok: true, dryRun: true, ...found, wouldSetAside: found.found.length }), true;
        const r = setBrokenAside(store, found.found, { by: "auto", at: now() });
        const vault = await repairLatest(r.rows);
        return sendJson(res, 200, { ok: true, dryRun: false, ...r, scanned: found.scanned, heldBack: found.heldBack, ...(vault ? { vault } : {}) }), true;
      }
      if (req.method === "POST" && p === "/api/market/checks/reread-goto") {
        const { from, to } = rangeOf();
        const r = rereadGoto(store, { project: client, from, to, domains: await domainsOf(), dryRun: url.searchParams.get("confirm") !== "1", by: fromMcp(req) ? "claude" : "you", at: now() });
        return sendJson(res, 200, { ok: true, ...r }), true;
      }
      if (req.method === "GET" && p === "/api/market/changes") {
        if (!needClient()) return true;
        const from = Number(url.searchParams.get("from")) || 0;
        const to = Number(url.searchParams.get("to")) || now();
        const evs = store.events(client, { from, to, keyword: opt(url, "keyword") });
        const notes = store.notes(client);
        const groups = groupByDay(evs, store.checkedByDay(client, { from, to })).map((g) => ({ ...g, events: g.events.map((e) => ({ ...e, ...(notes[e.id] ? { review: notes[e.id] } : {}) })), ...(notes[g.id] ? { review: notes[g.id] } : {}) }));
        return sendJson(res, 200, { ok: true, days: groups, firstCheckAt: store.firstCheckAt(client), events: evs.length }), true;
      }
      if (req.method === "POST" && p === "/api/market/changes/note") {
        if (!needClient()) return true;
        const id = url.searchParams.get("id");
        if (!id) return sendJson(res, 400, { ok: false, code: "id-required" }), true;
        if (!store.eventExists(id, client)) return sendJson(res, 404, { ok: false, code: "no-such-change", message: "That change isn't in this client's log." }), true;
        const body = await readBody(req);
        const saved = store.setNote(id, client, { note: body.note, reviewed: body.reviewed, action: body.action, annotationId: body.annotationId }, typeof body.by === "string" ? body.by.slice(0, 40) : "app", now());
        return sendJson(res, 200, { ok: true, review: saved }), true;
      }
      if (req.method === "GET" && p === "/api/market/listings") {
        if (!needClient()) return true;
        const names = url.searchParams.getAll("name").slice(0, 6);
        const domains = url.searchParams.getAll("domain").slice(0, 4);
        return sendJson(res, 200, { ok: true, listings: store.mapsListings(client, { domains, names }) }), true;
      }
      // The Rankings and market-change parts of a monthly client report (server/reportData.mjs).
      if (req.method === "GET" && p === "/api/market/report-data") {
        if (!needClient()) return true;
        const month = url.searchParams.get("month") || "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return sendJson(res, 400, { ok: false, code: "bad-request", message: "month=yyyy-mm is required" }), true;
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        let selection = null;
        try {
          selection = url.searchParams.get("sel") ? JSON.parse(url.searchParams.get("sel")) : null;
        } catch {
          return sendJson(res, 400, { ok: false, code: "bad-request", message: "sel is not JSON" }), true;
        }
        const tables = readTables ? await readTables(["trackedKeyword", "profileEntry", "workItem"]) : {};
        const tracked = (tables.trackedKeyword ?? []).filter((k) => k.projectId === client);
        const profiles = (tables.profileEntry ?? []).filter((e) => e.projectId === client);
        const configured = { ...project, reportSettings: settingsOf(reportPrefs(client)) };
        const data=reportData(store, configured, month, { ...selection, devices: selection?.devices?.length ? selection.devices : reportDevices(configured.reportSettings) }, tracked, profiles); // FIX 21 item 4: a report's own devices choice is honoured
        const lateOctober=month==='2026-10'&&['Eclipse Auto Pros','Eco Wash Hawaii','Portland Window Tinting ENM'].includes(project.name);
        return sendJson(res, 200, { ok: true,
          ...data,
          firstLook:(!data.rankings||lateOctober)?firstRankLook(store,configured,tracked,month,reportDevices(configured.reportSettings)):null,
          workRankNotes: reportRankResults(store, configured, tracked, tables.workItem ?? [], month),
        }), true;
      }
      // What a report can choose from for the rankings section: the days each tracked search was checked, with where the client stood (server/reportData.mjs).
      if (req.method === "GET" && p === "/api/market/report-options") {
        if (!needClient()) return true;
        const month = url.searchParams.get("month") || "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return sendJson(res, 400, { ok: false, code: "bad-request", message: "month=yyyy-mm is required" }), true;
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        return sendJson(res, 200, { ok: true, ...reportOptions(store, project, month, { tracked: readTables ? (await readTables(["trackedKeyword"])).trackedKeyword.filter((k) => k.projectId === client) : [] }) }), true;
      }
      // Report editor choices only: aggregate current scan metrics without predecessor or business reads.
      if (req.method === "GET" && p === "/api/market/report-grid-options") {
        if (!needClient()) return true;
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        return sendJson(res, 200, { ok: true, grid: reportGridOptions(store, client) }), true;
      }
      // The market part of a frozen snapshot (baseline, monthly summary, "now"): server/snapshotData.mjs, src/lib/report/snapshot.ts.
      if (req.method === "GET" && p === "/api/market/snapshot") {
        if (!needClient()) return true;
        const spec = specFromQuery(url.searchParams);
        if (!spec) return sendJson(res, 400, { ok: false, code: "bad-request", message: "kind=start&day=yyyy-mm-dd, kind=month&month=yyyy-mm or kind=now is required" }), true;
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        return sendJson(res, 200, { ok: true, ...marketSnapshot(store, project, spec) }), true;
      }
      if (p.startsWith("/api/market/gbp/")) {
        if (!needClient()) return true;
        const q = (k) => url.searchParams.get(k);
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        // The client's tracked keywords: the map competitors chosen on the main ones are read first and compared (Part G).
        const keywords = keywordsOf(project, readTables ? (await readTables(["trackedKeyword"])).trackedKeyword : []);
        if (req.method === "GET" && p === "/api/market/gbp/compare") return sendJson(res, 200, { ok: true, ...gbpCompare(store, project, now(), keywords) }), true;
        if (req.method === "GET" && p === "/api/market/gbp/gap") {
          const kw = q("keyword");
          if (!kw) return sendJson(res, 400, { ok: false, code: "keyword-required", message: "?keyword=<a tracked keyword> is required" }), true;
          const g = gbpGap(store, project, keywords, kw, now());
          if (!g) return sendJson(res, 404, { ok: false, code: "no-such-keyword", message: `"${kw}" is not an active tracked keyword for this client.` }), true;
          return sendJson(res, 200, { ok: true, ...g }), true;
        }
        if (req.method === "GET" && p === "/api/market/gbp/plan") {
          if (!gbp) return sendJson(res, 503, { ok: false, code: "gbp-off", message: "Business profile reads aren't set up on this server." }), true;
          const cap = Math.floor(Number(q("cap")));
          const proposed = { on: true, reviews: q("reviews") !== "0", posts: q("posts") !== "0", backfill: q("backfill") === "1", ...(q("list") === "chosen" ? { list: "chosen" } : {}), ...(Number.isFinite(cap) && cap >= 1 ? { businesses: cap } : {}) };
          const pv = gbp.preview(project, proposed, keywords);
          return sendJson(res, 200, { ok: true, ...pv, proposed }), true;
        }
        if (req.method === "GET" && p === "/api/market/gbp/reviews") {
          const cid = q("cid");
          if (!cid) return sendJson(res, 400, { ok: false, code: "cid-required" }), true;
          const all = store.reviewsOf(client, cid, { limit: 1000 });
          const list = q("unansweredOnly") === "1" ? all.filter((r) => !r.ownerAnswer) : all;
          return sendJson(res, 200, { ok: true, cid, stats: reviewStats(all, now()), reviews: list.slice(0, Math.min(Number(q("limit")) || 50, 500)) }), true;
        }
        if (req.method === "GET" && p === "/api/market/gbp/history") {
          const cid = q("cid");
          if (!cid) return sendJson(res, 400, { ok: false, code: "cid-required" }), true;
          return sendJson(res, 200, { ok: true, cid, snapshots: store.profileHistory(client, cid) }), true;
        }
        if (req.method === "POST" && p === "/api/market/gbp/run") {
          if (!gbp) return sendJson(res, 503, { ok: false, code: "gbp-off", message: "Business profile reads aren't set up on this server." }), true;
          if (!project.gbpTracking?.on) return sendJson(res, 409, { ok: false, code: "tracking-off", message: "GBP tracking is off for this client: switch it on first (it shows its cost)." }), true;
          const pl = gbp.plan(project, { force: true, keywords });
          const gate = { route: "POST /api/market/gbp/run", params: { client }, priceUsd: pl.runUsd, summary: `${pl.businesses.length} business profile(s)` };
          if (q("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, costUsd: pl.runUsd, businesses: pl.businesses.length, due: { profile: pl.due.profile.length, reviews: pl.due.reviews.length, posts: pl.due.posts.length } }, gate)), true;
          if (held(req, res, gate)) return true;
          const run = {};
          await gbp.run({ project: [project], trackedKeyword: keywords }, run, { projectId: client, force: true });
          if (run.gbp?.busy && !run.gbp.clients) return sendJson(res, 409, { ok: false, code: "busy", message: "A read for this client is already running." }), true;
          return sendJson(res, run.gbp?.stopped ? 429 : 200, { ok: !run.gbp?.stopped, run: run.gbp ?? null, message: run.gbp?.stopped }), true;
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      if (p.startsWith("/api/market/shots")) {
        if (!needClient()) return true;
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        if (!shots) return sendJson(res, 503, { ok: false, code: "shots-off", message: "Report screenshots aren't set up on this server." }), true;
        const check = url.searchParams.get("check");
        if (req.method === "GET" && p === "/api/market/shots") {
          if (check) {
            const pl = shots.plan(client, check);
            return sendJson(res, 200, { ok: true, shot: pl.existing, canTake: !pl.existing && !pl.reason, reason: pl.reason, costUsd: pl.costUsd }), true;
          }
          return sendJson(res, 200, { ok: true, shots: store.shotsOf(client, { from: Number(url.searchParams.get("from")) || 0, limit: 200 }).map((x) => ({ ...x, url: `/api/files/${x.sha256}` })) }), true;
        }
        if (req.method === "GET" && p === "/api/market/shots/plan") {
          const cfg = normalizeReportShots(project.reportShots);
          const tables = await readTables(["trackedKeyword"]);
          const picks = pickForSet(shots.candidates(project, tables), cfg.max);
          const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === client && k.status === "active").length;
          return sendJson(res, 200, { ok: true, on: cfg.on, max: cfg.max, lastSetAt: store.lastShotSetAt(client) || null, picks: picks.map((c) => ({ keyword: c.keyword, checkId: c.checkId, checkedAt: c.checkedAt })), cost: monthlyShotsCost(cfg, roster) }), true;
        }
        if (req.method === "POST" && p === "/api/market/shots/take") {
          if (!check) return sendJson(res, 400, { ok: false, code: "check-required", message: "?check=<check id> is required" }), true;
          const pl = shots.plan(client, check);
          if (pl.existing) return sendJson(res, 200, { ok: true, shot: pl.existing, deduped: true, costUsd: 0 }), true;
          if (pl.reason) return sendJson(res, 409, { ok: false, code: "cannot", message: `No picture can be taken: ${pl.reason}.` }), true;
          const gate = { route: "POST /api/market/shots/take", params: { client, check }, priceUsd: pl.costUsd, summary: "1 results-page picture" };
          if (url.searchParams.get("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, costUsd: pl.costUsd }, gate)), true;
          if (held(req, res, gate)) return true;
          const r = await shots.shoot({ client, checkId: check, source: "manual" });
          return sendJson(res, r.ok ? 200 : r.code === "ceiling" ? 429 : 502, r), true;
        }
        if (req.method === "POST" && p === "/api/market/shots/set") {
          const cfg = normalizeReportShots(project.reportShots);
          if (!project.reportShots?.on) return sendJson(res, 409, { ok: false, code: "off", message: "Report screenshots is off for this client: switch it on first (it shows its cost)." }), true;
          const tables = await readTables(["trackedKeyword", "project"]);
          const picks = pickForSet(shots.candidates(project, tables), cfg.max);
          const gate = { route: "POST /api/market/shots/set", params: { client }, priceUsd: shotsCost(picks.length), summary: `${picks.length} results-page picture(s)` };
          if (url.searchParams.get("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, pictures: picks.length, costUsd: shotsCost(picks.length) }, gate)), true;
          if (held(req, res, gate)) return true;
          const out = { costUsd: 0 };
          await shots.run({ ...tables, project: [project] }, out, { projectId: client, force: true });
          return sendJson(res, out.stopped ? 429 : 200, { ok: !out.stopped, taken: out.shotsTaken ?? 0, costUsd: out.shotsCostUsd ?? 0, message: out.stopped ?? out.shotsNote }), true;
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      // Keyword difficulty (2026-10-21; PAID, never scheduled, source DataForSEO Labs or Ahrefs, a number is reused for 30 days):
      // GET  /api/market/difficulty?client=            the stored numbers (0-100, the source, the day) and which sources have keys
      // POST /api/market/difficulty/pull?client=&source=[&force=1][&confirm=1]   body { keywords: [...] }. Without confirm=1 only the plan and the price. SPENDS.
      if (p.startsWith("/api/market/difficulty")) {
        if (!needClient()) return true;
        if (!difficulty) return sendJson(res, 503, { ok: false, code: "difficulty-off", message: "Keyword difficulty isn't set up on this server." }), true;
        if (req.method === "GET" && p === "/api/market/difficulty") {
          const plan = planDifficulty({ difficulty, now }, { client, keywords: [] });
          return sendJson(res, 200, { ok: true, reuseDays: DIFFICULTY_REUSE_DAYS, available: plan.available, rows: difficulty.rowsOf(client).map(difficultyOut) }), true;
        }
        if (req.method === "POST" && p === "/api/market/difficulty/pull") {
          const body = await readBody(req);
          const o = { client, keywords: Array.isArray(body.keywords) ? body.keywords.map(String) : [], source: url.searchParams.get("source") || undefined, force: url.searchParams.get("force") === "1", confirm: url.searchParams.get("confirm") === "1", projectName: (readProject ? await readProject(client).catch(() => null) : null)?.name };
          // The price is the plan's estimate for what is due (a number read in the last 30 days is reused and costs nothing).
          const pv = planDifficulty({ difficulty, now }, o);
          const gate = { route: "POST /api/market/difficulty/pull", params: { client, source: pv.source, keywords: [...o.keywords].sort(), force: o.force }, ...priceOfEstimate(pv.estimate), summary: `${pv.due.length} keyword(s) from ${pv.source}` };
          if (!o.confirm) return sendJson(res, 200, quoted(req, await pullDifficulty({ difficulty, spend, now }, o), gate)), true;
          if (held(req, res, gate)) return true;
          const r = await pullDifficulty({ difficulty, spend, now }, o);
          return sendJson(res, r.ok ? 200 : 429, r), true;
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      if (p.startsWith("/api/market/volumes")) {
        if (!needClient()) return true;
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        if (!volumes || !readTables) return sendJson(res, 503, { ok: false, code: "volumes-off", message: "Keyword volumes aren't set up on this server." }), true;
        const tracked = ((await readTables(["trackedKeyword"])).trackedKeyword || []).filter((k) => k.projectId === project.id && k.status === "active");
        if (req.method === "GET" && p === "/api/market/volumes") {
          const pl = await volumes.plan(project, tracked);
          const rows = store.volumesOf(client).map((v) => ({ keyword: v.keyword, place: v.place, volume: v.volume, cpc: v.cpc, area: areaLabel(v.locationName), areaName: v.locationName, level: v.level, fetchedAt: v.fetchedAt, worth: worthPerMonth(v.volume, v.cpc) }));
          return sendJson(res, 200, { ok: true, on: pl.cfg.on, once: !!pl.cfg.once, pending: pl.pending, lastAt: pl.lastAt, due: pl.due, places: pl.places.map((x) => ({ place: x.place, keywords: x.keywords.length })), noPlace: pl.noPlace, cost: pl.cost, tasks: store.volumeTasks(client, 6).map((t) => ({ id: t.id, place: t.place, level: t.level, status: t.status, postedAt: t.postedAt, error: t.error })), volumes: rows }), true;
        }
        if (req.method === "POST" && p === "/api/market/volumes/pull") {
          const pl = await volumes.plan(project, tracked);
          if (!pl.cfg.on) return sendJson(res, 409, { ok: false, code: "off", message: "Keyword volumes is off for this client: switch it on first (it shows its cost)." }), true;
          if (!pl.places.length) return sendJson(res, 400, { ok: false, code: "no-places", message: "None of the tracked keywords has a place to look up (add a location to them)." }), true;
          // Priced at the most it can cost: a small city with no number falls back to its county and state (up to two more tasks a place).
          const gate = { route: "POST /api/market/volumes/pull", params: { client }, priceUsd: pl.cost.worstUsd, summary: `${pl.cost.tasks} task(s) for ${pl.places.length} place(s)` };
          if (url.searchParams.get("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, places: pl.places.map((x) => ({ place: x.place, keywords: x.keywords.length })), cost: pl.cost, pending: pl.pending }, gate)), true;
          if (held(req, res, gate)) return true;
          const r = await volumes.post(project, tracked);
          return sendJson(res, r.ok ? 200 : r.code === "spend-ceiling" ? 429 : 400, { ...r, ok: !!r.ok, ...(r.ok ? {} : { message: r.reason }) }), true;
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      if (p.startsWith("/api/market/area/")) {
        if (!needClient()) return true;
        const q = (k) => url.searchParams.get(k);
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        if (!area) return sendJson(res, 503, { ok: false, code: "area-off", message: "Nearby shop reads aren't set up on this server." }), true;
        if (req.method === "GET" && p === "/api/market/area/shops") {
          const v = areaView(store, project, now());
          return sendJson(res, 200, { ok: true, tracking: { on: !!project.areaShops?.on, radiusKm: project.areaShops?.radiusKm ?? 25 }, firstPullAt: v.firstPullAt, lastPullAt: v.pulls[0]?.at ?? null, pulls: v.pulls, shops: q("newOnly") === "1" ? v.rows.filter((r) => r.isNew) : v.rows }), true;
        }
        if (req.method === "GET" && p === "/api/market/area/plan") return sendJson(res, 200, { ok: true, ...(await area.plan(project)) }), true;
        if (req.method === "POST" && p === "/api/market/area/pull") {
          const pl = await area.plan(project);
          if (!pl.cfg.on) return sendJson(res, 409, { ok: false, code: "off", message: "All shops nearby is off for this client: switch it on first (it shows its cost)." }), true;
          if (pl.blocked) return sendJson(res, pl.blocked.code === "no-pin" ? 409 : 400, { ok: false, code: pl.blocked.code, message: pl.blocked.reason }), true;
          const gate = { route: "POST /api/market/area/pull", params: { client }, priceUsd: pl.costMaxUsd, summary: `nearby shops within ${pl.cfg.radiusKm} km` };
          if (q("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, costMaxUsd: pl.costMaxUsd, categories: pl.categories.names, radiusKm: pl.cfg.radiusKm, lastPullAt: pl.lastPullAt }, gate)), true;
          if (held(req, res, gate)) return true;
          const r = await area.pull(project, { force: true });
          return sendJson(res, r.ok ? 200 : r.code === "spend-ceiling" ? 429 : 400, { ...r, ok: !!r.ok, ...(r.ok ? {} : { message: r.reason }) }), true;
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      if (p.startsWith("/api/market/grid/")) {
        if (!needClient()) return true;
        const q = (k) => url.searchParams.get(k);
        const project = readProject ? await readProject(client) : null;
        if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;
        const overrides = { ...(q("size") ? { size: Number(q("size")) } : {}), ...(q("spacing") ? { spacingMiles: Number(q("spacing")) } : {}), ...(q("zoom") ? { zoom: Number(q("zoom")) } : {}) };
        const keywords = (q("keywords") || "").split("|").map((k) => k.trim()).filter(Boolean).slice(0, 20);
        // A keyword with a grid of its own scans on it unless the request names a size, spacing or zoom: keywords are grouped by the grid they use.
        const gridGroups = () => {
          if (!keywords.length || Object.keys(overrides).length) return [{ kws: keywords, o: overrides }];
          const by = new Map();
          for (const kw of keywords) {
            const o = hasOwnGrid(project.mapGrid, kw) ? keywordGridOf(project.mapGrid, kw) : {};
            const k = JSON.stringify(o);
            by.set(k, { kws: [...(by.get(k)?.kws ?? []), kw], o });
          }
          return [...by.values()];
        };
        /** The plan over every group: one answer, the costs added (cfg and perKeywordUsd are the first group's; `grids` lists each group's). */
        const planAll = () => {
          const parts = gridGroups().map((g) => ({ g, pl: grid.plan(project, g.kws, g.o) }));
          if (parts.length === 1) return parts[0].pl;
          const bad = parts.find((x) => !x.pl.ok);
          const sum = (f) => +parts.reduce((n, x) => n + f(x.pl.cost), 0).toFixed(6);
          return { ...(bad ? bad.pl : parts[0].pl), keywords, cost: { ...parts[0].pl.cost, checks: sum((c) => c.checks), usd: sum((c) => c.usd) }, grids: parts.map((x) => ({ keywords: x.pl.keywords, cfg: x.pl.cfg, cost: x.pl.cost })) };
        };
        // "The scan before" is the last one of the same keyword over the SAME grid: center, size, spacing, zoom and device. Points are matched by
        // row and column, so a 9×9 against a 7×7, another spacing or zoom, a moved pin or the other device compared different places.
        // The app's own rule (grid/metrics.ts sameGrid: 1e-4 of a degree), so the server and the screen agree on which scan is "the one before".
        const scanBefore = (list, sc) => list.find((x) => x.keyword === sc.keyword && x.startedAt < sc.startedAt && !x.setAside && (x.status === "done" || x.status === "partial") && sameGrid(x, sc)); // a scan set aside is never "the scan before"
        // The client's four numbers for a scan, and how they moved since the scan of the same keyword before it.
        const withMetrics = (list) =>
          list.map((sc) => {
            const m = sc.status === "running" ? null : clientMetrics(store.scanPoints(sc.id).points);
            const before = scanBefore(list, sc);
            const bm = before && m ? clientMetrics(store.scanPoints(before.id).points) : null;
            return { ...sc, metrics: m, ...(m && bm ? { previousId: before.id, change: deltaOf(bm, m) } : {}) };
          });
        /** A keyword's newest finished scan (never one set aside) and whether it is NEW (grid/seen.ts): finished after the owner last opened the keyword, within 7 days. An imported scan is never new. */
        const freshOf = (list, seenAt) => {
          const sc = list.find((x) => x.status === "done" || x.status === "partial");
          return { finishedAt: sc?.finishedAt ?? null, seenAt: seenAt ?? null, isNew: !!sc && !sc.imported && isNewScan({ finishedAt: sc.finishedAt, seenAt, now: now() }) };
        };
        /** One running scan as the Map grid's row shows it. */
        const runningOut = (sc) => ({ keyword: sc.keyword, scanId: sc.id, startedAt: sc.startedAt, answered: sc.progress?.answered ?? 0, failed: sc.progress?.failed ?? 0, total: sc.progress?.total ?? sc.size * sc.size, size: sc.size, spacingMiles: sc.spacingMiles, zoom: sc.zoom });
        if (req.method === "GET" && p === "/api/market/grid/plan") {
          if (!grid) return sendJson(res, 503, { ok: false, code: "grid-off", message: "Map grid scans aren't set up on this server." }), true;
          const pl = planAll();
          return sendJson(res, 200, { ...pl, ok: true, canScan: pl.ok, blocked: pl.ok ? null : { code: pl.code, reason: pl.reason } }), true;
        }
        if (req.method === "POST" && p === "/api/market/grid/scan") {
          if (!grid) return sendJson(res, 503, { ok: false, code: "grid-off", message: "Map grid scans aren't set up on this server." }), true;
          const pl = planAll();
          if (!pl.ok) return sendJson(res, pl.code === "no-pin" ? 409 : 400, { ok: false, code: pl.code, message: pl.reason, cost: pl.cost }), true;
          // Without confirm=1: the cost only. Nothing is posted and nothing is spent.
          // The price is the whole plan's (every keyword, every grid group); the size, spacing and zoom asked for are part of what the token is for.
          const gate = { route: "POST /api/market/grid/scan", params: { client, keywords: [...keywords].sort(), size: overrides.size ?? null, spacing: overrides.spacingMiles ?? null, zoom: overrides.zoom ?? null }, priceUsd: pl.cost.usd, summary: `${keywords.length} keyword(s), ${pl.cost.checks} map check(s)` };
          // Keywords Google Maps lists no businesses for (stored `no_results`, in the last 90 days): not scanned again unless force=1. A keyword with no good scan
                    const force = q("force") === "1";
          const holds = keywords.map((kw) => ({ kw, h: noResultsHold(store.recentScans(client, kw), now()) })).filter((x) => x.h && !x.h.expired).map((x) => ({ keyword: x.kw, at: x.h.at, until: x.h.until, text: noResultsClaudeText(x.kw, x.h.at) }));
          const noResultsOut = holds.length ? { noResults: holds, noResultsNote: force ? "Scanned anyway: force was passed." : "Google Maps lists no businesses for these keywords (stored in the last 90 days): they are not scanned again. Pick another grid keyword, or pass force: true to scan one anyway.", wouldSkip: force ? [] : holds.map((h) => h.keyword) } : {};
          if (q("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, ...pl, ...noResultsOut }, gate)), true;
          if (!force && holds.length && holds.length === keywords.length) return sendJson(res, 409, { ok: false, code: "no-results", message: `${holds.map((h) => h.text).join("; ")}. Nothing was started.`, noResults: holds }), true;
          if (held(req, res, gate)) return true;
          const device =q("device") === "mobile" ? "mobile" : "desktop";
          const r = { ok: true, started: [], costUsd: 0, ...(holds.length && !force ? { skipped: holds } : {}) };
          for (const g of gridGroups()) {
            const one = await grid.start(project, g.kws, g.o, { source: q("source") === "claude" ? "claude" : "manual", device, force });
            r.started.push(...(one.started ?? []));
            r.costUsd = +(r.costUsd + (one.costUsd ?? 0)).toFixed(6);
            r.cfg ??= one.cfg;
            r.cost ??= one.cost;
            if (one.code) {
              Object.assign(r, { code: one.code, reason: one.reason });
              break;
            }
          }
          if (r.code) r.ok = r.started.length > 0;
          return sendJson(res, r.ok ? 202 : r.code === "spend-ceiling" ? 429 : 400, { ...r, ok: !!r.ok, ...(r.ok ? {} : { message: r.reason }) }), true;
        }
        // An imported scan (BrightLocal's Local Search Grid, ...): free, never posted anywhere. Without confirm=1 it only checks and says what it would write.
        if (req.method === "POST" && p === "/api/market/grid/import") {
          const body = await readBody(req);
          const v = validateGridImport(body);
          if (!v.ok) return sendJson(res, 400, { ok: false, code: "bad-import", message: `Nothing was imported: ${v.errors.join(" ")}`, errors: v.errors }), true;
          const g = v.value;
          const home = confirmedHome(project);
          const center = g.center ?? (home ? { lat: home.lat, lng: home.lng } : null);
          if (!center) return sendJson(res, 409, { ok: false, code: "no-pin", message: "Confirm the shop's pin first (Client → Location), or give the grid's centre (center: { lat, lng }): the points are worked out from it." }), true;
          const points = placeImportedPoints(g, center);
          const replaces = store.scansOf(client, { keyword: g.keyword, limit: 500 }).some((x) => x.source === g.source && x.startedAt === g.scannedAt);
          const summary = importSummary(g, { client: project.name ?? client, center, replaces });
          const out = { ok: true, dryRun: q("confirm") !== "1", wrote: false, replaces, summary, warnings: v.warnings, scan: { source: g.source, depth: g.depth, keyword: g.keyword, scannedOn: g.scannedOn, size: g.size, spacingMiles: g.spacingMiles, center, centerFrom: g.center ? "the tool" : "the client's confirmed pin", points: points.length, missing: g.missing, printedAverageRank: g.averageRank, competitors: g.competitors.length } };
          if (q("confirm") !== "1") return sendJson(res, 200, out), true;
          const r = store.importGridScan({ client, g, center, points, importedAt: now() });
          return sendJson(res, 200, { ...out, wrote: true, id: r.id, replaced: r.replaced }), true;
        }
        // Every scan running for this client with its progress: one light read (the progress counts come from a COUNT per running scan, no points are read).
        if (req.method === "GET" && p === "/api/market/grid/running") return sendJson(res, 200, { ok: true, running: store.runningScansOf(client).map(runningOut) }), true;
        // The owner opened keywords on the Map grid screen: their "New" light goes out. Written by the app only; the MCP can read `isNew` but never changes it.
        if (req.method === "POST" && p === "/api/market/grid/seen") {
          if (fromMcp(req)) return sendJson(res, 403, { ok: false, code: "app-only", message: "Marking a map grid keyword as seen is the owner opening it in the app. Reading through the MCP never marks anything seen." }), true;
          const all = q("all") === "1";
          const names = (q("keywords") || "").split("|").map((k) => k.trim()).filter(Boolean).slice(0, 200);
          if (!all && !names.length) return sendJson(res, 400, { ok: false, code: "no-keywords", message: "Say which keywords (keywords=a|b) or all=1." }), true;
          const n = store.markSeen(client, all ? null : names, now());
          return sendJson(res, 200, { ok: true, marked: n, seenAt: now() }), true;
        }
        // Per keyword: its newest RankLens scan, how many, its newest imported one, whether one runs (the Map grid's keyword list).
        if (req.method === "GET" && p === "/api/market/grid/keywords") {
          // A scheduled keyword whose scans gave up (two failed in a row) says so, with the last error: nothing else on screen did.
          const keywords = store.scanKeywords(client).map((k) => {
            const g = gaveUpOf(store, client, project, k.keyword, now());
            const base = g ? { ...k, gaveUp: true, gaveUpError: g.error, gaveUpAt: g.at } : k;
            // The newest answer is "Google Maps lists no businesses": said with its day, and the day the schedule tries again.
            const h = noResultsHold(store.recentScans(client, k.keyword), now());
            return h ? { ...base, noResults: { at: h.at, until: h.until, retryDue: h.expired, text: noResultsPageText(h.at), claudeText: noResultsClaudeText(k.keyword, h.at) } } : base;
          });
          return sendJson(res, 200, { ok: true, keywords }), true;
        }
        if (req.method === "GET" && p === "/api/market/grid/scans") {
          const includeSetAside = q("includeSetAside") === "1";
          // The store's own default is 60 scans for the whole client: 17 weekly keywords' worth is about 3.5 weeks, so every report, KPI history and
          // baseline that reads all keywords at once lost its older months (the oldest scans, BrightLocal imports included, went first). A client-wide
          // read takes 400 (a person's list) and `limit` (up to 1,000) lets a report read what it needs; one keyword keeps 60.
          const limit = Number(q("limit")) > 0 ? Math.min(Math.floor(Number(q("limit"))), 1000) : q("keyword") ? 60 : 400;
          const list = store.scansOf(client, { keyword: q("keyword"), includeSetAside, limit });
          // For one keyword: its newest finished scan's time and whether it is NEW (the MCP's grid_results says so too). Read-only: never marks anything seen.
          const fresh = q("keyword") ? freshOf(list.filter((x) => !x.setAside), store.seenOf(client)[rosterKey(q("keyword"))]) : null;
          return sendJson(res, 200, { ok: true, config: gridConfigOut(project.mapGrid), scans: withMetrics(list), setAsideCount: store.asideCount(client, q("keyword")), includesSetAside: includeSetAside, ...(fresh ? { fresh } : {}) }), true;
        }
        // Every keyword at a glance: its newest finished scan (never one set aside), the four numbers and how they moved since the scan before on the
        // same grid, a thumbnail of the grid's ranks, and who owns the map. Reads each keyword's newest two scans only.
        if (req.method === "GET" && p === "/api/market/grid/overview") {
          const rows = [];
          const noResults = []; // keywords whose newest answer is "no businesses found on Maps": listed beside the table, with the day and the retry day
          const seen = store.seenOf(client);
          for (const k of store.scanKeywords(client)) {
            const list = store.scansOf(client, { keyword: k.keyword, limit: 40 });
            const h = noResultsHold(store.recentScans(client, k.keyword), now());
            if (h) noResults.push({ keyword: k.keyword, at: h.at, until: h.until, retryDue: h.expired, text: noResultsPageText(h.at) });
            const sc = list.find((x) => x.status === "done" || x.status === "partial");
            if (!sc) continue;
            const { points, businesses } = store.scanPoints(sc.id);
            const m = clientMetrics(points);
            const before = scanBefore(list, sc);
            const bm = before ? clientMetrics(store.scanPoints(before.id).points) : null;
            let owner = null;
            if (sc.imported) {
              const c = [...(store.importedMeta(sc.id)?.competitors ?? [])].filter((x) => x.averageRank != null).sort((a, b) => a.averageRank - b.averageRank)[0];
              owner = c ? { name: c.name, avgRank: c.averageRank } : null;
            } else {
              const own = ownKeyOf(points);
              const top = allMetrics(points)[0];
              owner = top ? { name: top.key === own ? "You" : businesses[top.key]?.title ?? top.key, you: top.key === own, shareTop3: top.shareTop3 } : null;
            }
            rows.push({
              keyword: k.keyword,
              scanId: sc.id,
              startedAt: sc.startedAt,
              imported: !!sc.imported,
              source: sc.source,
              size: sc.size,
              spacingMiles: sc.spacingMiles,
              zoom: sc.zoom,
              scans: list.filter((x) => x.status === "done" || x.status === "partial").length,
              running: k.running,
              ...freshOf([sc], seen[k.keyword]),
              metrics: m,
              ...(before && bm ? { previousId: before.id, previousAt: before.startedAt, change: deltaOf(bm, m) } : {}),
              cells: Array.from({ length: sc.size * sc.size }, (_, i) => {
                const pt = points.find((x) => x.row === Math.floor(i / sc.size) && x.col === i % sc.size);
                return !pt || pt.suspect ? -1 : pt.rank ?? 0;
              }),
              owner,
            });
          }
          return sendJson(res, 200, { ok: true, keywords: rows, ...(noResults.length ? { noResults } : {}), setAsideCount: store.asideCount(client) }), true;
        }
        // Where the businesses of a RankLens scan are, for the map's "Show businesses": the 40 that did best on the grid, with its pin where one is known, its share of the top 3 and the points where it was #1.
        if (req.method === "GET" && p === "/api/market/grid/businesses") {
          const sc = store.scanById(client, q("id") || "");
          if (!sc) return sendJson(res, 404, { ok: false, code: "no-such-scan" }), true;
          if (sc.imported) return sendJson(res, 200, { ok: true, businesses: [], note: "An imported scan has no businesses per point." }), true;
          const { points, businesses } = store.scanPoints(sc.id);
          const own = ownKeyOf(points);
          const ms = allMetrics(points).slice(0, 40); // best share of the top 3 first, then best average rank
          const found = store.businessLocations(client, ms.map((x) => x.key));
          const list = ms.map((x) => {
            const b = businesses[x.key] ?? {};
            const at = b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : found[x.key];
            return { key: x.key, name: x.key === own ? "You" : b.title ?? x.key, you: x.key === own, ...(at ?? {}), located: !!at, shareTop3: x.shareTop3, avgRank: x.avgRank, avgTotalRank: x.avgTotalRank, foundAt: x.foundAt, firstAt: points.filter((pt) => !pt.suspect && pt.top[0] === x.key).length };
          });
          return sendJson(res, 200, { ok: true, home: confirmedHome(project) ? { lat: confirmedHome(project).lat, lng: confirmedHome(project).lng } : null, businesses: list }), true;
        }
        // DELETE a scan. The owner's own exception to "RankLens deletes nothing", for map grid scans only and only from the app: typed DELETE.
        // The MCP never deletes (this refuses a request labelled as Claude's), and no MCP tool exists for it.
        if (req.method === "POST" && p === "/api/market/grid/delete") {
          if (fromMcp(req)) return sendJson(res, 403, { ok: false, code: "app-only", message: "Deleting a map grid scan is done by the owner in the app. Claude can set a scan aside instead." }), true;
          const sc = store.scanById(client, q("id") || "");
          if (!sc) return sendJson(res, 404, { ok: false, code: "no-such-scan", message: "That isn't a map grid scan of this client: nothing was deleted." }), true;
          if (sc.status === "running") return sendJson(res, 409, { ok: false, code: "scan-running", message: "A scan that is still running can't be deleted: wait for it to finish." }), true;
          if (q("confirm") !== "DELETE") return sendJson(res, 400, { ok: false, code: "confirm-required", message: "Type DELETE to delete a scan." }), true;
          const { points } = store.scanPoints(sc.id);
          const m = clientMetrics(points);
          const summary = { startedAt: sc.startedAt, source: sc.source, imported: !!sc.imported, size: sc.size, spacingMiles: sc.spacingMiles, zoom: sc.zoom, status: sc.status, costUsd: sc.costUsd, ...(sc.baseline ? { baseline: true } : {}), ...(sc.setAside ? { setAside: sc.setAside } : {}), points: m.points, avgRank: m.avgRank, avgTotalRank: m.avgTotalRank, shareTop3: m.shareTop3, foundAt: m.foundAt };
          const r = store.deleteScan(client, sc.id, { summary, by: "you", at: now() });
          if (r.error) return sendJson(res, 409, { ok: false, code: r.error, message: "The scan could not be deleted." }), true;
          return sendJson(res, 200, { ok: true, deleted: true, keyword: r.keyword, summary }), true;
        }
        // Set a scan aside, or bring it back: a scan is not deleted by this. From Claude's MCP the actor is "claude" (the Change Log says so).
        if (req.method === "POST" && p === "/api/market/grid/aside") {
          const id = q("id") || "";
          const aside = q("aside") !== "0";
          const r = store.setScanAside(client, id, aside, { reason: q("reason"), by: fromMcp(req) ? "claude" : "you", at: now() });
          if (r.error === "no-such-scan") return sendJson(res, 404, { ok: false, code: "no-such-scan", message: "That scan isn't in the store." }), true;
          if (r.error === "running") return sendJson(res, 409, { ok: false, code: "scan-running", message: "A scan that is still running can't be set aside: wait for it to finish." }), true;
          return sendJson(res, 200, { ok: true, changed: r.changed, aside, scan: r.scan, setAsideCount: store.asideCount(client, r.scan.keyword) }), true;
        }
        // Re-score stored scans for the right "you" (server/gridRescore.mjs): match the client by its listing id (cid / place id) first, then its website. FREE. A dry run lists before and after.
        if (req.method === "POST" && p === "/api/market/grid/rescore") {
          const body = await readBody(req);
          const cid = (body?.cid ?? q("cid")) || clientCid(project);
          const who = { cid: cid ? String(cid) : null, placeId: body?.placeId ? String(body.placeId) : q("placeId") || null, domain: projectDomain(project) ?? null };
          if (url.searchParams.get("undo") === "1") {
            const ids = Array.isArray(body?.scanIds) ? body.scanIds.map(String) : q("id") ? [q("id")] : [];
            const out = ids.map((id) => ({ scanId: id, ...store.undoRescore(client, id, { at: now() }) }));
            return sendJson(res, 200, { ok: true, undo: true, scans: out, restored: out.filter((x) => x.restored).length }), true;
          }
          const r = rescoreScans(store, { client, who, scanIds: Array.isArray(body?.scanIds) ? body.scanIds : q("id") ? [q("id")] : null, keyword: q("keyword") || null, dryRun: q("confirm") !== "1", by: fromMcp(req) ? "claude" : "you", at: now() });
          return sendJson(res, 200, { ok: true, who: { cid: who.cid, placeId: who.placeId, domain: who.domain }, ...r }), true;
        }
        if (req.method === "GET" && p === "/api/market/grid/scan") {
          const sc = store.scanById(client, q("id") || "");
          if (!sc) return sendJson(res, 404, { ok: false, code: "no-such-scan" }), true;
          const sum = scanSummary(store, sc, { leaders: 12 });
          const before = scanBefore(store.scansOf(client, { keyword: sc.keyword }), sc);
          const prev = before ? { scan: before, ...store.scanPoints(before.id) } : null;
          return sendJson(res, 200, { ok: true, ...sum, ...(prev ? { previous: { scan: prev.scan, metrics: clientMetrics(prev.points), points: prev.points }, change: deltaOf(clientMetrics(prev.points), sum.metrics) } : {}) }), true;
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
      }
      if (req.method === "GET" && p === "/api/market/geocode") {
        try {
          return sendJson(res, 200, { ok: true, results: await geocoder.search(url.searchParams.get("q") || "") }), true;
        } catch (e) {
          return sendJson(res, 502, { ok: false, code: "geocode-unavailable", message: `The map service didn't answer: ${String(e?.message || e)}` }), true;
        }
      }
      if (req.method === "POST" && p === "/api/market/find-listing") {
        if (!needClient()) return true;
        const q = (k) => url.searchParams.get(k);
        const query = (q("query") || "").trim();
        const location = (q("location") || "").trim();
        if (!query || !location) return sendJson(res, 400, { ok: false, code: "query-and-location-required", message: "?query= (the business name and city) and ?location= (a DataForSEO location name) are required" }), true;
        const costUsd = mapsCheckCost(20, "live");
        // Without confirm=1: the cost only. Nothing is called and nothing is spent.
        const gate = { route: "POST /api/market/find-listing", params: { client, query, location }, priceUsd: costUsd, summary: "1 live Google Maps check" };
        if (q("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, costUsd, query, location, note: "One Google Maps check on the live queue, to find the business's own listing and its pin." }, gate)), true;
        if (held(req, res, gate)) return true;
        if (!spend || !mapsLive) return sendJson(res, 503, { ok: false, code: "no-spend-guard", message: "Paid checks aren't available on this server (no spend guard or no DataForSEO key)." }), true;
        if (mapsLive.available?.() === false) return sendJson(res, 503, { ok: false, code: "no-dataforseo-key", message: "No DataForSEO key on this server." }), true;
        const verdict = await spend.reserve({ dataforseoUsd: costUsd });
        if (!verdict.ok) return sendJson(res, 429, { ok: false, code: "spend-ceiling", message: verdict.reason || "The daily DataForSEO ceiling is reached." }), true;
        const [r] = await mapsLive([{ id: "0", keyword: query, locationName: location, device: "desktop", depth: 20 }]);
        if (!r || r.error) return sendJson(res, 502, { ok: false, code: "check-failed", message: String(r?.error || "DataForSEO returned nothing"), costUsd }), true;
        const checkedAt = r.checkedAt || now();
        store.addCheck({ id: `maps|find|${client}|${checkedAt}`, projectId: client, keyword: query, locationName: location, device: "desktop", checkedAt, items: r.items ?? [], itemTypes: r.itemTypes ?? [], depth: 20, kind: "maps", ...(r.proof ? { proof: r.proof } : {}) }, "manual");
        const listings = store.mapsListings(client, { domains: url.searchParams.getAll("domain").slice(0, 4), names: [...url.searchParams.getAll("name").slice(0, 6), query] });
        return sendJson(res, 200, { ok: true, costUsd, businesses: (r.items ?? []).length, listings }), true;
      }
      if (req.method === "GET" && p === "/api/market/preview") {
        if (!scheduler) return sendJson(res, 503, { ok: false, code: "scheduler-off", message: "The rank schedule is off on this server (RANKLENS_RANK_SCHEDULER), so nothing can be previewed or run." }), true;
        return sendJson(res, 200, { ok: true, ...(await scheduler.preview({ projectId: client, force: url.searchParams.get("force") === "1" })) }), true;
      }
      if (req.method === "POST" && p === "/api/market/run") {
        if (!needClient()) return true;
        if (!scheduler) return sendJson(res, 503, { ok: false, code: "scheduler-off", message: "The rank schedule is off on this server (RANKLENS_RANK_SCHEDULER)." }), true;
        // From Claude's MCP: a quote first, then the run with the token the quote gave (server/paidConfirm.mjs). A person in the app is not gated.
        const force = url.searchParams.get("force") === "1";
        if (paid) {
          const pv = await scheduler.preview({ projectId: client, force });
          const held = paid.gate(req, { route: "POST /api/market/run", params: { client, force }, priceUsd: pv.costUsd, summary: `${pv.due ?? 0} organic, ${pv.mapsDue ?? 0} map pack${pv.finderDue ? `, ${pv.finderDue} Local Finder` : ""} check(s) due` });
          if (held) return sendJson(res, held.status, held.body), true;
        }
        // In the background: the checks take minutes (the standard queue) and a proxy gives up on a request long before that (it
        // answered 504 and the app said the check did not run while it was running). The app follows GET /api/market/run/progress.
        if (url.searchParams.get("wait") === "1") {
          const run = await scheduler.run({ projectId: client, force: url.searchParams.get("force") === "1" });
          return sendJson(res, 200, { ok: true, run }), true;
        }
        void scheduler.run({ projectId: client, force: url.searchParams.get("force") === "1" }).catch(() => {});
        return sendJson(res, 202, { ok: true, started: true, progress: scheduler.progress(client) }), true;
      }
      // Free recovery of Google checks whose answer was thrown away (server/recoverChecks.mjs): reads the tasks again by id (task_get, free; nothing is posted)
      // and stores each answer as a good check at the time it was bought. A dry run (the default) only counts; ?confirm=1 reads and stores.
      if (req.method === "POST" && p === "/api/market/recover-checks") {
        const { recoverLostChecks } = await import("./recoverChecks.mjs");
        const { dataforseoSerp } = await import("./rankScheduler.mjs");
        const r = await recoverLostChecks({ store, serp: dataforseoSerp(), now, dryRun: url.searchParams.get("confirm") !== "1" });
        return sendJson(res, 200, { ok: true, ...r }), true;
      }
      // After the app's own Google checks (SERP Explorer, Check again): copy them into the store and let each keyword's depth follow its ranking.
      if (req.method === "POST" && p === "/api/market/adapt-depth") {
        if (!adaptDepths) return sendJson(res, 200, { ok: true, off: true }), true;
        await scheduler?.mirrorNow?.().catch(() => {});
        const r = await adaptDepths.run();
        return sendJson(res, 200, { ok: true, changed: r?.changed ?? 0 }), true;
      }
      // Google check jobs for Claude's tools (server/serpJobs.mjs): run_serp_check and qualify_keywords. A job runs here in the background, survives a restart,
      // and every answer is stored once. The caller follows GET /api/market/serp-jobs?job=.
      if (p === "/api/market/check-locations" && req.method === "POST") {
        const body = await readBody(req);
        const { reviewCheckLocations } = await import("./checkLocations.mjs");
        const audit = await reviewCheckLocations({ store, readTables, serpJobs, client: client || null, dryRun: body.dryRun !== false });
        return sendJson(res, 200, { ok: true, ...audit }), true;
      }
      if (p === "/api/market/serp-jobs/start" && req.method === "POST") {
        if (!serpJobs) return sendJson(res, 503, { ok: false, code: "serp-jobs-off", message: "Google check jobs aren't available on this server." }), true;
        const body = await readBody(req);
        if (!spend) return sendJson(res, 503, { ok: false, code: "no-spend-guard", message: "Paid checks aren't available on this server (no spend guard)." }), true;
        try {
          const spec = { ...body, client: body.client || client };
          // From Claude's MCP: a quote first, then the start with the token the quote gave (server/paidConfirm.mjs). A person in the app is not gated.
          if (paid) {
            const q = serpJobs.quote(spec);
            const held = paid.gate(req, { route: "POST /api/market/serp-jobs/start", params: q.params, priceUsd: q.costUsd, summary: `${q.buying} Google check(s)` });
            if (held) return sendJson(res, held.status, held.body), true;
          }
          const r = await serpJobs.start(spec);
          return sendJson(res, r.already ? 200 : 202, { ok: true, started: !r.already, alreadyRunning: r.already, job: r.job }), true;
        } catch (e) {
          if (e?.status) return sendJson(res, e.status, { ok: false, code: e.code || "bad-request", message: e.message }), true;
          throw e;
        }
      }
      if (p === "/api/market/serp-jobs" && req.method === "GET") {
        if (!serpJobs) return sendJson(res, 503, { ok: false, code: "serp-jobs-off" }), true;
        const id = opt(url, "job");
        if (id) {
          const job = serpJobs.get(id);
          return job ? sendJson(res, 200, { ok: true, job }) : sendJson(res, 404, { ok: false, code: "no-such-job", message: "No Google check job with that id (the server keeps the last 40)." }), true;
        }
        if (!needClient()) return true;
        // `entries` stays the count (fields are only added): `open` / `answered` / `failed` say how far a job is, `keywords` and `places` what it asked.
        return sendJson(res, 200, { ok: true, jobs: serpJobs.list(client).map(({ entries, ...j }) => ({ ...j, entries: entries.length, open: entries.filter((e) => e.status === "posted" || e.status === "queued" || e.status === "posting").length, answered: entries.filter((e) => e.status === "answered").length, failed: entries.filter((e) => e.status === "failed").length, keywords: [...new Set(entries.map((e) => e.keyword))].slice(0, 100), places: [...new Set(entries.map((e) => `${e.location}|${e.device}`))].slice(0, 20) })) }), true;
      }
      if (p === "/api/market/serp-jobs/applied" && req.method === "POST") {
        if (!serpJobs) return sendJson(res, 503, { ok: false, code: "serp-jobs-off" }), true;
        const body = await readBody(req);
        const job = serpJobs.markApplied(String(body.job || ""), { keywords: Array.isArray(body.keywords) ? body.keywords.slice(0, 1000).map(String) : [], by: String(body.by || "claude") });
        return job ? sendJson(res, 200, { ok: true, job }) : sendJson(res, 404, { ok: false, code: "no-such-job" }), true;
      }
      // How the client's Google checks are going: due, posted (paid), answered (stored), failed, done.
      if (req.method === "GET" && p === "/api/market/run/progress") {
        if (!needClient()) return true;
        if (!scheduler) return sendJson(res, 503, { ok: false, code: "scheduler-off" }), true;
        return sendJson(res, 200, { ok: true, progress: scheduler.progress(client) }), true;
      }
      if (p.startsWith("/api/market/backlinks/")) {
        const q = (k) => url.searchParams.get(k);
        if (req.method === "POST" && p === "/api/market/backlinks/import") {
          if (!needClient()) return true;
          const id = `bli_${now()}_${Math.random().toString(36).slice(2, 10)}`;
          const r = store.beginImport({ id, project: client, competitor: q("competitor"), tool: q("tool") || "file", report: q("report"), fileName: q("fileName"), asOf: q("asOf"), source: q("source") || "file", now: now() });
          return sendJson(res, 200, { ok: true, importId: r.id, competitor: r.competitor }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/rows") {
          const body = await readBody(req);
          if (!Array.isArray(body.rows)) return sendJson(res, 400, { ok: false, code: "rows-required" }), true;
          return sendJson(res, 200, { ok: true, stored: store.addLinkRows(q("import"), body.rows) }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/commit") {
          const r = store.commitImport(q("import"), { anyway: q("anyway") === "1" });
          if (r.ok === false) return sendJson(res, 409, r), true;
          return sendJson(res, 200, { ok: true, ...r }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/sources") {
          return sendJson(res, 200, { ok: true, sources: pullSources(pullDeps.env) }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/pull") {
          if (!needClient()) return true;
          const o = { project: client, competitor: q("competitor"), source: q("source"), perDomain: q("perDomain") === "1", limit: Number(q("limit")) || 1000 };
          // One paid pull per competitor and API a day (Kalraj, 2026-10-29): a second press within 24 hours buys the same links again.
          // Said in the estimate too, so the app shows it before the button is pressed. Files are free and never limited.
          const last = o.competitor ? lastApiPullOf(client, o.competitor, o.source) : null;
          const running = o.source === "mangools" && [...pullJobs.values()].some((j) => j.state === "running" && j.client === client && j.competitor === hostOf(o.competitor));
          const inFlight = pullsInFlight.has(pullKey(o));
          const lock = last ? { lastPulledAt: new Date(last.at).toISOString(), rows: last.rows, nextPullAt: new Date(last.at + PULL_EVERY_MS).toISOString(), message: `${hostOf(o.competitor)} was pulled from ${o.source} ${agoWords(now() - last.at)} ago (${last.rows} links). Once a day: the next pull opens ${agoWords(last.at + PULL_EVERY_MS - now())} from now.` } : null;
          // Without confirm=1: the estimate only. Nothing is spent (Mangools' rows left are read, which is free).
          // The price is the estimate in the API's own unit (dollars, or Ahrefs / Semrush units, or Mangools rows).
          const gate = { route: "POST /api/market/backlinks/pull", params: { client, competitor: hostOf(o.competitor), source: o.source, perDomain: o.perDomain, limit: o.limit }, ...priceOfEstimate(estimatePull(o)), summary: `${hostOf(o.competitor)}'s backlinks from ${o.source}` };
          if (q("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, estimate: await estimatePullWithQuota(o, pullDeps), sources: pullSources(pullDeps.env), ...(lock ? { pulledToday: lock } : {}), ...(inFlight ? { pullRunning: true } : {}) }, gate)), true;
          if (lock && !running) return sendJson(res, 429, { ok: false, code: "pulled-today", ...lock }), true;
          if (!spend) return sendJson(res, 503, { ok: false, code: "no-spend-guard" }), true;
          if (held(req, res, gate)) return true;
          if (o.source === "mangools") {
            // One request every 11 seconds: too long to hold a request open, so it runs in the background and the caller reads its progress.
            if (!pullSources(pullDeps.env)[o.source]) return sendJson(res, 400, { ok: false, code: "no-key", message: "No Mangools API key is saved on the server (Imports → API connections), so it can't fetch from mangools." }), true;
            if (!o.competitor) return sendJson(res, 400, { ok: false, code: "competitor-required", message: "?competitor= is required" }), true;
            const { job, already } = startPullJob(o);
            return sendJson(res, 202, { ok: true, started: !already, alreadyRunning: already, jobId: job.id, job: jobView(job), estimate: estimatePull(o) }), true;
          }
          // The same pull already running (a slow answer, a proxy 504, a second press): never a second paid one.
          if (inFlight) return sendJson(res, 429, { ok: false, code: "pull-running", message: `A pull of ${hostOf(o.competitor)} from ${o.source} is still running on the server. Wait for it to finish; its links appear in Backlinks → Compare.` }), true;
          pullsInFlight.add(pullKey(o));
          try {
            const r = await pullCompetitorBacklinks({ store, spend, now, ...pullDeps }, o);
            return sendJson(res, r.ok ? 200 : 429, { ...r, ok: r.ok }), true;
          } finally {
            pullsInFlight.delete(pullKey(o));
          }
        }
        if (req.method === "GET" && p === "/api/market/backlinks/pull-status") {
          let job = null;
          if (q("job")) job = pullJobs.get(q("job"));
          else {
            if (!needClient()) return true;
            if (!q("competitor")) return sendJson(res, 400, { ok: false, code: "job-or-competitor-required", message: "?job= or ?client=&competitor= is required" }), true;
            job = [...pullJobs.values()].filter((j) => j.client === client && j.competitor === hostOf(q("competitor"))).pop() ?? null;
          }
          if (!job) return sendJson(res, 404, { ok: false, code: "no-such-job", message: "No background pull like that is known (the server forgets them when it restarts)." }), true;
          return sendJson(res, 200, { ok: true, job: jobView(job), ...(job.result ? { result: job.result } : {}) }), true;
        }
        if (req.method === "POST" && p === "/api/market/backlinks/fetch") {
          // `client`: whose links these are, so the DataForSEO dollars and the Ahrefs / Semrush units land on that client, not the agency (2026-10-23).
          const o = { target: q("target"), source: q("source"), perDomain: q("perDomain") === "1", limit: Number(q("limit")) || 1000, project: q("client") || undefined };
          // Mangools runs in the background (one request every 11 seconds) and is a competitor pull: the client's own links come from a LinkMiner export.
          if (o.source === "mangools") return sendJson(res, 400, { ok: false, code: "mangools-competitors-only", message: "Mangools pulls are for competitors (Backlinks → Compare). For this client's own links, import a LinkMiner export." }), true;
          const gate = { route: "POST /api/market/backlinks/fetch", params: { target: o.target, source: o.source, perDomain: o.perDomain, limit: o.limit, client: o.project ?? null }, ...priceOfEstimate(estimatePull(o)), summary: `${o.target}'s backlinks from ${o.source}` };
          if (q("confirm") !== "1") return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, estimate: estimatePull(o), sources: pullSources(pullDeps.env) }, gate)), true;
          if (!spend) return sendJson(res, 503, { ok: false, code: "no-spend-guard" }), true;
          if (held(req, res, gate)) return true;
          const got = await fetchBacklinks({ spend }, o);
          return sendJson(res, got.rows.length || !got.stopped ? 200 : 429, { ok: got.rows.length > 0 || !got.stopped, ...got }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/summary") {
          if (!needClient()) return true;
          return sendJson(res, 200, { ok: true, competitors: store.competitorSummaries(client) }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/domains") {
          if (!needClient()) return true;
          return sendJson(res, 200, { ok: true, domains: store.competitorDomains(client, { competitor: q("competitor"), limit: Math.min(Number(q("limit")) || 5000, 20000) }) }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/internal") {
          if (!needClient()) return true;
          return sendJson(res, 200, { ok: true, summary: store.internalOf(client, { keyword: q("keyword") || null, limit: 1 })[0] ?? null }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/imports") {
          if (!needClient()) return true;
          return sendJson(res, 200, { ok: true, imports: store.competitorImports(client, q("competitor")) }), true;
        }
        if (req.method === "GET" && p === "/api/market/backlinks/links") {
          if (!needClient()) return true;
          const rawCompetitor = q("competitor");
          const wanted = rawCompetitor && rawCompetitor !== "all" ? hostOf(rawCompetitor) : null;
          // The plain call (one competitor, none of the new parameters) answers as it always did: one row per import, up to 100,000.
          if (wanted && !NEW_PARAMS.some((k) => url.searchParams.has(k))) {
            return sendJson(res, 200, { ok: true, links: store.competitorLinks(client, wanted, { limit: Math.min(Number(q("limit")) || 50000, 100000) }) }), true;
          }
          if (url.searchParams.get("merge") === "0") return sendJson(res, 400, { ok: false, code: "bad-request", message: "merge=0 is the plain call: leave out every other parameter for one row per import." }), true;
          const o = parseLinkQuery((k) => url.searchParams.get(k));
          const parts = store.mergedFor(client, wanted);
          const warnings = [];
          let ctx = { ours: null, reasons: null, today: now() };
          if (parts.length && spamFor) {
            try {
              const project = readProject ? await readProject(client) : null;
              if (project) ctx = { ...(await spamFor(project, store.competitorDomains(client, { limit: 20000 }))), today: now() };
              else warnings.push("This client isn't in the vault: spam marks and whether you have a link from a site are unknown.");
            } catch (e) {
              warnings.push(`Spam marks and whether you have a link from a site could not be read (${String(e?.message || e).slice(0, 160)}).`);
            }
          } else if (parts.length) warnings.push("The vault isn't connected here: spam marks and whether you have a link from a site are unknown.");
          if (o.notToClient && !ctx.ours) return sendJson(res, 503, { ok: false, code: "client-links-unavailable", message: warnings[0] ?? "The client's own links could not be read.", warnings }), true;
          const listed = await competitorList(client).catch(() => []);
          const byDomain = new Map(parts.map((x) => [x.merged.competitor, x.merged]));
          const competitors = [...new Set([...listed, ...byDomain.keys(), ...(wanted ? [wanted] : [])])].sort().map((d) => ({ competitor: d, listed: listed.includes(d), hasData: byDomain.has(d), tools: byDomain.get(d)?.tools ?? [] }));
          const answer = linkView(parts.map((x) => x.merged), ctx, o);
          return sendJson(res, 200, { ok: true, mode: "merged", competitor: wanted ?? "all", competitors, ...answer, ...(warnings.length ? { warnings } : {}) }), true;
        }
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      if (e?.status) return sendJson(res, e.status, { ok: false, code: "bad-request", message: e.message }), true;
      return sendJson(res, /no such import|already committed|needs an id|report must be/.test(String(e?.message)) ? 400 : 500, { ok: false, code: "market-error", message: String(e?.message || e) }), true;
    }
  };
}
