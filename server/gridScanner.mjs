// ---------------------------------------------------------------------------
// The local map grid scanner (docs/LOCAL-AND-AI-PLAN.md, phase L2, PAID per scan).
//
// A scan asks Google Maps the same keyword from every point of a square around the shop (7×7, a mile apart, by default): one
// Maps check per point, posted 100 to a POST on DataForSEO's standard queue ($0.0006 a check, so $0.029 a keyword for 7×7). It
// records the client's rank at each point and the businesses ranked there, so any competitor's rank at every point can be read
// back ("who owns the map").
//
//   - Needs the shop's pin CONFIRMED by the user (Client → Location): the grid is centered on it. No pin, no scan.
//   - Never starts on its own: a person starts a scan (cost shown first, a second click), or puts a keyword on a schedule
//     (weekly, every 2 weeks or monthly; OFF by default, cost shown; src/lib/grid/schedule.ts, where an old `weekly` list still
//     reads as weekly). Every scan is reserved through the spend guard BEFORE any check is posted.
//   - A scan takes minutes (the standard queue), so it runs in the background and the app polls it.
//   - A point whose check failed is kept, flagged, and left out of every number. Nothing here deletes.
//   - A thin point (Google listed fewer than 5 businesses: too zoomed in for the area) is asked again, once, a step wider (zoom − 1, then
//     − 2, never wider than 10), each re-check reserved through the spend guard ($0.0006 a point). The first answer with enough
//     businesses is kept, marked with the zoom it used; still thin at the widest, it stays left out ("few businesses here").
//   - "Google Maps lists no businesses here" is an answer, not a failure (src/lib/grid/noResults.ts): a scan where nearly every point listed none is
//     stored `no_results`, and a keyword with no good scan yet is checked at ONE point (the shop's) first: nothing listed there and the grid is
//     never bought. The schedule leaves a `no_results` keyword alone for 90 days (gridScanDue).
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { GRID_DEPTH, gridPoints, normalizeGrid, pointCoordinate, savedGrid, scanCost } from "../src/lib/grid/geometry.ts";
import { gridScanCost } from "../src/lib/dataforseo/prices.ts";
import { mapsCoordinate } from "../src/lib/serp/point.ts";
import { FUTILE_ROUND_MIN_POINTS, THIN_ANSWER_MIN, allMetrics, businessesAt, clientMetrics, deltaOf, stillThinReason, thinReason, widenZooms } from "../src/lib/grid/metrics.ts";
import { isOwnListing } from "../src/lib/gbp/compare.ts";
import { confirmedHome } from "../src/lib/serp/point.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { GRID_CADENCE_DAYS, gridCadenceOf, gridScanDue, gridSchedule, keywordGridOf } from "../src/lib/grid/schedule.ts";
import { runScope } from "./dfsClient.mjs";
import { clientCid } from "../src/lib/client/listingId.ts";
import { NO_BUSINESSES_REASON, NO_RESULTS_STATUS, isNoResultsGrid, noResultsHold, noResultsPreflightReason, noResultsReason } from "../src/lib/grid/noResults.ts";

const DAY = 86_400_000;
const BATCH = 100;
/** Scans a scheduled pass starts at most. */
const SCANS_PER_PASS = 6;
/** DataForSEO answers a standard-queue task within 45 minutes (usually 1-5); after that a point is given up on (its answer stays retrievable there for 30 days). */
const DEADLINE_MS = 45 * 60_000;
/** DataForSEO keeps a paid answer for 30 days: a scan whose open tasks are older than that can never be read. */
const RETRIEVABLE_MS = 30 * DAY;
/** After an unexpected error while polling: how long before polling again. */
const POLL_RETRY_MS = 15_000;

/**
 * Is a keyword's weekly scan due? The rule of every scheduled scan (src/lib/grid/schedule.ts, gridScanDue) at 7 days: nothing while
 * one is running; not within a week of the last one that worked; after a failure, not for a day; and not at all after two failures in
 * a row (it would be buying the same broken scan again).
 */
export const weeklyDue = (scans, now) => gridScanDue(scans, now, 7);

/**
 * A scheduled keyword whose scans gave up for good: two failed scans in a row and the schedule stops buying them (gridScanDue). It used to
 * say so only in the scheduler run's log, so two clients' keywords sat there with nothing on screen. { at, error } of the last failed scan,
 * or null when the keyword is not on a schedule or has not given up. A scan by hand that works clears it (gridScanDue finds a good scan).
 */
export function gaveUpOf(store, client, project, keyword, nowMs = Date.now()) {
  if (!gridCadenceOf(project?.mapGrid, keyword)) return null;
  const scans = store.recentScans(client, keyword);
  if (!gridScanDue(scans, nowMs).stopped) return null;
  const last = scans.find((s) => s.status === "failed");
  return { at: last?.startedAt ?? null, error: (last && store.scanById(client, last.id)?.error) || null };
}
const letters = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The key a business is known by in a scan: its Google cid, else its place id, else its name. */
export const bizKey = (it) => (it.cid ? String(it.cid) : it.placeId ? String(it.placeId) : `n:${letters(it.title)}`);

const identityOf = (project) => ({
  domain: projectDomain(project) ?? null,
  names: [project.business?.gmbName, project.business?.legalName, project.name].filter(Boolean),
  cid: clientCid(project),
});

/** A scan's numbers as the API shows them: the client's four, and the leaders (businesses by share of the top 3). */
export function scanSummary(store, scan, { leaders = 0 } = {}) {
  const { points, businesses } = store.scanPoints(scan.id);
  const metrics = clientMetrics(points);
  // An imported scan has no businesses per point: its "leaders" are the tool's own competitor table (their average rank as it printed it).
  if (scan.imported) {
    const competitors = store.importedMeta(scan.id)?.competitors ?? [];
    return {
      scan,
      metrics,
      points,
      businesses,
      competitors,
      ...(leaders
        ? { leaders: competitors.slice(0, leaders).map((c) => ({ key: `n:${letters(c.name)}`, name: c.name, domain: null, points: 0, avgRank: c.averageRank, avgTotalRank: null, shareTop3: null, foundAt: null, reviews: c.reviews, rating: c.rating, primaryCategory: c.primaryCategory, categories: c.categories, links: c.links, authority: c.authority })) }
        : {}),
    };
  }
  return {
    scan,
    metrics,
    points,
    businesses,
    ...(leaders ? { leaders: allMetrics(points).slice(0, leaders).map((m) => ({ key: m.key, name: businesses[m.key]?.title ?? m.key, domain: businesses[m.key]?.domain ?? null, ...m })) } : {}),
  };
}

/**
 * @param {{
 *   store: any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   maps: ((items: object[]) => Promise<object[]>) & { available?: () => boolean },
 *   now?: () => number,
 *   log?: Console,
 * }} o
 */
export function createGridScanner({ store, spend, maps, now = Date.now, log = console, pollRetryMs = POLL_RETRY_MS, preflight = true }) {
  const inflight = new Map(); // scanId → promise
  const busy = new Set(); // `${client}|${keyword}` being scanned

  /** What a scan would be, and what it costs: nothing is called or spent. */
  function plan(project, keywords, overrides = {}) {
    const cfg = normalizeGrid({ ...savedGrid(project.mapGrid), ...overrides });
    const kws = [...new Set(keywords.map((k) => String(k).trim()).filter(Boolean))];
    const home = confirmedHome(project);
    const cost = scanCost(cfg, kws.length);
    if (!home) return { ok: false, code: "no-pin", reason: "Confirm the shop's pin first (Client → Location): the grid is centered on it.", cfg, keywords: kws, cost };
    if (!kws.length) return { ok: false, code: "no-keywords", reason: "Pick at least one keyword.", cfg, keywords: kws, cost };
    return { ok: true, home: { lat: home.lat, lng: home.lng }, cfg, keywords: kws, cost };
  }

  /**
   * Save ONE point the moment its answer is read (not all at the end): a partial scan shows its dots while the rest come in. `r` is a provider result
   * ({ id, items, error? }) or a bare failure. Marks the point's task done.
   */
  function savePoint(ctx, r) {
    const { scan, ptOf } = ctx;
    const p = ptOf.get(String(r.id));
    if (!p) return;
    const { point, businesses } = readAnswer(ctx.project, p, r);
    store.addGridPoints(scan.id, [point], [...businesses.values()]);
    store.finishGridTask(scan.id, p.row, p.col);
  }

  /** One point's answer read into the point (the client's rank, the businesses at their ranks) and the businesses it names. */
  function readAnswer(project, p, r) {
    const id = identityOf(project);
    let point;
    const businesses = new Map();
    if (!r || r.error) {
      point = { ...p, rank: null, top: [], suspect: r?.error ? `the check failed: ${r.error}` : "no answer came back for this point" };
    } else if (!(r.items ?? []).some((it) => it.type === "maps")) {
      // An answer with no Maps businesses at all is not "the client isn't ranking here": it read that way on the map and in the change
      // since the last scan. Kept, marked, and counted as a point with no usable answer.
      point = { ...p, rank: null, top: [], suspect: NO_BUSINESSES_REASON };
    } else {
      const items = (r.items ?? []).filter((it) => it.type === "maps" && it.rankGroup != null && it.rankGroup <= GRID_DEPTH).sort((a, b) => a.rankGroup - b.rankGroup);
      // top[rank - 1] is the business at that rank, so a rank read from this list is the rank Google gave (a gap or a duplicate
      // result leaves an empty slot, never shifts the ones after it).
      const top = [];
      let rank = null;
      for (const it of items) {
        const key = bizKey(it);
        if (top.includes(key)) continue;
        while (top.length < it.rankGroup - 1) top.push("");
        top[it.rankGroup - 1] = key;
        if (!businesses.has(key)) businesses.set(key, { key, title: it.title ?? null, domain: it.domain ?? null, lat: it.lat ?? null, lng: it.lng ?? null });
        if (rank == null && isOwnListing(it, id)) rank = it.rankGroup;
      }
      point = { ...p, rank, top };
      // Too few businesses to rank against (a thin answer): kept with what it listed, marked, and left out of every number.
      const n = businessesAt(point);
      if (n < THIN_ANSWER_MIN) point.suspect = thinReason(n);
    }
    return { point, businesses };
  }

  /** Ask a few requests once and wait for their answers (the standard queue's post and poll, or a provider's one call): id → answer. */
  async function askOnce(reqs) {
    const out = new Map();
    if (typeof maps.post === "function" && typeof maps.poll === "function") {
      const byId = new Map(reqs.map((r) => [r.id, r]));
      const posted = await maps.post(reqs);
      const tasks = (posted ?? []).filter((r) => r.taskId && byId.has(String(r.id))).map((r) => ({ id: String(r.id), taskId: r.taskId, item: byId.get(String(r.id)) }));
      if (tasks.length) await maps.poll(tasks, { deadline: now() + DEADLINE_MS }, (r) => out.set(String(r.id), r));
    } else for (const r of (await maps(reqs)) ?? []) out.set(String(r.id), r);
    return out;
  }

  /**
   * Thin points (Google listed fewer than 5 businesses: the zoom is too close for the area) are asked again a step wider, at most twice
   * and never wider than zoom 10, each round reserved through the spend guard first. The first answer with enough businesses replaces
   * the thin one, marked with the zoom it used; a point still thin at the widest keeps its first answer, left out ("few businesses here").
   * A round that fills none of 5 or more points ends the widening there (the next round would buy the same nothing).
   * A failure here never fails the scan: the thin points just stay as they were.
   */
  async function widenThin(ctx, cfg, keyword, device) {
    const { project, scan, ptOf } = ctx;
    const zooms = widenZooms(cfg.zoom);
    if (!zooms.length) return;
    let left = store.scanPoints(scan.id).points.filter((p) => p.top.length > 0 && businessesAt(p) < THIN_ANSWER_MIN && p.widenedZoom == null);
    const firstN = new Map(left.map((p) => [`${p.row}:${p.col}`, businessesAt(p)]));
    const searchPlaces = project.mapsSchedule?.searchPlaces === false ? { searchPlaces: false } : {};
    if (!left.length) return;
    const w = { state: "asking", zoom: zooms[0], points: left.length, filled: 0, still: left.length, zooms: [], usd: 0 };
    const note = (patch) => {
      Object.assign(w, patch);
      try {
        store.setWidening(scan.id, w);
      } catch {
        /* the store is closed */
      }
    };
    let widest = null;
    for (const zoom of zooms) {
      if (!left.length) break;
      const usd = gridScanCost(left.length, GRID_DEPTH);
      const verdict = await spend.reserve({ dataforseoUsd: usd });
      if (!verdict.ok) {
        log.warn?.(`[grid] ${scan.id}: ${left.length} thin point(s) not widened (${verdict.reason || "spend ceiling"})`);
        note({ state: "stopped", still: left.length, reason: verdict.reason || "the daily spend limit" });
        if (widest != null) store.addGridPoints(scan.id, left.map((p) => ({ ...p, suspect: stillThinReason(firstN.get(`${p.row}:${p.col}`) ?? businessesAt(p), widest) })), []);
        return;
      }
      store.addScanCost(scan.id, usd);
      widest = zoom;
      note({ state: "asking", zoom, points: left.length, zooms: [...w.zooms, zoom], usd: +(w.usd + usd).toFixed(6) });
      const reqs = left.map((p) => ({ id: `${p.row}:${p.col}`, keyword, locationCoordinate: mapsCoordinate(p, zoom), device, depth: GRID_DEPTH, ...searchPlaces }));
      let answers;
      try {
        answers = await askOnce(reqs);
      } catch (e) {
        log.warn?.(`[grid] ${scan.id}: widening to zoom ${zoom}: ${e?.message || e}`);
        break;
      }
      const still = [];
      for (const p of left) {
        const r = answers.get(`${p.row}:${p.col}`);
        const read = r && !r.error ? readAnswer(project, ptOf.get(`${p.row}:${p.col}`) ?? p, r) : null;
        if (read && !read.point.suspect) store.addGridPoints(scan.id, [{ ...read.point, widenedZoom: zoom }], [...read.businesses.values()]);
        else still.push(p);
      }
      const roundSize = left.length;
      note({ filled: w.filled + left.length - still.length, still: still.length });
      left = still;
      // A round that filled none of 5 or more points means Google lists the same few businesses there at any zoom (Tint Pros Fresno,
      // 'ppf fresno': 1 business at all 49 points, asked twice for $0.0588 of a $0.0882 scan): a still wider round would buy the same nothing.
      if (still.length === roundSize && roundSize >= FUTILE_ROUND_MIN_POINTS) {
        note({ futile: true });
        break;
      }
    }
    // Still thin at the widest asked: the first answer stays, saying so.
    if (widest != null && left.length) store.addGridPoints(scan.id, left.map((p) => ({ ...p, suspect: stillThinReason(firstN.get(`${p.row}:${p.col}`) ?? businessesAt(p), widest) })), []);
    note({ state: "done", still: left.length });
  }

  /** Close a scan from what is stored: every point saved, none, or some failed. Maps listing nothing at nearly every point is an answer (no_results), not a failure. */
  function closeScan(scan) {
    const pr = store.scanProgress(scan);
    const { points } = store.scanPoints(scan.id);
    if (isNoResultsGrid(points, pr.total)) {
      const empty = points.filter((p) => p.suspect === NO_BUSINESSES_REASON).length;
      store.finishScan(scan.id, { status: NO_RESULTS_STATUS, finishedAt: now(), error: noResultsReason(empty, pr.total) });
      log.info?.(`[grid] ${scan.id}: Google Maps listed no businesses at ${empty} of ${pr.total} points for "${scan.keyword ?? ""}": stored as no_results, not asked again for 90 days`);
      return;
    }
    const ok = pr.answered - pr.failed;
    const missing = pr.total - pr.answered;
    store.finishScan(scan.id, { status: ok === 0 ? "failed" : pr.failed || missing ? "partial" : "done", finishedAt: now(), error: pr.failed || missing ? `${pr.failed + missing} of ${pr.total} points had no usable answer` : null });
  }

  /**
   * Before a whole grid is bought for a keyword with no good scan yet: ask ONE point, the shop's own, and see whether Google Maps lists anything
   * there. Returns true only when it answered and listed NO businesses (a failed or missing answer proves nothing: the grid goes ahead).
   */
  async function nothingAtShop(project, scan, cfg, keyword, device) {
    const searchPlaces = project.mapsSchedule?.searchPlaces === false ? { searchPlaces: false } : {};
    let answers;
    try {
      answers = await askOnce([{ id: "shop", keyword, locationCoordinate: mapsCoordinate(scan.center, cfg.zoom), device, depth: GRID_DEPTH, ...searchPlaces }]);
    } catch (e) {
      log.warn?.(`[grid] ${scan.id}: the one-point check: ${e?.message || e}`);
      return false;
    }
    const r = answers.get("shop");
    if (!r || r.error) return false;
    return readAnswer(project, { row: 0, col: 0, lat: scan.center.lat, lng: scan.center.lng }, r).point.suspect === NO_BUSINESSES_REASON;
  }

  /** The requests of a scan, point by point. */
  function requestsOf(project, scan, cfg, keyword, device) {
    const pts = gridPoints(scan.center, cfg);
    const searchPlaces = project.mapsSchedule?.searchPlaces === false ? { searchPlaces: false } : {};
    const reqs = pts.map((p) => ({ id: `${p.row}:${p.col}`, keyword, locationCoordinate: pointCoordinate(p, cfg), device, depth: GRID_DEPTH, ...searchPlaces }));
    return { pts, reqs, byId: new Map(reqs.map((r) => [r.id, r])), ptOf: new Map(pts.map((p) => [`${p.row}:${p.col}`, p])) };
  }

  /**
   * Poll the open tasks of a scan until each answers or the 45-minute deadline (from when they were posted). Each answer is saved as it arrives. An
   * unexpected error here never fails the scan (the money is spent and the answers are retrievable): it waits and polls again until the deadline.
   */
  async function pollOpen(ctx, byId, tasks, deadline, { first = true } = {}) {
    let open = tasks;
    let initialDelayMs = first ? undefined : 0;
    while (open.length) {
      try {
        await maps.poll(open.map((t) => ({ id: `${t.row}:${t.col}`, taskId: t.taskId, item: byId.get(`${t.row}:${t.col}`) })), { deadline, initialDelayMs }, (r) => savePoint(ctx, r));
      } catch (e) {
        log.warn?.(`[grid] polling ${ctx.scan.id}: ${e?.message || e}`);
        if (now() >= deadline) break;
        await new Promise((r) => setTimeout(r, pollRetryMs));
      }
      open = store.gridTasksOf(ctx.scan.id, "pending").filter((t) => open.some((o) => o.row === t.row && o.col === t.col));
      initialDelayMs = 0;
      if (open.length && now() >= deadline) {
        for (const t of open) savePoint(ctx, { id: `${t.row}:${t.col}`, error: "Timed out waiting for DataForSEO (45 minutes). The answer stays retrievable there, free, for 30 days." });
        break;
      }
    }
  }

  /** Run one keyword's scan to the end: post the points (the task ids are written down at once), then read each answer as it arrives and save it. */
  async function execute(project, scan, cfg, keyword, device, { onePointFirst = false, perKeywordUsd = 0 } = {}) {
    if (onePointFirst) {
      // One point first (a keyword with no good scan yet): nothing listed at the shop's point and the grid is not bought at all.
      const onePointUsd = gridScanCost(1, GRID_DEPTH);
      if (await nothingAtShop(project, scan, cfg, keyword, device)) {
        const saved = Math.max(0, perKeywordUsd - onePointUsd);
        store.finishScan(scan.id, { status: NO_RESULTS_STATUS, finishedAt: now(), error: noResultsPreflightReason(saved) });
        log.info?.(`[grid] ${scan.id}: Google Maps lists no businesses at the shop's point for "${keyword}": the ${cfg.size}×${cfg.size} grid was not bought (saved about $${saved.toFixed(4)})`);
        return;
      }
      // Something is listed there: now the rest of the grid, reserved through the spend guard like the whole scan was.
      const rest = +(perKeywordUsd - onePointUsd).toFixed(6);
      const verdict = await spend.reserve({ dataforseoUsd: rest });
      if (!verdict.ok) {
        store.finishScan(scan.id, { status: "failed", finishedAt: now(), error: `The daily spend limit stopped the rest of the grid after the one-point check (${verdict.reason || "spend ceiling"}).` });
        return;
      }
      store.addScanCost(scan.id, rest);
    }
    const { reqs, byId, ptOf } = requestsOf(project, scan, cfg, keyword, device);
    const ctx = { project, scan, ptOf };
    if (typeof maps.post === "function" && typeof maps.poll === "function") {
      const postedAt = now();
      let posted;
      try {
        posted = await maps.post(reqs);
      } catch (e) {
        posted = reqs.map((r) => ({ id: r.id, error: String(e?.message || e) }));
      }
      const tasks = [];
      for (const r of posted ?? []) {
        const p = ptOf.get(String(r.id));
        if (p && r.taskId) tasks.push({ row: p.row, col: p.col, taskId: r.taskId, postedAt });
        else if (p) savePoint(ctx, { id: r.id, error: r.error || "DataForSEO returned no task id" });
      }
      for (const r of reqs) if (!(posted ?? []).some((x) => String(x.id) === r.id)) savePoint(ctx, { id: r.id, error: "the check was never posted" });
      // Written down BEFORE anything waits: a restart from here on resumes these tasks instead of buying them again.
      store.addGridTasks(scan.id, tasks, postedAt);
      await pollOpen(ctx, byId, tasks, postedAt + DEADLINE_MS);
      await widenThin(ctx, cfg, keyword, device).catch((e) => log.warn?.(`[grid] ${scan.id}: widening: ${e?.message || e}`));
    } else {
      // A provider that answers in one call (no task ids to keep): every point is saved when the call returns.
      let results;
      try {
        results = await maps(reqs);
      } catch (e) {
        results = reqs.map((r) => ({ id: r.id, error: String(e?.message || e) }));
      }
      const byAnswer = new Map((results ?? []).map((r) => [String(r.id), r]));
      for (const r of reqs) savePoint(ctx, byAnswer.get(r.id) ?? { id: r.id });
      await widenThin(ctx, cfg, keyword, device).catch((e) => log.warn?.(`[grid] ${scan.id}: widening: ${e?.message || e}`));
    }
    closeScan(scan);
  }

  /**
   * After a restart: every scan still "running" polls its open tasks again (nothing is bought twice). Only tasks that fail, or are still open at their
   * 45-minute deadline, are marked failed. `readProjects()` gives the clients (the vault may not be ready at once: the caller retries).
   */
  let resuming = null;
  /** One resume at a time: the start-up try and the scheduler's pass may meet, and a scan must be polled by one of them. */
  function resume(readProjects) {
    if (!resuming) resuming = resumeNow(readProjects).finally(() => (resuming = null));
    return resuming;
  }
  async function resumeNow(readProjects) {
    const out = { resumed: 0, finished: 0, failed: 0 };
    const scans = store.runningScans().filter((s) => !inflight.has(s.id));
    // Every running scan's keyword is held at once, before anything waits: a person pressing "Scan now" while the vault is still being read must not
    // buy the same keyword again. A scan that is handed to the poller keeps its hold until it ends; the others are released below.
    const held = new Map(scans.map((s) => [s.id, `${s.client}|${rosterKey(s.keyword)}`]));
    for (const k of held.values()) busy.add(k);
    const release = (scan) => busy.delete(held.get(scan.id));
    let projects = null;
    for (const scan of scans) {
      let handedOff = false;
      try {
        const tasks = store.gridTasksOf(scan.id, "pending");
        // Open tasks older than DataForSEO keeps them: nothing can be read any more. What was saved stays; the rest are marked failed, so the scan ends
        // (a scan that waits for a key or a vault for ever would also block its keyword's weekly scan for ever).
        if (tasks.length && now() - Math.min(...tasks.map((t) => t.postedAt)) > RETRIEVABLE_MS) {
          const project = (projects ??= await readProjects()).find((x) => x && x.id === scan.client) ?? {};
          const cfg = normalizeGrid({ size: scan.size, spacingMiles: scan.spacingMiles, zoom: scan.zoom });
          const { ptOf } = requestsOf(project, scan, cfg, scan.keyword, scan.device);
          for (const t of tasks) savePoint({ project, scan, ptOf }, { id: `${t.row}:${t.col}`, error: "Not read within 30 days: DataForSEO no longer holds this answer." });
          closeScan(scan);
          out.failed++;
          continue;
        }
        // Without a DataForSEO key the open tasks can't be read: the scan stays as it is until a key is there (nothing is failed for that; the scheduler tries again).
        if (tasks.length && maps.available?.() === false) continue;
        if (!tasks.length) {
          // Nothing waiting. Points saved: close it from them. Nothing at all: it stopped before its checks were posted.
          if (store.scanProgress(scan).answered > 0) (closeScan(scan), out.finished++);
          else (store.finishScan(scan.id, { status: "failed", finishedAt: now(), error: "The server restarted before this scan's checks were posted." }), out.failed++);
          continue;
        }
        // An unreadable vault throws (the caller tries again): it is never taken for "no clients", which would fail the scan and throw its paid answers away.
        const project = (projects ??= await readProjects()).find((x) => x && x.id === scan.client && !x.trashedAt && !x.deletedAt);
        if (!project) {
          store.finishScan(scan.id, { status: "failed", finishedAt: now(), error: "The client is gone, so the answers can't be read into a scan." });
          out.failed++;
          continue;
        }
        const cfg = normalizeGrid({ size: scan.size, spacingMiles: scan.spacingMiles, zoom: scan.zoom });
        const { byId, ptOf } = requestsOf(project, scan, cfg, scan.keyword, scan.device);
        const ctx = { project, scan, ptOf };
        const deadline = Math.min(...tasks.map((t) => t.postedAt)) + DEADLINE_MS;
        const p = pollOpen(ctx, byId, tasks, deadline, { first: false })
          .then(() => closeScan(scan))
          .catch((e) => {
            log.warn?.(`[grid] resumed scan ${scan.id}: ${e?.message || e}`);
            try {
              closeScan(scan);
            } catch {
              /* the store is closed */
            }
          })
          .finally(() => {
            release(scan);
            inflight.delete(scan.id);
          });
        inflight.set(scan.id, p);
        handedOff = true;
        out.resumed++;
      } finally {
        if (!handedOff) release(scan);
      }
    }
    return out;
  }

  /**
   * Start scans (one per keyword), each reserved through the spend guard first. Returns at once: the scans run in the
   * background and are read back with `store.scansOf` / `scanSummary`. `source`: "manual" | "schedule" | "claude".
   */
  async function start(project, keywords, overrides = {}, { source = "manual", device = "desktop", force = false } = {}) {
    const pl = plan(project, keywords, overrides);
    if (!pl.ok) return pl;
    if (maps.available?.() === false) return { ok: false, code: "no-key", reason: "No DataForSEO key on this server.", cfg: pl.cfg, keywords: pl.keywords, cost: pl.cost };
    const started = [];
    const skipped = [];
    let spent = 0;
    for (const keyword of pl.keywords) {
      const key = `${project.id}|${rosterKey(keyword)}`;
      // Already scanning it: here, or a scan a restart left running that has not been picked up yet.
      if (busy.has(key) || store.recentScans(project.id, keyword).some((x) => x.status === "running")) continue;
      // Google Maps lists no businesses for this keyword (stored in the last 90 days): buying it again gives the same nothing. Only `force` goes on.
      const hold = noResultsHold(store.recentScans(project.id, keyword), now());
      if (hold && !hold.expired && !force) {
        skipped.push({ keyword, code: "no-results", at: hold.at, until: hold.until });
        continue;
      }
      busy.add(key); // before the reserve: two starts at once must not both pass
      // A keyword with no good scan yet starts with ONE point (the shop's); the rest of the grid is reserved only once something is listed there.
      const onePointFirst = preflight && !store.hasGoodScan(project.id, keyword);
      const firstUsd = onePointFirst ? gridScanCost(1, GRID_DEPTH) : pl.cost.perKeywordUsd;
      const verdict = await spend.reserve({ dataforseoUsd: firstUsd });
      if (!verdict.ok) {
        busy.delete(key);
        return { ok: started.length > 0, code: "spend-ceiling", reason: verdict.reason || "the daily DataForSEO spend ceiling", started, ...(skipped.length ? { skipped } : {}), costUsd: +spent.toFixed(6), cfg: pl.cfg, cost: pl.cost };
      }
      spent += firstUsd;
      const startedAt = now();
      const scan = { id: `gs_${startedAt.toString(36)}_${crypto.randomBytes(4).toString("hex")}`, keyword, center: pl.home, size: pl.cfg.size, startedAt, finishedAt: null };
      store.createScan({ id: scan.id, client: project.id, keyword, center: pl.home, size: pl.cfg.size, spacing: pl.cfg.spacingMiles, zoom: pl.cfg.zoom, device, startedAt, cost: firstUsd, source });
      // Its own run for the spend ledger: a scan outlives the pass (or the click) that started it, so its balance is read before and after it alone.
      const asked = source === "schedule" ? "schedule" : source === "claude" ? "claude-mcp" : "person";
      const p = runScope({ client: project.id, feature: "map-grid", action: "Map grid scan", label: `Map grid: ${keyword}`, source: asked, fresh: true }, () => execute(project, scan, pl.cfg, keyword, device, { onePointFirst, perKeywordUsd: pl.cost.perKeywordUsd }))
        .catch((e) => {
          log.warn?.(`[grid] scan ${scan.id}: ${e?.message || e}`);
          try {
            // With tasks still waiting, the scan stays "running": a restart (or the next start-up) polls them again. Without any, nothing can finish it.
            if (!store.gridTasksOf(scan.id, "pending").length) store.finishScan(scan.id, { status: "failed", finishedAt: now(), error: String(e?.message || e) });
          } catch {
            /* the store is closed */
          }
        })
        .finally(() => {
          busy.delete(key);
          inflight.delete(scan.id);
        });
      inflight.set(scan.id, p);
      started.push({ id: scan.id, keyword, ...(onePointFirst ? { onePointFirst: true } : {}) });
    }
    return { ok: true, started, ...(skipped.length ? { skipped } : {}), costUsd: +spent.toFixed(6), cfg: pl.cfg, cost: pl.cost };
  }

  return {
    plan,
    start,
    /** Wait for every scan in flight (tests, shutdown). */
    async idle() {
      await Promise.all([...inflight.values()]);
    },
    inflight: () => inflight.size,
    resume,
    /** A scan left "running" by a restart can never finish. */
    sweepStale(olderThanMs = 3 * 60 * 60_000) {
      return store.failStaleScans(now() - olderThanMs);
    },
    /**
     * The scheduled pass: for each client with keywords on a schedule (project.mapGrid.scheduled, and the old weekly list as weekly)
     * and a confirmed pin, start a scan for each keyword whose last good scan is older than its cadence. At most a few a pass. Adds
     * `run.grid`.
     */
    async run(tables, run, { projectId = null } = {}) {
      // A scan left running (no key then, a vault that could not be read, every start-up try failed) is picked up again on every pass; one whose tasks are
      // beyond DataForSEO's 30 days is closed. Never throws into the pass.
      try {
        const r = await resume(async () => tables.project || []);
        if (r.resumed || r.finished || r.failed) run.gridResumed = r;
      } catch (e) {
        log.warn?.(`[grid] resume: ${e?.message || e}`);
      }
      const projects = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && gridSchedule(p.mapGrid).length && (!projectId || p.id === projectId));
      if (!projects.length) return;
      const out = { scans: 0, costUsd: 0 };
      for (const p of projects) {
        if (!confirmedHome(p)) continue;
        for (const { keyword: kw, cadence } of gridSchedule(p.mapGrid)) {
          if (out.scans >= SCANS_PER_PASS || out.stopped) break;
          const d = gridScanDue(store.recentScans(p.id, kw), now(), GRID_CADENCE_DAYS[cadence]);
          if (d.stopped) (out.gaveUp ??= []).push(kw);
          if (d.why === "no_results") (out.noResults ??= []).push(kw);
          if (!d.due) continue;
          // One device per scan: a keyword on "both" (computer and phone) scans on the computer, as before.
          const device = (tables.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(kw))?.device === "mobile" ? "mobile" : "desktop";
          // A keyword whose service settled on a grid of its own (map grid size from results) scans on that one.
          const own = p.mapGrid?.keywordGrid?.[rosterKey(kw)] ? keywordGridOf(p.mapGrid, kw) : {};
          const r = await start(p, [kw], own, { source: "schedule", device });
          if (r.started?.length) {
            out.scans += r.started.length;
            out.costUsd = +(out.costUsd + (r.costUsd ?? 0)).toFixed(6);
          }
          if (r.code === "spend-ceiling" || r.code === "no-key") out.stopped = r.reason;
        }
      }
      if (out.scans || out.stopped || out.gaveUp || out.noResults) run.grid = out;
      if (out.costUsd) run.costUsd = +((run.costUsd ?? 0) + out.costUsd).toFixed(6);
    },
    deltaOf,
  };
}
