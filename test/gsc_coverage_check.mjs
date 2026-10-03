// Which days of a client's Search Console history can be read as fact (src/lib/gsc/coverage.ts), pure.
// Run: node test/gsc_coverage_check.mjs
import assert from "node:assert/strict";
import { covers, usableRange } from "../src/lib/gsc/coverage.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const TODAY = "2026-10-02";
const good = { gscProperty: "sc-domain:x.example", tracked: true, history: { complete: true, from: "2025-06-03", through: "2026-09-29" } };

assert.deepEqual(usableRange(good, TODAY), { ok: true, from: "2025-06-03", to: "2026-09-29" });
assert.equal(usableRange({ ...good, history: { ...good.history, through: "2026-10-01" } }, TODAY).to, "2026-09-29", "never past the 3-day lag");
ok("a connected, synced, fully downloaded client: from the first stored day to the last settled one");

for (const [c, why] of [
  [null, /isn't connected/],
  [{ ...good, gscProperty: null }, /isn't connected/],
  [{ ...good, tracked: false }, /isn't being synced/],
  [{ ...good, history: null }, /didn't say/],
  [{ ...good, history: { ...good.history, complete: false } }, /still downloading/],
  [{ ...good, history: { ...good.history, through: null } }, /No Search Console days/],
  [{ ...good, history: { complete: true, from: "2026-09-30", through: "2026-10-01" } }, /No settled/],
]) {
  const r = usableRange(c, TODAY);
  assert.equal(r.ok, false);
  assert.match(r.reason, why);
}
ok("not connected, not synced, still downloading or nothing settled: no range, and the reason");

const r = usableRange(good, TODAY);
assert.equal(covers(r, "2026-09-01", "2026-09-29"), true);
assert.equal(covers(r, "2026-09-01", "2026-09-30"), false, "one day past the end");
assert.equal(covers(r, "2025-06-02", "2025-06-30"), false, "one day before the start");
assert.equal(covers({ ok: false, reason: "x" }, "2026-09-01", "2026-09-02"), false);
ok("covers(): a window counts only when every day is inside");

console.log("gsc coverage checks passed");
