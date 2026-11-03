// Bug hunt, "All shops nearby" (server/areaShops.mjs): 'new' means the shop opened, not that the radius was widened or that the first pull found nothing.
//   - widening 25 → 50 km: the shops of the new ring are not 'new' on the server either (view, count, change-log events, area_businesses newOnly)
//   - a first pull that found no shops is not the baseline: the next pull's shops are the baseline, not a flood of 'new shop' events
// Fake provider, fake spend guard. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_area_new.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { baselinePullAt } from "../src/lib/area/area.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { areaView, createAreaTracker } from "../server/areaShops.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bh-area-"));
// ~ 4 km north per 0.036 degrees; the ring shops sit about 40 km out.
const shop = (cid, title, km) => ({ cid, title, category: "Window tinting service", categories: [], rating: 4.5, reviews: 50, claimed: true, domain: `${title.toLowerCase().replace(/\W+/g, "")}.invalid`, lat: HOME.lat + km / 111, lng: HOME.lng, listedSince: null });
const spend = { async reserve() { return { ok: true }; } };
let shops = [];
const provider = { available: () => true, async categories() { return { window_tinting_service: "Window tinting service" }; }, async search() { return { total: shops.length, shops }; } };

{
  assert.equal(baselinePullAt([]), null);
  assert.equal(baselinePullAt([{ at: 30, found: 5 }, { at: 20, found: 0 }, { at: 10, found: 0 }]), 30, "the first pull that found shops");
  assert.equal(baselinePullAt([{ at: 10, found: 0 }]), null);
}
{
  const store = (await openMarketStore(path.join(dir, "ring.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const tracker = createAreaTracker({ store, spend, provider, now: () => clock });
  const P = { id: "a", name: "So Fresh", client: "https://sofresh.invalid/", homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
  const on = { ...P, areaShops: { on: true, radiusKm: 25 } };
  shops = [shop("1", "Acme Tint", 3), shop("2", "Gloss Garage", 10)];
  assert.equal((await tracker.pull(on)).baseline, true);
  // The owner widens the radius to 50 km: 12 more shops are listed, all in the new ring (30 to 45 km out), and one shop really did open nearby.
  clock += 31 * DAY;
  const ring = Array.from({ length: 12 }, (_, i) => shop(`r${i}`, `Ring Shop ${i}`, 30 + i));
  shops = [...shops, ...ring, shop("9", "Brand New Tint", 5)];
  const wide = { ...on, areaShops: { on: true, radiusKm: 50 } };
  const r = await tracker.pull(wide);
  assert.equal(r.found, 15);
  assert.equal(r.new, 1, "only the shop that opened inside the old radius is new");
  assert.equal(r.events, 1, "one change-log event, not thirteen");
  assert.equal(store.events("a", { from: 0, to: clock + DAY }).filter((e) => e.kind === "area_new").map((e) => e.who).join(), "Brand New Tint");
  const v = areaView(store, wide, clock);
  assert.deepEqual(v.rows.filter((x) => x.isNew).map((x) => x.title), ["Brand New Tint"], "the view (area_businesses newOnly, the app) agrees");
  ok("widening the radius 25 → 50 km: the new ring is not 'new': one event, one new shop in the count and in the view");
}
{
  // The first pull found nothing (wrong categories, a bad day): the next pull is the baseline, not 40 'new shop' events.
  const store = (await openMarketStore(path.join(dir, "empty.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const tracker = createAreaTracker({ store, spend, provider, now: () => clock });
  const on = { id: "b", name: "So Fresh", client: "https://sofresh.invalid/", homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" }, areaShops: { on: true } };
  shops = [];
  const first = await tracker.pull(on);
  assert.equal(first.found, 0);
  clock += 31 * DAY;
  shops = Array.from({ length: 40 }, (_, i) => shop(`s${i}`, `Old Shop ${i}`, 2 + (i % 20)));
  const second = await tracker.pull(on);
  assert.equal(second.baseline, true, "the first pull that found shops is the baseline");
  assert.equal(second.new, 0);
  assert.equal(second.events, 0, "no flood of 'new shop' events for shops that were always there");
  assert.equal(areaView(store, on, clock).rows.filter((x) => x.isNew).length, 0);
  // And from then on a real new shop still is one.
  clock += 31 * DAY;
  shops = [...shops, shop("n1", "Opened Last Week", 4)];
  const third = await tracker.pull(on);
  assert.deepEqual([third.new, third.events, third.baseline], [1, 1, false]);
  ok("a first pull that found nothing is not the baseline: the next pull's shops are, and a later shop is still new");
}
console.log("bughunt area new checks passed");
