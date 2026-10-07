// Phase D, search volume per city (docs/LOCAL-AND-AI-PLAN.md): the worth estimate, the fall-back chain, the monthly tasks behind a per-client switch that is
// OFF, answers collected 1-3 hours later, a failure waits. Throwaway data only: a fake DataForSEO (fetch), a fake spend ceiling. No paid call is made.
// Run: node test/volumes_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adsLocations, parseVolumeItem, volumesGet, volumesPost } from "../companion/providers/dataforseo.mjs";
import { CTR_AT_1, areaLabel, chainFor, groupByPlace, indexLocations, monthlyVolumesCost, normalizeVolumes, volumesCost, worthPerMonth } from "../src/lib/volumes/volumes.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createVolumeTracker } from "../server/volumes.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOUR = 3_600_000;
const DAY = 86_400_000;

const LOC = [
  { location_code: 2840, location_name: "United States", location_code_parent: null, location_type: "Country" },
  { location_code: 21142, location_name: "Florida,United States", location_code_parent: 2840, location_type: "State" },
  { location_code: 1015101, location_name: "Collier County,Florida,United States", location_code_parent: 21142, location_type: "County" },
  { location_code: 1015102, location_name: "Naples,Florida,United States", location_code_parent: 1015101, location_type: "City" },
  { location_code: 1015103, location_name: "Estero,Florida,United States", location_code_parent: 1015104, location_type: "City" },
  { location_code: 1015104, location_name: "Lee County,Florida,United States", location_code_parent: 21142, location_type: "County" },
  { location_code: 1015105, location_name: "Everglades City,Florida,United States", location_code_parent: 21142, location_type: "City" },
];

// --- the library ----------------------------------------------------------------------------------------------------
{
  assert.deepEqual(normalizeVolumes(undefined), { on: false }, "OFF until switched on");
  assert.equal(volumesCost(1), 0.06);
  assert.equal(volumesCost(3), 0.18);
  assert.equal(CTR_AT_1, 0.28);
  assert.equal(worthPerMonth(1000, 5), 1400, "1,000 searches × 28% × $5");
  assert.equal(worthPerMonth(null, 5), null);
  assert.equal(worthPerMonth(100, null), null);
  assert.equal(worthPerMonth(0, 5), null, "no searches, no worth");
  assert.equal(areaLabel("Naples,Florida,United States"), "Naples");
  const idx = indexLocations(LOC);
  assert.deepEqual(chainFor(idx, "Naples,Florida,United States").map((c) => [c.level, c.loc.name]), [["city", "Naples,Florida,United States"], ["county", "Collier County,Florida,United States"], ["state", "Florida,United States"]]);
  assert.deepEqual(chainFor(idx, "Everglades City, Florida, United States").map((c) => c.level), ["city", "state"], "a city with no county in the list goes straight to the state");
  assert.deepEqual(chainFor(idx, "Florida,United States").map((c) => c.level), ["state"]);
  assert.deepEqual(chainFor(idx, "Atlantis,Florida,United States"), []);
  const g = groupByPlace([{ query: "a", location: "Naples, FL" }, { query: "b", location: "Naples,Florida,United States" }, { query: "c", location: "Estero, FL" }, { query: "d" }, { query: "e", location: "Naples, FL", status: "retired" }]);
  assert.deepEqual(g.groups, [{ place: "Naples,Florida,United States", keywords: ["a", "b"] }, { place: "Estero,Florida,United States", keywords: ["c"] }]);
  assert.deepEqual(g.noPlace, ["d"]);
  assert.deepEqual(monthlyVolumesCost([{ query: "a", location: "Naples, FL" }, { query: "b", location: "Naples, FL" }]), { places: 1, keywords: 2, tasks: 1, usd: 0.06, worstUsd: 0.18 }, "one task for all of a client's keywords in one city");
  assert.equal(monthlyVolumesCost(Array.from({ length: 1001 }, (_, i) => ({ query: `k${i}`, location: "Naples, FL" }))).tasks, 2, "a task carries 1,000 keywords");
  ok("the library: off by default; $0.06 a task; worth = searches × 28% × CPC (an estimate); a city falls back to its county, then the state; keywords grouped by place");
}

// --- the provider ----------------------------------------------------------------------------------------------------
const realFetch = globalThis.fetch;
{
  const calls = [];
  let ready = false;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith("/google_ads/locations/us")) return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result: LOC }] });
    if (u.endsWith("/search_volume/task_post")) return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 20100 }] });
    if (u.endsWith("/search_volume/task_get/T1")) {
      if (!ready) return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 40602, status_message: "Task In Queue." }] });
      return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 20000, result: [{ keyword: "auto detailing naples", search_volume: 720, cpc: 4.5, competition: "MEDIUM", low_top_of_page_bid: 2, high_top_of_page_bid: 6, monthly_searches: [{ year: 2026, month: 9, search_volume: 700 }] }, { keyword: "tiny keyword", search_volume: null, cpc: null }, { nope: 1 }] }] });
    }
    return Response.json({ status_code: 40400, status_message: `unexpected ${u}` }, { status: 404 });
  };
  try {
    assert.equal((await adsLocations({ login: "l", password: "p" })).length, LOC.length);
    const id = await volumesPost({ login: "l", password: "p", keywords: ["auto detailing naples", "tiny keyword"], locationCode: 1015102 });
    assert.equal(id, "T1");
    const post = calls.find((c) => c.url.endsWith("/task_post"));
    assert.deepEqual(post.body, [{ keywords: ["auto detailing naples", "tiny keyword"], location_code: 1015102, language_code: "en" }], "the keywords and ONE location code");
    assert.deepEqual(await volumesGet({ login: "l", password: "p", id: "T1" }), { status: "pending" }, "a task in the queue is not an error");
    ready = true;
    const r = await volumesGet({ login: "l", password: "p", id: "T1" });
    assert.equal(r.status, "ready");
    assert.equal(r.items.length, 2, "a row with no keyword is skipped");
    assert.deepEqual([r.items[0].volume, r.items[0].cpc, r.items[0].competition], [720, 4.5, "MEDIUM"]);
    assert.equal(r.items[1].volume, null, "no data stays null: never zero");
    await assert.rejects(() => volumesPost({ login: "l", password: "p", keywords: [], locationCode: 1 }), /keywords are required/);
    await assert.rejects(() => volumesPost({ login: "l", password: "p", keywords: ["a"] }), /location code/);
    assert.equal(parseVolumeItem(null), null);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("Google Ads search volume: one task per place, a queued task is just pending, an answer with no number stays null");
}

// --- the tracker ---------------------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-vol-"));
const kw = (query, location = "Naples, FL") => ({ id: `p|${query}`, projectId: "p", query, status: "active", location });
{
  const store = (await openMarketStore(path.join(dir, "v.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  let ceiling = false;
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return ceiling ? { ok: false, reason: "daily DataForSEO ceiling reached" } : { ok: true }; } };
  const posts = [];
  let n = 0;
  const answers = new Map(); // task id → status/items
  const provider = {
    available: () => true,
    locations: async () => LOC,
    async post(o) { const id = `T${++n}`; posts.push({ id, ...o }); return id; },
    async get(id) { return answers.get(id) ?? { status: "pending" }; },
  };
  const tracker = createVolumeTracker({ store, spend, provider, now: () => clock });
  const P = { id: "p", name: "SFSC" };
  const on = { ...P, keywordVolumes: { on: true } };
  const tracked = [kw("auto detailing naples"), kw("ceramic coating naples"), kw("tint estero", "Estero, FL")];
  const tables = (project) => ({ project: [project], trackedKeyword: tracked });

  // OFF: nothing is posted or priced.
  const r0 = {};
  await tracker.run(tables(P), r0, {});
  assert.equal(posts.length + reserved.length, 0, "a client whose switch is off is never asked");
  assert.equal((await tracker.post(P, tracked)).code, "off");

  // ON: one task per place, each reserved ($0.06) before it is posted.
  const run1 = {};
  await tracker.run(tables(on), run1, {});
  assert.equal(run1.volumes.posted, 2);
  assert.deepEqual(reserved, [0.06, 0.06]);
  assert.deepEqual(posts.map((p) => [p.locationCode, p.keywords.length]), [[1015102, 2], [1015103, 1]], "Naples (2 keywords) and Estero (1)");
  assert.equal(store.pendingVolumeTasks("p").length, 2);

  // Nothing more is posted while they wait, and the answer is not asked for before the first look.
  clock += 60_000;
  const run2 = {};
  await tracker.run(tables(on), run2, {});
  assert.equal(posts.length, 2);
  assert.equal(store.pendingVolumeTasks("p").length, 2, "still waiting; nothing was asked for yet");
  assert.equal(run2.volumes, undefined);

  // 2 hours later: Naples answers; Estero has no number for its keyword → the county is asked (reserved first).
  clock += 2 * HOUR;
  answers.set("T1", { status: "ready", items: [{ keyword: "auto detailing naples", volume: 720, cpc: 4.5, competition: "MEDIUM", monthly: [] }, { keyword: "ceramic coating naples", volume: 210, cpc: 12, competition: "HIGH", monthly: [] }] });
  answers.set("T2", { status: "ready", items: [{ keyword: "tint estero", volume: null, cpc: null }] });
  const run3 = {};
  await tracker.run(tables(on), run3, {});
  assert.equal(run3.volumes.collected, 2);
  assert.equal(run3.volumes.fallbacks, 1);
  assert.equal(reserved.length, 3, "the fall-back is reserved like any task");
  assert.equal(posts[2].locationCode, 1015104, "Estero → Lee County");
  assert.deepEqual(posts[2].keywords, ["tint estero"]);
  const vols = Object.fromEntries(store.volumesOf("p").map((v) => [v.keyword, v]));
  assert.deepEqual([vols["auto detailing naples"].volume, vols["auto detailing naples"].level, vols["auto detailing naples"].locationName], [720, "city", "Naples,Florida,United States"]);
  assert.equal(vols["tint estero"], undefined, "waiting for the county's answer: nothing is shown meanwhile");

  // The county has no number either → the state; the state has none → "no data" is stored with the area (never a made-up number).
  clock += 2 * HOUR;
  answers.set("T3", { status: "ready", items: [{ keyword: "tint estero", volume: null, cpc: null }] });
  await tracker.run(tables(on), {}, {});
  assert.equal(posts[3].locationCode, 21142, "Lee County → Florida");
  clock += 2 * HOUR;
  answers.set("T4", { status: "ready", items: [{ keyword: "tint estero", volume: 90, cpc: 3 }] });
  await tracker.run(tables(on), {}, {});
  const v2 = store.volumesOf("p").find((v) => v.keyword === "tint estero");
  assert.deepEqual([v2.volume, v2.level, v2.locationName], [90, "state", "Florida,United States"], "the state's number is stored as the STATE's");
  assert.equal(reserved.length, 4);
  assert.equal(posts.length, 4);

  // Not asked again for a month.
  clock += 10 * DAY;
  await tracker.run(tables(on), {}, {});
  assert.equal(posts.length, 4);
  clock += 20 * DAY;
  const run5 = {};
  await tracker.run(tables(on), run5, {});
  assert.equal(run5.volumes.posted, 2, "a month later: a new set");

  // A failed task waits a day and, twice in a row, stops: it is never re-bought in a loop.
  answers.set("T5", { status: "failed", error: "boom" });
  answers.set("T6", { status: "failed", error: "boom" });
  clock += 2 * HOUR;
  await tracker.run(tables(on), {}, {});
  const afterFail = posts.length;
  for (let i = 0; i < 10; i++) {
    clock += 15 * 60_000;
    await tracker.run(tables(on), {}, {});
  }
  assert.equal(posts.length, afterFail, "10 passes in the next 2.5 hours bought nothing");

  // The ceiling stops a post; collecting still works (it is free).
  const store2 = (await openMarketStore(path.join(dir, "v2.sqlite"))).store;
  const t2 = createVolumeTracker({ store: store2, spend, provider, now: () => clock });
  ceiling = true;
  const cr = {};
  await t2.run(tables(on), cr, {});
  assert.match(cr.volumes.stopped, /ceiling/);
  ceiling = false;
  assert.equal((await createVolumeTracker({ store: store2, spend, provider: { ...provider, available: () => false }, now: () => clock }).post(on, tracked)).code, "no-key");
  assert.equal((await t2.post(on, [])).code, "no-places");
  const odd = await t2.post(on, [kw("a kw", "Everglades City, FL"), kw("b kw", "Naples, FL")]);
  assert.deepEqual(odd.unknown, [], "a place that is in the list is asked");
  const unk = createVolumeTracker({ store: (await openMarketStore(path.join(dir, "v4.sqlite"))).store, spend, provider: { ...provider, locations: async () => LOC.filter((l) => l.location_code !== 1015102) }, now: () => clock });
  const missing = await unk.post(on, [kw("b kw", "Naples, FL")]);
  assert.deepEqual(missing.unknown, ["Naples,Florida,United States"], "a place Google Ads' list does not know is said so, and nothing is bought for it");
  assert.equal(missing.posted, 0);
  ok("the tracker: off means untouched; one task per place, reserved before it is posted; answers collected later; a missing number goes county → state and is labelled with its area; monthly; a failure waits");

  // A task never answered is given up on after a day (it stays retrievable at DataForSEO).
  const store3 = (await openMarketStore(path.join(dir, "v3.sqlite"))).store;
  const t3 = createVolumeTracker({ store: store3, spend, provider, now: () => clock });
  store3.addVolumeTask({ id: "OLD", client: "p", place: "Naples,Florida,United States", level: "city", locationCode: 1015102, locationName: "Naples,Florida,United States", keywords: ["x"], postedAt: clock - 25 * HOUR, cost: 0.06 });
  const c = await t3.collect();
  assert.equal(c.failed, 1);
  assert.match(store3.volumeTasks("p")[0].error, /no answer in 24 hours/);
}

// --- the routes -----------------------------------------------------------------------------------------------------------
{
  const store = (await openMarketStore(path.join(dir, "r.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const provider = { available: () => true, locations: async () => LOC, post: async () => "T9", get: async () => ({ status: "pending" }) };
  const tracker = createVolumeTracker({ store, spend, provider, now: () => clock });
  let project = { id: "p", name: "SFSC" };
  const tracked = [kw("auto detailing naples")];
  const sent = [];
  const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend, volumes: tracker, readTables: async () => ({ trackedKeyword: tracked }), readProject: async (id) => (id === "p" ? project : null), now: () => clock });
  const call = async (method, url) => {
    sent.length = 0;
    await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
    return sent[0];
  };
  assert.equal((await call("POST", "/api/market/volumes/pull?client=p&confirm=1")).status, 409, "refused while the switch is off");
  store.putVolumes("p", [{ keyword: "auto detailing naples", volume: 720, cpc: 4.5 }, { keyword: "no data kw", volume: null, cpc: null }], { locationName: "Florida,United States", level: "state", at: clock });
  const g = await call("GET", "/api/market/volumes?client=p");
  assert.equal(g.body.on, false);
  assert.deepEqual(g.body.cost, { places: 1, keywords: 1, tasks: 1, usd: 0.06, worstUsd: 0.18 });
  const a = g.body.volumes.find((v) => v.keyword === "auto detailing naples");
  assert.deepEqual([a.volume, a.area, a.level, a.worth], [720, "Florida", "state", 907], "720 × 28% × $4.5 = $907, labelled as the STATE's number");
  assert.equal(g.body.volumes.find((v) => v.keyword === "no data kw").worth, null);
  project = { ...project, keywordVolumes: { on: true } };
  const dry = await call("POST", "/api/market/volumes/pull?client=p");
  assert.equal(dry.body.dryRun, true);
  assert.equal(reserved.length, 0, "without confirm=1 nothing is reserved or posted");
  const go = await call("POST", "/api/market/volumes/pull?client=p&confirm=1");
  assert.equal(go.status, 200);
  assert.equal(go.body.posted, 1);
  assert.deepEqual(reserved, [0.06]);
  assert.equal((await call("GET", "/api/market/volumes?client=p")).body.pending, 1);
  ok("routes: refused while off; a number labelled with the area it is for and what #1 is worth; the cost first; confirm reserves $0.06 and posts");
}

console.log("volumes_check: all passed");
