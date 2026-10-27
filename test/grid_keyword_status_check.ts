// The Map grid's keyword list says where each keyword stands: on a schedule, scanned by hand, BrightLocal only, or never scanned.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/grid_keyword_status_check.ts
import assert from "node:assert/strict";
import { keywordOptions } from "../src/lib/grid/keywordStatus";

const day = (ms: number) => new Date(ms).toISOString().slice(5, 10);
const D = Date.parse("2026-10-15T12:00:00Z");
const groups = keywordOptions(
  [{ query: "ppf near me" }, { query: "Window Tint" }, { query: "ceramic coating hilo" }, { query: "auto detailing hilo" }, { query: "paint correction hilo" }],
  [
    { keyword: "ppf near me", lastScanAt: D, scans: 3, lastImportedAt: null, running: false },
    { keyword: "window tint", lastScanAt: null, scans: 0, lastImportedAt: D - 86400e3 * 5, running: false },
    { keyword: "auto detailing hilo", lastScanAt: D, scans: 1, lastImportedAt: null, running: true },
  ],
  [{ keyword: "ppf near me", cadence: "weekly" }, { keyword: "ceramic coating hilo", cadence: "monthly" }],
  day,
);
assert.deepEqual(groups.map((g) => [g.label, g.options.map((o) => o.query)]), [
  ["On a schedule", ["ppf near me", "ceramic coating hilo"]],
  ["Scanned by hand", ["auto detailing hilo"]],
  ["BrightLocal scans only", ["Window Tint"]],
  ["Not scanned yet", ["paint correction hilo"]],
]);
assert.equal(groups[0].options[0].label, "ppf near me · weekly · last 10-15 (3 scans)");
assert.equal(groups[0].options[1].label, "ceramic coating hilo · monthly · not scanned yet");
assert.equal(groups[1].options[0].label, "auto detailing hilo · scanning now · last 10-15");
assert.equal(groups[2].options[0].label, "Window Tint · BrightLocal 10-10", "matched whatever the case");
assert.equal(groups[3].options[0].label, "paint correction hilo");
// A keyword with a grid of its own says so, between how often and when last.
const own = keywordOptions([{ query: "ppf near me" }, { query: "ceramic coating hilo" }], [{ keyword: "ppf near me", lastScanAt: D, scans: 1, lastImportedAt: null, running: false }], [{ keyword: "ppf near me", cadence: "weekly" }, { keyword: "ceramic coating hilo", cadence: "monthly" }], day, undefined, (q) => (q === "ppf near me" ? "9×9, 2 mi" : null));
assert.equal(own[0].options[0].label, "ppf near me · weekly · 9×9, 2 mi · last 10-15");
assert.equal(own[0].options[1].label, "ceramic coating hilo · monthly · not scanned yet", "a keyword the caller names no grid for: nothing said");
console.log("  ✓ keywords grouped: on a schedule, scanned by hand, BrightLocal only, not scanned yet; each says how often and when last\ngrid keyword status checks passed");
