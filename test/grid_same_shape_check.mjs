// Map grid scans are compared (arrows, "change since last scan") only when laid out alike: same centre, size, spacing, zoom, device.
// Run: node test/grid_same_shape_check.mjs
import assert from "node:assert/strict";
import { sameGrid } from "../src/lib/grid/metrics.ts";

const a = { center: { lat: 26.142, lng: -81.795 }, size: 5, spacingMiles: 1, zoom: 13, device: "desktop" };
assert.equal(sameGrid(a, { ...a }), true, "the same grid");
assert.equal(sameGrid(a, { ...a, center: { lat: 26.14200001, lng: -81.795 } }), true, "a rounding difference in the pin is the same pin");
assert.equal(sameGrid(a, { ...a, size: 7 }), false, "another size");
assert.equal(sameGrid(a, { ...a, spacingMiles: 2 }), false, "another spacing");
assert.equal(sameGrid(a, { ...a, zoom: 14 }), false, "another zoom");
assert.equal(sameGrid(a, { ...a, device: "mobile" }), false, "another device");
assert.equal(sameGrid(a, { ...a, center: { lat: 26.2, lng: -81.795 } }), false, "the pin moved");
assert.equal(sameGrid({ ...a, device: undefined }, a), true, "no device recorded reads as desktop");
console.log("  ✓ grid scans compare only when laid out alike");
