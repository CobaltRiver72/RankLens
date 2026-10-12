// Phase L3, every shop in the area (docs/LOCAL-AND-AI-PLAN.md): the category match, the cost, the monthly pull behind a per-client switch that is
// OFF, "new since the first pull", the change-log event. Throwaway data only: a fake DataForSEO (fetch), a fake spend ceiling. No paid call is made.
// Run: node test/area_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listingsCategories, listingsSearch, parseListing } from "../companion/providers/dataforseo.mjs";
import { AREA_LIMIT, DEFAULT_RADIUS_KM, NEW_FOR_DAYS, areaCostFor, areaCostMax, areaCostPerMonth, isNewShop, newShopSummary, normalizeArea, resolveCategories } from "../src/lib/area/area.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { areaView, createAreaTracker } from "../server/areaShops.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };

// --- the library -------------------------------------------------------------------------------------------------
{
  assert.deepEqual(normalizeArea(undefined), { on: false, radiusKm: 25 }, "OFF until switched on");
  assert.equal(DEFAULT_RADIUS_KM, 25);
  assert.equal(normalizeArea({ on: true, radiusKm: 500 }).radiusKm, 100);
  assert.equal(normalizeArea({ on: true, radiusKm: 0 }).radiusKm, 1);
  assert.deepEqual(normalizeArea({ on: true, categories: ["a", "a", "b"] }).categories, ["a", "b"]);
  assert.equal(areaCostMax(), 0.066, "$0.012 + 150 × $0.00036 at most");
  assert.equal(areaCostFor(100), 0.048, "100 businesses: the plan's ≈ $0.05");
  assert.equal(areaCostPerMonth(), 0.070714);
  const cats = { car_detailer: "Car detailer", car_detailing_service: "Car detailing service", window_tinting_service: "Window tinting service", auto_restyling: "Auto restyling service", ppf: "Paint protection film service", pet_store: "Pet store", car_wash: "Car wash", auto_glass: "Auto glass shop" };
  const found = resolveCategories(cats);
  assert.deepEqual(found.map((c) => c.id).sort(), ["auto_restyling", "car_detailer", "car_detailing_service", "ppf", "window_tinting_service"].sort(), "the client's four kinds (and not pet stores or car washes)");
  assert.ok(found.length <= 10);
  assert.deepEqual(resolveCategories([{ id: "x", name: "Window Tinting Service" }]).map((c) => c.id), ["x"], "also a list of {id, name}");
  assert.deepEqual(resolveCategories(null), []);
  assert.deepEqual(resolveCategories({ a: "Bakery" }), []);
  const now = Date.parse("2026-10-07T12:00:00Z");
  assert.equal(isNewShop({ firstSeen: now - DAY }, null, now), false, "no first pull, no 'new'");
  assert.equal(isNewShop({ firstSeen: now - 100 * DAY }, now - 200 * DAY, now), false, "older than 60 days");
  assert.equal(isNewShop({ firstSeen: now - 20 * DAY }, now - 20 * DAY, now), false, "in the first pull itself");
  assert.equal(isNewShop({ firstSeen: now - 5 * DAY }, now - 35 * DAY, now), true);
  assert.equal(NEW_FOR_DAYS, 60);
  assert.equal(newShopSummary({ title: "Acme Tint", category: "Window tinting service" }, 4.04), "New window tinting listed 4.0 km away: Acme Tint.");
  assert.equal(newShopSummary({ title: "X" }, null), "New shop listed nearby: X.");
  ok("the library: off by default; $0.012 + $0.00036 a business (≤ $0.066 a pull); the four kinds of category found in DataForSEO's list; 'new' means after the first pull, within 60 days");
}

// --- the provider -----------------------------------------------------------------------------------------------
const realFetch = globalThis.fetch;
{
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith("/business_listings/categories")) return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ categories: { car_detailer: "Car detailer", pet_store: "Pet store" } }] }] });
    if (u.endsWith("/business_listings/search/live")) {
      return Response.json({
        status_code: 20000,
        tasks: [{ status_code: 20000, result: [{ total_count: 212, count: 2, items: [
          { type: "business_listing", title: "Acme Tint", cid: "111", category: "Window tinting service", additional_categories: ["Car detailer"], rating: { value: 4.8, votes_count: 90 }, is_claimed: true, domain: "www.acmetint.invalid", phone: "+1", address: "1 Main St", latitude: 26.2, longitude: -81.8, first_seen: "2026-09-20 10:00:00 +00:00" },
          { type: "business_listing", title: "No Cid" },
        ] }] }],
      });
    }
    return Response.json({ status_code: 40400, status_message: `unexpected ${u}` }, { status: 404 });
  };
  try {
    const cats = await listingsCategories({ login: "l", password: "p" });
    assert.deepEqual(cats, [{ id: "car_detailer", name: "Car detailer" }, { id: "pet_store", name: "Pet store" }]);
    const r = await listingsSearch({ login: "l", password: "p", categories: ["car_detailer"], lat: HOME.lat, lng: HOME.lng, radiusKm: 25, limit: 150 });
    const post = calls.find((c) => c.url.endsWith("/search/live"));
    assert.equal(post.method, "POST");
    assert.deepEqual(post.body, [{ categories: ["car_detailer"], location_coordinate: "26.1421,-81.7948,25", limit: 150, order_by: ["rating.votes_count,desc"] }], "coordinate with the radius in KILOMETRES, the busiest first");
    assert.equal(r.total, 212);
    assert.equal(r.shops.length, 1, "a listing with no cid is skipped");
    assert.deepEqual(r.shops[0], { cid: "111", title: "Acme Tint", category: "Window tinting service", categories: ["Car detailer"], rating: 4.8, reviews: 90, claimed: true, domain: "acmetint.invalid", phone: "+1", address: "1 Main St", lat: 26.2, lng: -81.8, listedSince: "2026-09-20" });
    await assert.rejects(() => listingsSearch({ login: "l", password: "p", categories: [], lat: 1, lng: 1 }), /categories are required/);
    assert.equal(parseListing(null), null);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("Business Listings: the free category list; one live search with the radius in km; listings read back (no cid, skipped)");
}

// --- the tracker: off until switched on; a confirmed pin; reserved before the call; new shops after the first pull -----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-area-"));
const shop = (cid, title, extra = {}) => ({ cid, title, category: "Window tinting service", categories: [], rating: 4.5, reviews: 50, claimed: true, domain: `${title.toLowerCase().replace(/\W+/g, "")}.invalid`, lat: HOME.lat + 0.03, lng: HOME.lng, listedSince: null, ...extra });
{
  const store = (await openMarketStore(path.join(dir, "a.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  let ceiling = false;
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return ceiling ? { ok: false, reason: "daily DataForSEO ceiling reached" } : { ok: true }; } };
  let shops = [shop("1", "Acme Tint"), shop("2", "Gloss Garage")];
  const asked = [];
  let catCalls = 0;
  const provider = { available: () => true, async categories() { catCalls++; return { car_detailer: "Car detailer", window_tinting_service: "Window tinting service", pet_store: "Pet store" }; }, async search(o) { asked.push(o); return { total: shops.length + 40, shops }; } };
  const tracker = createAreaTracker({ store, spend, provider, now: () => clock });
  const P = { id: "a", name: "So Fresh", client: "https://sofresh.invalid/", homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" }, competitorDomains: ["glossgarage.invalid"] };
  const on = { ...P, areaShops: { on: true } };

  // OFF: nothing is asked or priced.
  const off = await tracker.pull(P);
  assert.equal(off.code, "off");
  const r0 = {};
  await tracker.run({ project: [P] }, r0, {});
  assert.equal(asked.length + reserved.length, 0, "a client whose switch is off is never searched");

  // No confirmed pin: refused with the reason.
  const nopin = await tracker.pull({ ...on, homePoint: { ...HOME, source: "gbp" } });
  assert.equal(nopin.code, "no-pin");
  assert.match(nopin.reason, /Confirm the shop's pin first/);

  // The plan: the categories found, the most it can cost; nothing reserved.
  const pl = await tracker.plan(on);
  assert.deepEqual(pl.categories.ids.sort(), ["car_detailer", "window_tinting_service"]);
  assert.equal(pl.costMaxUsd, 0.066);
  assert.equal(pl.due, true);
  assert.equal(pl.blocked, null);
  assert.equal(reserved.length, 0, "planning spends nothing");

  // The FIRST pull is the baseline: reserved first, stored, no 'new', no events.
  const first = await tracker.pull(on);
  assert.equal(first.ok, true);
  assert.deepEqual([first.found, first.new, first.baseline, first.events], [2, 0, true, 0]);
  assert.deepEqual(reserved, [0.066], "the most it can cost, reserved before the call");
  assert.equal(first.costUsd, areaCostFor(2));
  assert.deepEqual(asked[0], { categories: pl.categories.ids, lat: HOME.lat, lng: HOME.lng, radiusKm: 25, limit: AREA_LIMIT });
  assert.equal(store.areaShops("a").length, 2);

  // Not due for a month.
  clock += 10 * DAY;
  assert.equal((await tracker.pull(on)).skipped, "not due");
  assert.equal(asked.length, 1);

  // A month later a new shop has appeared: flagged, one dated change-log event, and the shop that is not near gets its distance.
  clock += 20 * DAY;
  shops = [shop("1", "Acme Tint"), shop("2", "Gloss Garage"), shop("3", "Fresh Tint Co", { lat: HOME.lat + 0.036, lng: HOME.lng })];
  const second = await tracker.pull(on);
  assert.deepEqual([second.found, second.new, second.baseline, second.events], [3, 1, false, 1]);
  const evs = store.events("a", { from: 0, to: clock + DAY });
  assert.equal(evs.length, 1);
  assert.equal(evs[0].kind, "area_new");
  assert.equal(evs[0].keyword, "nearby shops");
  assert.match(evs[0].summary, /^New window tinting listed 4\.0 km away: Fresh Tint Co\.$/);
  const again = await tracker.pull(on, { force: true });
  assert.equal(again.events, 0, "reading the same shops again adds no second event");

  // The view: distance, new, watched, the map pack.
  store.addCheck({ id: "m1", projectId: "a", keyword: "window tint naples", kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: clock - DAY, items: [{ type: "maps", rankGroup: 2, title: "Gloss Garage", cid: "2", domain: "glossgarage.invalid" }, { type: "maps", rankGroup: 4, title: "So Fresh", cid: "42" }] }, "schedule");
  const v = areaView(store, on, clock);
  assert.equal(v.rows.length, 3);
  assert.equal(v.rows[0].title, "Fresh Tint Co", "new shops first");
  assert.equal(v.rows[0].isNew, true);
  const gloss = v.rows.find((r) => r.cid === "2");
  assert.deepEqual([gloss.mapKeywords, gloss.bestMaps, gloss.watched, gloss.isNew], [1, 2, true, false], "ranks for 1 keyword in the map pack; already on the competitor list");
  assert.equal(v.rows.find((r) => r.cid === "1").mapKeywords, 0);
  assert.ok(Math.abs(v.rows.find((r) => r.cid === "1").km - 3.3) < 0.2);
  assert.ok(!v.rows.some((r) => r.cid === "42"), "the client's own listing is not listed among the others");

  // The ceiling stops it before the call; no key says so.
  clock += 40 * DAY;
  ceiling = true;
  const before = asked.length;
  const stopped = await tracker.pull(on);
  assert.equal(stopped.code, "spend-ceiling");
  assert.equal(asked.length, before);
  ceiling = false;
  assert.equal((await createAreaTracker({ store, spend, provider: { ...provider, available: () => false }, now: () => clock }).pull(on)).code, "no-key");

  // The monthly pass, from the scheduler's tables.
  const r = {};
  await tracker.run({ project: [on, { ...P, id: "b", areaShops: { on: false } }] }, r, {});
  assert.equal(r.area.clients, 1);
  ok("the tracker: off means untouched; needs the confirmed pin; the most it can cost is reserved before the call; the first pull is a baseline; a new shop is one dated event; the ceiling stops it");
}

// --- the routes -----------------------------------------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "r.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const provider = { available: () => true, categories: async () => ({ car_detailer: "Car detailer" }), search: async () => ({ total: 1, shops: [shop("1", "Acme Tint")] }) };
  const tracker = createAreaTracker({ store, spend, provider, now: () => clock });
  let project = { id: "a", name: "So Fresh", client: "https://sofresh.invalid/", homePoint: { ...HOME, source: "gbp", confirmedAt: 1 } };
  const sent = [];
  const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend, area: tracker, readProject: async (id) => (id === "a" ? project : null), now: () => clock });
  const call = async (method, url) => {
    sent.length = 0;
    await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
    return sent[0];
  };
  assert.equal((await call("POST", "/api/market/area/pull?client=a&confirm=1")).status, 409, "refused while the switch is off");
  assert.equal((await call("GET", "/api/market/area/shops?client=a")).body.shops.length, 0);
  assert.equal((await call("GET", "/api/market/area/plan?client=a")).body.cfg.on, false);
  project = { ...project, areaShops: { on: true } };
  const dry = await call("POST", "/api/market/area/pull?client=a");
  assert.equal(dry.body.dryRun, true);
  assert.equal(dry.body.costMaxUsd, 0.066);
  assert.equal(reserved.length, 0, "without confirm=1 nothing is reserved or called");
  const go = await call("POST", "/api/market/area/pull?client=a&confirm=1");
  assert.equal(go.status, 200);
  assert.equal(go.body.found, 1);
  assert.deepEqual(reserved, [0.066]);
  const shops = await call("GET", "/api/market/area/shops?client=a");
  assert.equal(shops.body.shops[0].title, "Acme Tint");
  assert.equal(shops.body.pulls.length, 1);
  project = { ...project, homePoint: { ...HOME, source: "gbp" } };
  assert.equal((await call("POST", "/api/market/area/pull?client=a&confirm=1")).status, 409, "no confirmed pin");
  ok("routes: refused while off; the cost first; confirm reserves the most it can cost and pulls; the shops listed; no pin refused");
}

// --- a failed pull is not tried again at every pass ---------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "fail.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  let works = false;
  const provider = { available: () => true, categories: async () => ({ car_detailer: "Car detailer" }), search: async () => { if (!works) throw new Error("DataForSEO is down"); return { total: 1, shops: [shop("1", "Acme Tint")] }; } };
  const tracker = createAreaTracker({ store, spend, provider, now: () => clock });
  const project = { id: "f", name: "F", client: "https://f.invalid/", areaShops: { on: true }, homePoint: { ...HOME, source: "gbp", confirmedAt: 1 } };
  const r1 = await tracker.pull(project);
  assert.equal(r1.code, "failed");
  clock += 15 * 60_000;
  const r2 = await tracker.pull(project);
  assert.equal(r2.skipped, "waiting after a failed pull", "a quarter of an hour later it is NOT tried (and reserved) again");
  assert.equal(reserved.length, 1, "so only the first try reserved money");
  clock += 25 * 3_600_000;
  works = true;
  const r3 = await tracker.pull(project);
  assert.equal(r3.ok && !r3.skipped, true, "a day on, it is tried again and works");
  ok("a failed shops-nearby pull waits a day instead of reserving its cost every 15 minutes");
}

console.log("area_check: all passed");
