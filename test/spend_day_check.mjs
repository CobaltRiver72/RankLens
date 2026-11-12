// The spend day is a PACIFIC day (docs/ONBOARDING-PLAN.md Part 2 #10): the "today" total and the daily ceilings roll over at midnight America/Los_Angeles,
// not UTC, so the total no longer drops in the middle of the owner's evening. Across both daylight-saving changes. Stored timestamps are untouched: only
// the day LABEL moves. A throwaway state directory and an injected clock; nothing is spent.
// Run: node test/spend_day_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SPEND_RESETS, SPEND_TIME_ZONE, spendDay } from "../server/spendDay.mjs";
import { createSpendGuard } from "../server/companionMount.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const at = (iso) => Date.parse(iso);

// 1. The day label, either side of Pacific midnight, in summer (PDT, UTC-7), in winter (PST, UTC-8) and across both clock changes.
assert.equal(SPEND_TIME_ZONE, "America/Los_Angeles");
const cases = [
  // summer: Pacific midnight is 07:00 UTC
  ["2026-10-23T06:59:59Z", "2026-10-22"],
  ["2026-10-23T07:00:00Z", "2026-10-23"],
  ["2026-10-23T00:00:00Z", "2026-10-22"], // UTC midnight: still the 22nd in Pacific (the old rollover, now gone)
  ["2026-10-23T03:30:00Z", "2026-10-22"], // 8:30 pm Pacific
  // winter: Pacific midnight is 08:00 UTC
  ["2026-12-10T07:59:59Z", "2026-12-09"],
  ["2026-12-10T08:00:00Z", "2026-12-10"],
  // fall back, Sunday 1 Nov 2026 (the day has 25 hours): it starts at 07:00 UTC (PDT) and the next one at 08:00 UTC (PST)
  ["2026-11-01T06:59:59Z", "2026-10-31"],
  ["2026-11-01T07:00:00Z", "2026-11-01"],
  ["2026-11-01T08:30:00Z", "2026-11-01"], // 1:30 am PST, the second 1:30
  ["2026-11-02T07:59:59Z", "2026-11-01"],
  ["2026-11-02T08:00:00Z", "2026-11-02"],
  // spring forward, Sunday 8 Mar 2026 (the day has 23 hours): it starts at 08:00 UTC (PST) and the next one at 07:00 UTC (PDT)
  ["2026-03-08T07:59:59Z", "2026-03-07"],
  ["2026-03-08T08:00:00Z", "2026-03-08"],
  ["2026-03-09T06:59:59Z", "2026-03-08"],
  ["2026-03-09T07:00:00Z", "2026-03-09"],
  // the year end: Pacific is still the 31st when UTC has rolled the year
  ["2026-12-31T20:00:00Z", "2026-12-31"],
  ["2027-01-01T07:59:59Z", "2026-12-31"],
  ["2027-01-01T08:00:00Z", "2027-01-01"],
];
for (const [iso, day] of cases) assert.equal(spendDay(at(iso)), day, `${iso} is the Pacific day ${day}`);
assert.match(SPEND_RESETS, /Pacific/);
ok(`${cases.length} instants land on the right Pacific day, either side of midnight, across both daylight-saving changes and the year end`);

// 2. The guard: the "today" total and the ceiling follow that day, not UTC.
process.env.MAX_DATAFORSEO_USD_PER_DAY = "10";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-spendday-"));
let clock = at("2026-10-22T19:00:00Z"); // noon Pacific on the 22nd
const guard = createSpendGuard(dir, { now: () => clock });

let r = await guard.reserve({ dataforseoUsd: 6 });
assert.equal(r.ok, true);
let s = await guard.status();
assert.equal(s.day, "2026-10-22");
assert.equal(s.dataforseoUsd, 6);
assert.match(s.resets, /Pacific/);

// UTC midnight passes (5 pm Pacific): the total does NOT drop, and the ceiling still counts the 6 already spent.
clock = at("2026-10-23T00:30:00Z");
s = await guard.status();
assert.equal(s.day, "2026-10-22", "still the Pacific 22nd after UTC midnight");
assert.equal(s.dataforseoUsd, 6, "the today total does not drop at UTC midnight");
const over = await guard.reserve({ dataforseoUsd: 5 });
assert.equal(over.ok, false, "6 + 5 is over the $10 ceiling of the Pacific day, even though UTC has rolled");
assert.match(over.reason, /daily DataForSEO ceiling reached/);
assert.equal((await guard.reserve({ dataforseoUsd: 3 })).ok, true);
s = await guard.status();
assert.equal(s.dataforseoUsd, 9);
ok("at 5:30 pm Pacific (past UTC midnight) the total stays $9 and the ceiling still holds");

// The day files are named by the Pacific day.
assert.deepEqual(fs.readdirSync(path.join(dir, "spend")).filter((f) => f.endsWith(".json")), ["2026-10-22.json"]);

// Pacific midnight: a new day, the total starts again.
clock = at("2026-10-23T07:00:00Z");
s = await guard.status();
assert.equal(s.day, "2026-10-23");
assert.equal(s.dataforseoUsd, 0, "it rolls over at midnight Pacific");
assert.equal((await guard.reserve({ dataforseoUsd: 5 })).ok, true);
assert.deepEqual(fs.readdirSync(path.join(dir, "spend")).filter((f) => f.endsWith(".json")).sort(), ["2026-10-22.json", "2026-10-23.json"]);
// and the day before is exactly as it was left.
clock = at("2026-10-23T06:59:59Z");
assert.equal((await guard.status()).dataforseoUsd, 9, "the 22nd is untouched");
ok("at midnight Pacific the total restarts; the day before is kept as it was");

// 3. Across the fall-back day the guard still counts one day (25 hours) and rolls once.
clock = at("2026-11-01T09:00:00Z"); // 1 am PST, the second 1 am
const g2 = createSpendGuard(fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-spendday2-")), { now: () => clock });
await g2.reserve({ dataforseoUsd: 2 });
clock = at("2026-11-02T07:59:00Z"); // 11:59 pm PST on 1 Nov
assert.equal((await g2.status()).day, "2026-11-01");
assert.equal((await g2.status()).dataforseoUsd, 2);
clock = at("2026-11-02T08:00:00Z");
assert.equal((await g2.status()).dataforseoUsd, 0);
ok("across the daylight-saving change the day still rolls once, at Pacific midnight");

// 4. Only the label moved: nothing in the guard writes or reads a timestamp other than the day's name.
const rec = JSON.parse(fs.readFileSync(path.join(dir, "spend", "2026-10-22.json"), "utf8"));
assert.deepEqual(Object.keys(rec).sort(), ["ahrefsUnits", "aiUsd", "dataforseoUsd", "mangoolsRows", "openaiUsd", "semrushUnits"], "the day file holds totals only");
ok("the day file holds totals only: no stored timestamp was changed");

console.log("spend day checks passed");
