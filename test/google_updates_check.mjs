// Google's ranking updates (src/lib/placement/googleUpdates.ts): the built-in
// list is Google's own, table rows add or correct, overlap is by rollout window.
// Run: node test/google_updates_check.mjs
import assert from "node:assert/strict";
import { GOOGLE_UPDATES_BUILT_IN, GOOGLE_UPDATE_SOURCE_RE, allGoogleUpdates, googleUpdatesInRange } from "../src/lib/placement/googleUpdates.ts";

// Every built-in entry is sourced on Google's dashboard, dated sanely, uniquely named.
for (const u of GOOGLE_UPDATES_BUILT_IN) {
  assert.match(u.sourceUrl, /^https:\/\/status\.search\.google\.com\/incidents\/[A-Za-z0-9]+$/, u.name);
  assert.match(u.date, /^\d{4}-\d{2}-\d{2}$/);
  if (u.endDate) assert.ok(u.endDate >= u.date, `${u.name} ends before it starts`);
  assert.ok(!/ongoing issue/i.test(u.name), "outages are not updates");
}
assert.equal(new Set(GOOGLE_UPDATES_BUILT_IN.map((u) => u.name)).size, GOOGLE_UPDATES_BUILT_IN.length);
assert.ok(GOOGLE_UPDATES_BUILT_IN.some((u) => u.name === "March 2026 core update" && u.endDate === "2026-04-08"), "checked on its incident page");

// Table rows add and correct.
const all = allGoogleUpdates([
  { id: "x1", name: "October 2026 core update", date: "2026-10-07", sourceUrl: "https://status.search.google.com/incidents/abc" },
  { id: "x2", name: "September 2026 spam update", date: "2026-09-24", endDate: "2026-09-27", sourceUrl: "https://status.search.google.com/incidents/XhUDXP7A67iHCD2kmbVu" },
  { id: "x3", name: "no source", date: "2026-01-01" },
]);
assert.equal(all[0].name, "October 2026 core update", "newest first");
assert.equal(all.find((u) => u.name === "September 2026 spam update").endDate, "2026-09-27", "a table row corrects the built-in one");
assert.ok(!all.some((u) => u.name === "no source"), "no source, not listed");

// Overlap: by rollout window; one still rolling out runs to today.
const inWin = (s, e, today) => googleUpdatesInRange(all, s, e, today).map((u) => u.name);
assert.deepEqual(inWin("2026-04-01", "2026-04-30", "2026-09-30"), ["March 2026 core update"], "ended Apr 8: overlaps April");
assert.deepEqual(inWin("2026-04-09", "2026-05-20", "2026-09-30"), [], "the gap between March and May");
assert.ok(inWin("2026-09-26", "2026-09-26", "2026-09-30").includes("September 2026 spam update"));

assert.ok(GOOGLE_UPDATE_SOURCE_RE.test("https://developers.google.com/search/blog/2026/10/core-update"));
assert.ok(!GOOGLE_UPDATE_SOURCE_RE.test("https://searchengineland.com/google-core-update"));
console.log("google_updates_check: passed");
