// ---------------------------------------------------------------------------
// The local map grid scanner (docs/LOCAL-AND-AI-PLAN.md, phase L2, PAID per scan).
//
// A scan asks Google Maps the same keyword from every point of a square around the shop (7×7, a mile apart, by default): one
// Maps check per point, posted 100 to a POST on DataForSEO's standard queue ($0.0006 a check, so $0.029 a keyword for 7×7). It
// records the client's rank at each point and the businesses ranked there, so any competitor's rank at every point can be read
// back ("who owns the map").
//
//   - Needs the shop's pin CONFIRMED by the user (Client → Location): the grid is centered on it. No pin, no scan.
//   - Never starts on its own: a person starts a scan (cost shown first, a second click), or switches a keyword's weekly scan
//     on (OFF by default, cost shown). Every scan is reserved through the spend guard BEFORE any check is posted.
//   - A scan takes minutes (the standard queue), so it runs in the background and the app polls it.
//   - A point whose check failed is kept, flagged, and left out of every number. Nothing here deletes.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { GRID_DEPTH, gridPoints, normalizeGrid, pointCoordinate, scanCost } from "../src/lib/grid/geometry.ts";
import { allMetrics, clientMetrics, deltaOf } from "../src/lib/grid/metrics.ts";
import { isOwnListing } from "../src/lib/gbp/compare.ts";
import { confirmedHome } from "../src/lib/serp/point.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { rosterKey } from "../src/lib/rank/types.ts";

const DAY = 86_400_000;
const BATCH = 100;
/** Scans a weekly pass starts at most. */
const SCANS_PER_PASS = 6;
const WEEK_MS = 7 * DAY - 60 * 60_000;
/** After a failed weekly scan: wait a day, and stop after this many failures in a row (a person looks, then scans by hand). */
const FAIL_WAIT_MS = DAY;
const MAX_FAILS_IN_A_ROW = 2;

/**
 * Is a keyword's weekly scan due? Reads its newest scans: nothing while one is running; not within a week of the last one that worked;
 * after a failure, not for a day; and not at all after two failures in a row (it would be buying the same broken scan again).
 */
export function weeklyDue(scans, now) {
  if (scans.some((s) => s.status === "running")) return { due: false, why: "running" };
  const ok = scans.find((s) => s.status === "done" || s.status === "partial");
  const failsSince = scans.filter((s) => s.status === "failed" && (!ok || s.startedAt > ok.startedAt));
  if (failsSince.length >= MAX_FAILS_IN_A_ROW) return { due: false, why: "failed", stopped: true };
  if (failsSince.length && now - failsSince[0].startedAt < FAIL_WAIT_MS) return { due: false, why: "backoff" };
  if (ok && now - ok.startedAt < WEEK_MS) return { due: false, why: "fresh" };
  return { due: true };
}
const letters = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The key a business is known by in a scan: its Google cid, else its place id, else its name. */
export const bizKey = (it) => (it.cid ? String(it.cid) : it.placeId ? String(it.placeId) : `n:${letters(it.title)}`);

const identityOf = (project) => ({
  domain: projectDomain(project) ?? null,
  names: [project.business?.gmbName, project.business?.legalName, project.name].filter(Boolean),
  cid: project.homePoint?.cid ?? null,
});

/** A scan's numbers as the API shows them: the client's four, and the leaders (businesses by share of the top 3). */
export function scanSummary(store, scan, { leaders = 0 } = {}) {
  const { points, businesses } = store.scanPoints(scan.id);
  const metrics = clientMetrics(points);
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
export function createGridScanner({ store, spend, maps, now = Date.now, log = console }) {
  const inflight = new Map(); // scanId → promise
  const busy = new Set(); // `${client}|${keyword}` being scanned

  /** What a scan would be, and what it costs: nothing is called or spent. */
  function plan(project, keywords, overrides = {}) {
    const cfg = normalizeGrid({ ...(project.mapGrid ?? {}), ...overrides });
    const kws = [...new Set(keywords.map((k) => String(k).trim()).filter(Boolean))];
    const home = confirmedHome(project);
    const cost = scanCost(cfg, kws.length);
    if (!home) return { ok: false, code: "no-pin", reason: "Confirm the shop's pin first (Client → Location): the grid is centered on it.", cfg, keywords: kws, cost };
    if (!kws.length) return { ok: false, code: "no-keywords", reason: "Pick at least one keyword.", cfg, keywords: kws, cost };
    return { ok: true, home: { lat: home.lat, lng: home.lng }, cfg, keywords: kws, cost };
  }

  /** Run one keyword's scan to the end: every point, in batches of 100, then store and close it. */
  async function execute(project, scan, cfg, keyword, device) {
    const id = identityOf(project);
    const pts = gridPoints(scan.center, cfg);
    const searchPlaces = project.mapsSchedule?.searchPlaces === false ? { searchPlaces: false } : {};
    const out = [];
    const businesses = new Map();
    let failed = 0;
    for (let i = 0; i < pts.length; i += BATCH) {
      const chunk = pts.slice(i, i + BATCH);
      const req = chunk.map((p) => ({ id: `${p.row}:${p.col}`, keyword, locationCoordinate: pointCoordinate(p, cfg), device, depth: GRID_DEPTH, ...searchPlaces }));
      let results;
      try {
        results = await maps(req);
      } catch (e) {
        results = req.map((r) => ({ id: r.id, error: String(e?.message || e) }));
      }
      const byId = new Map((results ?? []).map((r) => [String(r.id), r]));
      for (const p of chunk) {
        const r = byId.get(`${p.row}:${p.col}`);
        if (!r || r.error) {
          failed++;
          out.push({ ...p, rank: null, top: [], suspect: r?.error ? `the check failed: ${r.error}` : "no answer came back for this point" });
          continue;
        }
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
          if (!businesses.has(key)) businesses.set(key, { key, title: it.title ?? null, domain: it.domain ?? null });
          if (rank == null && isOwnListing(it, id)) rank = it.rankGroup;
        }
        out.push({ ...p, rank, top });
      }
    }
    store.addGridPoints(scan.id, out, [...businesses.values()]);
    const ok = out.length - failed;
    store.finishScan(scan.id, { status: ok === 0 ? "failed" : failed ? "partial" : "done", finishedAt: now(), error: failed ? `${failed} of ${out.length} points had no usable answer` : null });
  }

  /**
   * Start scans (one per keyword), each reserved through the spend guard first. Returns at once: the scans run in the
   * background and are read back with `store.scansOf` / `scanSummary`. `source`: "manual" | "schedule" | "claude".
   */
  async function start(project, keywords, overrides = {}, { source = "manual", device = "desktop" } = {}) {
    const pl = plan(project, keywords, overrides);
    if (!pl.ok) return pl;
    if (maps.available?.() === false) return { ok: false, code: "no-key", reason: "No DataForSEO key on this server.", cfg: pl.cfg, keywords: pl.keywords, cost: pl.cost };
    const started = [];
    let spent = 0;
    for (const keyword of pl.keywords) {
      const key = `${project.id}|${rosterKey(keyword)}`;
      if (busy.has(key)) continue; // already scanning it
      busy.add(key); // before the reserve: two starts at once must not both pass
      const verdict = await spend.reserve({ dataforseoUsd: pl.cost.perKeywordUsd });
      if (!verdict.ok) {
        busy.delete(key);
        return { ok: started.length > 0, code: "spend-ceiling", reason: verdict.reason || "the daily DataForSEO spend ceiling", started, costUsd: +spent.toFixed(6), cfg: pl.cfg, cost: pl.cost };
      }
      spent += pl.cost.perKeywordUsd;
      const scan = { id: `gs_${now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`, center: pl.home };
      store.createScan({ id: scan.id, client: project.id, keyword, center: pl.home, size: pl.cfg.size, spacing: pl.cfg.spacingMiles, zoom: pl.cfg.zoom, device, startedAt: now(), cost: pl.cost.perKeywordUsd, source });
      const p = execute(project, scan, pl.cfg, keyword, device)
        .catch((e) => {
          log.warn?.(`[grid] scan ${scan.id}: ${e?.message || e}`);
          try {
            store.finishScan(scan.id, { status: "failed", finishedAt: now(), error: String(e?.message || e) });
          } catch {
            /* the store is closed */
          }
        })
        .finally(() => {
          busy.delete(key);
          inflight.delete(scan.id);
        });
      inflight.set(scan.id, p);
      started.push({ id: scan.id, keyword });
    }
    return { ok: true, started, costUsd: +spent.toFixed(6), cfg: pl.cfg, cost: pl.cost };
  }

  return {
    plan,
    start,
    /** Wait for every scan in flight (tests, shutdown). */
    async idle() {
      await Promise.all([...inflight.values()]);
    },
    inflight: () => inflight.size,
    /** A scan left "running" by a restart can never finish. */
    sweepStale(olderThanMs = 3 * 60 * 60_000) {
      return store.failStaleScans(now() - olderThanMs);
    },
    /**
     * The weekly pass: for each client with keywords on the weekly switch (project.mapGrid.weekly) and a confirmed pin, start a
     * scan for each keyword last scanned a week or more ago. At most a few a pass. Adds `run.grid`.
     */
    async run(tables, run, { projectId = null } = {}) {
      const projects = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && p.mapGrid?.weekly?.length && (!projectId || p.id === projectId));
      if (!projects.length) return;
      const out = { scans: 0, costUsd: 0 };
      for (const p of projects) {
        if (!confirmedHome(p)) continue;
        for (const kw of p.mapGrid.weekly) {
          if (out.scans >= SCANS_PER_PASS || out.stopped) break;
          const d = weeklyDue(store.recentScans(p.id, kw), now());
          if (d.stopped) (out.gaveUp ??= []).push(kw);
          if (!d.due) continue;
          const device = (tables.trackedKeyword || []).find((k) => k.projectId === p.id && rosterKey(k.query) === rosterKey(kw))?.device ?? "desktop";
          const r = await start(p, [kw], {}, { source: "schedule", device });
          if (r.started?.length) {
            out.scans += r.started.length;
            out.costUsd = +(out.costUsd + (r.costUsd ?? 0)).toFixed(6);
          }
          if (r.code === "spend-ceiling" || r.code === "no-key") out.stopped = r.reason;
        }
      }
      if (out.scans || out.stopped || out.gaveUp) run.grid = out;
      if (out.costUsd) run.costUsd = +((run.costUsd ?? 0) + out.costUsd).toFixed(6);
    },
    deltaOf,
  };
}
