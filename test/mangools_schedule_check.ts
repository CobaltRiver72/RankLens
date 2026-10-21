// The monthly re-pull ("Keep competitors fresh") with Mangools as the source (src/lib/market/pullSchedule.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/mangools_schedule_check.ts
import assert from "node:assert/strict";
import { monthlyPullCost, normalizePullSchedule } from "../src/lib/market/pullSchedule.ts";

const s = normalizePullSchedule({ cadence: "monthly", source: "mangools", limit: 1000 });
assert.equal(s.source, "mangools");
const cost = monthlyPullCost(s, 9);
assert.equal(cost.mangoolsRows, 9 * 1000, "9 competitors × 2 pages of 500");
assert.match(cost.label, /9,000 Mangools backlink rows a month \(no dollars\)/);
assert.ok(!("dataforseoUsd" in cost) && !cost.label.includes("$"));
assert.equal(monthlyPullCost({ ...s, limit: 700 }, 1).mangoolsRows, 1000, "pages of 500 are paid whole");
assert.equal(monthlyPullCost({ ...s, cadence: "off" }, 9).label, "nothing");
assert.equal(monthlyPullCost({ cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false }, 1).dataforseoUsd, 0.06, "the other sources are as before");
assert.throws(() => normalizePullSchedule({ cadence: "monthly", source: "moz" as never }), /source must be/);
console.log("mangools schedule checks passed");
