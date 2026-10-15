// One keyword tracked deeper than the rest (2026-10-15): a keyword the client is found for at #34 is tracked at the top 40 or 50
// while the others stay at the client's 20. The keyword's depth wins over the client's; the monthly cost counts it; null follows
// the client again. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/keyword_depth_check.ts
import assert from "node:assert/strict";
import { effectiveSchedule, monthlyCost } from "../src/lib/rank/schedule";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const client = { rankSchedule: { cadence: "daily" as const, depth: 20 } };
const kw = { status: "active", location: "Hilo, HI" };
assert.equal(effectiveSchedule(client, kw)!.depth, 20, "the client's depth");
assert.equal(effectiveSchedule(client, { ...kw, depth: 50 })!.depth, 50, "the keyword's own depth wins");
assert.equal(effectiveSchedule(client, { ...kw, depth: 43 })!.depth, 50, "rounded up to whole tens (DataForSEO bills a part page as a whole one)");
assert.equal(effectiveSchedule(client, { ...kw, depth: null })!.depth, 20, "null follows the client");
assert.equal(effectiveSchedule({ rankSchedule: { cadence: "off" as const, depth: 20 } }, { ...kw, depth: 50 }), null, "off is off, whatever the depth");
ok("a keyword's own depth over the client's, in whole tens; null follows the client");

const at20 = monthlyCost(client, [kw, kw, kw]).usd;
const oneAt50 = monthlyCost(client, [kw, kw, { ...kw, depth: 50 }]).usd;
assert.ok(oneAt50 > at20, "deeper costs more");
assert.equal(+(oneAt50 - at20).toFixed(4), +(monthlyCost(client, [{ ...kw, depth: 50 }]).usd - monthlyCost(client, [kw]).usd).toFixed(4), "only that keyword pays for it");
ok(`the monthly cost counts it: 3 keywords at top 20 $${at20}, one of them at top 50 $${oneAt50}`);
console.log("keyword depth checks passed");
