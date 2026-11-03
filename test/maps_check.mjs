// The map pack's top 10 (handoff item B): DataForSEO's Google Maps SERP, a per-client switch that is off until turned on,
// stored in the market store as maps items. Throwaway data only: a fake DataForSEO (fetch), a fake vault, a fake spend ceiling.
// Run: node test/maps_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mapsCheck } from "../companion/providers/dataforseo.mjs";
import { mapsCheckCost, MAPS_COST_PER_SERP } from "../src/lib/serp/depth.ts";
import { effectiveMapsSchedule, mapsMonthlyCost, normalizeMapsSchedule } from "../src/lib/rank/mapsSchedule.ts";
import { assessMaps } from "../src/lib/serp/suspect.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";

// --- the price and the rules ---------------------------------------------------------------
{
  assert.deepEqual(MAPS_COST_PER_SERP, { standard: 0.0006, priority: 0.0012, live: 0.002 });
  assert.equal(mapsCheckCost(20), 0.0006, "a map check at depth 20 is one SERP");
  assert.equal(mapsCheckCost(100), 0.0006, "up to 100 results is one SERP");
  assert.equal(mapsCheckCost(200), 0.0012, "past 100 it is two");
  assert.equal(mapsCheckCost(20, "live"), 0.002);
  assert.deepEqual(normalizeMapsSchedule({ on: true }), { on: true, depth: 100 }, "depth 100 by default: one SERP is billed per 100, so it costs the same as 20");
  assert.deepEqual(normalizeMapsSchedule({ on: true, depth: 7 }), { on: true, depth: 10 });
  assert.deepEqual(normalizeMapsSchedule(undefined), { on: false, depth: 100 });
  const client = { rankSchedule: { cadence: "daily", depth: 20 } };
  assert.equal(effectiveMapsSchedule(client, {}), null, "off until switched on");
  assert.equal(effectiveMapsSchedule({ ...client, mapsSchedule: { on: true } }, {}).everyDays, 1);
  assert.equal(effectiveMapsSchedule({ mapsSchedule: { on: true } }, {}), null, "it follows the Google check schedule: none, none");
  assert.equal(effectiveMapsSchedule({ ...client, mapsSchedule: { on: true } }, { schedule: { cadence: "off" } }), null, "a keyword that opts out of checks is not map-checked");
  // SFSC: 16 keywords, daily.
  const sfsc = { ...client, mapsSchedule: { on: true } };
  const kws = Array.from({ length: 16 }, (_, i) => ({ location: "Naples, FL", query: `k${i}` }));
  const c = mapsMonthlyCost(sfsc, kws);
  assert.equal(c.usd, 0.29);
  assert.equal(c.perCheck, 0.0006);
  assert.equal(c.keywords, 16);
  assert.equal(mapsMonthlyCost(sfsc, [{}]).skipped, 1, "no location: counted apart");
  assert.deepEqual(assessMaps({ items: [], previous: null }), {}, "no good check before it: never suspect");
  const many = (n) => Array.from({ length: n }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `B${i}` }));
  assert.match(assessMaps({ items: many(2), previous: many(10) }).suspect, /only 2 businesses came back from Google Maps, 10 the time before/);
  assert.deepEqual(assessMaps({ items: many(7), previous: many(10) }), {});
  assert.deepEqual(assessMaps({ items: many(1), previous: many(3) }), {}, "a thin result is not judged");
  assert.match(assessMaps({ items: many(2), previous: many(10), earlierSuspects: 2 }).accepted, /taken as real/);
  ok("the price ($0.0006 a check, per SERP of up to 100), the switch (off, follows the Google schedule), the monthly cost (SFSC $0.29), the light suspect rule");
}

// --- the provider: the Maps endpoints, the payload, the business fields ------------------------
{
  const calls = [];
  const realFetch = globalThis.fetch;
  const rawMaps = [
    { type: "maps_search", rank_group: 1, rank_absolute: 1, title: "Rival Detailing", url: "https://www.rival.example/", domain: "rival.example", cid: "111", place_id: "ChIJ1", address: "1 Main St, Naples, FL", category: "Auto detailing service", phone: "+1239", rating: { value: 4.9, votes_count: 210 } },
    { type: "maps_search", rank_group: 2, rank_absolute: 2, title: "Garage Guy (no website)", cid: "222", category: "Car detailer", rating: { value: 4.5, votes_count: 12 } },
    { type: "maps_paid_item", rank_group: 3, title: "An advert" },
  ];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith("/v3/serp/google/maps/task_post")) return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 20100 }] });
    if (u.includes("/v3/serp/google/maps/task_get/advanced/T1")) return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 20000, result: [{ items: rawMaps }] }] });
    return Response.json({ status_code: 40400, status_message: `unexpected ${u}` }, { status: 404 });
  };
  try {
    // The poll waits 5 s before its first look; let it.
    const out = await mapsCheck([{ id: "0", keyword: "auto detailing near me", locationName: NAPLES, device: "desktop", depth: 20 }], { login: "l", password: "p" });
    assert.equal(calls[0].url, "https://api.dataforseo.com/v3/serp/google/maps/task_post", "the Maps endpoint, not the organic one");
    assert.deepEqual(calls[0].body, [{ keyword: "auto detailing near me", language_code: "en", device: "desktop", depth: 20, location_name: NAPLES }]);
    assert.ok(!calls.some((c) => c.url.includes("/organic/")));
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].items.map((i) => [i.type, i.rankGroup, i.title]), [["maps", 1, "Rival Detailing"], ["maps", 2, "Garage Guy (no website)"]], "businesses only, adverts left out");
    assert.equal(out[0].items[0].placeId, "ChIJ1");
    assert.equal(out[0].items[0].ratingVotes, 210);
    assert.equal(out[0].items[1].domain, undefined, "a business with no website has no domain");
    assert.equal(out[0].items[1].cid, "222");
    assert.deepEqual(out[0].itemTypes, ["maps"]);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("the provider posts to the Maps endpoint with location and depth, and keeps each business's position, name, website, cid, place id, rating, votes, category, address");
}

// --- the store -----------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-maps-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
const biz = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `Biz ${i + 1}`, cid: `c${i + 1}`, ...(i % 3 === 2 ? {} : { domain: `biz${i + 1}.example`, url: `https://biz${i + 1}.example/` }), ratingValue: 4.5, ratingVotes: 10 + i, category: "Detailer", address: `${i} St`, ...extra }));
{
  const base = { projectId: "p", keyword: "Auto Detailing", locationName: NAPLES, device: "desktop", depth: 20 };
  assert.equal(store.addCheck({ ...base, id: "m1", kind: "maps", checkedAt: 1000, items: biz(10) }, "schedule"), true);
  assert.equal(store.addCheck({ ...base, id: "o1", checkedAt: 2000, items: [{ type: "organic", rankGroup: 1, domain: "x.example", url: "https://x.example/" }] }, "schedule"), true);
  const maps = store.latest("p", { kind: "maps" });
  assert.equal(maps.length, 1);
  assert.equal(maps[0].id, "m1");
  assert.equal(maps[0].kind, "maps");
  assert.equal(maps[0].items.length, 10);
  assert.deepEqual(maps[0].items[2], { type: "maps", rankGroup: 3, title: "Biz 3", cid: "c3", ratingValue: 4.5, ratingVotes: 12, category: "Detailer", address: "2 St" }, "no website: kept by its cid");
  const organic = store.latest("p");
  assert.deepEqual(organic.map((c) => c.id), ["o1"], "a map check is never the latest organic check");
  assert.equal(store.lastChecked("p").get("auto detailing|naples,florida,united states|desktop").at, 2000);
  assert.equal(store.lastChecked("p", "maps").get("auto detailing|naples,florida,united states|desktop").at, 1000);
  assert.deepEqual(store.positions("p", "auto detailing", ["x.example"], { from: 0, to: 9999 }).length, 1, "organic positions read organic checks only");
  assert.equal(store.history("p", "auto detailing", { from: 0, to: 9999, kind: "maps" }).length, 1);
  ok("the store keeps maps checks apart from organic ones; a business with no website is kept by its cid");
}

// --- the scheduler -------------------------------------------------------------------------------
function fakeVault(tables) {
  let mtimeMs = 1;
  const patches = [];
  return {
    tables,
    patches,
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
      patches.push(ops);
      mtimeMs++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs } };
    },
  };
}
{
  let clock = Date.parse("2026-10-07T06:00:00Z");
  const store2 = (await openMarketStore(path.join(dir, "m2.sqlite"))).store;
  const vault = fakeVault({
    project: [
      { id: "on", name: "On Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true, depth: 20 } },
      { id: "gonly", name: "Google only", client: "https://g.example/", rankSchedule: { cadence: "daily", depth: 20 } },
      { id: "monly", name: "Maps without Google", client: "https://m.example/", mapsSchedule: { on: true } },
    ],
    trackedKeyword: [
      { id: "on|a", projectId: "on", query: "auto detailing naples", status: "active", location: "Naples, FL" },
      { id: "on|b", projectId: "on", query: "ppf naples", status: "active", location: "Naples, FL" },
      { id: "on|c", projectId: "on", query: "no place", status: "active" },
      { id: "g|a", projectId: "gonly", query: "g keyword", status: "active", location: "Naples, FL" },
      { id: "m|a", projectId: "monly", query: "m keyword", status: "active", location: "Naples, FL" },
    ],
    serpCheck: [],
  });
  const orgOf = () => Array.from({ length: 20 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.example`, url: `https://o${i}.example/`, title: `O ${i} Naples, FL` }));
  const serp = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: orgOf(), itemTypes: ["organic"] }));
  let mapsMode = "good";
  const asked = [];
  const maps = async (items) => {
    asked.push(...items);
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: mapsMode === "good" ? biz(10) : biz(2), itemTypes: ["maps"] }));
  };
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };

  // Without a maps function (or a client with the switch off) nothing is called.
  const noMaps = createRankScheduler({ vault, store: store2, spend, serp, stateFile: path.join(dir, "s0.json"), now: () => clock });
  await noMaps.run({ projectId: "gonly" });
  assert.equal(asked.length, 0);

  const sched = createRankScheduler({ vault, store: store2, spend, serp, maps, stateFile: path.join(dir, "s1.json"), now: () => clock });
  const preview = await sched.preview({ projectId: "on" });
  assert.equal(preview.due, 2);
  assert.equal(preview.mapsDue, 2, "two keywords with a location");
  assert.equal(preview.mapsCostUsd, 0.0012);
  // The two keywords have no stored computer check yet, so each first Google check also asks for the AI Overview (+$0.0006).
  assert.equal(preview.costUsd, +(2 * (0.0012 + 0.0006) + 0.0012).toFixed(4), "organic and maps together: what 'Check now' shows");

  const r1 = await sched.run();
  assert.equal(r1.checked, 2, "organic checks as before: the maps client's two (the Google-only client was checked above)");
  assert.equal(r1.mapsChecked, 2, "the client that switched it on, its two keywords with a place; not Google-only, not maps-without-Google");
  assert.deepEqual(asked.map((a) => [a.keyword, a.depth, a.locationName, a.device]).sort(), [["auto detailing naples", 100, NAPLES, "desktop"], ["ppf naples", 100, NAPLES, "desktop"]], "map checks read 100 businesses (one SERP is billed per 100), even for a schedule saved at 20");
  assert.ok(reserved.includes(0.0012), "reserved through the spend guard before the call: 2 × $0.0006");
  assert.equal(r1.mapsCostUsd, 0.0012);
  const latest = store2.latest("on", { kind: "maps" });
  assert.equal(latest.length, 2);
  assert.equal(latest[0].items.length, 10);
  assert.ok(!vault.tables.serpCheck.some((r) => r.id.startsWith("maps")), "map checks never go in the vault");
  assert.equal(store2.latest("gonly", { kind: "maps" }).length, 0);
  assert.equal(store2.latest("monly", { kind: "maps" }).length, 0);

  // Same day: nothing due. A day later: due again. A broken one (2 of 10) is set aside and the good one stays.
  asked.length = 0;
  assert.equal((await sched.run()).mapsDue ?? 0, 0);
  clock += DAY;
  mapsMode = "bad";
  const r2 = await sched.run();
  assert.equal(r2.mapsChecked, 2);
  assert.equal(r2.mapsSuspect, 2, "far fewer businesses than the good check before it");
  assert.equal(store2.latest("on", { kind: "maps" })[0].items.length, 10, "the latest stays the good check");
  assert.ok(store2.latest("on", { kind: "maps" })[0].setAside);
  // Re-tried an hour later through the spend guard.
  clock += 61 * 60_000;
  mapsMode = "good";
  const before = reserved.length;
  const r3 = await sched.run();
  assert.equal(r3.mapsChecked, 2);
  assert.ok(reserved.length > before);
  assert.equal(r3.mapsSuspect ?? 0, 0);
  assert.equal(store2.latest("on", { kind: "maps" })[0].checkedAt, clock);

  // The ceiling stops it before any call.
  clock += DAY;
  asked.length = 0;
  const closed = createRankScheduler({ vault, store: store2, spend: { reserve: async () => ({ ok: false, reason: "spend-ceiling" }) }, serp: async () => [], maps, stateFile: path.join(dir, "s2.json"), now: () => clock });
  const r4 = await closed.run({ projectId: "on" });
  assert.equal(asked.length, 0);
  assert.equal(r4.stopped, "spend-ceiling");
  ok("the scheduler: map checks only where switched on (and Google checks on), through the spend guard first, stored not vaulted, a broken one set aside and re-tried, the ceiling stops it");
}

{
  // A slow DataForSEO queue (2026-11-02): the pass does not wait for it, the task stays pending and is not posted twice, a later pass reads it,
  // and one never answered is given up on only hours after it was posted.
  let clock = Date.parse("2026-11-02T22:00:00Z");
  const store3 = (await openMarketStore(path.join(dir, "m3.sqlite"))).store;
  const vault = fakeVault({
    project: [{ id: "slow", name: "Slow Co", client: "https://slow.example/", rankSchedule: { cadence: "weekly", depth: 20, device: "desktop" }, mapsSchedule: { on: true, depth: 100 } }],
    trackedKeyword: [{ id: "s|a", projectId: "slow", query: "tint near me", status: "active", location: "Kissimmee, FL" }],
    serpCheck: [],
  });
  const serp = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: [], itemTypes: ["organic"] }));
  let posts = 0;
  let ready = false;
  let deadlines = [];
  const maps = {
    async post(items) {
      posts += items.length;
      return items.map((it, i) => ({ id: String(i), taskId: `t-${posts}-${i}` }));
    },
    async poll(tasks, { deadline }, onResult) {
      deadlines.push(deadline - clock);
      for (const t of tasks) await onResult(ready ? { id: t.id, taskId: t.taskId, keyword: t.item.keyword, checkedAt: clock, items: biz(10), itemTypes: ["maps"] } : { id: t.id, taskId: t.taskId, items: [], itemTypes: [], error: "Timed out waiting for DataForSEO (45 minutes). The answer stays retrievable there, free, for 30 days." });
    },
  };
  const spend = { async reserve() { return { ok: true }; } };
  const sched = createRankScheduler({ vault, store: store3, spend, serp, maps, stateFile: path.join(dir, "s3.json"), now: () => clock });
  const r1 = await sched.run({ projectId: "slow" });
  assert.equal(posts, 1, "posted once");
  assert.ok(deadlines[0] <= 3 * 60_000, "the pass waits minutes, not the 45");
  assert.equal(r1.mapsFailed ?? 0, 0, "not answered yet is not a failure");
  assert.equal(store3.pendingListTasks("maps").length, 1, "the task stays pending");
  assert.equal((await sched.preview({ projectId: "slow" })).mapsDue, 0, "a keyword waiting for its answer is not due again (never bought twice)");
  clock += 20 * 60_000;
  await sched.run({ projectId: "slow" });
  assert.equal(posts, 1, "still not posted again while it waits");
  ready = true;
  clock += 20 * 60_000;
  await sched.run({ projectId: "slow" });
  assert.equal(store3.pendingListTasks("maps").length, 0, "a later pass read the answer");
  assert.equal(store3.latest("slow", { kind: "maps" }).length, 1, "and stored it");
  assert.equal(posts, 1, "for the one paid post");
  // Never answered: given up on hours after it was posted, then the usual backoff.
  ready = false;
  clock += 8 * DAY;
  await sched.run({ projectId: "slow" });
  assert.equal(posts, 2);
  clock += 7 * 3_600_000;
  await sched.run({ projectId: "slow" });
  assert.equal(store3.pendingListTasks("maps").length, 0, "given up after hours");
  assert.equal(store3.failedChecks("slow", "maps").size, 1, "and written down as a failure, listed by the preview");
  assert.equal((await sched.preview({ projectId: "slow" })).failing.length, 1);
  ok("a slow DataForSEO queue: the pass goes on after minutes, the task stays pending (never posted twice), a later pass reads it; one never answered is given up after hours and listed as failing");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("maps_check: all passed");
