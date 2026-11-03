// Spend screens (2026-11-02 bug hunt): (1) a Keyword volumes switch that reads ONCE has no monthly plan line, so its one-time read is not "over plan"
// (live: 20 clients flagged, Eco Wash Hawaii $1.03 against $0.50 of which $0.60 was the one-time volume read); (2) the cost screens name every ledger
// feature; (3) a reserve straddling Pacific midnight writes the day it READ, not the next day's file.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_spend_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { aggregateRows, plannedAgainst, planCheck } from "../src/lib/spend/ledger.ts";
import { featureLabel } from "../src/lib/costs/model.ts";
import { createSpendGuard } from "../server/companionMount.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// 1. Eco Wash's month: google 0.204 + grid 0.147 + finder 0.0552 + maps ... + volumes 0.60 (read once). Plan 0.497 with volumes 0.
const row = (feature, charged) => ({ client: "eco", feature, charged, expected: charged });
const agg = aggregateRows([row("google-check", 0.204), row("map-grid", 0.147), row("local-finder", 0.0552), row("volumes", 0.6)]);
const plan = { usd: 0.497, lines: { google: 0.14, maps: 0.07, finder: 0.14, grid: 0.147, volumes: 0, shots: 0 } };
assert.ok(planCheck(agg.eco.planned, plan.usd).over, "before the fix the one-time volume read made it 'over plan'");
assert.ok(Math.abs(plannedAgainst(agg.eco, plan) - 0.4062) < 1e-9, "volumes left out of the comparison when the plan has no volumes line");
assert.equal(planCheck(plannedAgainst(agg.eco, plan), plan.usd).over, false);
// a monthly volumes switch keeps its line: the reads still count against it
const monthly = { usd: 0.9, lines: { ...plan.lines, volumes: 0.4 } };
assert.equal(plannedAgainst(agg.eco, monthly), agg.eco.planned);
ok("a read-once volumes switch is not counted against the plan; a monthly one still is");

// 2. Labels
for (const f of ["gbp", "backlinks", "index-checks", "keyword-difficulty", "competitor-research"]) assert.notEqual(featureLabel(f), f, `${f} has a plain label`);
ok("every ledger feature has a label on the Costs screen");

// 3. Pacific midnight between the read and the write
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-spendrace-"));
const before = Date.parse("2026-10-23T06:59:59Z"); // 11:59:59 pm Pacific, the 22nd
const after = Date.parse("2026-10-23T07:00:01Z"); // the 23rd
let calls = 0;
const guard = createSpendGuard(dir, { now: () => (++calls <= 1 ? before : after) });
const r = await guard.reserve({ dataforseoUsd: 1 });
assert.equal(r.ok, true);
const files = fs.readdirSync(path.join(dir, "spend")).filter((f) => f.endsWith(".json")).sort();
assert.deepEqual(files, ["2026-10-22.json"], `the spend went to the day it was read for, not the next one (${files})`);
ok("a reserve straddling Pacific midnight is written to the day it read");

// 4. The Costs headline in a ledger month is the sum of what was charged, not the larger "reserved" daily log
import { buildCostReport } from "../src/lib/costs/report.ts";
const mk = (feature, amount, extra = {}) => ({ month: "2026-11", vendor: "DataForSEO", category: "data-apis", feature, client: "c1", amount, currency: "USD", how: "charged", ...extra });
const rep = buildCostReport({ month: "2026-11", generatedOn: "2026-11-02", lines: [], overrides: [], measured: [mk("rankings", 1.0, { charged: true }), mk("grid", 0.5, { charged: true })], daily: [{ day: "2026-11-01", dataforseoUsd: 3.2, aiUsd: 0, ahrefsUnits: 0, semrushUnits: 0 }], clients: [{ id: "c1", name: "One" }], comparison: [] });
assert.equal(rep.dataforseo.total, 1.5, "headline = itemised charges (the 3.2 reserved is not added on top)");
ok("the Costs headline matches its lines in a ledger month");
