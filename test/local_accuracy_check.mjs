// Phase L0, accuracy foundation (docs/LOCAL-AND-AI-PLAN.md): exact points, saved proof, a mismatch is suspect, the sandbox
// switch, the price catalog, the location-code fallback, the shop pin that only counts once confirmed.
// Throwaway data only: a fake DataForSEO (fetch), a fake vault, a fake spend ceiling. No paid call is made.
// Run: node test/local_accuracy_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serpCheck, mapsCheck, dataforseoBase, sandboxOn, taskProof, locationFields } from "../companion/providers/dataforseo.mjs";
import { createLocationBook } from "../companion/providers/locations.mjs";
import { ORGANIC_PER_10, MAPS_PER_100, organicCost, mapsCost, gridScanCost, listingsSearchCost, reviewsCost, postsCost } from "../src/lib/dataforseo/prices.ts";
import { serpCheckCost, mapsCheckCost } from "../src/lib/serp/depth.ts";
import { estimateCost } from "../server/companionMount.mjs";
import { validPoint, organicCoordinate, mapsCoordinate, parseCoordinate, distanceKm, resolveCheckPoint, confirmedHome, checkedFromLabel, cityOf } from "../src/lib/serp/point.ts";
import { assessRun, assessMaps, locationMismatch } from "../src/lib/serp/suspect.ts";
import { diffOrigin, originKey } from "../src/lib/serp/changes.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";
import { syncEvents } from "../server/serpChanges.mjs";
import { createGeocoder } from "../server/geocode.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const SFSC = { lat: 26.1421, lng: -81.7948 };

// --- the price catalog: one set of numbers ---------------------------------------------------------------
{
  assert.deepEqual(ORGANIC_PER_10, { standard: 0.0006, priority: 0.0012, live: 0.002 });
  assert.deepEqual(MAPS_PER_100, { standard: 0.0006, priority: 0.0012, live: 0.002 });
  assert.equal(organicCost(20), 0.0012, "depth 20 is two pages");
  assert.equal(organicCost(100), 0.006);
  assert.equal(mapsCost(20), 0.0006, "billed per 100: depth 20 and depth 100 cost the same");
  assert.equal(mapsCost(100), 0.0006);
  assert.equal(mapsCost(101), 0.0012);
  assert.equal(gridScanCost(49), 0.0294, "a 7×7 grid: $0.029 a keyword per scan, as the plan says");
  assert.equal(listingsSearchCost(100), 0.048);
  assert.equal(reviewsCost(20), 0.0015);
  assert.equal(postsCost(10), 0.00225);
  // The app's own helpers read the catalog, not a copy of it.
  assert.equal(serpCheckCost(20), organicCost(20));
  assert.equal(serpCheckCost(100, "live"), organicCost(100, "live"));
  assert.equal(mapsCheckCost(), mapsCost(100));
  // The server's ceiling counts the same price, and the companion's own table (a separate package) agrees.
  assert.equal(estimateCost({ kind: "serp-check", provider: { name: "dataforseo" }, items: [{ depth: 20 }] }).dataforseoUsd, organicCost(20));
  const companionSrc = fs.readFileSync(new URL("../companion/server.mjs", import.meta.url), "utf8");
  assert.match(companionSrc, new RegExp(`"dataforseo:standard": ${ORGANIC_PER_10.standard}`), "companion/server.mjs prices the standard queue like the catalog");
  assert.match(companionSrc, new RegExp(`"dataforseo:live": ${ORGANIC_PER_10.live}`));
  ok("one price catalog: the app, the server's ceiling and the companion agree");
}

// --- coordinates ---------------------------------------------------------------------------------------
{
  assert.deepEqual(validPoint("26.14210001", "-81.79480009"), { lat: 26.1421, lng: -81.7948001 }, "7 decimals at most");
  assert.equal(validPoint(91, 0), null);
  assert.equal(validPoint(0, 0), null, "0,0 is 'no value', never a shop");
  assert.equal(validPoint("", ""), null);
  assert.equal(validPoint(NaN, 1), null);
  assert.equal(organicCoordinate(SFSC), "26.1421,-81.7948,200", "organic: the radius is in millimetres, 200 = 0.2 m, an exact point");
  assert.equal(mapsCoordinate(SFSC), "26.1421,-81.7948,12z", "maps: a zoom with the z (default 12)");
  assert.equal(mapsCoordinate(SFSC, 99), "26.1421,-81.7948,21z", "zoom clamped to 3–21");
  assert.equal(mapsCoordinate(SFSC, 1), "26.1421,-81.7948,3z");
  assert.deepEqual(parseCoordinate("26.1421,-81.7948,14z"), { lat: 26.1421, lng: -81.7948, last: "14z" });
  assert.equal(parseCoordinate("nonsense"), null);
  assert.ok(Math.abs(distanceKm({ lat: 26.1421, lng: -81.7948 }, { lat: 26.1421, lng: -81.7848 }) - 1.0) < 0.05, "0.01° of longitude at 26°N is about a kilometre");
  ok("coordinate strings: organic radius 200 mm, maps zoom, bounds, parse, distance");
}

// --- which point a keyword is checked from -------------------------------------------------------------
{
  // Since 2026-11-03 the shop pin is used for the ordinary Google checks only when the client's Check location is "pin" (the default is the city name);
  // the Maps surface keeps the pin whatever it says. test/rank_accuracy_check.mjs covers the choice itself.
  const pinMode = (p) => ({ ...p, checkLocation: { mode: "pin" } });
  const unconfirmed = { homePoint: { ...SFSC, source: "gbp" }, business: { addressLocality: "Naples" } };
  const confirmed = { homePoint: { ...SFSC, source: "gbp", confirmedAt: 1 }, business: { addressLocality: "Naples" } };
  assert.equal(confirmedHome(unconfirmed), null, "a suggestion is not used");
  assert.ok(confirmedHome(confirmed));
  assert.equal(resolveCheckPoint(pinMode(unconfirmed), { query: "auto detailing near me", location: "Naples, FL" }), null, "until the user confirms it, checks keep using the city");
  assert.equal(resolveCheckPoint(pinMode(confirmed), { query: "auto detailing near me", location: "Naples, FL" }).kind, "home");
  assert.match(resolveCheckPoint(pinMode(confirmed), { query: "auto detailing near me", location: "Naples, FL" }).why, /near me/);
  assert.equal(resolveCheckPoint(pinMode(confirmed), { query: "ceramic coating naples", location: "Naples, FL" }).kind, "home", "the client's own city: from the shop");
  assert.equal(resolveCheckPoint(pinMode(confirmed), { query: "ceramic coating naples", location: "Naples,Florida,United States" }).kind, "home", "DataForSEO's spelling reads the same");
  assert.equal(resolveCheckPoint(pinMode(confirmed), { query: "ceramic coating estero", location: "Estero, FL" }), null, "another city with no point: the city's location code");
  const estero = { kind: "city", lat: 26.4381, lng: -81.8068, label: "Estero center" };
  assert.deepEqual(resolveCheckPoint(pinMode(confirmed), { query: "ceramic coating estero", location: "Estero, FL", checkFrom: estero }), { lat: 26.4381, lng: -81.8068, kind: "city", label: "Estero center", why: "you chose this city's point" });
  assert.equal(resolveCheckPoint(pinMode(unconfirmed), { query: "x", location: "Estero, FL", checkFrom: estero }).kind, "city", "a point the user placed needs no shop pin");
  assert.equal(resolveCheckPoint(pinMode(unconfirmed), { query: "x", checkFrom: { kind: "home" } }), null, "'the shop' without a confirmed pin is not a point");
  assert.equal(resolveCheckPoint(pinMode(confirmed), { query: "x", checkFrom: { kind: "point", lat: 200, lng: 1 } }), null, "a bad point is no point, never a guess");
  assert.equal(resolveCheckPoint(confirmed, { query: "ceramic coating naples", location: "Naples, FL" }), null, "the default for the client's own city: the city name, not the pin");
  assert.equal(resolveCheckPoint(confirmed, { query: "auto detailing near me", location: "Naples, FL" }).kind, "home", "the default for near me: the pin");
  assert.equal(resolveCheckPoint(confirmed, { query: "auto detailing near me", location: "Naples, FL" }, { surface: "maps" }).kind, "home", "Maps keeps the pin");
  assert.equal(checkedFromLabel(null, "Naples,Florida,United States"), "Naples (city center)");
  assert.equal(cityOf("Naples,Florida,United States"), "naples");
  ok("the shop pin counts only once confirmed; near-me and the client's own city use it; another city needs its own point");
}

// --- the request: one location field, a point wins over a code over a name -----------------------------
{
  assert.deepEqual(locationFields({ locationCoordinate: "26.1421,-81.7948,200", locationCode: 1, locationName: NAPLES }), { location_coordinate: "26.1421,-81.7948,200" });
  assert.deepEqual(locationFields({ locationCode: 1026001, locationName: NAPLES }), { location_code: 1026001 });
  assert.deepEqual(locationFields({ locationName: NAPLES }), { location_name: NAPLES });
  assert.deepEqual(locationFields({}), { location_name: "United States" });
  assert.equal(sandboxOn({}), false);
  assert.equal(sandboxOn({ DATAFORSEO_SANDBOX: "1" }), true);
  assert.equal(sandboxOn({ DATAFORSEO_SANDBOX: "true" }), true);
  assert.equal(sandboxOn({ DATAFORSEO_SANDBOX: "0" }), false);
  assert.equal(dataforseoBase({}), "https://api.dataforseo.com");
  assert.equal(dataforseoBase({ DATAFORSEO_SANDBOX: "1" }), "https://sandbox.dataforseo.com", "the sandbox switch is in one place");
  assert.equal(dataforseoBase({ DATAFORSEO_BASE_URL: "http://127.0.0.1:4545/" }), "http://127.0.0.1:4545", "a fake DataForSEO on this machine, for tests");
  assert.equal(dataforseoBase({ DATAFORSEO_BASE_URL: "https://evil.example" }), "https://api.dataforseo.com", "any other address is ignored: the login never goes elsewhere");
  assert.equal(dataforseoBase({ DATAFORSEO_BASE_URL: "http://127.0.0.1.evil.example" }), "https://api.dataforseo.com");
  ok("one location field per task (point > code > name) and the sandbox switch");
}

// --- the provider against a fake DataForSEO: payloads, echo, proof ---------------------------------------
const rawOrganic = Array.from({ length: 12 }, (_, i) => ({ type: "organic", rank_group: i + 1, rank_absolute: i + 1, title: `T${i + 1}`, url: `https://s${i + 1}.example/`, domain: `s${i + 1}.example` }));
const rawMaps = [
  { type: "maps_search", rank_group: 1, rank_absolute: 1, title: "So Fresh So Clean", url: "https://sofreshsocleandetailers.com/", domain: "sofreshsocleandetailers.com", cid: "111", place_id: "ChIJ1", latitude: 26.1421, longitude: -81.7948, address: "1 Main St, Naples, FL", category: "Auto detailing service", rating: { value: 4.9, votes_count: 210 } },
  { type: "maps_search", rank_group: 2, rank_absolute: 2, title: "Garage Guy (no website)", cid: "222", latitude: 26.2, longitude: -81.8 },
];
const realFetch = globalThis.fetch;
function fakeDataforseo({ checkUrl = "https://www.google.com/search?q=x&uule=w+CAIQICI", usedCode = 1026001, seCount = 187000 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, method: init?.method, body });
    if (u.endsWith("/task_post")) return Response.json({ status_code: 20000, tasks: body.map((_, i) => ({ id: `T${i}`, status_code: 20100 })) });
    const m = /\/serp\/google\/(organic|maps)\/task_get\/advanced\/T(\d+)/.exec(u);
    if (m) {
      const sent = calls.filter((c) => c.url.endsWith(`/${m[1]}/task_post`)).at(-1).body[Number(m[2])];
      return Response.json({
        status_code: 20000,
        tasks: [{ id: `T${m[2]}`, status_code: 20000, data: { api: "serp", function: "advanced", se: "google", ...sent }, result: [{ keyword: sent.keyword, se_domain: "google.com", location_code: usedCode, language_code: "en", check_url: checkUrl, datetime: "2026-10-06 12:00:00 +00:00", se_results_count: seCount, items: m[1] === "maps" ? rawMaps : rawOrganic }] }],
      });
    }
    if (u.endsWith("/v3/serp/google/locations/us")) {
      return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ location_code: 1026001, location_name: NAPLES }, { location_code: 1026002, location_name: "Estero,Florida,United States" }, { location_code: 21142, location_name: "Florida,United States" }] }] });
    }
    return Response.json({ status_code: 40400, status_message: `unexpected ${u}` }, { status: 404 });
  };
  return calls;
}
{
  // A point: sent as the one location field, with the 200 mm radius; the proof (link, echo, count) is kept.
  const calls = fakeDataforseo();
  try {
    const out = await serpCheck([{ id: "0", keyword: "auto detailing near me", locationCoordinate: organicCoordinate(SFSC), locationCode: 1026001, device: "desktop", depth: 20 }], { login: "l", password: "p" });
    const post = calls.find((c) => c.url.endsWith("/organic/task_post"));
    assert.equal(post.url, "https://api.dataforseo.com/v3/serp/google/organic/task_post");
    assert.deepEqual(post.body, [{ keyword: "auto detailing near me", language_code: "en", device: "desktop", depth: 20, location_coordinate: "26.1421,-81.7948,200" }], "the point, and not the code or name beside it");
    assert.equal(out[0].items.length, 12);
    assert.equal(out[0].proof.checkUrl, "https://www.google.com/search?q=x&uule=w+CAIQICI", "DataForSEO's own Google link, kept");
    assert.equal(out[0].proof.resultsCount, 187000);
    assert.equal(out[0].proof.seDomain, "google.com");
    assert.deepEqual(out[0].proof.sent, { locationCoordinate: "26.1421,-81.7948,200" });
    assert.deepEqual(out[0].proof.used, { locationCode: 1026001, languageCode: "en", seDomain: "google.com" }, "where DataForSEO says it ran");
    assert.equal(out[0].proof.asked.locationCoordinate, "26.1421,-81.7948,200", "and the task's own echo of the request");
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("organic: the exact point is the only location sent; the check link, the echo and Google's result count are kept");
}
{
  // Maps from a point: depth 100, a zoom, search_places off when asked; lat/lng come back.
  const calls = fakeDataforseo();
  try {
    const out = await mapsCheck([{ id: "0", keyword: "auto detailing", locationCoordinate: mapsCoordinate(SFSC, 14), device: "desktop", searchPlaces: false }], { login: "l", password: "p" });
    const post = calls.find((c) => c.url.endsWith("/maps/task_post"));
    assert.deepEqual(post.body, [{ keyword: "auto detailing", language_code: "en", device: "desktop", depth: 100, location_coordinate: "26.1421,-81.7948,14z", search_places: false }]);
    assert.equal(out[0].items[0].lat, 26.1421);
    assert.equal(out[0].items[0].lng, -81.7948);
    assert.equal(out[0].items[1].domain, undefined);
    assert.equal(out[0].proof.sent.searchPlaces, false);
    const no = await mapsCheck([{ id: "0", keyword: "x", locationCode: 1026001, device: "desktop" }], { login: "l", password: "p" });
    assert.ok(!("search_places" in calls.filter((c) => c.url.endsWith("/maps/task_post")).at(-1).body[0]), "search_places is sent only when asked");
    assert.equal(no.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("maps: depth 100 by default, 'lat,lng,14z', search_places only when asked, the business's pin kept");
}
{
  // The sandbox: every call goes to sandbox.dataforseo.com.
  const calls = fakeDataforseo();
  process.env.DATAFORSEO_SANDBOX = "1";
  try {
    await serpCheck([{ id: "0", keyword: "k", locationName: NAPLES, device: "desktop" }], { login: "l", password: "p" });
    assert.ok(calls.length >= 2);
    assert.ok(calls.every((c) => c.url.startsWith("https://sandbox.dataforseo.com/")), "task_post and task_get both on the sandbox");
  } finally {
    delete process.env.DATAFORSEO_SANDBOX;
    globalThis.fetch = realFetch;
  }
  ok("DATAFORSEO_SANDBOX=1 sends every call to the sandbox");
}
{
  assert.deepEqual(taskProof({}), {}, "an empty task has no proof, and nothing throws");
  assert.deepEqual(taskProof({ result: [{ check_url: "https://g/", se_results_count: 5 }], data: { location_code: 7, device: "mobile" } }), { checkUrl: "https://g/", resultsCount: 5, asked: { locationCode: 7, device: "mobile" } });
  ok("the proof is read defensively");
}

// --- the free location list: ask by code, cached for a week ---------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-loc-"));
  let fetched = 0;
  let clock = 1_000_000;
  const rows = [{ location_code: 1026001, location_name: NAPLES }, { location_code: 21142, location_name: "Florida,United States" }];
  const book = createLocationBook({ cacheFile: path.join(dir, "l.json"), fetchRows: async () => (fetched++, rows), now: () => clock });
  assert.equal(await book.codeFor("Naples, Florida, United States"), 1026001, "spacing and case do not matter");
  assert.equal(await book.codeFor("Atlantis,Florida,United States"), null);
  const items = [{ locationName: NAPLES }, { locationName: "Atlantis,Florida,United States" }, { locationCoordinate: "1,2,200", locationName: NAPLES }, { locationCode: 5, locationName: NAPLES }];
  assert.equal(await book.resolveItems(items), 1, "one place the list does not know");
  assert.equal(items[0].locationCode, 1026001, "asked by code, not by typed name");
  assert.equal(items[1].locationCode, undefined, "unknown: the name goes as typed");
  assert.equal(items[2].locationCode, undefined, "a point needs no code");
  assert.equal(items[3].locationCode, 5);
  assert.equal(fetched, 1);
  // A new process, a day later: from the cache file, no request.
  clock += DAY;
  const again = createLocationBook({ cacheFile: path.join(dir, "l.json"), fetchRows: async () => (fetched++, rows), now: () => clock });
  assert.equal(await again.codeFor(NAPLES), 1026001);
  assert.equal(fetched, 1, "cached on disk");
  clock += 8 * DAY;
  const stale = createLocationBook({ cacheFile: path.join(dir, "l.json"), fetchRows: async () => (fetched++, rows), now: () => clock });
  await stale.codeFor(NAPLES);
  assert.equal(fetched, 2, "refreshed after a week");
  // The list is down: the old cache still answers.
  clock += 8 * DAY;
  const down = createLocationBook({ cacheFile: path.join(dir, "l.json"), fetchRows: async () => { throw new Error("offline"); }, now: () => clock });
  assert.equal(await down.codeFor(NAPLES), 1026001);
  ok("the free Google locations list: checks ask by code, cached weekly, an old cache beats none");
}

// --- a check from the wrong place is suspect, never shown as truth --------------------------------------
{
  assert.equal(locationMismatch(null), null);
  assert.equal(locationMismatch({ sent: { locationCode: 1026001 }, used: { locationCode: 1026001 } }), null);
  assert.match(locationMismatch({ sent: { locationCode: 1026001 }, used: { locationCode: 1015116 } }), /another place than the one asked/);
  assert.equal(locationMismatch({ sent: { locationCoordinate: "1,2,200" }, used: { locationCode: 5 } }), null, "a coordinate has no code to compare: read against the real answer in the one-cent test");
  const org = (n) => Array.from({ length: n }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `d${i}.example`, url: `https://d${i}.example/` }));
  const bad = { id: "c1", locationName: NAPLES, depth: 20, items: org(20), previous: org(20), proof: { sent: { locationCode: 1026001 }, used: { locationCode: 1015116 } } };
  assert.match(assessRun([bad]).suspect.get("c1"), /another place/);
  const first = { ...bad, previous: null };
  assert.match(assessRun([first]).suspect.get("c1"), /another place/, "even with no good check before it: the wrong place is never shown as truth");
  assert.equal(assessRun([{ ...first, earlierSuspects: 2 }]).suspect.size, 0, "after two in a row the third is taken as real");
  assert.match(assessRun([{ ...first, earlierSuspects: 2 }]).accepted.get("c1"), /taken as real/);
  assert.equal(assessRun([{ ...bad, proof: { sent: { locationCode: 1 }, used: { locationCode: 1 } } }]).suspect.size, 0);
  assert.match(assessMaps({ items: [], previous: null, proof: { sent: { locationCode: 1 }, used: { locationCode: 2 } } }).suspect, /another place/);
  ok("rule 4: asked one place, ran from another → suspect (organic and maps), with the 3-in-a-row escape");
}

// --- the change log across a new starting point ---------------------------------------------------------
{
  assert.equal(originKey(null), "city");
  assert.equal(originKey({ kind: "city-center", label: "Naples (city center)" }), "city");
  assert.equal(originKey({ kind: "home", lat: 26.1421, lng: -81.7948 }), "26.1421,-81.7948");
  assert.deepEqual(diffOrigin(null, null, { id: "c", checkedAt: 1 }, { project: "p", keyword: "k" }), []);
  const ev = diffOrigin(null, { kind: "home", label: "Shop", lat: 26.1421, lng: -81.7948 }, { id: "c2", checkedAt: 5 * DAY }, { project: "p", keyword: "k" });
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, "origin-change");
  assert.match(ev[0].summary, /Now checked from Shop \(was the city's center\)\. Positions before and after are not comparable\./);
  ok("a new place to check from is one dated note, not a flood of fake moves");
}

// --- the store keeps the proof and the pin -----------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-l0-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
{
  const maps = Array.from({ length: 6 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: i === 0 ? "So Fresh So Clean Detailers" : `Rival ${i}`, cid: `c${i}`, ...(i === 0 ? { domain: "sofreshsocleandetailers.com", url: "https://sofreshsocleandetailers.com/", placeId: "ChIJ1", lat: 26.1421, lng: -81.7948, address: "1 Main St" } : { lat: 26.2 + i / 100, lng: -81.8 }) }));
  assert.equal(
    store.addCheck({ id: "m1", projectId: "sfsc", keyword: "auto detailing", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: 1000, kind: "maps", items: maps, proof: { checkUrl: "https://www.google.com/maps/search/x", resultsCount: 64, seDomain: "google.com", sent: { locationCoordinate: "26.1421,-81.7948,14z" }, used: { locationCode: 1026001 } }, checkedFrom: { kind: "home", label: "Shop", lat: 26.1421, lng: -81.7948 } }, "schedule"),
    true,
  );
  const [c] = store.latest("sfsc", { kind: "maps" });
  assert.equal(c.checkUrl, "https://www.google.com/maps/search/x");
  assert.equal(c.resultsCount, 64);
  assert.equal(c.seDomain, "google.com");
  assert.deepEqual(c.checkedFrom, { kind: "home", label: "Shop", lat: 26.1421, lng: -81.7948 });
  assert.deepEqual(c.askedLocation.locationCoordinate, "26.1421,-81.7948,14z");
  assert.deepEqual(c.usedLocation, { locationCode: 1026001 });
  assert.deepEqual(c.items[0].lat, 26.1421);
  // Flat (a vault row's shape) is read too.
  store.addCheck({ id: "o1", projectId: "sfsc", keyword: "k", locationName: NAPLES, device: "desktop", depth: 20, checkedAt: 2000, checkUrl: "https://www.google.com/search?q=k", resultsCount: 9, askedLocation: { locationCode: 1026001 }, items: [{ type: "organic", rankGroup: 1, domain: "a.example", url: "https://a.example/" }] }, "manual");
  assert.equal(store.history("sfsc", "k", { from: 0, to: 9999 })[0].checkUrl, "https://www.google.com/search?q=k");
  // Old checks (no proof) read as before.
  store.addCheck({ id: "o0", projectId: "sfsc", keyword: "old", locationName: NAPLES, device: "desktop", depth: 20, checkedAt: 500, items: [{ type: "organic", rankGroup: 1, domain: "a.example" }] }, "manual");
  const old = store.history("sfsc", "old", { from: 0, to: 9999 })[0];
  assert.equal(old.checkUrl, undefined);
  assert.equal(old.checkedFrom, undefined);
  // The client's own listing, found in the stored map checks: by website, or by name for a business with none.
  const l = store.mapsListings("sfsc", { domains: ["sofreshsocleandetailers.com"], names: ["So Fresh So Clean Detailers"] });
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].cid, l[0].lat, l[0].lng, l[0].matchedBy, l[0].placeId, l[0].address], ["c0", 26.1421, -81.7948, "website", "ChIJ1", "1 Main St"]);
  assert.equal(store.mapsListings("sfsc", { names: ["Rival 3 Detailing"] }).length, 0, "a different name is not the client");
  assert.equal(store.mapsListings("other", { domains: ["sofreshsocleandetailers.com"] }).length, 0, "another client's checks are not read");
  assert.equal(store.mapsListings("sfsc", {}).length, 0);
  // A set-aside check never supplies a pin.
  store.addCheck({ id: "m2", projectId: "sfsc", keyword: "auto detailing 2", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: 3000, kind: "maps", items: [{ type: "maps", rankGroup: 1, title: "Imposter Detailing", domain: "sofreshsocleandetailers.com", cid: "x9", lat: 40, lng: -100 }] }, "schedule", { suspect: "test" });
  assert.equal(store.mapsListings("sfsc", { domains: ["sofreshsocleandetailers.com"] }).length, 1, "checks set aside are left out");
  ok("the store keeps the proof beside each check, the business pins, and finds the client's own listing");
}

// --- the scheduler: the pin counts only once confirmed; a point is the only location sent --------------------
function fakeVault(tables) {
  let mtimeMs = 1;
  return {
    tables,
    async read(names) {
      return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) };
    },
    async patch(ops, base) {
      if (base !== mtimeMs) return { ok: false, status: 412, body: {} };
      for (const o of ops) {
        const rows = (tables[o.table] ||= []);
        const at = rows.findIndex((r) => r.id === o.row.id);
        if (at >= 0) rows[at] = o.row;
        else rows.push(o.row);
      }
      mtimeMs++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs } };
    },
  };
}
{
  let clock = Date.parse("2026-10-07T06:00:00Z");
  const store2 = (await openMarketStore(path.join(dir, "m2.sqlite"))).store;
  const proj = (homePoint) => ({ id: "p", name: "SFSC", client: "https://sofreshsocleandetailers.com/", business: { addressLocality: "Naples", addressRegion: "FL" }, rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true, searchPlaces: false, zoom: 15 }, ...(homePoint ? { homePoint } : {}) });
  const kws = [
    { id: "p|a", projectId: "p", query: "auto detailing near me", status: "active", location: "Naples, FL" },
    { id: "p|b", projectId: "p", query: "ceramic coating naples", status: "active", location: "Naples, FL" },
    { id: "p|c", projectId: "p", query: "ceramic coating estero", status: "active", location: "Estero, FL" },
    { id: "p|d", projectId: "p", query: "tint estero", status: "active", location: "Estero, FL", checkFrom: { kind: "city", lat: 26.4381, lng: -81.8068, label: "Estero center" } },
  ];
  const vault = fakeVault({ project: [proj({ ...SFSC, source: "gbp", title: "SFSC" })], trackedKeyword: kws, serpCheck: [] });
  const org = () => Array.from({ length: 20 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.example`, url: `https://o${i}.example/`, title: `O ${i} Naples, FL` }));
  const bz = (n) => Array.from({ length: n }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `B${i + 1}`, cid: `c${i}` }));
  let mismatch = false;
  const askedSerp = [];
  const serp = async (items) => {
    askedSerp.push(...items);
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: org(), itemTypes: ["organic"], proof: { checkUrl: `https://google.example/?q=${encodeURIComponent(it.keyword)}`, sent: it.locationCoordinate ? { locationCoordinate: it.locationCoordinate } : { locationCode: it.locationCode ?? 1026001 }, used: { locationCode: mismatch ? 1015116 : (it.locationCode ?? 1026001) } } }));
  };
  const askedMaps = [];
  const maps = async (items) => {
    askedMaps.push(...items);
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: bz(10), itemTypes: ["maps"] }));
  };
  const spend = { async reserve() { return { ok: true }; } };
  const sched = createRankScheduler({ vault, store: store2, spend, serp, maps, stateFile: path.join(dir, "s1.json"), now: () => clock });

  // 1. A suggested pin, not confirmed: checks use the city's location name; only the user's own point for Estero is a point.
  await sched.run();
  const by = (list, k) => list.find((x) => x.keyword === k);
  assert.equal(by(askedSerp, "auto detailing near me").locationCoordinate, undefined, "unconfirmed pin: not used");
  assert.equal(by(askedSerp, "auto detailing near me").locationName, NAPLES);
  assert.equal(by(askedSerp, "tint estero").locationCoordinate, "26.4381,-81.8068,200", "a point the user placed is used");
  assert.equal(by(askedMaps, "tint estero").locationCoordinate, "26.4381,-81.8068,15z", "maps: the client's zoom");
  assert.equal(by(askedMaps, "tint estero").searchPlaces, false);
  assert.equal(by(askedMaps, "ceramic coating estero").searchPlaces, false, "the client's switch applies to its keywords");
  const nearMe = store2.latest("p").find((c) => c.keyword === "auto detailing near me");
  assert.deepEqual(nearMe.checkedFrom, { kind: "city-name", label: "Naples, FL" });
  assert.equal(nearMe.checkUrl, "https://google.example/?q=auto%20detailing%20near%20me", "the proof is stored with the check");
  const vrow = vault.tables.serpCheck.find((r) => r.keyword === "auto detailing near me");
  assert.equal(vrow.checkUrl, nearMe.checkUrl, "and on the vault's latest row (small: a link and a few fields)");
  assert.deepEqual(vrow.checkedFrom, { kind: "city-name", label: "Naples, FL" });
  assert.ok(!("proof" in vrow), "the raw proof object does not go in the vault");

  // 2. The user confirms the pin: near-me and own-city keywords now run from the shop; Estero still from the city / its own point.
  clock += DAY;
  vault.tables.project[0].homePoint.confirmedAt = clock;
  // The defaults since 2026-11-03: the client's own city by the city name, near me from the pin.
  askedSerp.length = 0;
  await sched.run();
  assert.equal(by(askedSerp, "auto detailing near me").locationCoordinate, "26.1421,-81.7948,200", "a confirmed pin, defaults: near me from the pin");
  assert.equal(by(askedSerp, "ceramic coating naples").locationCoordinate, undefined, "a confirmed pin, defaults: the client's own city by the city name");
  clock += DAY;
  vault.tables.project[0].checkLocation = { mode: "pin" };
  askedSerp.length = 0;
  askedMaps.length = 0;
  await sched.run();
  assert.equal(by(askedSerp, "auto detailing near me").locationCoordinate, "26.1421,-81.7948,200", "near me: from the shop");
  assert.equal(by(askedSerp, "auto detailing near me").locationName, undefined, "the point is the only location sent");
  assert.equal(by(askedSerp, "ceramic coating naples").locationCoordinate, "26.1421,-81.7948,200", "the client's own city: from the shop");
  assert.equal(by(askedSerp, "ceramic coating estero").locationCoordinate, undefined, "another city, no point of its own: the city");
  assert.equal(by(askedMaps, "auto detailing near me").locationCoordinate, "26.1421,-81.7948,15z", "maps: from the shop, at the client's zoom (the default is 14z)");
  assert.equal(by(askedMaps, "auto detailing near me").depth, 100);
  const now1 = store2.latest("p").find((c) => c.keyword === "auto detailing near me");
  assert.equal(now1.checkedFrom.kind, "home");
  assert.equal(now1.askedLocation.locationCoordinate, "26.1421,-81.7948,200");

  // 3. The change log: moving to the shop is one note, not 20 fake moves.
  syncEvents({ store: store2, tables: vault.tables, since: 0 }); // the scheduler read the new checks after each run; reading again stores nothing twice
  const evs = store2.events("p", { from: 0, to: clock + 10 * DAY, keyword: "auto detailing near me" });
  assert.ok(evs.some((e) => e.kind === "origin-change" && /Now checked from Shop/.test(e.summary)));
  assert.ok(!evs.some((e) => /move/.test(e.kind)), "no moves are read across a new starting point");

  // 4. Google ran it from another place than asked: set aside, the previous good check stays the latest.
  clock += DAY;
  mismatch = true;
  askedSerp.length = 0;
  const r = await sched.run();
  assert.ok(r.suspect >= 1, "flagged");
  assert.match(r.suspectWhy[0], /another place than the one asked/);
  const latestNow = store2.latest("p").find((c) => c.keyword === "ceramic coating estero");
  assert.ok(latestNow.setAside, "kept, not deleted");
  assert.ok(latestNow.checkedAt < clock, "the latest is still the last good check");
  ok("the scheduler: the pin counts once confirmed, a point is the only location sent, the proof is stored, the log notes the switch, a wrong-place check is set aside");
}

// --- the geocoder: a place name → a point, politely ------------------------------------------------------------
{
  let calls = 0;
  const gaps = [];
  let clock = 0;
  const g = createGeocoder({
    now: () => clock,
    sleep: async (ms) => {
      gaps.push(ms);
      clock += ms;
    },
    fetchImpl: async (url, init) => {
      calls++;
      assert.match(init.headers["user-agent"], /RankLens/);
      assert.match(String(url), /countrycodes=us/);
      return Response.json([{ lat: "26.4381", lon: "-81.8068", display_name: "Estero, Lee County, Florida, United States" }, { lat: "0", lon: "0", display_name: "nowhere" }]);
    },
  });
  const r = await g.search("Estero, FL");
  assert.deepEqual(r, [{ lat: 26.4381, lng: -81.8068, label: "Estero, Lee County, Florida" }], "a point at 0,0 is dropped");
  await g.search("estero,  fl");
  assert.equal(calls, 1, "remembered: the same place is never asked twice");
  await g.search("Bonita Springs, FL");
  assert.equal(calls, 2);
  assert.ok(gaps.some((ms) => ms > 0), "at least a second between requests (Nominatim's rule)");
  assert.deepEqual(await g.search("ab"), [], "too short to ask");
  ok("the geocoder: a point per place, remembered, one request a second, an identifying User-Agent");
}

// --- the routes: find my listing shows its cost first, spends only on confirm ---------------------------------
{
  const reserved = [];
  const live = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: 5000, items: [{ type: "maps", rankGroup: 1, title: "So Fresh So Clean Detailers", cid: "c0", lat: 26.1421, lng: -81.7948, domain: "sofreshsocleandetailers.com" }], itemTypes: ["maps"], proof: { checkUrl: "https://g/m" } }));
  live.available = () => true;
  const sent = [];
  const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend: { async reserve(c) { reserved.push(c.dataforseoUsd); return { ok: true }; } }, mapsLive: live, now: () => 9000 });
  const call = async (method, url) => {
    sent.length = 0;
    await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
    return sent[0];
  };
  const q = `client=lister&query=${encodeURIComponent("So Fresh So Clean Naples")}&location=${encodeURIComponent(NAPLES)}&domain=sofreshsocleandetailers.com`;
  const dry = await call("POST", `/api/market/find-listing?${q}`);
  assert.equal(dry.status, 200);
  assert.equal(dry.body.dryRun, true);
  assert.equal(dry.body.costUsd, 0.002, "one live map check");
  assert.equal(reserved.length, 0, "nothing reserved, nothing called, without confirm=1");
  const real = await call("POST", `/api/market/find-listing?${q}&confirm=1`);
  assert.equal(real.status, 200);
  assert.deepEqual(reserved, [0.002], "through the spend guard first");
  assert.equal(real.body.listings.length, 1);
  assert.equal(real.body.listings[0].lat, 26.1421);
  const read = await call("GET", "/api/market/listings?client=lister&domain=sofreshsocleandetailers.com");
  assert.equal(read.body.listings.length, 1, "stored as a map check, so it is free to read again");
  const noGuard = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined) });
  sent.length = 0;
  await noGuard({ method: "POST", headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x/api/market/find-listing?${q}&confirm=1`));
  assert.equal(sent[0].status, 503, "no spend guard: refused");
  const closed = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend: { reserve: async () => ({ ok: false, reason: "daily ceiling" }) }, mapsLive: live });
  sent.length = 0;
  await closed({ method: "POST", headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x/api/market/find-listing?${q}&confirm=1`));
  assert.equal(sent[0].status, 429, "over the daily ceiling: stops and says so");
  ok("find my listing: cost first, spends only on confirm and through the spend guard, stored for free reads");
}

// --- a server with the rank schedule off says so in words, not a bare code -------------------------------------------
{
  const sent = [];
  const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined) });
  await api({ method: "GET", headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL("http://x/api/market/preview?client=lister"));
  assert.equal(sent[0].status, 503);
  assert.equal(sent[0].body.code, "scheduler-off");
  assert.match(sent[0].body.message, /rank schedule is off on this server/, "the app shows this text, so it has to read as a sentence");
  ok("the rank schedule being off is explained in words");
}

console.log("local_accuracy_check: all passed");
