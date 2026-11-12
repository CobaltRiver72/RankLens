// Thin grid points asked again wider (2026-10-15): where Google Maps lists fewer than 5 businesses at the scan's zoom (a small town,
// the countryside), the point is asked once more at zoom − 1, then − 2 (never wider than 10), each round through the spend guard.
// The first full answer is kept, marked with its zoom; a point still thin at the widest stays left out ("few businesses here").
// Also: the four zoom choices of Map grid → Scan settings and set_grid_schedule. Run: node test/grid_widen_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ZOOM_CHOICES, isZoomChoice, zoomLabel } from "../src/lib/grid/geometry.ts";
import { scanLabel } from "../src/lib/grid/import.ts";
import { clientMetrics, wideningText, widenZooms } from "../src/lib/grid/metrics.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGridScanner } from "../server/gridScanner.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOME = { lat: 34.2257, lng: -77.9447 };

assert.deepEqual(ZOOM_CHOICES.map((c) => c.zoom), [13, 12, 11, 10]);
assert.equal(isZoomChoice(12), true);
assert.equal(isZoomChoice(14), false, "14 gave thin answers: not offered");
assert.equal(zoomLabel(12), "Town (12, default)");
assert.equal(zoomLabel(15), "Zoom 15");
assert.deepEqual(widenZooms(12), [11, 10]);
assert.deepEqual(widenZooms(11), [10]);
assert.deepEqual(widenZooms(10), []);
ok("zoom choices 13 / 12 (default) / 11 / 10; a thin point is asked at most twice, never wider than 10");

const P = { id: "p", name: "Small Town Tint", client: "https://smalltown.invalid/", business: { gmbName: "Small Town Tint" }, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
/** Row 0 is the countryside: 2 businesses at 12; at 11 its west half fills up (6), its east half stays at 3 even at 10. */
function fakeMaps() {
  const calls = [];
  const fn = async (items) => {
    calls.push(items);
    return items.map((it) => {
      const [row, col] = it.id.split(":").map(Number);
      const zoom = Number(/,(\d+)z$/.exec(it.locationCoordinate)[1]);
      const n = row !== 0 ? 6 : zoom >= 12 ? 2 : col <= 3 ? 6 : 3;
      const list = [{ type: "maps", rankGroup: 1, title: "Small Town Tint", domain: "smalltown.invalid", cid: "42" }];
      while (list.length < n) list.push({ type: "maps", rankGroup: list.length + 1, title: `Other ${list.length}`, cid: `o${list.length}` });
      return { id: it.id, items: list, itemTypes: ["maps"], proof: {} };
    });
  };
  fn.available = () => true;
  fn.calls = calls;
  return fn;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-widen-"));
{
  const store = (await openMarketStore(path.join(dir, "w.sqlite"))).store;
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const maps = fakeMaps();
  const scanner = createGridScanner({ preflight: false, store, spend, maps, log: { warn() {} } });
  assert.equal((await scanner.start(P, ["window tint"])).ok, true);
  await scanner.idle();
  const sc = store.scansOf("p")[0];
  assert.equal(sc.status, "partial", "3 points still had no usable answer");
  assert.equal(sc.zoom, 12, "the scan keeps its own zoom");
  assert.deepEqual(reserved, [0.0294, 0.0042, 0.0018], "the scan, then 7 thin points at 11, then the 3 still thin at 10: each round reserved first");
  assert.equal(maps.calls.length, 3);
  assert.equal(maps.calls[1].length, 7);
  assert.ok(maps.calls[1].every((r) => r.locationCoordinate.endsWith(",11z")));
  assert.ok(maps.calls[2].every((r) => r.locationCoordinate.endsWith(",10z")));
  assert.equal(sc.costUsd ?? sc.cost, 0.0354, "the re-checks are added to the scan's cost");
  const { points } = store.scanPoints(sc.id);
  const at = (r, c) => points.find((p) => p.row === r && p.col === c);
  assert.equal(at(0, 0).widenedZoom, 11);
  assert.equal(at(0, 0).suspect, undefined, "a widened full answer counts");
  assert.equal(at(0, 0).rank, 1);
  assert.equal(at(0, 6).widenedZoom, undefined, "still thin: keeps its first answer");
  assert.match(at(0, 6).suspect, /only 2 businesses came back for this point, even asked wider at zoom 10 \(a thin answer: few businesses here\)/);
  assert.equal(at(3, 3).widenedZoom, undefined, "a full answer is never re-asked");
  assert.equal(clientMetrics(points).points, 49 - 3, "only the points still thin are left out");
  // The status saved on the scan: what the app's progress, its note and the MCP's grid_results say.
  assert.deepEqual(sc.widening, { state: "done", zoom: 10, points: 3, filled: 4, still: 3, zooms: [11, 10], usd: 0.006 });
  assert.equal(wideningText(sc.widening, 12), "7 points had fewer than 5 businesses at zoom 12 and were asked again wider (zoom 11, then 10) for $0.0060: 4 filled up and count; 3 still thin, left out.");
  assert.equal(wideningText({ state: "asking", zoom: 11, points: 7, filled: 0, still: 7, zooms: [11], usd: 0.0042 }, 12), "Google listed fewer than 5 businesses at 7 points at zoom 12: asking them again wider, at zoom 11 ($0.0042 so far).");
  const kwState = store.scanKeywords("p");
  assert.deepEqual(kwState.map((k) => [k.keyword, k.scans, k.running, k.lastImportedAt]), [["window tint", 1, false, null]], "the per-keyword summary the Map grid's keyword list reads");
  assert.equal(kwState[0].lastScanAt, sc.startedAt);
  ok("thin points asked again at 11, then 10: 4 filled up at 11 (kept, marked), 3 still thin at 10 (left out, 'few businesses here')");
}
{
  // The spend guard says no: the thin points stay as they were, nothing more is asked or added.
  const store = (await openMarketStore(path.join(dir, "c.sqlite"))).store;
  let n = 0;
  const spend = { async reserve() { return ++n === 1 ? { ok: true } : { ok: false, reason: "daily DataForSEO ceiling reached" }; } };
  const maps = fakeMaps();
  const scanner = createGridScanner({ preflight: false, store, spend, maps, log: { warn() {} } });
  await scanner.start(P, ["window tint"]);
  await scanner.idle();
  const sc = store.scansOf("p")[0];
  assert.equal(maps.calls.length, 1);
  assert.equal(sc.costUsd ?? sc.cost, 0.0294);
  assert.match(store.scanPoints(sc.id).points.find((p) => p.row === 0).suspect, /thin answer/);
  assert.equal(sc.widening.state, "stopped");
  assert.equal(wideningText(sc.widening, 12), "7 points had fewer than 5 businesses at zoom 12: not asked again wider (daily DataForSEO ceiling reached), left out.");
  ok("at the spend ceiling nothing is re-asked: the thin points stay left out, the cost unchanged");
}
{
  // A scan made at 10 (rural) has nowhere wider to go.
  const store = (await openMarketStore(path.join(dir, "r.sqlite"))).store;
  const maps = fakeMaps();
  const scanner = createGridScanner({ preflight: false, store, spend: { async reserve() { return { ok: true }; } }, maps, log: { warn() {} } });
  await scanner.start({ ...P, mapGrid: { zoom: 10 } }, ["window tint"]);
  await scanner.idle();
  assert.equal(maps.calls.length, 1);
  assert.equal(store.scansOf("p")[0].zoom, 10, "the client's chosen zoom is the scan's");
  assert.equal(store.scansOf("p")[0].widening, undefined, "nothing asked again: no status");
  ok("a scan at zoom 10 is never widened; the client's saved zoom is used");
}
assert.equal(scanLabel({ source: "manual", size: 9, spacingMiles: 2, zoom: 11 }), "9×9 · 2 mi · zoom 11 · by you");
assert.equal(scanLabel({ source: "claude", size: 7, spacingMiles: 1, zoom: 12 }), "7×7 · 1 mi · zoom 12 · by Claude");
assert.equal(scanLabel({ source: "schedule", size: 7, spacingMiles: 0.5, zoom: 10 }), "7×7 · 0.5 mi · zoom 10 · on its schedule");
assert.equal(scanLabel({ source: "brightlocal", size: 9, spacingMiles: 2, zoom: 0, imported: true }), "BrightLocal · 9×9 · 2 mi");
ok("every scan names its settings and who started it: scans at zoom 10, 11 and 12 can be told apart");
console.log("grid widen checks passed");
