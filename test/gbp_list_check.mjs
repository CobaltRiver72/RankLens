// GBP reading from an explicit list (docs/ONBOARDING-PLAN.md Part 2 #8): with list "chosen" tracking reads the client and the map competitors the owner
// chose for the main keywords, in the order chosen, and NOTHING else (no main competitors, no busiest-in-the-pack fill-ins), at most `businesses` of them;
// the preview says who is left out by the cap and what it costs. The old selection ("auto") is unchanged. Nothing is bought: a fake store, no provider.
// Run: node test/gbp_list_check.mjs
import assert from "node:assert/strict";
import { businessesFor, createGbpTracker } from "../server/gbpTracker.mjs";
import { selectBusinesses } from "../src/lib/gbp/compare.ts";
import { normalizeTracking, trackingCost } from "../src/lib/gbp/tracking.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-10-23T12:00:00Z");
const biz = (rank, title, cid, domain) => ({ type: "maps", rankGroup: rank, title, cid, ...(domain ? { domain } : {}), category: "Auto detailing service" });

// The newest map check of two keywords: the client (me), five rivals, and three unrelated businesses that only a fill-in would bring in.
const map = (kw, items) => ({ keyword: kw, checkedAt: NOW - 86_400_000, items });
const checks = [
  map("ceramic coating alpharetta", [biz(1, "Rival One", "r1", "rival1.invalid"), biz(2, "Precision Test", "me", "precision.invalid"), biz(3, "Rival Two", "r2", "rival2.invalid"), biz(4, "Rival Three", "r3"), biz(5, "Rival Four", "r4"), biz(6, "Fill In Dupe", "x1"), biz(7, "Similar Name Co", "x2"), biz(8, "Unrelated Garage", "x3")]),
  map("window tint alpharetta", [biz(1, "Rival One", "r1", "rival1.invalid"), biz(2, "Precision Test", "me", "precision.invalid"), biz(3, "Rival Five", "r5"), biz(4, "Fill In Dupe", "x1"), biz(5, "Similar Name Co", "x2")]),
];
const store = {
  latest: (_id, o) => (o?.kind === "maps" ? checks : []),
  latestProfiles: () => ({}),
  gbpRuns: () => ({}),
  reviewCounts: () => ({}),
  postCids: () => [],
};
const project = { id: "p", name: "Precision Test", domain: "precision.invalid", business: { gmbName: "Precision Test" } };
const mc = (cid, name, since) => ({ cid, name, chosenBy: "user", since });
// The owner chose these for the MONEY keywords: r1 on both keywords (read first), then r3, r4 and r5, and one that is in no stored check (read by its cid).
const keywords = [
  { projectId: "p", query: "ceramic coating alpharetta", status: "active", tier: "money", mapCompetitors: [mc("r1", "Rival One", 1), mc("r3", "Rival Three", 2), mc("r4", "Rival Four", 3)] },
  { projectId: "p", query: "window tint alpharetta", status: "active", tier: "money", mapCompetitors: [mc("r1", "Rival One", 1), mc("r5", "Rival Five", 4), mc("z9", "Not In Any Check", 5)] },
];

// 1. "auto" (the old selection) brings in fill-ins: that is what it did, and it still does.
const auto = businessesFor(store, project, keywords, { max: 25, list: "auto" });
assert.equal(auto.list, "auto");
assert.ok(auto.businesses.some((b) => ["x1", "x2"].includes(b.cid)), "auto fills in unrelated businesses from the pack");
ok("list auto: the old selection, with the nearby fill-ins, is unchanged");

// 2. "chosen": the client, then the chosen ones in order (most keywords first), nothing else.
const chosen = businessesFor(store, project, keywords, { max: 25, list: "chosen" });
assert.equal(chosen.list, "chosen");
assert.deepEqual(chosen.businesses.map((b) => b.cid), ["me", "r1", "r3", "r4", "r5", "z9"], "client, then r1 (chosen on two keywords), r3, r4, r5 and the chosen one not in any check");
assert.ok(!chosen.businesses.some((b) => ["x1", "x2", "x3", "r2"].includes(b.cid)), "no fill-ins: not the unrelated ones, not even rival2 which is in both the Google and the Maps top 10 but was not chosen");
assert.equal(chosen.chosen, 5);
assert.equal(chosen.chosenTotal, 5);
ok("list chosen: the client and the five chosen competitors only, no fill-ins");

// 3. The cap: the client plus the first chosen ones; the rest are left out, and the count says how many.
const capped = businessesFor(store, project, keywords, { max: 3, list: "chosen" });
assert.deepEqual(capped.businesses.map((b) => b.cid), ["me", "r1", "r3"]);
assert.equal(capped.chosenTotal - capped.chosen, 3, "three chosen are left out by a cap of 3");
const cap1 = businessesFor(store, project, keywords, { max: 1, list: "chosen" });
assert.deepEqual(cap1.businesses.map((b) => b.cid), ["me"]);
ok("the cap holds: client plus the first chosen ones, and the rest are counted as left out");

// 4. The switch itself: the saved list and cap (businesses) are what tracking reads while it is ON, and its cost follows the count.
const on = (extra) => ({ ...project, gbpTracking: normalizeTracking({ on: true, ...extra }) });
assert.equal(normalizeTracking({ on: true, list: "chosen" }).list, "chosen");
assert.equal(normalizeTracking({ on: true, list: "auto" }).list, undefined, "auto is the absence of the list");
assert.deepEqual(businessesFor(store, on({ list: "chosen", businesses: 4 }), keywords).businesses.map((b) => b.cid), ["me", "r1", "r3", "r4"], "reading while on stops at the agreed count");
assert.ok(businessesFor(store, on({ businesses: 10 }), keywords).businesses.some((b) => b.cid === "x1"), "a switch with no list keeps reading fill-ins");
ok("a saved switch reads its list and its agreed count");

// 5. The preview (what the app and set_gbp_tracking show before the second click): who, who is left out, the cost.
const tracker = createGbpTracker({ store, spend: {}, provider: { available: () => true }, now: () => NOW });
const pv = tracker.preview(project, { on: true, list: "chosen", businesses: 4 }, keywords);
assert.equal(pv.list, "chosen");
assert.equal(pv.businesses.length, 4);
assert.equal(pv.chosenTotal, 5);
assert.deepEqual(pv.cost, trackingCost(4, { on: true, list: "chosen", businesses: 4 }), "the cost is the cost of that many businesses");
const pvAuto = tracker.preview(project, { on: true }, keywords);
assert.ok(pvAuto.businesses.length > 6, "no list: the full selection, fill-ins included");
assert.ok(pv.cost.usd < pvAuto.cost.usd);
ok(`preview: 4 businesses for $${pv.cost.usd} a month against ${pvAuto.businesses.length} for $${pvAuto.cost.usd} with fill-ins; the cap's ${pv.chosenTotal - pv.chosen} left-out is reported`);

// 6. The pure selection: chosenOnly with nothing chosen is the client alone.
const all = [{ key: "cid:me", cid: "me", name: "Me", isYou: true, categories: [], mapKeywords: 2, bestMaps: 1, checkedAt: 1 }, { key: "cid:x", cid: "x", name: "X", isYou: false, categories: [], mapKeywords: 2, bestMaps: 1, checkedAt: 1 }];
assert.deepEqual(selectBusinesses(all, new Set(["x"]), { chosenOnly: true, chosen: [] }).map((b) => b.cid), ["me"]);
assert.deepEqual(selectBusinesses(all, new Set(["x"]), { chosen: [] }).map((b) => b.cid), ["me", "x"]);
ok("with nothing chosen an explicit list is the client alone; without the flag the selection is as before");

console.log("gbp explicit list checks passed");
