// Where an organic Google check is made from (docs/RANK-ACCURACY.md): the client's Check location (city name by default, its ZIP, or the shop pin),
// what is sent to DataForSEO for each, what the check row records, and that Maps keeps the pin. No paid call is made: a fake DataForSEO (fetch).
// Run: node test/rank_accuracy_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serpCheck, uulePoint } from "../companion/providers/dataforseo.mjs";
import { createLocationBook } from "../companion/providers/locations.mjs";
import { organicPlace, placeFrom, resolveCheckPoint, checkLocationMode, homeZip, zip5, cityNameLabel } from "../src/lib/serp/point.ts";
import { originKey } from "../src/lib/serp/changes.ts";
import { locationMismatch } from "../src/lib/serp/suspect.ts";
import { itemOf } from "../server/recoverChecks.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { planChecks } from "../mcp/serpJob.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const KISS = "Kissimmee,Florida,United States";
const PIN = { lat: 28.2881951, lng: -81.3550295, source: "gbp", confirmedAt: 1 };
const base = { business: { addressLocality: "Kissimmee", addressRegion: "FL", postalCode: "34741" }, homePoint: PIN };
// Both query types on one mode (own city and "near me"); the defaults are the city name and the pin.
const withMode = (mode, extra = {}) => ({ ...base, checkLocation: { mode, nearMe: mode, ...extra } });
const own = { query: "ceramic coating kissimmee", location: "Kissimmee, FL" };
const nearMe = { query: "tint near me", location: "Kissimmee, FL" };
const other = { query: "window tinting st cloud fl", location: "St. Cloud, FL" };

// --- the choice -----------------------------------------------------------------------------------------------------
{
  assert.equal(checkLocationMode(base), "city", "no setting: the client's own city is asked by the city name");
  assert.equal(checkLocationMode(base, "nearMe"), "pin", "no setting: a near-me keyword stays on the shop pin (a city-name near-me check came back statewide)");
  const d0 = organicPlace(base, own);
  assert.deepEqual([d0.kind, d0.point, d0.zip, d0.label], ["city-name", null, null, "Kissimmee, FL"], "default, own city: a confirmed pin is NOT used");
  const dn = organicPlace(base, nearMe);
  assert.deepEqual([dn.kind, dn.label, dn.point.lat], ["home", "Shop pin", PIN.lat], "default, near me: the pin");
  assert.match(dn.why, /near me/);
  const unconfirmed = { ...base, homePoint: { ...PIN, confirmedAt: undefined } };
  assert.equal(organicPlace(unconfirmed, nearMe).kind, "city-name", "default, near me, no confirmed pin: the city name");
  // The two types are set apart: near me can move without the own-city keywords, and the other way round.
  assert.equal(organicPlace({ ...base, checkLocation: { mode: "city", nearMe: "city" } }, nearMe).kind, "city-name");
  assert.equal(organicPlace({ ...base, checkLocation: { mode: "pin" } }, own).kind, "home");
  assert.equal(organicPlace({ ...base, checkLocation: { mode: "pin" } }, nearMe).kind, "home", "nearMe left out: the pin");
  assert.equal(organicPlace({ ...base, checkLocation: { mode: "zip", nearMe: "city" } }, own).kind, "zip");
  assert.equal(organicPlace({ ...base, checkLocation: { mode: "zip", nearMe: "city" } }, nearMe).kind, "city-name");
  for (const k of [own, nearMe]) {
    assert.equal(organicPlace(withMode("city"), k).kind, "city-name");
    const z = organicPlace(withMode("zip"), k);
    assert.deepEqual([z.kind, z.zip, z.label, z.point], ["zip", { zip: "34741", locationName: "34741,Florida,United States" }, "ZIP 34741", null]);
    const p = organicPlace(withMode("pin"), k);
    assert.deepEqual([p.kind, p.label, p.point.lat, p.point.lng], ["home", "Shop pin", PIN.lat, PIN.lng]);
  }
  // Another city is always asked by its name, whatever the setting.
  for (const m of ["city", "zip", "pin"]) assert.equal(organicPlace(withMode(m), other).kind, "city-name", `other city, ${m}`);
  assert.equal(organicPlace(withMode("zip"), other).label, "St. Cloud, FL");
  // A ZIP the client does not have, or a pin nobody confirmed: the city name, and it says why.
  const noZip = { ...withMode("zip"), business: { addressLocality: "Kissimmee", addressRegion: "FL" } };
  assert.match(organicPlace(noZip, own).why, /no ZIP code saved/);
  assert.equal(organicPlace(noZip, own).kind, "city-name");
  const noPin = { ...withMode("pin"), homePoint: { ...PIN, confirmedAt: undefined } };
  assert.match(organicPlace(noPin, own).why, /not confirmed/);
  assert.equal(organicPlace(noPin, own).kind, "city-name");
  // A chosen ZIP beats the postal code; "34741-1234" and "FL 34741" read as 34741.
  assert.equal(homeZip(withMode("zip", { zip: "34746" })).zip, "34746");
  assert.equal(zip5("34741-1234"), "34741");
  assert.equal(zip5("FL 34741"), "34741");
  assert.equal(zip5("123"), null);
  // The keyword's own start wins; a state or the whole country is never moved.
  const own1 = organicPlace(withMode("zip"), { ...own, checkFrom: { kind: "point", lat: 28.3, lng: -81.4, label: "Hwy 192" } });
  assert.deepEqual([own1.kind, own1.label], ["point", "Hwy 192"]);
  assert.equal(organicPlace(withMode("pin"), { query: "tint near me", location: "Florida" }).kind, "city-name");
  assert.equal(organicPlace(withMode("pin"), { query: "tint near me", location: "United States" }).label, "The whole country");
  // Maps, the Local Finder and the grid keep the pin whatever the setting is.
  for (const m of ["city", "zip", "pin"]) assert.equal(resolveCheckPoint(withMode(m), nearMe, { surface: "maps" }).kind, "home", `maps keep the pin (${m})`);
  assert.equal(resolveCheckPoint(base, nearMe, { surface: "maps" }).label, "Shop pin");
  assert.equal(resolveCheckPoint(base, own), null, "organic default, own city: no point");
  assert.equal(resolveCheckPoint(base, nearMe).kind, "home", "organic default, near me: the pin");
  assert.equal(resolveCheckPoint(withMode("pin"), nearMe).kind, "home");
  assert.deepEqual(placeFrom(organicPlace(withMode("zip"), own)), { kind: "zip", label: "ZIP 34741", zip: "34741" });
  assert.deepEqual(placeFrom(organicPlace(base, own)), { kind: "city-name", label: "Kissimmee, FL" });
  assert.deepEqual(placeFrom(organicPlace(base, nearMe)), { kind: "home", label: "Shop pin", lat: PIN.lat, lng: PIN.lng });
  assert.equal(cityNameLabel("Kissimmee,Florida,United States"), "Kissimmee, FL");
  ok("the choice: city name by default; ZIP or pin only when the client's setting says so; other cities and state/national never move; Maps keeps the pin");
}

// --- the change log: the same request is not a new baseline, a new place is ------------------------------------------------
{
  assert.equal(originKey({ kind: "city-center", label: "Kissimmee (city center)" }), originKey({ kind: "city-name", label: "Kissimmee, FL" }), "a check stored before today and one after it, both by the city name: one baseline");
  assert.equal(originKey({ kind: "zip", label: "ZIP 34741", zip: "34741" }), "zip:34741");
  assert.notEqual(originKey({ kind: "zip", zip: "34741" }), originKey({ kind: "city-name" }));
  assert.notEqual(originKey({ kind: "home", lat: PIN.lat, lng: PIN.lng }), originKey({ kind: "city-name" }), "pin → city name is a new baseline");
  ok("the change log: city-center and city-name are one origin; a ZIP and the pin are their own");
}

// --- the proof: where DataForSEO says it ran ----------------------------------------------------------------------------
{
  // The check link of a real stored check (407 Sunset Customs, 'ceramic coating kissimmee', 28 Oct): the uule holds the point and radius Google was given.
  const url = "https://www.google.com/search?q=ceramic%20coating%20kissimmee&hl=en&gl=US&ie=UTF-8&uule=a+cm9sZTogMQpwcm9kdWNlcjogMTIKdGltZXN0YW1wOiAxNzkzMjIzODQ4Mzc3MDAwCmxhdGxuZyB7CiAgbGF0aXR1ZGVfZTc6IDI4Mjg4MjM2OAogIGxvbmdpdHVkZV9lNzogLTgxMzU0MzYzNwp9CnJhZGl1czogMTAwMDAKcHJvdmVuYW5jZTogNgo%3D";
  assert.deepEqual(uulePoint(url), { lat: 28.2882368, lng: -81.3543637, radiusM: 10000 });
  assert.equal(uulePoint("https://www.google.com/search?q=x&uule=w+CAIQICI"), null, "a link that names a place has no point to read");
  assert.equal(uulePoint("nonsense"), null);
  assert.equal(uulePoint(undefined), null);
  assert.equal(locationMismatch({ sent: { locationCode: 9010753, zip: "34741" }, used: { locationCode: 1015116 } }), null, "a ZIP answered with its city's code is the same place");
  assert.match(locationMismatch({ sent: { locationCode: 1026001 }, used: { locationCode: 1015116 } }), /another place/, "other checks: unchanged");
  ok("the proof: the spot and radius Google was given are read from DataForSEO's check link; a ZIP answered with its city's code is not a mismatch");
}

// --- the location list knows ZIPs -------------------------------------------------------------------------------------------
const ROWS = [
  { location_code: 1015116, location_name: KISS },
  { location_code: 1015100, location_name: "St. Cloud,Florida,United States" },
  { location_code: 9010999, location_name: "34741,Florida,United States" },
];
const realFetch = globalThis.fetch;
const book = () => createLocationBook({ fetchRows: async () => ROWS });
{
  const b = book();
  assert.deepEqual(await b.zipFor("34741"), { code: 9010999, name: "34741,Florida,United States" });
  assert.equal(await b.zipFor("99999"), null);
  const items = [
    { keyword: "a", zip: "34741", locationName: "34741,Florida,United States", zipFallback: { locationCode: 1015116, locationName: KISS } },
    { keyword: "b", zip: "99999", locationName: "99999,Florida,United States", zipFallback: { locationCode: 1015116, locationName: KISS } },
    { keyword: "c", zip: "99999", locationName: "99999,Florida,United States", zipFallback: { locationName: KISS } },
    { keyword: "d", locationName: KISS },
  ];
  await b.resolveItems(items);
  assert.deepEqual([items[0].locationCode, items[0].placeFallback], [9010999, undefined], "a known ZIP is asked by its code");
  assert.deepEqual([items[1].locationCode, items[1].locationName, items[1].placeFallback], [1015116, KISS, true], "a ZIP the list lacks: the city's code, and it says so");
  assert.deepEqual([items[2].locationName, items[2].placeFallback], [KISS, true]);
  assert.equal(items[3].locationCode, 1015116, "plain city items still resolve as before");
  // An empty list (it could not be read): the ZIP goes as it is, no fallback to guess from.
  const empty = createLocationBook({ fetchRows: async () => [] });
  const e = [{ keyword: "z", zip: "34741", locationName: "34741,Florida,United States", zipFallback: { locationName: KISS } }];
  await empty.resolveItems(e);
  assert.equal(e[0].placeFallback, undefined);
  assert.equal(e[0].locationName, "34741,Florida,United States");
  ok("the location list: a ZIP is asked by its code; one the list lacks falls back to the city and is marked; an unreadable list changes nothing");
}

// --- what is sent to DataForSEO ---------------------------------------------------------------------------------------------
function fake() {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, body });
    if (u.endsWith("/task_post")) return Response.json({ status_code: 20000, tasks: body.map((_, i) => ({ id: `T${i}`, status_code: 20100 })) });
    const m = /\/organic\/task_get\/advanced\/T(\d+)/.exec(u);
    if (m) {
      const sent = calls.filter((c) => c.url.endsWith("/organic/task_post")).at(-1).body[Number(m[1])];
      return Response.json({ status_code: 20000, tasks: [{ id: `T${m[1]}`, status_code: 20000, data: sent, result: [{ keyword: sent.keyword, se_domain: "google.com", location_code: 2840, language_code: "en", check_url: "https://www.google.com/search?q=x&uule=w+CAIQICI", items: [{ type: "organic", rank_group: 1, rank_absolute: 1, title: "T", url: "https://s.example/", domain: "s.example" }] }] }] });
    }
    return Response.json({ status_code: 40400, status_message: `unexpected ${u}` }, { status: 404 });
  };
  return calls;
}
{
  const calls = fake();
  try {
    const b = book();
    const mk = (keyword, over) => ({ id: "0", keyword, device: "desktop", depth: 20, ...over });
    const city = await serpCheck([mk("c", { locationCode: 1015116, locationName: KISS })], { login: "l", password: "p", locationBook: b });
    const zip = await serpCheck([mk("z", { locationName: "34741,Florida,United States", zip: "34741", zipFallback: { locationCode: 1015116, locationName: KISS } })], { login: "l", password: "p", locationBook: b });
    const lack = await serpCheck([mk("f", { locationName: "99999,Florida,United States", zip: "99999", zipFallback: { locationCode: 1015116, locationName: KISS } })], { login: "l", password: "p", locationBook: b });
    const pin = await serpCheck([mk("p", { locationCoordinate: "28.2881951,-81.3550295,200" })], { login: "l", password: "p", locationBook: b });
    const posts = calls.filter((c) => c.url.endsWith("/organic/task_post")).map((c) => c.body[0]);
    assert.deepEqual(posts[0], { keyword: "c", language_code: "en", device: "desktop", depth: 20, location_code: 1015116 }, "city: its location code");
    assert.deepEqual(posts[1], { keyword: "z", language_code: "en", device: "desktop", depth: 20, location_code: 9010999 }, "ZIP: the ZIP's code, and no other location field");
    assert.deepEqual(posts[2], { keyword: "f", language_code: "en", device: "desktop", depth: 20, location_code: 1015116 }, "a ZIP the list lacks: the city");
    assert.deepEqual(posts[3], { keyword: "p", language_code: "en", device: "desktop", depth: 20, location_coordinate: "28.2881951,-81.3550295,200" }, "pin: the coordinate alone");
    assert.deepEqual(city[0].proof.sent, { locationCode: 1015116 });
    assert.deepEqual(zip[0].proof.sent, { locationCode: 9010999, zip: "34741", locationName: "34741,Florida,United States" }, "the row records exactly what was sent");
    assert.deepEqual(lack[0].proof.sent, { locationCode: 1015116, zip: "99999", locationName: KISS, placeFallback: true }, "and that the ZIP fell back to the city");
    assert.equal(pin[0].proof.sent.locationCoordinate, "28.2881951,-81.3550295,200");
    assert.equal(zip[0].proof.used.locationCode, 2840, "what DataForSEO echoes (the country, for coordinate and ZIP tasks) is kept as it said");
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("the request body: city → its code; ZIP → the ZIP's code; a ZIP the list lacks → the city; pin → the coordinate; the proof says which");
}

// --- recover: the free read rebuilds a ZIP task the way it was sent -------------------------------------------------------------
{
  const row = { task_id: "T9", keyword: "z", location: KISS, location_code: 1015116, device: "desktop", depth: 20, asked_location: JSON.stringify({ locationCode: 9010999, zip: "34741", locationName: "34741,Florida,United States", from: { kind: "zip", label: "ZIP 34741", zip: "34741" } }) };
  assert.deepEqual(itemOf(row), { id: "T9", keyword: "z", locationCode: 9010999, zip: "34741", device: "desktop", depth: 20 });
  const city = { ...row, asked_location: JSON.stringify({ from: { kind: "city-name", label: "Kissimmee, FL" } }) };
  assert.deepEqual(itemOf(city), { id: "T9", keyword: "z", locationCode: 1015116, device: "desktop", depth: 20 });
  ok("recover: a ZIP task is rebuilt by its ZIP, a city task by its city");
}

// --- the scheduler: each client's setting reaches the request and the stored row ---------------------------------------------------
function fakeVault(tables) {
  let mtimeMs = 1;
  return {
    tables,
    async read(names) {
      return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) };
    },
    async patch(ops, b) {
      if (b !== mtimeMs) return { ok: false, status: 412, body: {} };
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-acc-"));
  let clock = Date.parse("2026-11-04T06:00:00Z");
  const st = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
  const proj = (id, extra) => ({ id, name: id, client: `https://${id}.invalid/`, ...base, rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true, zoom: 12 }, ...extra });
  const kw = (id, query, location) => ({ id: `${id}|${query}`, projectId: id, query, status: "active", location });
  const vault = fakeVault({
    project: [proj("pc"), proj("pz", { checkLocation: { mode: "zip", nearMe: "zip" } }), proj("pp", { checkLocation: { mode: "pin", nearMe: "city" } })],
    trackedKeyword: ["pc", "pz", "pp"].flatMap((id) => [kw(id, "tint near me", "Kissimmee, FL"), kw(id, "ceramic coating kissimmee", "Kissimmee, FL"), kw(id, "window tinting st cloud fl", "St. Cloud, FL")]),
    serpCheck: [],
  });
  const b = book();
  const asked = [];
  const serp = async (items) => {
    await b.resolveItems(items);
    asked.push(...items.map((i) => ({ ...i })));
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: Array.from({ length: 20 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.example`, url: `https://o${i}.example/` })), itemTypes: ["organic"], proof: { sent: { ...(it.locationCoordinate ? { locationCoordinate: it.locationCoordinate } : { locationCode: it.locationCode }), ...(it.zip ? { zip: it.zip } : {}), ...(it.placeFallback ? { placeFallback: true } : {}) }, used: { locationCode: it.locationCoordinate || it.zip ? 2840 : it.locationCode } } }));
  };
  const askedMaps = [];
  const maps = async (items) => (askedMaps.push(...items), items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: Array.from({ length: 10 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `B${i}`, cid: `c${i}` })), itemTypes: ["maps"] })));
  const sched = createRankScheduler({ vault, store: st, spend: { async reserve() { return { ok: true }; } }, serp, maps, stateFile: path.join(dir, "s.json"), now: () => clock });
  await sched.run();
  const rowOf = (id, q) => st.latest(id).find((c) => c.keyword === q);
  // Default client: its own city by the city name (its code), "near me" from the pin (the default for that type); the rows say so.
  const city = rowOf("pc", "ceramic coating kissimmee");
  assert.deepEqual([city.checkedFrom.kind, city.checkedFrom.label, city.askedLocation.locationCode, city.askedLocation.locationCoordinate], ["city-name", "Kissimmee, FL", 1015116, undefined]);
  const nm = rowOf("pc", "tint near me");
  assert.deepEqual([nm.checkedFrom.kind, nm.checkedFrom.label, nm.askedLocation.locationCoordinate], ["home", "Shop pin", "28.2881951,-81.3550295,200"]);
  // ZIP client: the ZIP's code for both types, the city for St. Cloud.
  for (const q of ["tint near me", "ceramic coating kissimmee"]) {
    const z = rowOf("pz", q);
    assert.deepEqual([z.checkedFrom.kind, z.checkedFrom.label, z.askedLocation.zip, z.askedLocation.locationCode], ["zip", "ZIP 34741", "34741", 9010999]);
  }
  assert.equal(rowOf("pz", "window tinting st cloud fl").checkedFrom.kind, "city-name");
  assert.equal(rowOf("pz", "window tinting st cloud fl").askedLocation.zip, undefined);
  // Own city on the pin, near me on the city name: set apart.
  assert.deepEqual([rowOf("pp", "ceramic coating kissimmee").checkedFrom.kind, rowOf("pp", "ceramic coating kissimmee").askedLocation.locationCoordinate], ["home", "28.2881951,-81.3550295,200"]);
  assert.deepEqual([rowOf("pp", "tint near me").checkedFrom.kind, rowOf("pp", "tint near me").askedLocation.locationCode], ["city-name", 1015116]);
  assert.equal(rowOf("pp", "window tinting st cloud fl").checkedFrom.kind, "city-name");
  // Maps: every client from the pin, at its zoom.
  const mapsFor = askedMaps.filter((m) => m.keyword === "tint near me");
  assert.equal(mapsFor.length, 3);
  assert.ok(mapsFor.every((m) => m.locationCoordinate === "28.2881951,-81.3550295,12z"), "Maps keeps the pin for every Check location");
  // The ZIP the list lacks: the row says the city was used.
  clock += DAY;
  vault.tables.project.find((x) => x.id === "pz").checkLocation = { mode: "zip", nearMe: "zip", zip: "99999" };
  await sched.run();
  const f = rowOf("pz", "tint near me");
  assert.deepEqual([f.checkedFrom.kind, f.checkedFrom.fellBackFrom, f.askedLocation.placeFallback, f.askedLocation.locationCode], ["city-name", "zip", true, 1015116]);
  ok("the scheduler: each client's Check location reaches the request and the stored row; Maps keeps the pin; a missing ZIP falls back and says so");
}

// --- the MCP plan (run_serp_check / qualify_keywords): the same decision, and a one-run choice that saves nothing -----------------------
{
  const roster = [{ id: "a", projectId: "p", query: "tint near me", location: "Kissimmee, FL", status: "active" }];
  const wanted = [
    { keyword: "tint near me", location: "Kissimmee, FL", devices: ["desktop"] },
    { keyword: "ceramic coating kissimmee", location: "Kissimmee, FL", devices: ["desktop"] }, // not on the roster
    { keyword: "window tinting st cloud fl", location: "St. Cloud, FL", devices: ["desktop"] },
  ];
  const plan = (p, extra = {}) => planChecks({ p, tables: { serpCheck: [] }, roster, wanted, override: null, depth: 20, recheck: true, ...extra });
  const def = plan({ id: "p", ...base });
  assert.deepEqual(def.entries.map((e) => [e.from.kind, e.from.label]), [["home", "Shop pin"], ["city-name", "Kissimmee, FL"], ["city-name", "St. Cloud, FL"]], "default: near me from the pin, own city and other cities by name");
  assert.deepEqual(def.entries.map((e) => e.coordinate ?? null), ["28.2881951,-81.3550295,200", null, null]);
  assert.ok(def.entries.every((e) => !e.zip));
  assert.equal(def.count, 3);
  const zip = plan({ id: "p", ...base }, { checkLocation: { mode: "zip", nearMe: "zip" } });
  assert.deepEqual(zip.entries.map((e) => e.zip?.zip ?? null), ["34741", "34741", null], "a ZIP for the own-city and near-me keywords, the city for St. Cloud, a keyword not on the roster included");
  assert.deepEqual(zip.entries.map((e) => e.from.label), ["ZIP 34741", "ZIP 34741", "St. Cloud, FL"]);
  assert.equal(zip.groups[0].checkedFrom["tint near me"], "ZIP 34741");
  const pin = plan({ id: "p", ...base }, { checkLocation: { mode: "pin", nearMe: "pin" } });
  assert.deepEqual(pin.entries.map((e) => e.coordinate ?? null), ["28.2881951,-81.3550295,200", "28.2881951,-81.3550295,200", null]);
  // The client's saved setting is read when no one-run choice is given; an explicit location is never moved.
  assert.equal(plan({ id: "p", ...withMode("zip") }).entries[0].zip.zip, "34741");
  assert.ok(plan({ id: "p", ...withMode("pin") }, { override: { scope: "local", locationName: KISS } }).entries.every((e) => !e.coordinate && !e.zip));
  ok("the MCP plan: the client's Check location (or a one-run choice) decides each keyword's place, on and off the roster; an explicit location is never moved");
}

console.log("rank_accuracy_check: all passed");
