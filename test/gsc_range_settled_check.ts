// "Last N days" and "all history" end at the last SETTLED day (today minus 3, Pacific), not at today: counting the days
// Google has not finished reporting made every live client read as falling against a settled previous period.
//
// SAFETY: pure date arithmetic plus fake-indexeddb; nothing is fetched.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/gsc_range_settled_check.ts
import "fake-indexeddb/auto";
import { rangeId, resolveRange, previousPeriod, daysInRange } from "@/lib/gsc/live";
import { gscToday } from "@/lib/gsc/range";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}

const day = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const settled = day(gscToday(), -3);

const r28 = resolveRange(rangeId("p1", { kind: "last", days: 28 }))!;
assert(r28.end === settled, `"Last 28 days" ends at the last settled day (${r28.end} vs ${settled})`);
assert(daysInRange(r28.start, r28.end) === 28, "and still spans exactly 28 days");

const r7 = resolveRange(rangeId("p1", { kind: "last", days: 7 }))!;
assert(r7.end === settled && daysInRange(r7.start, r7.end) === 7, "a 7-day range is 7 settled days");

const prev = previousPeriod(r28);
assert(prev.end === day(r28.start, -1) && daysInRange(prev.start, prev.end) === 28, "the period before it is the 28 days directly before, both settled");

const all = resolveRange(rangeId("p1", { kind: "all" }), "2025-06-01")!;
assert(all.start === "2025-06-01" && all.end === settled, "all history runs from the first stored day to the last settled day");

const fixed = resolveRange(rangeId("p1", { kind: "fixed", start: "2026-01-01", end: "2026-01-31" }))!;
assert(fixed.start === "2026-01-01" && fixed.end === "2026-01-31", "a range the user typed is left exactly as typed");

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\ngsc_range_settled_check: all passed");
