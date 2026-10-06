// A result is another program's output. Whatever shape gets stored, the screens that show it must not throw (one bad row took down the
// whole Link Plan). Renders the result views to HTML with strange payloads. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/lm_ui_check.ts
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PageChangesResult, PlacementScoreResult, ScoreCell, roiText, valueText } from "../src/components/LinkmapScore";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const weird: unknown[] = [
  { schemaVersion: 1, value: "0.5", roi: { valuePer100Usd: "0.3", priceUsd: "x" }, factors: { a: { score: "high" }, b: "yes", c: null, d: { verdict: 5, by: {} } }, reasons: [1, null, { x: 1 }, "ok"], suggestions: [{ what: 5, why: [] }, null, "text"], verdict: "maybe", jev: "yes", estimate: "true" },
  { schemaVersion: 1, value: null, roi: "cheap", factors: [], reasons: "one", suggestions: 7, verdict: null },
  { schemaVersion: 1, value: NaN, roi: { valuePer100Usd: Infinity }, factors: { x: { score: NaN, shared: "no" } } },
  { schemaVersion: 1 },
  {},
];
for (const p of weird) {
  assert.doesNotThrow(() => html(React.createElement(ScoreCell, { p: p as never, scoring: false, stale: true })), "the Link Plan cell");
  assert.doesNotThrow(() => html(React.createElement(PlacementScoreResult, { p: p as never, withheld: 0, failed: null })), "the kit sheet");
  assert.doesNotThrow(() => valueText(p as never));
  assert.doesNotThrow(() => roiText(p as never));
}
const pages: unknown[] = [
  { schemaVersion: 1, changes: [{ what: 3, type: 4, why: {}, evidence: "https://a" }, null, "x", { what: "ok", evidence: [1, "https://e"] }], entityGaps: [{ entity: 5, inCompetitors: "3", onPage: false }, null], consensusType: 7 },
  { schemaVersion: 1, changes: "none", entityGaps: "none" },
  {},
];
for (const p of pages) assert.doesNotThrow(() => html(React.createElement(PageChangesResult, { p: p as never, withheld: 0 })), "page changes");

// What good data shows, and what is said beside it.
const good = html(React.createElement(PlacementScoreResult, { p: { schemaVersion: 1, value: 0.49, upperBound: true, verdict: null, jev: { run: false }, roi: { valuePer100Usd: 0.31, priceUsd: 160, upperBound: true }, estimate: true, reasons: ["r"], suggestions: [{ what: "w", why: "y" }], factors: { neighborhood: { verdict: null, score: null, by: "jev", notRun: true } } } as never, withheld: 2, failed: null }));
assert.match(good, /≤ 0\.49/, "an upper bound is shown as one");
assert.match(good, /Jev not run/);
assert.match(good, /upper bound/);
assert.match(good, /estimate/);
assert.match(good, /no verdict/);
assert.match(good, /2 texts withheld/);
assert.match(good, /not judged/);
assert.doesNotMatch(good, /disavow|positioner/i);
const cell = html(React.createElement(ScoreCell, { p: { schemaVersion: 1, value: 0.49, estimate: true, roi: { valuePer100Usd: 0.31 } } as never, scoring: false, stale: true }));
assert.match(cell, /out of date/, "a stale score is marked in the Link Plan cell");
assert.match(html(React.createElement(ScoreCell, { p: undefined, scoring: true })), /scoring/);
console.log("  ✓ strange results render without throwing; an upper bound, 'Jev not run', estimate, no verdict, out of date and withheld texts are said");
console.log("lm_ui_check: all passed");
