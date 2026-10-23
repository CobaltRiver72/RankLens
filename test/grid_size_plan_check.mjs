// Map grid size from results (Kalraj, 2026-10-23; src/lib/grid/sizePlan.ts), as a pure rule on fake scan results: strong and weak paths, the 80% threshold edge, the
// top 3 probe keywords chosen per service, the size settling on the first step that is not strong, applying to ALL the service's scheduled keywords, a scan already
// stored being reused (never bought twice), and nothing here spending. Run: node test/grid_size_plan_check.mjs
import assert from "node:assert/strict";
import { gridMonthlyCost, gridSchedule, keywordGridOf, withGridSchedule } from "../src/lib/grid/schedule.ts";
import { scanCost, savedGrid } from "../src/lib/grid/geometry.ts";
import { DEFAULT_STRONG_PCT, ownGridFor, planServiceSize, probeKeywords, recordOf, serviceKeywords, sizeLadder, stepLabel } from "../src/lib/grid/sizePlan.ts";
import { isCityKeyword } from "../src/lib/onboarding/profile.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const ladder = sizeLadder({ spacingMiles: 2, zoom: 12 });

// 1. The ladder: 7×7, 9×9, miles further apart, then zoomed out one step; one step at a time.
assert.equal(DEFAULT_STRONG_PCT, 80);
assert.deepEqual(ladder.map(stepLabel), ["7×7, 2 mi apart, zoom 12", "9×9, 2 mi apart, zoom 12", "9×9, 3 mi apart, zoom 12", "9×9, 3 mi apart, zoom 11"]);
assert.equal(sizeLadder({ spacingMiles: 10, zoom: 10 }).length, 2, "at the limits (10 mi, zoom 10) the steps that cannot go further are left out");
ok("the steps: 7×7 → 9×9 → 3 mi apart → zoomed out one step, and no step past the limits");

// fake scans: a scan of a keyword at a step with a share of top 3 (percent)
let id = 0;
const scan = (keyword, step, pct, o = {}) => ({ id: `s${++id}`, keyword, size: step.size, spacingMiles: step.spacingMiles, zoom: step.zoom, status: "done", startedAt: 1000 + id, metrics: { shareTop3: pct }, ...o });
const KW = ["ppf alpharetta", "ppf near me", "best ppf alpharetta ga"];
const at = (i, pcts) => KW.map((k, j) => scan(k, ladder[i], pcts[j]));
const plan = (scans, o = {}) => planServiceSize({ service: "PPF", keywords: KW, scans, ladder, ...o });

// 2. No scan yet: scan the top 3 at 7×7, and the price is shown first (and nothing was scanned).
const first = plan([]);
assert.equal(first.state, "scan-next");
assert.deepEqual(first.next.keywords, KW);
assert.equal(first.next.step.size, 7);
assert.equal(first.next.usd, scanCost(ladder[0], 3).usd);
assert.equal(first.next.checks, 3 * 49);
ok(`nothing scanned yet: the first step is the top 3 at 7×7 for $${first.next.usd}`);

// 3. Weak at 7×7: it keeps 7×7 (and the work is to capture more of that grid).
const weak = plan(at(0, [40, 30, 50]));
assert.equal(weak.state, "settled");
assert.equal(weak.settled.size, 7);
assert.match(weak.reason, /weak at 7×7/);
assert.match(weak.reason, /capture more of that grid/);
assert.equal(weak.next, undefined, "no further scan");
ok("weak at 7×7: settles on 7×7 and says why");

// 4. Strong at 7×7: the next step is 9×9, priced first.
const strong7 = plan(at(0, [95, 90, 85]));
assert.equal(strong7.state, "scan-next");
assert.equal(strong7.next.step.size, 9);
assert.equal(strong7.next.usd, scanCost(ladder[1], 3).usd);
assert.ok(strong7.next.usd > first.next.usd, "a bigger grid costs more");
assert.equal(strong7.steps[0].strong, true);
ok("strong at 7×7: the next step is 9×9, with its price");

// 5. Strong at 7×7, weak at 9×9: settles on 9×9 (the first step where it is not strong).
const s9 = plan([...at(0, [95, 90, 85]), ...at(1, [60, 70, 65])]);
assert.equal(s9.state, "settled");
assert.deepEqual([s9.settled.size, s9.settled.spacingMiles], [9, 2]);
assert.match(s9.reason, /strong at 7×7, 2 mi apart, zoom 12 and is not at 9×9/);
ok("strong at 7×7 and weak at 9×9: settles on 9×9, the grid that still shows where it can win more");

// 6. Strong at 9×9 too: widen one step at a time (3 mi apart, then zoom out), each priced first, stop at the first step that is not strong.
const s9strong = plan([...at(0, [95, 90, 85]), ...at(1, [92, 90, 88])]);
assert.equal(s9strong.state, "scan-next");
assert.deepEqual([s9strong.next.step.size, s9strong.next.step.spacingMiles, s9strong.next.step.zoom], [9, 3, 12], "wider spacing first");
const s3 = plan([...at(0, [95, 90, 85]), ...at(1, [92, 90, 88]), ...at(2, [90, 90, 90])]);
assert.deepEqual([s3.next.step.spacingMiles, s3.next.step.zoom], [3, 11], "then zoomed out");
const stopAt3 = plan([...at(0, [95, 90, 85]), ...at(1, [92, 90, 88]), ...at(2, [50, 60, 55])]);
assert.equal(stopAt3.state, "settled");
assert.equal(stopAt3.settled.spacingMiles, 3);
const all = plan([...at(0, [95, 90, 85]), ...at(1, [92, 90, 88]), ...at(2, [90, 90, 90]), ...at(3, [88, 90, 91])]);
assert.equal(all.state, "settled");
assert.equal(all.settled.zoom, 11, "strong all the way: the widest step");
assert.match(all.reason, /strong at every step/);
ok("strong at 9×9: widened one step at a time (3 mi apart, then zoom out); stops at the first step that is not strong, or settles on the widest");

// 7. The 80% edge: exactly 80 is strong, 79.9 is not (the average of the probe keywords); the threshold is editable.
const edge80 = plan(at(0, [100, 100, 40]));
assert.equal(edge80.steps[0].averagePct, 80);
assert.equal(edge80.steps[0].strong, true, "80% exactly is strong");
assert.equal(edge80.state, "scan-next");
const edge79 = plan(at(0, [100, 100, 39.7]));
assert.equal(edge79.steps[0].strong, false, "just under 80% is not");
assert.equal(edge79.state, "settled");
assert.equal(plan(at(0, [70, 70, 70]), { strongPct: 70 }).steps[0].strong, true, "the threshold is a setting");
assert.equal(plan(at(0, [70, 70, 70]), { strongPct: 71 }).steps[0].strong, false);
assert.equal(plan(at(0, [null, null, null])).steps[0].strong, false, "no usable points is never strong");
ok("the 80% threshold: 80 is strong, just under is not; it is editable; no data is not strong");

// 8. A scan already stored is reused, never bought twice; a running scan is waited for; an imported (BrightLocal) scan never counts.
const partial = plan([scan(KW[0], ladder[0], 90), scan(KW[1], ladder[0], 90)]);
assert.equal(partial.state, "scan-next");
assert.deepEqual(partial.next.keywords, [KW[2]], "only the keyword with no scan at this step is scanned");
assert.equal(partial.next.usd, scanCost(ladder[0], 1).usd);
const running = plan([scan(KW[0], ladder[0], 90), scan(KW[1], ladder[0], 90), scan(KW[2], ladder[0], null, { status: "running" })]);
assert.equal(running.state, "waiting");
assert.equal(running.next, undefined, "nothing is bought while a scan is running");
const imported = plan([...KW.map((k) => scan(k, ladder[0], 100, { imported: true }))]);
assert.equal(imported.state, "scan-next", "BrightLocal's grid is a different grid: it does not count");
const failed = plan([scan(KW[0], ladder[0], 90, { status: "failed" })]);
assert.deepEqual(failed.next.keywords, KW, "a failed scan is not a result");
const older = plan([scan(KW[0], ladder[0], 10, { startedAt: 1 }), scan(KW[0], ladder[0], 95, { startedAt: 99999 }), scan(KW[1], ladder[0], 95), scan(KW[2], ladder[0], 95)]);
assert.equal(older.steps[0].probes[0].sharePct, 95, "the newest scan of a keyword at a step is the one read");
ok("a stored scan is reused (only the missing keywords are priced), a running one is waited for, an imported or failed one does not count");

// 9. Zero keywords.
assert.equal(planServiceSize({ service: "X", keywords: [], scans: [], ladder }).state, "no-keywords");

// 10. The top 3 are chosen per service (main keyword first, money next, city keywords left out); the size then applies to ALL the service's scheduled keywords.
const rows = [
  { query: "ppf alpharetta", status: "active", tier: "money", tags: ["Paint Protection Film"] },
  { query: "best ppf near me", status: "active", tier: "supporting", priority: "high", tags: ["Paint Protection Film"] },
  { query: "ppf cost", status: "active", tier: "supporting", tags: ["Paint Protection Film"] },
  { query: "clear bra", status: "active", tier: "money", pageUrl: "https://www.example.invalid/ppf/" },
  { query: "ppf roswell ga", status: "active", tier: "money", tags: ["Paint Protection Film", "location"] },
  { query: "ppf milton ga", status: "active", tier: "money", pageUrl: "https://example.invalid/service-areas/milton" },
  { query: "ppf retired", status: "retired", tier: "money", tags: ["Paint Protection Film"] },
  { query: "ceramic coating alpharetta", status: "active", tier: "money", tags: ["Ceramic Coating"] },
];
const locKeys = new Set(["example.invalid/service-areas/milton"]);
const isCity = (r) => isCityKeyword(r, locKeys);
const svc = { name: "Paint Protection Film", url: "https://example.invalid/ppf", mainKeyword: "PPF Alpharetta" };
assert.deepEqual(serviceKeywords(svc, rows, isCity), ["ppf alpharetta", "clear bra", "best ppf near me", "ppf cost"], "main keyword, money, then priority; city keywords and retired ones left out; the page's keywords count");
assert.deepEqual(probeKeywords(svc, rows, isCity, 3), ["ppf alpharetta", "clear bra", "best ppf near me"], "the top 3");
assert.deepEqual(probeKeywords({ name: "Ceramic Coating" }, rows, isCity), ["ceramic coating alpharetta"]);
ok("the top 3 keywords of a service: its main keyword, then money keywords; city keywords and retired ones are left out");

// applying: the settled size goes on ALL the service's keywords on the schedule (not only the 3 scanned); a size equal to the client's is no override
const client = savedGrid({ size: 7, spacingMiles: 2, zoom: 12 });
assert.deepEqual(ownGridFor(ladder[1], client), { size: 9 });
assert.deepEqual(ownGridFor(ladder[3], client), { size: 9, spacingMiles: 3, zoom: 11 });
assert.deepEqual(ownGridFor(ladder[0], client), {}, "7×7 is the client's own: no override");
const grid = withGridSchedule({ size: 7, spacingMiles: 2, zoom: 12, keywordGrid: { "ppf alpharetta": { size: 9 }, "clear bra": { size: 9 }, "ppf cost": { size: 9 } } }, [{ keyword: "ppf alpharetta", cadence: "weekly" }, { keyword: "ppf cost", cadence: "monthly" }, { keyword: "ceramic coating alpharetta", cadence: "weekly" }]);
assert.deepEqual(grid.keywordGrid["ppf cost"], { size: 9 }, "a screen that rewrites the schedule keeps each keyword's grid");
assert.equal(keywordGridOf(grid, "PPF cost").size, 9);
assert.equal(keywordGridOf(grid, "ceramic coating alpharetta").size, 7, "a keyword with no grid of its own uses the client's");
assert.equal(keywordGridOf(grid, "ppf alpharetta").spacingMiles, 2);
// the monthly cost follows each keyword's own grid
const cost = gridMonthlyCost(grid, gridSchedule(grid));
const expect = +(scanCost({ size: 9 }, 1).perKeywordUsd * (30 / 7) + scanCost({ size: 9 }, 1).perKeywordUsd * 1 + scanCost({ size: 7 }, 1).perKeywordUsd * (30 / 7)).toFixed(4);
assert.equal(cost.usd, expect, "9×9 for PPF's two scheduled keywords, 7×7 for ceramic");
assert.ok(cost.usd > gridMonthlyCost({ size: 7, spacingMiles: 2, zoom: 12 }, gridSchedule(grid)).usd);
ok("the settled size is stored per keyword (all of the service's scheduled ones), survives a schedule rewrite, and the monthly cost follows it");

// 11. The record kept on the client.
const rec = recordOf(s9, 777);
assert.deepEqual([rec.service, rec.state, rec.settled.size, rec.updatedAt], ["PPF", "settled", 9, 777]);
assert.equal(rec.steps.length, 2);
assert.match(rec.reason, /settles on 9×9/);
ok("each service's result and size are recorded with the reason");

console.log("grid size plan checks passed");
