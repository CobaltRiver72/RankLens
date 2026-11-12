// Phase L2, the local map grid (docs/LOCAL-AND-AI-PLAN.md): the geometry, the four numbers, a scan that needs the user's confirmed pin,
// is priced first, reserved through the spend guard before any check is posted, runs in the background, and never starts on its own
// except for keywords on the weekly switch. Throwaway data only: a fake maps function and a fake spend ceiling. No paid call is made.
// Run: node test/grid_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_GRID, GRID_DEPTH, gridPoints, gridSpanMiles, normalizeGrid, pointCoordinate, scanCost } from "../src/lib/grid/geometry.ts";
import { allMetrics, BAND_COLOR, changeBetween, clientMetrics, deltaOf, metricsOver, rankBand, rankIn } from "../src/lib/grid/metrics.ts";
import { distanceKm } from "../src/lib/serp/point.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGridScanner, bizKey, weeklyDue } from "../server/gridScanner.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };

// --- the geometry ----------------------------------------------------------------------------------------------
{
  assert.deepEqual(DEFAULT_GRID, { size: 7, spacingMiles: 1, zoom: 12 });
  const pts = gridPoints(HOME, DEFAULT_GRID);
  assert.equal(pts.length, 49);
  const mid = pts.find((p) => p.row === 3 && p.col === 3);
  assert.deepEqual([mid.lat, mid.lng], [HOME.lat, HOME.lng], "the shop is the middle point");
  const nw = pts.find((p) => p.row === 0 && p.col === 0);
  const se = pts.find((p) => p.row === 6 && p.col === 6);
  assert.ok(nw.lat > mid.lat && nw.lng < mid.lng, "row 0 is the northern edge, column 0 the western");
  assert.ok(se.lat < mid.lat && se.lng > mid.lng);
  const east = pts.find((p) => p.row === 3 && p.col === 4);
  assert.ok(Math.abs(distanceKm(mid, east) / 1.609344 - 1) < 0.02, "neighbours are a mile apart (east-west)");
  const south = pts.find((p) => p.row === 4 && p.col === 3);
  assert.ok(Math.abs(distanceKm(mid, south) / 1.609344 - 1) < 0.02, "and north-south");
  assert.equal(gridPoints(HOME, { size: 5, spacingMiles: 2, zoom: 14 }).length, 25);
  assert.equal(gridPoints(HOME, { size: 9, spacingMiles: 0.5, zoom: 14 }).length, 81);
  assert.equal(gridPoints({ lat: 0, lng: 0 }, DEFAULT_GRID).length, 0, "no real center, no grid");
  assert.deepEqual(normalizeGrid({ size: 8, spacingMiles: 99, zoom: 40 }), { size: 7, spacingMiles: 10, zoom: 12 }, "an even size, a huge spacing and a wild zoom are made safe");
  assert.deepEqual(normalizeGrid({ size: 5, spacingMiles: 0.01 }), { size: 5, spacingMiles: 0.1, zoom: 12 }, "the smallest spacing is 0.1 mile");
  assert.equal(pointCoordinate(mid, DEFAULT_GRID), "26.1421,-81.7948,12z");
  assert.equal(gridSpanMiles(DEFAULT_GRID), 6);
  assert.deepEqual(scanCost(DEFAULT_GRID, 1), { points: 49, checks: 49, usd: 0.0294, perKeywordUsd: 0.0294 }, "the plan's $0.029 a keyword for 7×7");
  assert.equal(scanCost(DEFAULT_GRID, 16).usd, 0.4704);
  assert.equal(scanCost({ size: 9, spacingMiles: 1, zoom: 14 }, 2).checks, 162);
  ok("geometry: 7×7 a mile apart with the shop in the middle, north-west first; sizes, spacing and zoom made safe; $0.029 a keyword");
}

// --- the four numbers ------------------------------------------------------------------------------------------
{
  const P = (row, col, rank, top = [], suspect) => ({ row, col, lat: 0, lng: 0, rank, top, ...(suspect ? { suspect } : {}) });
  const pts = [P(0, 0, 1), P(0, 1, 3), P(1, 0, 8), P(1, 1, null), P(2, 0, 15), P(2, 1, 2, [], "the check failed")];
  const m = clientMetrics(pts);
  assert.equal(m.points, 5, "a failed point is left out of every number");
  assert.equal(m.avgRank, 6.8, "(1+3+8+15)/4 over the points where it was found");
  assert.equal(m.avgTotalRank, 9.6, "(1+3+8+21+15)/5: not found counts as 21");
  assert.equal(m.shareTop3, 40, "2 of 5 points");
  assert.equal(m.foundAt, 80, "4 of 5 points");
  assert.deepEqual(clientMetrics([]), { points: 0, avgRank: null, avgTotalRank: null, shareTop3: null, foundAt: null });
  assert.deepEqual(clientMetrics([P(0, 0, null)]), { points: 1, avgRank: null, avgTotalRank: 21, shareTop3: 0, foundAt: 0 });
  assert.equal(rankIn(["a", "b", "c"], "b"), 2);
  assert.equal(rankIn(["a"], "z"), null);
  const lists = [P(0, 0, 2, ["r1", "me", "x"]), P(0, 1, 1, ["me", "r1"]), P(1, 0, null, ["r1", "x"]), P(1, 1, null, ["x", "r1"])];
  const all = allMetrics(lists);
  assert.equal(all[0].key, "r1", "the competitor that owns the map comes first");
  assert.deepEqual([all[0].shareTop3, all[0].foundAt, all[0].avgRank], [100, 100, 1.5]);
  assert.equal(all.find((a) => a.key === "me").shareTop3, 50);
  assert.equal(metricsOver(lists, (p) => rankIn(p.top, "x")).foundAt, 75);
  assert.deepEqual([rankBand(1), rankBand(3), rankBand(4), rankBand(10), rankBand(11), rankBand(20), rankBand(null)], ["top3", "top3", "top10", "top10", "top20", "top20", "none"]);
  assert.equal(BAND_COLOR.top3, "#16a34a");
  const ch = changeBetween([P(0, 0, 5), P(0, 1, null), P(1, 0, 2), P(1, 1, 4, [], "bad")], [P(0, 0, 3), P(0, 1, 9), P(1, 0, null), P(1, 1, 1), P(2, 2, 1)]);
  assert.deepEqual(ch.map((c) => [c.row, c.col, c.change, c.gone, c.arrived]), [[0, 0, -2, false, false], [0, 1, null, false, true], [1, 0, null, true, false]], "matched by row and column; a point that failed before, or is new, has no change");
  assert.deepEqual(deltaOf({ points: 49, avgRank: 5, avgTotalRank: 8, shareTop3: 20, foundAt: 70 }, { points: 49, avgRank: 4, avgTotalRank: 6.5, shareTop3: 31, foundAt: 74 }), { shareTop3: 11, avgTotalRank: -1.5, avgRank: -1, foundAt: 4 });
  assert.equal(deltaOf(null, m), null);
  ok("the four numbers: average rank, average total rank (not found = 21), share of top 3, found at; per competitor; changes between scans; failed points left out");
}

// --- the scanner ------------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-grid-"));
const P0 = { id: "p", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", business: { gmbName: "So Fresh Test Detailers" } };
const confirmed = { ...P0, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
function fakeMaps({ failRow = null, down = false } = {}) {
  const calls = [];
  const fn = async (items) => {
    calls.push(items);
    if (down) throw new Error("DataForSEO is down");
    return items.map((it) => {
      const [row, col] = it.id.split(":").map(Number);
      if (failRow === row) return { id: it.id, error: "timeout" };
      // The shop wins the middle, the rival owns the east side, nobody finds the shop in the far south-west.
      const list = [];
      if (col >= 5) list.push({ type: "maps", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", cid: "9" });
      if (!(row >= 5 && col <= 1)) list.push({ type: "maps", rankGroup: list.length + 1, title: "So Fresh Test Detailers", domain: "sofresh.invalid", cid: "42" });
      list.push({ type: "maps", rankGroup: list.length + 1, title: "Garage Guy", cid: "5" });
      // Enough businesses to rank against: fewer than five is a thin answer, left out of the numbers.
      while (list.length < 5) list.push({ type: "maps", rankGroup: list.length + 1, title: `Filler ${list.length}`, cid: `f${list.length}` });
      return { id: it.id, items: list, itemTypes: ["maps"], proof: {} };
    });
  };
  fn.available = () => true;
  fn.calls = calls;
  return fn;
}
{
  const store = (await openMarketStore(path.join(dir, "g.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  let ceiling = false;
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return ceiling ? { ok: false, reason: "daily DataForSEO ceiling reached" } : { ok: true }; } };
  const maps = fakeMaps();
  const scanner = createGridScanner({ preflight: false, store, spend, maps, now: () => clock });

  // No confirmed pin, no scan: and nothing is reserved or posted.
  const noPin = scanner.plan({ ...P0, homePoint: { ...HOME, source: "gbp" } }, ["auto detailing"]);
  assert.equal(noPin.ok, false);
  assert.equal(noPin.code, "no-pin");
  assert.match(noPin.reason, /Confirm the shop's pin first \(Client → Location\)/);
  assert.equal((await scanner.start({ ...P0 }, ["auto detailing"])).code, "no-pin");
  assert.equal(reserved.length + maps.calls.length, 0);
  assert.equal(scanner.plan(confirmed, []).code, "no-keywords");

  // The plan: the cost first.
  const pl = scanner.plan(confirmed, ["auto detailing near me", "ceramic coating"], { size: 5 });
  assert.equal(pl.ok, true);
  assert.deepEqual(pl.cost, { points: 25, checks: 50, usd: 0.03, perKeywordUsd: 0.015 });
  assert.equal(reserved.length, 0, "planning spends nothing");

  // A scan: reserved BEFORE any check is posted, then it runs in the background.
  const r = await scanner.start(confirmed, ["auto detailing near me"]);
  assert.equal(r.ok, true);
  assert.deepEqual(reserved, [0.0294], "one reservation per keyword, $0.029 for 7×7");
  assert.equal(r.started.length, 1);
  assert.equal(store.scansOf("p")[0].status === "running" || store.scansOf("p")[0].status === "done", true);
  await scanner.idle();
  const sc = store.scansOf("p")[0];
  assert.equal(sc.status, "done");
  assert.equal(sc.keyword, "auto detailing near me");
  assert.deepEqual([sc.size, sc.spacingMiles, sc.zoom], [7, 1, 12]);
  assert.deepEqual(sc.center, HOME);
  assert.equal(maps.calls.length, 1, "49 points fit in one POST of 100");
  const req = maps.calls[0];
  assert.equal(req.length, 49);
  assert.deepEqual(req[24], { id: "3:3", keyword: "auto detailing near me", locationCoordinate: "26.1421,-81.7948,12z", device: "desktop", depth: GRID_DEPTH });
  const { points, businesses } = store.scanPoints(sc.id);
  assert.equal(points.length, 49);
  const at = (row, col) => points.find((p) => p.row === row && p.col === col);
  assert.equal(at(3, 3).rank, 1, "the shop is #1 at its own door");
  assert.equal(at(3, 5).rank, 2, "the rival owns the east side: the shop is #2 there");
  assert.equal(at(5, 0).rank, null, "not found in the far south-west");
  assert.deepEqual(at(3, 5).top.slice(0, 3), ["9", "42", "5"]);
  assert.equal(businesses["9"].title, "Rival Detailing");
  assert.equal(bizKey({ cid: "7" }), "7");
  assert.equal(bizKey({ placeId: "ChIJ" }), "ChIJ");
  assert.equal(bizKey({ title: "No Id Shop" }), "n:noidshop");
  const m = clientMetrics(points);
  assert.equal(m.points, 49);
  assert.ok(m.foundAt > 80 && m.foundAt < 100 && m.shareTop3 > 50);
  const lead = allMetrics(points)[0];
  assert.equal(lead.key, "5", "Garage Guy is in the top 3 at every point in this fake world, so it owns the map");
  assert.equal(lead.shareTop3, 100);
  ok("a scan: needs the confirmed pin; priced first; reserved before any check is posted; 49 coordinates in one POST; the shop's rank and the businesses at every point");

  // The same keyword is not scanned twice at once.
  clock += 3_600_000;
  const slow = createGridScanner({ preflight: false, store, spend, maps: Object.assign(async (items) => { await new Promise((r) => setTimeout(r, 30)); return fakeMaps()(items); }, { available: () => true }), now: () => clock });
  const a = await slow.start(confirmed, ["ceramic coating"]);
  const b = await slow.start(confirmed, ["ceramic coating"]);
  assert.equal(a.started.length, 1);
  assert.equal(b.started.length, 0, "already being scanned");
  await slow.idle();

  // A point that failed is kept, flagged, and left out of the numbers.
  clock += DAY;
  const partial = createGridScanner({ preflight: false, store, spend, maps: fakeMaps({ failRow: 0 }), now: () => clock });
  await partial.start(confirmed, ["partial kw"]);
  await partial.idle();
  const ps = store.scansOf("p", { keyword: "partial kw" })[0];
  assert.equal(ps.status, "partial");
  assert.match(ps.error, /7 of 49 points had no usable answer/);
  const pp = store.scanPoints(ps.id).points;
  assert.equal(pp.filter((p) => p.suspect).length, 7);
  assert.equal(clientMetrics(pp).points, 42);

  // DataForSEO down: every point fails, the scan is failed (and the cost reserved is on the record).
  const down = createGridScanner({ preflight: false, store, spend, maps: fakeMaps({ down: true }), now: () => clock });
  await down.start(confirmed, ["down kw"]);
  await down.idle();
  assert.equal(store.scansOf("p", { keyword: "down kw" })[0].status, "failed");

  // The daily ceiling stops it before anything is posted; no key says so.
  ceiling = true;
  const calls = maps.calls.length;
  const stopped = await scanner.start(confirmed, ["over the ceiling"]);
  assert.equal(stopped.code, "spend-ceiling");
  assert.match(stopped.reason, /ceiling/);
  assert.equal(maps.calls.length, calls);
  assert.equal(store.scansOf("p", { keyword: "over the ceiling" }).length, 0, "no scan record for one that was never started");
  ceiling = false;
  const noKey = await createGridScanner({ preflight: false, store, spend, maps: Object.assign(async () => [], { available: () => false }) }).start(confirmed, ["k"]);
  assert.equal(noKey.code, "no-key");

  // A restart leaves a scan "running": it is marked, never left spinning.
  store.createScan({ id: "stale", client: "p", keyword: "stale kw", center: HOME, size: 7, spacing: 1, zoom: 14, device: "desktop", startedAt: clock - 5 * 3_600_000, cost: 0.03 });
  assert.equal(scanner.sweepStale(3 * 3_600_000), 1);
  assert.equal(store.scansOf("p", { keyword: "stale kw" })[0].status, "failed");
  ok("one scan per keyword at a time; a failed point is flagged and left out; all points failing is a failed scan; the ceiling and a missing key stop it before anything is posted; a scan left running by a restart is closed");
}


// --- the review's findings (docs/REVIEW-2026-10-07-ai1-grid.md): a failed weekly scan is never re-bought in a loop ---------------------
{
  const H = 3_600_000;
  const now = Date.parse("2026-10-14T12:00:00Z");
  const S = (status, ago) => ({ id: `${status}${ago}`, status, startedAt: now - ago * H });
  assert.equal(weeklyDue([], now).due, true, "never scanned: due");
  assert.equal(weeklyDue([S("done", 24)], now).due, false, "scanned yesterday");
  assert.equal(weeklyDue([S("done", 7 * 24)], now).due, true, "a week later");
  assert.equal(weeklyDue([S("running", 1), S("done", 9 * 24)], now).why, "running", "one is running: not again");
  assert.equal(weeklyDue([S("failed", 1), S("done", 9 * 24)], now).why, "backoff", "a failure waits a day");
  assert.equal(weeklyDue([S("failed", 26), S("done", 9 * 24)], now).due, true, "then it may try once more");
  const two = weeklyDue([S("failed", 26), S("failed", 50), S("done", 9 * 24)], now);
  assert.deepEqual([two.due, two.stopped], [false, true], "two failures in a row: it stops, a person looks");
  assert.equal(weeklyDue([S("failed", 26), S("failed", 50)], now).stopped, true, "never succeeded, failing: it stops too");
  assert.equal(weeklyDue([S("failed", 26), S("done", 30), S("failed", 400)], now).due, false, "old failures before the last good scan do not count (fresh scan 30 h ago)");
  assert.equal(weeklyDue([S("failed", 26), S("done", 8 * 24), S("failed", 9 * 24)], now).due, true, "failures before the last good scan are forgotten");

  // Through the scanner: a scan that fails is not bought again every pass.
  const store = (await openMarketStore(path.join(dir, "loop.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const scanner = createGridScanner({ preflight: false, store, spend, maps: fakeMaps({ down: true }), now: () => clock });
  const proj = { ...confirmed, mapGrid: { weekly: ["auto detailing"], size: 5 } };
  const pass = async () => {
    const r = {};
    await scanner.run({ project: [proj], trackedKeyword: [] }, r, {});
    await scanner.idle();
    return r;
  };
  assert.equal((await pass()).grid.scans, 1, "the first try");
  assert.equal(store.scansOf("p")[0].status, "failed");
  for (let i = 0; i < 20; i++) {
    clock += 15 * 60_000; // the scheduler's tick
    await pass();
  }
  assert.equal(reserved.length, 1, "20 more passes in the next 5 hours bought nothing");
  clock += DAY;
  assert.equal((await pass()).grid.scans, 1, "a day later: one more try");
  clock += 3 * DAY;
  const r3 = await pass();
  assert.equal(r3.grid?.scans ?? 0, 0, "two failures in a row: it stops");
  assert.deepEqual(r3.grid.gaveUp, ["auto detailing"], "and says so");
  assert.equal(reserved.length, 2);
  ok("a failed weekly scan waits a day, tries once more, then stops and says so: it is never re-bought every 15 minutes");

  // Two starts at once buy one scan.
  const s2 = (await openMarketStore(path.join(dir, "race.sqlite"))).store;
  const slowSpend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); await new Promise((r) => setTimeout(r, 25)); return { ok: true }; } };
  const racer = createGridScanner({ preflight: false, store: s2, spend: slowSpend, maps: fakeMaps(), now: () => clock });
  const before = reserved.length;
  const [a, b] = await Promise.all([racer.start(confirmed, ["race kw"]), racer.start(confirmed, ["race kw"])]);
  await racer.idle();
  assert.equal(a.started.length + b.started.length, 1, "only one of two simultaneous starts runs");
  assert.equal(reserved.length - before, 1, "and only one is paid for");

  // A rank read from a scan is the rank Google gave, even where a result is missing or repeated.
  const s3 = (await openMarketStore(path.join(dir, "pos.sqlite"))).store;
  const gappy = async (items) => items.map((it) => ({ id: it.id, items: [{ type: "maps", rankGroup: 1, title: "Alpha", cid: "A" }, { type: "maps", rankGroup: 2, title: "Alpha again", cid: "A" }, { type: "maps", rankGroup: 4, title: "So Fresh Test Detailers", domain: "sofresh.invalid", cid: "42" }, { type: "maps", rankGroup: 5, title: "Echo", cid: "E" }], itemTypes: ["maps"] }));
  gappy.available = () => true;
  const gs = createGridScanner({ preflight: false, store: s3, spend, maps: gappy, now: () => clock });
  await gs.start({ ...confirmed, mapGrid: { size: 5 } }, ["gap kw"]);
  await gs.idle();
  const gp = s3.scanPoints(s3.scansOf("p")[0].id).points[0];
  assert.deepEqual(gp.top, ["A", "", "", "42", "E"], "the slot is the rank: a repeat and a gap do not shift the ones after");
  assert.equal(gp.rank, 4);
  assert.equal(rankIn(gp.top, "E"), 5, "a competitor's rank is read right");
  assert.equal(rankIn(gp.top, "42"), gp.rank, "and agrees with the client's own");
  assert.match(String(gp.suspect), /thin answer/, "three businesses is a thin answer: kept, and left out of the numbers");
  assert.deepEqual(allMetrics([{ ...gp, suspect: undefined }]).map((m) => m.key).sort(), ["42", "A", "E"], "an empty slot is not a business");
  ok("two starts at once buy one scan; a rank read from a scan is the rank Google gave, with gaps and repeats");
}

// --- the weekly switch ----------------------------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "w.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const maps = fakeMaps();
  const scanner = createGridScanner({ preflight: false, store, spend, maps, now: () => clock });
  const proj = (extra = {}) => ({ ...confirmed, ...extra });
  const run = async (project) => {
    const r = {};
    await scanner.run({ project: [project], trackedKeyword: [{ projectId: "p", query: "auto detailing", device: "mobile", status: "active" }] }, r, {});
    await scanner.idle();
    return r;
  };
  // OFF: no weekly keywords, nothing is scanned or priced.
  assert.equal((await run(proj())).grid, undefined);
  assert.equal((await run(proj({ mapGrid: { weekly: [] } }))).grid, undefined);
  assert.equal(reserved.length + maps.calls.length, 0, "a client with nothing on the weekly switch is never scanned");
  // ON for a keyword: scanned, from the keyword's own device.
  const on = proj({ mapGrid: { weekly: ["Auto Detailing"], size: 5 } });
  let r = await run(on);
  assert.equal(r.grid.scans, 1);
  assert.equal(maps.calls[0][0].device, "mobile");
  assert.equal(maps.calls[0].length, 25, "the client's own grid size");
  assert.equal(store.scansOf("p")[0].source, "schedule");
  // Not again within the week; again after it.
  clock += 3 * DAY;
  assert.equal((await run(on)).grid, undefined);
  clock += 4 * DAY + 3_600_000;
  assert.equal((await run(on)).grid.scans, 1);
  // Without a confirmed pin, the weekly switch does nothing.
  assert.equal((await run({ ...on, homePoint: { ...HOME, source: "gbp" } })).grid, undefined);
  // The scheduler runs it after its Google passes.
  const vault = { tables: { project: [on], trackedKeyword: [] }, async read(names) { return { mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, this.tables[n] || []])) }; }, async patch() { return { ok: true, status: 200, body: { ok: true, mtimeMs: 2 } }; } };
  const seen = [];
  const sched = createRankScheduler({ vault, store, spend, serp: async () => [], grid: { async run(t, run, o) { seen.push(o); run.grid = { scans: 0 }; } }, stateFile: path.join(dir, "sch.json"), now: () => clock });
  assert.equal((await sched.run()).grid.scans, 0);
  assert.equal(seen.length, 1);
  ok("the weekly switch: nothing for a client with none; a scan a week for the keywords on it, from the keyword's device, at the client's grid size; none without the confirmed pin");
}

// --- the routes -------------------------------------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "r.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const scanner = createGridScanner({ preflight: false, store, spend, maps: fakeMaps(), now: () => clock });
  let project = { ...P0, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
  const sent = [];
  const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend, grid: scanner, readProject: async (id) => (id === "p" ? project : null), now: () => clock });
  const call = async (method, url) => {
    sent.length = 0;
    await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
    return sent[0];
  };
  const pl = await call("GET", "/api/market/grid/plan?client=p&keywords=auto%20detailing|ceramic&size=5");
  assert.equal(pl.status, 200);
  assert.equal(pl.body.canScan, true);
  assert.deepEqual(pl.body.cost, { points: 25, checks: 50, usd: 0.03, perKeywordUsd: 0.015 });
  const dry = await call("POST", "/api/market/grid/scan?client=p&keywords=auto%20detailing");
  assert.equal(dry.status, 200);
  assert.equal(dry.body.dryRun, true);
  assert.equal(reserved.length, 0, "without confirm=1 nothing is reserved or posted");
  const go = await call("POST", "/api/market/grid/scan?client=p&keywords=auto%20detailing&confirm=1");
  assert.equal(go.status, 202);
  assert.equal(go.body.started.length, 1);
  assert.deepEqual(reserved, [0.0294]);
  await scanner.idle();
  clock += 8 * DAY;
  project = { ...project, mapGrid: { weekly: ["auto detailing"] } };
  await call("POST", "/api/market/grid/scan?client=p&keywords=auto%20detailing&confirm=1");
  await scanner.idle();
  const list = await call("GET", "/api/market/grid/scans?client=p");
  assert.equal(list.body.scans.length, 2);
  assert.deepEqual(list.body.config, { size: 7, spacingMiles: 1, zoom: 12, weekly: ["auto detailing"], scheduled: [{ keyword: "auto detailing", cadence: "weekly" }] }, "an old weekly list reads as weekly");
  const newest = list.body.scans[0];
  assert.equal(newest.metrics.points, 49);
  assert.ok(newest.previousId && newest.change, "the change since the scan before");
  assert.equal(newest.change.shareTop3, 0, "the same fake world: no change");
  const one = await call("GET", `/api/market/grid/scan?client=p&id=${newest.id}`);
  assert.equal(one.body.points.length, 49);
  assert.equal(one.body.metrics.points, 49);
  assert.ok(one.body.leaders.length >= 2);
  assert.ok(one.body.leaders.some((l) => l.name === "Rival Detailing"));
  assert.equal(one.body.previous.scan.id, newest.previousId);
  assert.equal((await call("GET", "/api/market/grid/scan?client=p&id=nope")).status, 404);
  // No confirmed pin: refused, with the reason.
  project = { ...P0 };
  const refused = await call("POST", "/api/market/grid/scan?client=p&keywords=x&confirm=1");
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /Confirm the shop's pin first/);
  assert.equal((await call("GET", "/api/market/grid/plan?client=p&keywords=x")).body.canScan, false);
  ok("routes: plan and a dry run spend nothing; confirm starts it (202) and reserves $0.029; scans listed with their numbers and the change; one scan with who owns the map; no pin refused with the reason");
}

console.log("grid_check: all passed");
