// FIX 23 part B: the broken-check rule by distance, and applying an exact id list safely. In-memory market store + the real offline places database. No network.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/serp_fix23_broken_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { applyCheckIds, findBrokenChecks } from "../server/serpAside.mjs";
import { openPlaceLookup, outOfAreaOf, placeOfResult } from "../server/outOfArea.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fix23-"));
const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;
const places = await openPlaceLookup();
assert.ok(places.ok, places.reason);
const T = Date.parse("2026-10-30T15:00:00Z");
const from = Date.parse("2026-10-01T00:00:00Z");
const to = Date.parse("2026-11-01T23:59:59Z");

const org = (titles) => titles.map((t, i) => ({ type: "organic", rankGroup: i + 1, domain: `r${i}.example`, title: t, url: `https://r${i}.example/` }));
let n = 0;
function check(o) {
  const id = o.id ?? `c${++n}`;
  assert.ok(store.addCheck({ id, projectId: o.project, keyword: o.keyword ?? "ppf near me", locationName: o.location, device: "mobile", depth: 20, checkedAt: o.at ?? T + n * 1000, items: o.items, itemTypes: ["organic"], resultsCount: o.resultsCount ?? 0 }, "schedule"));
  return id;
}
const PIN = (lat, lng) => ({ lat, lng, source: "gbp", confirmedAt: 1 });
const projects = {
  van: { domain: "vanshop.example", homePoint: PIN(45.6387, -122.6615) }, // Vancouver WA
  pen: { domain: "penshop.example", homePoint: PIN(39.9568, -75.0607) }, // Pennsauken NJ
  pla: { domain: "plashop.example", homePoint: PIN(33.0198, -96.6989) }, // Plano TX
  pap: { domain: "papshop.example", homePoint: PIN(41.1544, -96.0420) }, // Papillion NE
  nopin: { domain: "nopin.example", homePoint: null },
};
const LA = (k) => Array.from({ length: k }, (_, i) => `Elite Wraps ${["Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles", "Los Angeles"][i]}, CA`);
const plain = (k, tag = "Local Shop") => Array.from({ length: k }, (_, i) => `${tag} ${i}`);

// 1. out of area by distance, not by state -----------------------------------------------------------------------------------------------------------------
{
  const pin = projects.van.homePoint;
  const r = placeOfResult({ title: "Rose City Tint, Portland, OR", url: "https://x.example/" }, pin, places);
  assert.equal(r.kind, "placed");
  assert.ok(r.miles < 15, `Portland is ${r.miles} mi from Vancouver WA`);
  assert.equal(placeOfResult({ title: "Best PPF in Texas", url: "https://x.example/" }, pin, places).kind, "state");
  assert.equal(placeOfResult({ title: "Elite Wraps", url: "https://x.example/" }, pin, places).kind, "none");
  assert.equal(placeOfResult({ title: "Elite Wraps", url: "https://x.example/locations/dallas-tx/" }, pin, places).kind, "placed", "the address names the place");
  assert.equal(placeOfResult({ title: "Window Tint in Dallas", url: "https://x.example/" }, pin, places).kind, "placed", "'in City' with no state");
  ok("placeOfResult: Portland OR is near Vancouver WA; state-only, no place and an address place are read");
}

// 2. the five cases ---------------------------------------------------------------------------------------------------------------------------------------
const vanIds = check({ id: "van1", project: "van", location: "Vancouver,Washington,United States", items: org([...Array.from({ length: 8 }, (_, i) => `Portland Tint ${i}, Portland, OR`), "Vancouver Wraps, Vancouver, WA", "Other Shop"]) });
const penIds = check({ id: "pen1", project: "pen", location: "Pennsauken,New Jersey,United States", items: org([...Array.from({ length: 7 }, (_, i) => `Philly Shop ${i} Philadelphia, PA`), ...plain(3)]) });
check({ id: "pap1", project: "pap", location: "Papillion,Nebraska,United States", items: org([...Array.from({ length: 6 }, (_, i) => `Bluffs Shop ${i} Council Bluffs, Iowa`), ...plain(4)]) });
check({ id: "pla-keep", project: "pla", location: "Plano,Texas,United States", items: org([...LA(6).slice(0, 6), ...plain(4)]) });
check({ id: "pla-4", project: "pla", location: "Plano,Texas,United States", items: org([...LA(4).slice(0, 4), ...plain(6)]) });
check({ id: "pla-3", project: "pla", location: "Plano,Texas,United States", items: org([...LA(3).slice(0, 3), ...plain(7)]) });
check({ id: "pla-state", project: "pla", location: "Plano,Texas,United States", items: org([...Array.from({ length: 8 }, () => "Best Tint in California"), ...plain(2)]) });
check({ id: "pla-ownstate", project: "pla", location: "Plano,Texas,United States", items: org([...Array.from({ length: 8 }, () => "Best Tint in Texas"), ...plain(2)]) });
check({ id: "nopin1", project: "nopin", location: "Plano,Texas,United States", items: org([...LA(8).slice(0, 8), ...plain(2)]) });
// The shop is in the results: plain, and goto-wrapped, and as a subdomain.
const withShop = (rank, domain, url) => org([...LA(7).slice(0, 7), ...plain(3)]).map((it, i) => (i === rank - 1 ? { ...it, domain, ...(url ? { url } : {}) } : it));
check({ id: "pla-shop", project: "pla", location: "Plano,Texas,United States", items: withShop(4, "plashop.example") });
check({ id: "pla-sub", project: "pla", location: "Plano,Texas,United States", items: withShop(5, "www.plashop.example") });
check({ id: "pla-goto", project: "pla", location: "Plano,Texas,United States", items: withShop(6, "google.com", `https://www.google.com/goto?url=${encodeURIComponent("https://plashop.example/ppf/")}`) });
// Already set aside, and one outside the range.
check({ id: "pla-aside", project: "pla", location: "Plano,Texas,United States", items: org([...LA(8).slice(0, 8), ...plain(2)]) });
assert.equal(store.setCheckAside("pla-aside", true, { reason: "earlier", by: "auto" }).changed, true);
check({ id: "pla-late", project: "pla", location: "Plano,Texas,United States", at: Date.parse("2026-11-09T12:00:00Z"), items: org([...LA(8).slice(0, 8), ...plain(2)]) });

const r = findBrokenChecks(store, { from, to, places, projects });
const keep = r.found.map((x) => x.checkId).sort();
const held = r.heldBack.map((x) => x.checkId).sort();
assert.deepEqual(keep, ["pla-keep"], JSON.stringify(r.found.map((x) => [x.checkId, x.why])));
assert.ok(!keep.includes("van1") && !keep.includes("pen1") && !keep.includes("pap1"), "metro neighbours across a state line are local");
assert.deepEqual(held, ["nopin1", "pla-3", "pla-4", "pla-state"], `held: ${JSON.stringify(r.heldBack.map((x) => [x.checkId, x.why]))}`);
assert.ok(!held.includes("pla-ownstate"), "a result naming only the check's own state is ordinary");
assert.ok(!keep.includes("pla-shop") && !keep.includes("pla-sub") && !keep.includes("pla-goto") && ![...held].some((x) => x.startsWith("pla-shop") || x === "pla-sub" || x === "pla-goto"), "the shop is in the results (plain, subdomain, goto-wrapped): never listed");
assert.ok(!keep.includes("pla-aside") && !keep.includes("pla-late"));
assert.equal(r.alreadyAside, 1, "already set aside is excluded and counted");
assert.equal(r.found[0].outOfArea, "6 of 10");
assert.match(r.found[0].farthest, /Los Angeles CA 1,\d{3} mi/);
assert.match(r.found[0].pin, /shop pin/);
assert.deepEqual(r.keepResultsCount, { zero: 1, notZero: 0 });
assert.match(r.heldBack.find((x) => x.checkId === "pla-4").why, /4 of the top 10/);
assert.match(r.heldBack.find((x) => x.checkId === "nopin1").pin, /none/);
assert.equal(store.checkAsideCount(), 1, "the dry run wrote nothing");
ok("Vancouver/Portland, Pennsauken/Philadelphia, Papillion/Council Bluffs are local; Plano with 6 Los Angeles is kept; 4 of 10, state-only and no pin are held; shop found and already aside are left out");

// 3. the pin falls back to the map grid centre, then to nothing; resultsCount is not required -----------------------------------------------------------------
{
  store.createScan({ id: "gs-pin", client: "gridonly", keyword: "ppf", center: { lat: 33.0198, lng: -96.6989 }, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: T - 1000, cost: 0.01 });
  check({ id: "grid1", project: "gridonly", location: "Plano,Texas,United States", resultsCount: 90000, items: org([...LA(6).slice(0, 6), ...plain(4)]) });
  const g = findBrokenChecks(store, { project: "gridonly", from, to, places, projects: { gridonly: { domain: "g.example", homePoint: null } } });
  assert.equal(g.found.length, 1);
  assert.equal(g.found[0].pin, "map grid centre");
  assert.deepEqual(g.keepResultsCount, { zero: 0, notZero: 1 }, "a normal result count does not stop it; it is reported");
  ok("no home point: the map grid centre is the pin (named in the row); Google's result count is not required");
}

// 4. apply an exact id list --------------------------------------------------------------------------------------------------------------------------------
{
  const domains = Object.fromEntries(Object.entries(projects).map(([id, v]) => [id, v.domain]));
  store.db.prepare("INSERT INTO serp_check (id, project, keyword, location, device, depth, checked_at, source, kind, error) VALUES ('err1','pla','x','Plano,Texas,United States','mobile',20,?, 'schedule','organic','boom')").run(T);
  const ids = ["pla-keep", "pla-4", "pla-shop", "pla-goto", "pla-sub", "pla-aside", "nope-1", "err1", "pla-keep"];
  const dry = applyCheckIds(store, ids, { domains, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(store.checkAsideCount(), 1, "a dry run writes nothing");
  assert.equal(dry.given, 8);
  assert.equal(dry.duplicatesIgnored, 1);
  assert.deepEqual(dry.rows.map((x) => [x.checkId, x.action]), [["pla-keep", "would set aside"], ["pla-4", "would set aside"], ["pla-shop", "shop found"], ["pla-goto", "shop found"], ["pla-sub", "shop found"], ["pla-aside", "already aside"]]);
  const done = applyCheckIds(store, ids, { domains, dryRun: false, at: T, reason: "Reviewed by the PM" });
  assert.equal(done.setAside, 2, "exactly the two ids that were not shop-found: pla-keep and pla-4 (pla-4 is a held one a person approved)");
  assert.equal(done.alreadyAside, 1);
  assert.deepEqual(done.skippedShopFound.map((x) => [x.checkId, x.rank]).sort(), [["pla-goto", 6], ["pla-shop", 4], ["pla-sub", 5]], "shop found: skipped with the rank, plain, wrapped and subdomain");
  assert.deepEqual(done.notInStore.map((x) => x.checkId), ["nope-1"]);
  assert.deepEqual(done.failed.map((x) => x.checkId), ["err1"]);
  assert.equal(done.setAside + done.alreadyAside + done.skippedShopFound.length + done.notInStore.length + done.failed.length, done.given, "reconciles");
  assert.equal(done.reconciled, true);
  assert.equal(store.checkById("pla-shop").asideAt, undefined, "the shop-found check was left alone");
  const k = store.checkById("pla-keep");
  assert.equal(k.asideReason, "Reviewed by the PM");
  assert.equal(k.asideBy, "claude");
  const again = applyCheckIds(store, ids, { domains, dryRun: false, at: T });
  assert.equal(again.setAside, 0, "twice sets nothing twice");
  assert.equal(again.alreadyAside, 3);
  assert.equal(store.checkById("pla-4").asideReason, "Reviewed by the PM");
  const dflt = applyCheckIds(store, ["pla-3"], { domains, dryRun: false, at: T });
  assert.equal(store.checkById("pla-3").asideReason, "Broken check reviewed by SEO-Main PM (FIX-21 apply list)");
  assert.equal(dflt.setAside, 1);
  // A client with no website on its record: the guard cannot run, so nothing is set aside.
  const nodom = applyCheckIds(store, ["van1"], { domains: {}, dryRun: false, at: T });
  assert.equal(nodom.setAside, 0);
  assert.equal(nodom.failed.length, 1);
  ok("an exact id list: shop found (plain, wrapped, subdomain) is skipped with its rank; failed, missing and already-aside are counted; it reconciles; twice sets nothing twice; the default reason is kept");
}

// 5. outOfAreaOf on its own: top 10 only ------------------------------------------------------------------------------------------------------------------
{
  const items = org([...plain(10), ...LA(6).slice(0, 6)]);
  assert.equal(outOfAreaOf(items, projects.pla.homePoint, places).out, 0, "results below rank 10 are not read");
  ok("only the top 10 are read");
}
console.log("serp_fix23_broken_check: all passed");
