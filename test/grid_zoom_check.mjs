// Map grid zoom and thin answers (2026-10-15): at zoom 14 Google Maps listed only the 1-3 businesses in a small window around each
// point, so NVS read #1 where it was alone and "not found" where it wasn't. The default is now 12; a client's saved 14 (the old
// default, never chosen on a screen) reads as 12; a scan keeps the zoom it was made with; a point with fewer than five businesses
// is a thin answer, left out of every number. Run: node test/grid_zoom_check.mjs
import assert from "node:assert/strict";
import { DEFAULT_GRID, normalizeGrid, savedGrid } from "../src/lib/grid/geometry.ts";
import { DEFAULT_MAPS_ZOOM, mapsCoordinate } from "../src/lib/serp/point.ts";
import { THIN_ANSWER_MIN, businessesAt, clientMetrics, thinReason } from "../src/lib/grid/metrics.ts";
import { normalizeMapsSchedule } from "../src/lib/rank/mapsSchedule.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
assert.equal(DEFAULT_MAPS_ZOOM, 12);
assert.equal(DEFAULT_GRID.zoom, 12);
assert.match(mapsCoordinate({ lat: 34.29, lng: -77.9 }), /,12z$/);
ok("the default Maps zoom is 12, for grids and the daily Google Maps checks");

assert.equal(savedGrid({ size: 9, spacingMiles: 2, zoom: 14 }).zoom, 12, "a saved 14 is the old default");
assert.equal(savedGrid({ size: 9, spacingMiles: 2, zoom: 15 }).zoom, 15, "any other saved zoom is kept");
assert.equal(savedGrid(undefined).zoom, 12);
assert.equal(normalizeGrid({ size: 9, spacingMiles: 1, zoom: 14 }).zoom, 14, "a scan made at 14 keeps 14 (resume, re-post)");
assert.equal(normalizeMapsSchedule({ on: true, zoom: 14 }).zoom, undefined, "a saved 14 on the Maps checks is the old default too");
assert.equal(normalizeMapsSchedule({ on: true, zoom: 13 }).zoom, 13);
ok("a client's saved zoom of 14 reads as the new default; a scan's own zoom and any other choice are kept");

assert.equal(THIN_ANSWER_MIN, 5);
assert.equal(businessesAt({ top: ["a", "", "b"] }), 2);
assert.match(thinReason(1), /only 1 business came back/);
const pts = [
  { row: 0, col: 0, lat: 0, lng: 0, rank: 1, top: ["me"], suspect: thinReason(1) },
  { row: 0, col: 1, lat: 0, lng: 0, rank: null, top: ["x"], suspect: thinReason(1) },
  { row: 0, col: 2, lat: 0, lng: 0, rank: 3, top: ["a", "b", "me", "c", "d"] },
];
const m = clientMetrics(pts);
assert.equal(m.points, 1, "only the full answer counts");
assert.equal(m.avgRank, 3);
ok("a thin answer is left out: neither a #1 where the client was alone nor a 'not found' where it wasn't");
console.log("grid zoom checks passed");
