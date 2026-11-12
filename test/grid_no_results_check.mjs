// "Google Maps lists no businesses here" is an ANSWER, not a failure (Fick's Detailing, 'tesla ppf near me', 3 Nov 2026: 81 of 81 points empty, the
// same scan bought three times in a day). A scan like that is stored `no_results`: kept, never counted as a failure, not bought again for 90 days (the
// schedule, the app and Claude), shown in plain words, and it breaks nothing that reads scans (the numbers read "nothing", never NaN).
// Throwaway data only: fake Maps answers, a fake spend ceiling. No paid call is made.
// Run: node test/grid_no_results_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGridScanner, gaveUpOf, scanSummary } from "../server/gridScanner.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { clientMetrics, allMetrics } from "../src/lib/grid/metrics.ts";
import { gridScanDue } from "../src/lib/grid/schedule.ts";
import { NO_BUSINESSES_REASON, NO_BUSINESSES_TEXT, NO_RESULTS_RETRY_DAYS, NO_RESULTS_STATUS, isNoResultsGrid, noResultsClaudeText, noResultsHold, noResultsPageText, noResultsRetryText } from "../src/lib/grid/noResults.ts";
import { keywordOptions } from "../src/lib/grid/keywordStatus.ts";
import { planServiceSize } from "../src/lib/grid/sizePlan.ts";
import { entriesFromScans } from "../src/lib/changelog/merge.ts";
import { gridPoints } from "../src/lib/grid/geometry.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const KW = "tesla ppf near me";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-noresults-"));
const P0 = { id: "p", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", business: { gmbName: "So Fresh Test Detailers" } };
const confirmed = { ...P0, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
const finite = (m) => Object.values(m).every((v) => v === null || (typeof v === "number" && Number.isFinite(v)));

/** Maps answers: `emptyRows` = rows where Google lists no businesses at all; the rest list five businesses with the shop at #2. */
function fakeMaps({ emptyRows = "all" } = {}) {
  const fn = async (items) => {
    fn.calls.push(items);
    return items.map((it) => {
      const [row] = it.id.split(":").map(Number);
      if (emptyRows === "all" || emptyRows.includes(row)) return { id: it.id, items: [], itemTypes: [], proof: {} };
      const list = [{ type: "maps", rankGroup: 1, title: "Rival", cid: "9" }, { type: "maps", rankGroup: 2, title: "So Fresh Test Detailers", domain: "sofresh.invalid", cid: "42" }];
      while (list.length < 5) list.push({ type: "maps", rankGroup: list.length + 1, title: `Filler ${list.length}`, cid: `f${list.length}` });
      return { id: it.id, items: list, itemTypes: ["maps"], proof: {} };
    });
  };
  fn.available = () => true;
  fn.calls = [];
  return fn;
}

// --- 1. the pure rules ------------------------------------------------------------------------------------------------------------
{
  const pts = (empty, total) => Array.from({ length: total }, (_, i) => ({ suspect: i < empty ? NO_BUSINESSES_REASON : null }));
  assert.equal(isNoResultsGrid(pts(81, 81), 81), true);
  assert.equal(isNoResultsGrid(pts(77, 81), 81), true, "nearly every point (95%)");
  assert.equal(isNoResultsGrid(pts(76, 81), 81), false);
  assert.equal(isNoResultsGrid([], 81), false, "no points stored is not an answer");
  assert.equal(isNoResultsGrid(pts(0, 81), 81), false);
  assert.equal(isNoResultsGrid(pts(5, 0), 0), false, "a grid of 0 points never divides by zero");
  const T = Date.parse("2026-11-03T12:00:00Z");
  assert.equal(noResultsHold([{ status: "no_results", startedAt: T }], T + DAY).expired, false);
  assert.equal(noResultsHold([{ status: "no_results", startedAt: T }], T + NO_RESULTS_RETRY_DAYS * DAY).expired, true, "after 90 days it may be tried once more");
  assert.equal(noResultsHold([{ status: "done", startedAt: T + DAY }, { status: "no_results", startedAt: T }], T + 2 * DAY), null, "a newer good scan clears it");
  assert.equal(noResultsHold([{ status: "failed", startedAt: T + DAY }, { status: "no_results", startedAt: T }], T + 2 * DAY)?.at, T, "a failure after it does not hide it");
  assert.equal(noResultsHold([{ status: "no_results", startedAt: T, setAside: { at: 1 } }], T + DAY), null, "a scan set aside no longer holds the keyword back");
  assert.equal(noResultsHold([], T), null);
  assert.match(noResultsPageText(T), /^No businesses found on Maps here: Google Maps lists no businesses for this search around the shop \(checked 3 Nov\)/);
  assert.equal(NO_BUSINESSES_TEXT, "No businesses found on Maps here");
  assert.match(noResultsClaudeText(KW, T), /do not re-scan/);
  assert.match(noResultsRetryText(T), /tries it again after 1 Feb/);
  // The schedule: a no_results keyword is left alone for 90 days, then one more try; never a failure; a set-aside one does not hold it.
  const scans = [{ status: NO_RESULTS_STATUS, startedAt: T }];
  assert.deepEqual(gridScanDue(scans, T + 10 * DAY), { due: false, why: "no_results" });
  assert.equal(gridScanDue(scans, T + 89 * DAY).due, false);
  assert.equal(gridScanDue(scans, T + 91 * DAY).due, true, "90 days later it is tried once more");
  assert.equal(gridScanDue([{ status: "failed", startedAt: T + 91 * DAY }, ...scans], T + 91 * DAY + 3_600_000).stopped, undefined, "a no_results scan is not one of the 'two failures in a row'");
  assert.equal(gridScanDue([{ status: NO_RESULTS_STATUS, startedAt: T, setAside: { at: 1 } }], T + DAY).due, true, "set aside: scanned like any keyword");
  ok("rules: nearly-every-point test, 90-day hold then one more try, a newer good scan or a set-aside clears it, the schedule never counts it as a failure, plain sentences");
}

// --- 2. a scan where Maps lists nothing is kept as a result ---------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "a.sqlite"))).store;
  let clock = Date.parse("2026-11-03T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const maps = fakeMaps();
  const scanner = createGridScanner({ store, spend, maps, now: () => clock, log: { warn() {}, info() {} } });
  const r1 = await scanner.start(confirmed, [KW], { size: 5 });
  assert.equal(r1.started.length, 1);
  await scanner.idle();
  const sc = store.scansOf("p", { keyword: KW })[0];
  assert.equal(sc.status, "no_results", "kept as a result, not 'failed'");
  assert.equal(sc.noResults, true);
  assert.equal(sc.error, "Google Maps listed no businesses at 25 of 25 points.");
  assert.ok(sc.finishedAt, "finished, not left running");
  const { points } = store.scanPoints(sc.id);
  assert.equal(points.length, 25, "every point is kept");
  assert.ok(points.every((p) => p.suspect === NO_BUSINESSES_REASON && p.rank === null));
  // Nothing reads it as a number: no NaN, no leaders, no crash.
  const m = clientMetrics(points);
  assert.deepEqual(m, { points: 0, avgRank: null, avgTotalRank: null, shareTop3: null, foundAt: null });
  assert.deepEqual(allMetrics(points), []);
  const sum = scanSummary(store, sc, { leaders: 5 });
  assert.deepEqual(sum.leaders, []);
  assert.ok(finite(sum.metrics));
  ok("a scan where Maps listed nothing at all 25 points: stored `no_results` with the reason, every point kept, metrics read as nothing (no NaN), no leaders");

  // Not bought again: the same keyword, the schedule, and a second start.
  const bought = reserved.length;
  const r2 = await scanner.start(confirmed, [KW], { size: 5 });
  assert.equal(r2.started.length, 0);
  assert.equal(r2.skipped[0].code, "no-results");
  assert.equal(reserved.length, bought, "nothing reserved, nothing posted");
  const proj = { ...confirmed, mapGrid: { weekly: [KW], size: 5 } };
  const pass = async () => {
    const r = {};
    await scanner.run({ project: [proj], trackedKeyword: [] }, r, {});
    await scanner.idle();
    return r;
  };
  for (let i = 0; i < 10; i++) {
    clock += 7 * DAY;
    const r = await pass();
    assert.equal(r.grid?.scans ?? 0, 0, "ten weekly passes buy nothing");
    assert.deepEqual(r.grid.noResults, [KW], "and the pass says why");
    assert.equal(r.grid.gaveUp, undefined, "it never reads as 'gave up' (that is for failures)");
  }
  assert.equal(reserved.length, bought);
  assert.equal(gaveUpOf(store, "p", proj, KW, clock), null);
  // force goes on (Claude's force: true, the app's "Scan now" click).
  const r3 = await scanner.start(confirmed, [KW], { size: 5 }, { force: true });
  assert.equal(r3.started.length, 1);
  await scanner.idle();
  assert.equal(reserved.length, bought + 1);
  // 90 days after the NEWEST one, the schedule tries once more.
  clock += (NO_RESULTS_RETRY_DAYS + 1) * DAY;
  assert.equal((await pass()).grid.scans, 1);
  assert.equal(store.scansOf("p", { keyword: KW })[0].status, "no_results", "still nothing: stored again, not a failure");
  assert.equal(store.scansOf("p", { keyword: KW }).filter((s) => s.status === "failed").length, 0);
  ok("not bought again: a second start is skipped (nothing reserved), ten weekly passes buy nothing and say 'no_results' (never 'gave up'), force scans it, 90 days later the schedule tries once more");

  // The keyword list says it, with the day; set aside releases the hold.
  const kws = store.scanKeywords("p");
  assert.equal(kws[0].keyword, KW);
  assert.equal(kws[0].scans, 0, "no good scan");
  assert.ok(kws[0].lastNoResultsAt);
  const ids = store.scansOf("p", { keyword: KW }).map((s) => s.id); // three empty answers by now
  assert.equal(ids.length, 3);
  store.setScanAside("p", ids[0], true, { reason: "wrong keyword" });
  assert.equal(noResultsHold(store.recentScans("p", KW), clock)?.at, store.scansOf("p", { keyword: KW })[0].startedAt, "the next newest empty answer still stands");
  for (const id of ids.slice(1)) store.setScanAside("p", id, true, { reason: "wrong keyword" });
  assert.equal(noResultsHold(store.recentScans("p", KW), clock), null, "every empty answer set aside: kept, but the keyword is free to scan");
  assert.equal(store.scansOf("p", { keyword: KW }).length, 0);
  assert.equal(store.scansOf("p", { keyword: KW, includeSetAside: true }).length, 3, "never deleted");
  ok("scanKeywords carries lastNoResultsAt; a scan set aside is kept (never deleted) and stops holding the keyword back");
}

// --- 3. some points empty: a real scan, the empty ones left out ------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "b.sqlite"))).store;
  const clock = Date.parse("2026-11-03T12:00:00Z");
  const scanner = createGridScanner({ store, spend: { async reserve() { return { ok: true }; } }, maps: fakeMaps({ emptyRows: [0] }), now: () => clock, log: { warn() {}, info() {} } });
  await scanner.start(confirmed, ["mixed kw"], { size: 5 });
  await scanner.idle();
  const sc = store.scansOf("p", { keyword: "mixed kw" })[0];
  assert.equal(sc.status, "partial", "5 of 25 empty is a real scan");
  const { points } = store.scanPoints(sc.id);
  assert.equal(points.filter((p) => p.suspect === NO_BUSINESSES_REASON).length, 5);
  const m = clientMetrics(points);
  assert.equal(m.points, 20);
  assert.ok(finite(m) && m.shareTop3 === 100 && m.avgRank === 2, "the empty points are left out, not counted as ranks or NaN");
  assert.equal(noResultsHold(store.recentScans("p", "mixed kw"), clock), null);
  ok("a scan with only some empty points stays a normal (partial) scan: those points left out of the numbers, no NaN");
}

// --- 4. old failed scans (Fick's) are turned into the answer they were ------------------------------------------------------------------
{
  const file = path.join(dir, "c.sqlite");
  let store = (await openMarketStore(file)).store;
  const seed = (id, at, keyword, emptyOf, status = "failed") => {
    store.createScan({ id, client: "fick", keyword, center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: at, cost: 0.015 });
    const pts = gridPoints(HOME, { size: 5, spacingMiles: 1, zoom: 12 }).map((p, i) => ({ ...p, rank: null, top: [], suspect: i < emptyOf ? NO_BUSINESSES_REASON : "the check failed: timeout" }));
    store.addGridPoints(id, pts, []);
    store.finishScan(id, { status, finishedAt: at + 1000, error: "25 of 25 points had no usable answer" });
  };
  seed("gs_f1", Date.parse("2026-11-03T09:00:00Z"), KW, 25);
  seed("gs_f2", Date.parse("2026-11-03T10:00:00Z"), KW, 25);
  seed("gs_real", Date.parse("2026-11-03T11:00:00Z"), "broken kw", 10); // half empty, half failed checks: a real failure
  store.close();
  store = (await openMarketStore(file)).store; // opening again runs the one-time fix
  const f1 = store.scanById("fick", "gs_f1");
  assert.equal(f1.status, "no_results");
  assert.equal(f1.error, "Google Maps listed no businesses at 25 of 25 points.");
  assert.equal(store.scanPoints("gs_f1").points.length, 25, "its points are untouched");
  assert.equal(f1.costUsd, 0.015, "so is its cost");
  assert.equal(store.scanById("fick", "gs_real").status, "failed", "a scan that really failed stays failed");
  assert.equal(gridScanDue(store.recentScans("fick", KW), Date.parse("2026-11-04T00:00:00Z")).why, "no_results", "two old 'failed' ones no longer read as 'gave up'");
  store.close();
  store = (await openMarketStore(file)).store;
  assert.equal(store.markNoResultsScans(), 0, "running it again changes nothing");
  ok("Fick's old 'failed' scans (every point 'no businesses') become no_results with points and cost untouched; a real failure stays failed; idempotent");
}

// --- 5. the routes: the app's Map grid, the keyword list, All keywords ----------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "d.sqlite"))).store;
  let clock = Date.parse("2026-11-03T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const scanner = createGridScanner({ store, spend, maps: fakeMaps(), now: () => clock, log: { warn() {}, info() {} } });
  const project = { ...confirmed };
  const sent = [];
  const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend, grid: scanner, readProject: async (id) => (id === "p" ? project : null), now: () => clock });
  const call = async (method, url) => {
    sent.length = 0;
    await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
    return sent[0];
  };
  const enc = encodeURIComponent(KW);
  const go = await call("POST", `/api/market/grid/scan?client=p&keywords=${enc}&size=5&confirm=1`);
  assert.equal(go.status, 202);
  await scanner.idle();
  const bought = reserved.length;
  // The scans list: status no_results with the flag, never an error.
  const list = await call("GET", `/api/market/grid/scans?client=p&keyword=${enc}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.scans[0].status, "no_results");
  assert.equal(list.body.scans[0].noResults, true);
  assert.equal(list.body.scans[0].metrics.points, 0);
  assert.ok(finite(list.body.scans[0].metrics));
  // The scan itself opens without a crash (nothing to draw).
  const one = await call("GET", `/api/market/grid/scan?client=p&id=${list.body.scans[0].id}`);
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.leaders, []);
  // The keyword list says it in plain words, with the day and when it is tried again.
  const kws = await call("GET", "/api/market/grid/keywords?client=p");
  const k = kws.body.keywords.find((x) => x.keyword === KW);
  assert.equal(k.scans, 0);
  assert.equal(k.noResults.retryDue, false);
  assert.match(k.noResults.text, /^No businesses found on Maps here: Google Maps lists no businesses for this search around the shop \(checked 3 Nov\)/);
  assert.match(k.noResults.claudeText, /do not re-scan/);
  assert.equal(k.gaveUp, undefined);
  // All keywords: no row (no rank to show), but it is listed beside the table.
  const ov = await call("GET", "/api/market/grid/overview?client=p");
  assert.equal(ov.body.keywords.length, 0);
  assert.equal(ov.body.noResults[0].keyword, KW);
  assert.match(ov.body.noResults[0].text, /No businesses found on Maps here/);
  // A dry run says it will skip; confirm without force refuses (nothing started, nothing reserved); force scans it.
  const dry = await call("POST", `/api/market/grid/scan?client=p&keywords=${enc}&size=5`);
  assert.equal(dry.status, 200);
  assert.deepEqual(dry.body.wouldSkip, [KW]);
  assert.equal(dry.body.noResults[0].keyword, KW);
  const refused = await call("POST", `/api/market/grid/scan?client=p&keywords=${enc}&size=5&confirm=1`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "no-results");
  assert.match(refused.body.message, /Nothing was started/);
  assert.equal(reserved.length, bought);
  // Another keyword beside it still scans: the held one is reported as skipped.
  const mix = await call("POST", `/api/market/grid/scan?client=p&keywords=${enc}|fine%20kw&size=5&confirm=1`);
  assert.equal(mix.status, 202);
  assert.equal(mix.body.started.length, 1);
  assert.equal(mix.body.skipped[0].keyword, KW);
  await scanner.idle();
  const forced = await call("POST", `/api/market/grid/scan?client=p&keywords=${enc}&size=5&force=1&confirm=1`);
  assert.equal(forced.status, 202);
  assert.equal(forced.body.started.length, 1);
  await scanner.idle();
  ok("routes: scans list (no_results + flag, metrics read nothing), the scan opens, the keyword list and All keywords say it in plain words with the day; a dry run says it will skip, confirm without force is refused (nothing reserved), a mixed list scans the rest, force scans it");
}

// --- 6. the screens' pieces: keyword list, sizing, change log ------------------------------------------------------------------------
{
  const opts = keywordOptions([{ query: KW }, { query: "other" }], [{ keyword: KW, lastScanAt: null, scans: 0, lastImportedAt: null, running: false, lastNoResultsAt: Date.parse("2026-11-03T12:00:00Z") }], [], (ms) => new Date(ms).toISOString().slice(5, 10));
  const o = opts.flatMap((g) => g.options).find((x) => x.query === KW);
  assert.match(o.label, /no businesses on Maps \(11-03\)/);
  assert.equal(o.group, "scanned", "an answer, not 'Not scanned yet'");
  assert.equal(opts.flatMap((g) => g.options).find((x) => x.query === "other").group, "never");
  // Grid sizing: a keyword Maps lists nothing for counts as a probe with no share (0), so the service settles instead of asking for a scan again.
  const step = { size: 7, spacingMiles: 1, zoom: 12 };
  const sizing = planServiceSize({ service: "PPF", keywords: [KW], scans: [{ id: "x", keyword: KW, size: 7, spacingMiles: 1, zoom: 12, status: "no_results", startedAt: 1, metrics: null }], ladder: [step, { size: 9, spacingMiles: 1, zoom: 12 }], strongPct: 80 });
  assert.equal(sizing.state, "settled");
  // The change log reads it as an answer.
  const [entry] = entriesFromScans([{ id: "s1", keyword: KW, startedAt: 1, finishedAt: 2, status: "no_results", size: 9, source: "manual", error: "Google Maps listed no businesses at 81 of 81 points.", costUsd: 0.0486 }]);
  assert.match(entry.detail, /^No businesses found on Maps here: Google Maps listed no businesses at 81 of 81 points\. \(kept as an answer, not a failure\)/);
  assert.doesNotMatch(entry.detail, /Failed/);
  ok("keyword list (not 'Not scanned yet'), grid sizing (settles), change log (an answer, not 'Failed')");
}

console.log("grid_no_results_check: all passed");
