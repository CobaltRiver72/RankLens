// Map grid scans imported from another tool (docs/PROMPT-GRID-IMPORT.md): bigger grids (3×3 to 15×15, 0.1 to 10 miles, meters), the import
// validation (bad sizes, ranks, dates, rows refused), points placed like RankLens's own, an idempotent replace, never counted in RankLens's own
// scans (weekly rule, baseline, comparison, averages), free. Throwaway data only; nothing is called or spent.
// Run: node test/grid_import_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GRID_SIZES, MAX_SPACING, MIN_SPACING, gridPoints, gridSpanMiles, metersToMiles, milesToMeters, normalizeGrid, scanCost, spacingLabel, spacingOptions } from "../src/lib/grid/geometry.ts";
import { gridFamily, importLabel, importSummary, isImportedSource, placeImportedPoints, validateGridImport } from "../src/lib/grid/import.ts";
import { clientMetrics, sameGrid } from "../src/lib/grid/metrics.ts";
import { sameScanGrid } from "../src/lib/report/snapshot.ts";
import { distanceKm } from "../src/lib/serp/point.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { scanSummary } from "../server/gridScanner.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOME = { lat: 26.1421, lng: -81.7948 };
const NOW = Date.parse("2026-10-14T12:00:00Z");

// --- the geometry of every size and spacing -------------------------------------------------------------------------
{
  assert.deepEqual([...GRID_SIZES], [3, 5, 7, 9, 11, 13, 15]);
  assert.deepEqual([MIN_SPACING, MAX_SPACING], [0.1, 10]);
  for (const size of GRID_SIZES) {
    for (const spacingMiles of [0.1, 0.25, 0.5, 1, 2, 5, 10]) {
      const cfg = { size, spacingMiles, zoom: 14 };
      assert.deepEqual(normalizeGrid(cfg), cfg, `${size}×${size} at ${spacingMiles} mi is a valid grid`);
      const pts = gridPoints(HOME, cfg);
      assert.equal(pts.length, size * size, `${size}×${size}: ${size * size} points`);
      const mid = (size - 1) / 2;
      const c = pts.find((p) => p.row === mid && p.col === mid);
      assert.deepEqual([c.lat, c.lng], [HOME.lat, HOME.lng], "the pin is the middle point");
      const nw = pts.find((p) => p.row === 0 && p.col === 0);
      assert.ok(nw.lat > c.lat && nw.lng < c.lng, "row 0 is north, column 0 is west");
      if (size > 1) {
        const east = pts.find((p) => p.row === mid && p.col === mid + 1);
        assert.ok(Math.abs(distanceKm(c, east) / 1.609344 / spacingMiles - 1) < 0.02, `neighbours are ${spacingMiles} mi apart`);
      }
      assert.ok(Math.abs(gridSpanMiles(cfg) - (size - 1) * spacingMiles) < 1e-9, "the span is (size − 1) × spacing");
    }
  }
  assert.equal(normalizeGrid({ size: 15 }).size, 15);
  assert.equal(normalizeGrid({ size: 4 }).size, 7, "an even size falls back to the default");
  assert.equal(normalizeGrid({ size: 17 }).size, 7);
  assert.equal(normalizeGrid({ spacingMiles: 0.01 }).spacingMiles, 0.1);
  assert.equal(normalizeGrid({ spacingMiles: 11 }).spacingMiles, 10);
  // The cost of a 15×15: 225 checks at $0.0006, $0.135 a keyword; shown before every scan as today.
  assert.deepEqual(scanCost({ size: 15, spacingMiles: 1, zoom: 14 }, 1), { points: 225, checks: 225, usd: 0.135, perKeywordUsd: 0.135 });
  assert.equal(scanCost({ size: 3, spacingMiles: 1, zoom: 14 }, 1).points, 9);
  // Meters are shown beside the miles.
  assert.equal(milesToMeters(1), 1609);
  assert.equal(metersToMiles(250), 0.1553);
  assert.equal(spacingLabel(0.25), "0.25 mi (402 m)");
  assert.equal(spacingLabel(1), "1 mi (1,609 m)");
  const opts = spacingOptions().map((o) => o.miles);
  assert.deepEqual(opts.slice(0, 4), [0.1, 0.1553, 0.25, 0.3107], "0.1, 250 m, 0.25 and 500 m, smallest first");
  assert.ok([0.1, 0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every((m) => opts.includes(m)), "every offered mile spacing is there");
  assert.equal(normalizeGrid({ spacingMiles: metersToMiles(500) }).spacingMiles, 0.3107, "a meters spacing survives normalizing");
  ok("geometry: every size 3–15 and spacing 0.1–10 mi has the pin in the middle, row 0 north, the right spacing; 225 points cost $0.135; meters shown beside miles");
}

// --- the import validation --------------------------------------------------------------------------------------------
const grid9 = [
  [2, 2, 1, 1, 1, 1, 1, 3, 4],
  [2, 2, 1, 1, 1, 1, 1, 2, 5],
  [2, 2, 2, 1, 1, 1, 1, 1, 5],
  [3, 3, 1, 1, 1, 1, 1, 3, 3],
  [4, 4, 2, 1, 1, 1, 3, 4, 4],
  [4, 4, 4, 2, 2, 2, 6, 5, 5],
  [5, 4, 4, 4, 3, 3, 4, 4, 5],
  [5, 5, 4, 6, 7, 4, 3, 3, 3],
  [5, 5, 4, 4, 5, 7, 4, 3, 6],
];
const good = { source: "brightlocal", scannedOn: "2026-08-10", keyword: "Window Tint", size: 9, spacingMiles: 2, points: grid9, averageRank: 3, competitors: [{ name: "Rival Tint", averageRank: 4.2, reviews: 120, rating: 4.7, primaryCategory: "Window tinting service", categories: ["Car detailer"], links: 55, authority: 31 }] };
const bad = (patch, re) => {
  const r = validateGridImport({ ...good, ...patch }, { now: NOW });
  assert.equal(r.ok, false, `should be refused: ${JSON.stringify(patch).slice(0, 80)}`);
  assert.ok(r.errors.some((e) => re.test(e)), `${re} in ${r.errors.join(" | ")}`);
};
{
  const r = validateGridImport(good, { now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual([r.value.size, r.value.spacingMiles, r.value.scannedOn, r.value.points.length, r.value.missing], [9, 2, "2026-08-10", 81, 0]);
  assert.equal(r.value.scannedAt, Date.parse("2026-08-10T12:00:00Z"));
  assert.deepEqual(r.warnings, [], "the printed average 3 is close to the points' (about 3.0 where found): no warning");
  assert.equal(r.value.competitors[0].primaryCategory, "Window tinting service");

  bad({ size: 8 }, /size must be one of/);
  bad({ size: 2 }, /size must be one of/);
  bad({ size: 17 }, /size must be one of/);
  bad({ size: 7 }, /9 row\(s\) but a 7×7 grid has 7|row 1 has 9 entries/);
  bad({ points: grid9.slice(0, 8) }, /8 row\(s\) but a 9×9 grid has 9/);
  bad({ points: [...grid9.slice(0, 8), [1, 2, 3]] }, /row 9 has 3 entries/);
  bad({ points: [[0, ...grid9[0].slice(1)], ...grid9.slice(1)] }, /not a rank/);
  bad({ points: [[22, ...grid9[0].slice(1)], ...grid9.slice(1)] }, /not a rank/);
  bad({ points: [[2.5, ...grid9[0].slice(1)], ...grid9.slice(1)] }, /not a rank/);
  bad({ points: [["3", ...grid9[0].slice(1)], ...grid9.slice(1)] }, /not a rank/);
  bad({ points: "nope" }, /array of rows/);
  bad({ points: grid9.map((r) => r.map(() => null)) }, /every point is empty/);
  bad({ scannedOn: "2026-02-30" }, /real day/);
  bad({ scannedOn: "10/08/2026" }, /real day/);
  bad({ scannedOn: "2026-10-30" }, /in the future/);
  bad({ scannedOn: "2009-01-01" }, /before 2012/);
  bad({ scannedOn: undefined }, /real day/);
  bad({ keyword: "  " }, /keyword is required/);
  bad({ source: "moz" }, /source must be one of/);
  bad({ spacingMiles: undefined }, /spacingMiles \(or spacingMeters\) is required/);
  bad({ spacingMiles: 0.01 }, /spacing must be between 0.1 and 10/);
  bad({ spacingMiles: 11 }, /spacing must be between 0.1 and 10/);
  bad({ spacingMiles: 2, spacingMeters: 3000 }, /not both/);
  bad({ center: { lat: 0, lng: 0 } }, /center must be/);
  bad({ center: { lat: "x", lng: 1 } }, /center must be/);
  bad({ averageRank: 0.5 }, /averageRank must be between 1 and 21/);
  bad({ averageRank: 40 }, /averageRank must be between 1 and 21/);
  bad({ competitors: [{ averageRank: 3 }] }, /competitor 1 has no name/);
  bad({ competitors: [{ name: "X", rating: 6 }] }, /rating must be 0–5/);

  // 21 = not found; null = left out; a printed "–" (null) with no found point.
  const m = validateGridImport({ ...good, points: [[21, 3, null], [1, 21, 2], [null, 5, 21]].map((r) => r), size: 3, averageRank: 10.6 }, { now: NOW });
  assert.equal(m.ok, true, JSON.stringify(m.errors));
  assert.equal(m.value.points.length, 7, "two null points are not stored");
  assert.equal(m.value.missing, 2);
  assert.deepEqual(m.value.points.filter((p) => p.rank == null).map((p) => [p.row, p.col]), [[0, 0], [1, 1], [2, 2]], "21 reads as not found");
  assert.ok(m.warnings.some((w) => /2 points were left out/.test(w)));
  assert.ok(!m.warnings.some((w) => /not close/.test(w)), "10.6 is the average with not found as 21: (3+1+2+5 + 3×21) / 7");
  // BrightLocal's own PPF Near Me (NVS, 10 Aug 2026): 17 points ranked 9–16, 64 shown as '-': it printed 19.1 = (205 + 64 × 21) / 81.
  const ppf = Array.from({ length: 9 }, () => Array(9).fill(21));
  [[0, 0, 16], [0, 2, 15], [0, 3, 15], [1, 1, 15], [1, 2, 14], [2, 2, 13], [2, 3, 11], [2, 4, 10], [2, 5, 10], [2, 6, 11], [3, 2, 13], [3, 3, 11], [3, 4, 10], [3, 5, 10], [4, 3, 10], [4, 4, 9], [4, 5, 12]].forEach(([r, c, v]) => (ppf[r][c] = v));
  const ppfOk = validateGridImport({ ...good, keyword: "PPF Near Me", points: ppf, averageRank: 19.1 }, { now: NOW });
  assert.equal(ppfOk.ok, true);
  assert.deepEqual(ppfOk.warnings, [], "the printed 19.1 counts '-' as 21, like RankLens's average total rank");
  assert.equal(clientMetrics(placeImportedPoints(ppfOk.value, HOME)).avgTotalRank, 19.1);
  // A printed average far from the points is a warning, never a refusal.
  const w = validateGridImport({ ...good, averageRank: 9 }, { now: NOW });
  assert.equal(w.ok, true);
  assert.ok(w.warnings.some((x) => /printed average 9 is not close/.test(x)), w.warnings.join("|"));
  // Meters in place of miles.
  const mt = validateGridImport({ ...good, spacingMiles: undefined, spacingMeters: 500 }, { now: NOW });
  assert.equal(mt.value.spacingMiles, 0.3107);
  // No average printed (a "–": the client was not found anywhere).
  const none = validateGridImport({ ...good, averageRank: null, points: grid9.map((r) => r.map(() => 21)) }, { now: NOW });
  assert.equal(none.ok, true);
  assert.equal(clientMetrics(placeImportedPoints(none.value, HOME)).foundAt, 0);
  ok("import validation: a size off the list, rows that don't match it, a rank outside 1–21, a bad, future or ancient date, no keyword or spacing, a bad centre are all refused; 21 is not found; null is left out; a far printed average warns");
}

// --- the points, placed like RankLens's own ---------------------------------------------------------------------------
{
  const v = validateGridImport(good, { now: NOW }).value;
  const placed = placeImportedPoints(v, HOME);
  const own = gridPoints(HOME, { size: 9, spacingMiles: 2, zoom: 14 });
  assert.equal(placed.length, 81);
  for (const p of placed) {
    const o = own.find((x) => x.row === p.row && x.col === p.col);
    assert.deepEqual([p.lat, p.lng], [o.lat, o.lng], "an imported point sits exactly where RankLens's own grid puts it");
  }
  assert.equal(placed.find((p) => p.row === 0 && p.col === 0).rank, 2, "row 1 of the PDF is the north row, its first number the west point");
  assert.equal(placed.find((p) => p.row === 8 && p.col === 8).rank, 6);
  assert.equal(placed.find((p) => p.row === 4 && p.col === 4).rank, 1, "the middle is the pin");
  const m = clientMetrics(placed.map((p) => ({ ...p, top: [] })));
  assert.equal(m.points, 81);
  assert.equal(m.avgRank, 3.0, "NVS 'Window Tint', 10 Aug 2026: the PDF's average 3");
  assert.equal(m.foundAt, 100);
  assert.equal(importLabel({ source: "brightlocal", size: 9, spacingMiles: 2 }), "BrightLocal · 9×9 · 2 mi");
  assert.match(importSummary(v, { client: "NVS Customs", center: HOME, replaces: false }), /Adds BrightLocal's 9×9 scan of “Window Tint” on 2026-08-10 for NVS Customs \(2 mi apart\): 81 points read, found at 81, printed average 3, 1 competitor\. Costs nothing\./);
  // A centre stated by the PDF is the one used (the caller passes it).
  const elsewhere = { lat: 26.3, lng: -81.9 };
  assert.deepEqual([placeImportedPoints(v, elsewhere).find((p) => p.row === 4 && p.col === 4).lat], [elsewhere.lat]);
  ok("placement: the points sit where RankLens's own 9×9, 2 mi grid puts them (row 1 = north, column 1 = west); the PDF's example averages 3.0");
}

// --- the store: free, idempotent, never RankLens's own ------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-gridimp-"));
  const store = (await openMarketStore(path.join(dir, "g.sqlite"))).store;
  const v = validateGridImport(good, { now: NOW }).value;
  const a = store.importGridScan({ client: "p", g: v, center: HOME, points: placeImportedPoints(v, HOME), importedAt: NOW });
  assert.equal(a.replaced, false);
  const [sc] = store.scansOf("p", { keyword: "window tint" });
  assert.deepEqual([sc.source, sc.status, sc.costUsd, sc.size, sc.spacingMiles, sc.imported, sc.printedAverageRank], ["brightlocal", "done", 0, 9, 2, true, 3]);
  assert.equal(sc.startedAt, Date.parse("2026-08-10T12:00:00Z"));
  assert.equal(sc.baseline, undefined, "an import is never a RankLens baseline");
  assert.equal(store.scanPoints(sc.id).points.length, 81);
  const sum = scanSummary(store, sc, { leaders: 5 });
  assert.equal(sum.metrics.avgRank, 3);
  assert.equal(sum.leaders[0].name, "Rival Tint");
  assert.deepEqual([sum.leaders[0].avgRank, sum.leaders[0].reviews, sum.leaders[0].authority], [4.2, 120, 31]);

  // The same client + keyword + day + source replaces itself, nothing else is touched.
  const other = validateGridImport({ ...good, keyword: "PPF" }, { now: NOW }).value;
  store.importGridScan({ client: "p", g: other, center: HOME, points: placeImportedPoints(other, HOME) });
  const next = validateGridImport({ ...good, scannedOn: "2026-09-10" }, { now: NOW }).value;
  store.importGridScan({ client: "p", g: next, center: HOME, points: placeImportedPoints(next, HOME) });
  const again = validateGridImport({ ...good, points: [[1, ...grid9[0].slice(1)], ...grid9.slice(1, 8), [null, ...grid9[8].slice(1)]], competitors: [] }, { now: NOW }).value;
  const b = store.importGridScan({ client: "p", g: again, center: HOME, points: placeImportedPoints(again, HOME) });
  assert.equal(b.replaced, true);
  assert.equal(b.id, a.id, "the same scan");
  assert.equal(store.scansOf("p", { keyword: "window tint" }).length, 2, "Aug and Sep of Window Tint: the re-import did not add one");
  assert.equal(store.scansOf("p", { keyword: "ppf" }).length, 1, "another keyword untouched");
  const pts = store.scanPoints(a.id).points;
  assert.equal(pts.length, 80, "the replaced scan holds exactly the new points (one is now left out)");
  assert.equal(pts.find((p) => p.row === 0 && p.col === 0).rank, 1);
  assert.deepEqual(store.importedMeta(a.id).competitors, [], "its competitors replaced too");
  assert.equal(store.scansOf("p", { keyword: "window tint" }).find((x) => x.startedAt === Date.parse("2026-09-10T12:00:00Z")).printedAverageRank, 3, "the September scan was not touched");
  assert.equal(store.scansOf("q").length, 0, "another client untouched");

  // Never RankLens's own: the weekly rule, "last scanned" and the baseline read RankLens's scans only.
  assert.deepEqual(store.recentScans("p", "window tint"), [], "no import counts as a scan for the weekly rule");
  assert.deepEqual(store.lastScans("p"), {}, "nor as 'last scanned'");
  store.createScan({ id: "gs_own", client: "p", keyword: "window tint", center: HOME, size: 7, spacing: 1, zoom: 14, device: "desktop", startedAt: Date.parse("2026-10-01T12:00:00Z"), cost: 0.0294 });
  store.addGridPoints("gs_own", gridPoints(HOME, { size: 7, spacingMiles: 1, zoom: 14 }).map((p) => ({ ...p, rank: 2, top: ["k"] })), [{ key: "k", title: "Me" }]);
  store.finishScan("gs_own", { status: "done", finishedAt: Date.parse("2026-10-01T12:05:00Z") });
  const list = store.scansOf("p", { keyword: "window tint" });
  assert.equal(list.length, 3);
  assert.equal(list.find((x) => x.id === "gs_own").baseline, true, "RankLens's own first scan is the baseline, though the imports are older");
  assert.equal(list.filter((x) => x.baseline).length, 1);
  assert.deepEqual(store.recentScans("p", "window tint").map((x) => x.id), ["gs_own"]);
  assert.deepEqual(Object.keys(store.lastScans("p")), ["window tint"]);
  assert.equal(store.lastScans("p")["window tint"], Date.parse("2026-10-01T12:00:00Z"));
  assert.equal(store.scanProgress(list.find((x) => x.id === "gs_own")).total, 49);

  // Compared only with its own kind: never with a RankLens scan (even over the same spot and size), and with another import only on the same grid.
  const own = list.find((x) => x.id === "gs_own");
  const imp = list.find((x) => x.id === a.id);
  const imp2 = list.find((x) => x.startedAt === Date.parse("2026-09-10T12:00:00Z"));
  assert.equal(sameGrid(own, { ...own, source: "brightlocal" }), false, "a BrightLocal scan never stands in for a RankLens one");
  assert.equal(sameGrid(imp, imp2), true, "two BrightLocal scans of one grid compare");
  assert.equal(sameGrid(imp, { ...imp2, spacingMiles: 1 }), false);
  assert.equal(gridFamily("manual"), "own");
  assert.equal(gridFamily("claude"), "own");
  assert.equal(gridFamily(undefined), "own");
  assert.equal(isImportedSource("brightlocal"), true);
  assert.equal(sameScanGrid({ size: 9, spacingMiles: 2, source: "brightlocal" }, { size: 9, spacingMiles: 2 }), false, "a report never sets a BrightLocal grid against a RankLens one");
  assert.equal(sameScanGrid({ size: 9, spacingMiles: 2, source: "brightlocal" }, { size: 9, spacingMiles: 2, source: "brightlocal" }), true);
  assert.equal(sameScanGrid({ size: 7, spacingMiles: 1 }, { size: 7, spacingMiles: 1 }), true);
  // Free: no spend is recorded anywhere (the import costs 0 and costMeasured reads cost > 0 only).
  assert.equal(list.filter((x) => x.source === "brightlocal").every((x) => x.costUsd === 0), true);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  ok("store: an import is free, replaces itself (client + keyword + day + source), touches nothing else, never counts as a RankLens scan for the weekly rule, 'last scanned' or the baseline, and never compares with one");
}
// A top-100 export preserves real #21 through #100; only #101 means not found.
{
  const points = [[1, 21, 100], [101, 50, 99], [101, 2, 3]];
  const input = { ...good, depth: 100, size: 3, points, averageRank: 53.1, competitors: [{ name: "Deep rival", averageRank: 86.4 }] };
  const parsed = validateGridImport(input, { now: NOW });
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.value.depth, 100);
  const placed = placeImportedPoints(parsed.value, HOME);
  assert.equal(placed.find((p) => p.col === 1 && p.row === 0).rank, 21);
  assert.equal(placed.find((p) => p.col === 2 && p.row === 0).rank, 100);
  assert.equal(clientMetrics(placed).avgTotalRank, 53.1);
  assert.equal(validateGridImport({ ...input, depth: 50 }, { now: NOW }).ok, false);
  assert.equal(validateGridImport({ ...input, points: [[102, 21, 100], ...points.slice(1)] }, { now: NOW }).ok, false);
  assert.equal(validateGridImport({ ...input, depth: undefined }, { now: NOW }).ok, false, "no implicit reinterpretation of older top-20 imports");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-grid100-"));
  let store = (await openMarketStore(path.join(dir, "g.sqlite"))).store;
  const saved = store.importGridScan({ client: "p", g: parsed.value, center: HOME, points: placed });
  store.close();
  store = (await openMarketStore(path.join(dir, "g.sqlite"))).store;
  const scan = store.scanById("p", saved.id);
  assert.equal(scan.depth, 100, "depth survives a restart");
  const summary = scanSummary(store, scan, { leaders: 10 });
  assert.equal(summary.metrics.avgTotalRank, 53.1, "the stored missing points count as 101");
  assert.equal(summary.leaders[0].avgRank, 86.4);
  assert.match(importLabel(scan), /top 100/);
  assert.equal(sameGrid(scan, { ...scan, depth: 20 }), false);
  assert.equal(sameScanGrid(scan, { ...scan, depth: 20 }), false);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  ok("top-100 import: exact deep ranks, 101 missing penalty, competitors and depth persist; different depths never compare");
}
console.log("grid import: all checks passed");
