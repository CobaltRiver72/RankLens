// Phase R, the first three parts (docs/LOCAL-AND-AI-PLAN.md): the Local Services Ads flag (free), the Local Finder rank (a per-client switch, OFF)
// and SERP screenshots copied to the file store ($0.004 each; on demand, or a monthly set behind a per-client switch, OFF).
// Throwaway data only: a fake DataForSEO (fetch), a fake file store, a fake spend ceiling. No paid call is made.
// Run: node test/report_extras_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { finderCheck, lsaAdvertisers, screenshotUrl, serpCheck, serpScreenshot, trimFinderItems } from "../companion/providers/dataforseo.mjs";
import { localFinderCost } from "../src/lib/dataforseo/prices.ts";
import { DEFAULT_FINDER_DEPTH, effectiveFinderSchedule, finderMonthlyCost, normalizeFinderSchedule } from "../src/lib/rank/finderSchedule.ts";
import { lsaOf } from "../src/lib/serp/lsa.ts";
import { assessMaps } from "../src/lib/serp/suspect.ts";
import { DEFAULT_MAX_SHOTS, TASK_KEPT_DAYS, cannotShoot, monthlyShotsCost, normalizeReportShots, pickForSet, shotsCost } from "../src/lib/shots/shots.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";
import { createShotTracker } from "../server/shots.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const realFetch = globalThis.fetch;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("a picture of Google")]);

// --- Local Services Ads: free, read from the organic answer ------------------------------------------------------------
{
  const box = { type: "local_services", rank_absolute: 2, items: [{ title: "Rival Detailing", domain: "rival.example", rating: { value: 4.9, votes_count: 300 }, phone: "+1 239 555 0100" }, { title: "Other Shop", url: "https://other.example/x", cid: "77" }] };
  const rows = lsaAdvertisers(box);
  assert.deepEqual(rows.map((r) => [r.type, r.rankGroup, r.title]), [["local_services", 1, "Rival Detailing"], ["local_services", 2, "Other Shop"]], "one item per advertiser, in the order shown");
  assert.equal(rows[0].ratingVotes, 300);
  assert.equal(lsaAdvertisers({ type: "local_services" }).length, 1, "a box with no readable list is still one item: a box was shown");
  assert.equal(lsaAdvertisers({ type: "local_services", items: Array.from({ length: 30 }, (_, i) => ({ title: `S${i}` })) }).length, 12, "capped");

  const flag = lsaOf(rows.map((r) => ({ ...r })), "client.example", { phone: "(239) 555-0100" });
  assert.equal(flag.shown, true);
  assert.equal(flag.mineRuns, true, "recognised by phone");
  assert.equal(flag.competitors, 1);
  assert.match(flag.text, /You run Local Services Ads here, and 1 other business do/);
  const rival = lsaOf(rows.map((r) => ({ ...r })), "client.example", { name: "Client Detailing" });
  assert.equal(rival.mineRuns, false);
  assert.equal(rival.text, "2 competitors run Local Services Ads for this keyword.");
  assert.equal(lsaOf([{ type: "local_services", title: "Solo" }], "client.example").text, "1 competitor runs Local Services Ads for this keyword.");
  assert.equal(lsaOf([{ type: "organic", rankGroup: 1 }]).shown, false);
  assert.equal(lsaOf([]).text, "");
  assert.equal(lsaOf([], undefined, undefined, ["local_services"]).shown, true, "an old check that only recorded the type still says a box was shown");
  assert.equal(lsaOf([{ type: "local_services", title: "Client Detailing" }], "x.example", { name: "client detailing" }).text, "You are the only business running Local Services Ads here.");
  ok("Local Services Ads: one item per advertiser, the client recognised by site, phone or exact name, plain sentences, nothing when no box was shown");
}

// --- the provider reads the box out of a real organic answer, and the store keeps it -------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-extras-"));
const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;
{
  const raw = [
    { type: "organic", rank_group: 1, rank_absolute: 1, title: "Client", url: "https://client.example/", domain: "client.example" },
    { type: "local_services", rank_absolute: 2, items: [{ title: "Rival Detailing", domain: "rival.example", rating: { value: 4.9, votes_count: 300 } }, { title: "Other Shop" }] },
    { type: "organic", rank_group: 2, rank_absolute: 3, title: "Two", url: "https://two.example/", domain: "two.example" },
  ];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/v3/serp/google/organic/task_post")) return Response.json({ status_code: 20000, tasks: [{ id: "ORG1", status_code: 20100 }] });
    if (u.includes("/organic/task_get/advanced/ORG1")) return Response.json({ status_code: 20000, tasks: [{ id: "ORG1", status_code: 20000, result: [{ items: raw }] }] });
    return Response.json({ status_code: 40400 }, { status: 404 });
  };
  try {
    const out = await serpCheck([{ id: "0", keyword: "auto detailing naples", locationName: NAPLES, device: "desktop", depth: 10 }], { login: "l", password: "p" });
    assert.equal(out[0].taskId, "ORG1", "the task id travels with the result");
    assert.deepEqual(out[0].itemTypes.sort(), ["local_services", "organic"]);
    assert.deepEqual(out[0].items.filter((i) => i.type === "local_services").map((i) => i.title), ["Rival Detailing", "Other Shop"]);
    // Stored: advertisers read apart from the item limit, so they never push organic results out.
    store.addCheck({ id: "o1", projectId: "p", keyword: "Auto Detailing Naples", locationName: NAPLES, device: "desktop", depth: 10, checkedAt: Date.now(), items: out[0].items, itemTypes: out[0].itemTypes, taskId: out[0].taskId }, "schedule");
    const [c] = store.latest("p", { items: 1 });
    assert.equal(c.taskId, "ORG1", "kept for a later screenshot");
    assert.equal(c.items.filter((i) => i.type === "local_services").length, 2, "advertisers come back even with items: 1");
    assert.equal(c.items.filter((i) => i.type === "organic").length, 1, "and the limit still applies to the rest");
    assert.equal(lsaOf(c.items, "client.example").competitors, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("the organic answer's Local Services Ads box is kept advertiser by advertiser (free), with the task id; the item limit never pushes organic results out");
}

// --- Local Finder: price, switch, provider, kind -----------------------------------------------------------------------------
{
  assert.equal(localFinderCost(20), 0.0012, "20 results is two pages of 10: shown as two charges (the safe reading)");
  assert.equal(localFinderCost(10), 0.0006);
  assert.deepEqual(normalizeFinderSchedule({ on: true }), { on: true, depth: DEFAULT_FINDER_DEPTH });
  assert.deepEqual(normalizeFinderSchedule(undefined), { on: false, depth: 20 }, "OFF until switched on");
  assert.equal(normalizeFinderSchedule({ on: true, depth: 7 }).depth, 10);
  const client = { rankSchedule: { cadence: "daily", depth: 20 } };
  assert.equal(effectiveFinderSchedule(client, {}), null, "off until switched on");
  assert.equal(effectiveFinderSchedule({ ...client, finderSchedule: { on: true } }, {}).everyDays, 1, "it follows the Google check schedule");
  assert.equal(effectiveFinderSchedule({ finderSchedule: { on: true } }, {}), null, "no Google schedule, no Finder checks");
  const kws = Array.from({ length: 16 }, (_, i) => ({ location: "Naples, FL", query: `k${i}` }));
  const c = finderMonthlyCost({ ...client, finderSchedule: { on: true } }, kws);
  assert.equal(c.usd, 0.58, "SFSC: 16 keywords, daily, 20 results = about $0.58 a month");
  assert.equal(c.perCheck, 0.0012);
  assert.match(assessMaps({ kind: "finder", items: [{ type: "finder", rankGroup: 1 }], previous: Array.from({ length: 10 }, (_, i) => ({ type: "finder", rankGroup: i + 1 })) }).suspect, /only 1 businesses came back from the More businesses list, 10 the time before/);
  ok("Local Finder: $0.0006 per 10 (20 results shown as $0.0012), OFF by default, follows the Google schedule, SFSC about $0.58 a month, judged like the map list");

  const calls = [];
  const rawFinder = [
    { type: "local_pack", rank_group: 1, rank_absolute: 1, title: "Rival Detailing", cid: "111", domain: "rival.example", rating: { value: 4.9, votes_count: 210 }, phone: "+1239" },
    { type: "local_pack", rank_group: 2, rank_absolute: 2, title: "Garage Guy", cid: "222" },
    { type: "paid", rank_group: 3, title: "An advert" },
  ];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith("/v3/serp/google/local_finder/task_post")) return Response.json({ status_code: 20000, tasks: [{ id: "F1", status_code: 20100 }] });
    if (u.includes("/local_finder/task_get/advanced/F1")) return Response.json({ status_code: 20000, tasks: [{ id: "F1", status_code: 20000, result: [{ items: rawFinder }] }] });
    return Response.json({ status_code: 40400 }, { status: 404 });
  };
  try {
    const out = await finderCheck([{ id: "0", keyword: "auto detailing near me", locationCoordinate: "26.1420,-81.7948,14z", device: "desktop" }], { login: "l", password: "p" });
    assert.equal(calls[0].url, "https://api.dataforseo.com/v3/serp/google/local_finder/task_post", "the Local Finder endpoint");
    assert.deepEqual(calls[0].body, [{ keyword: "auto detailing near me", language_code: "en", device: "desktop", depth: 20, location_coordinate: "26.1420,-81.7948,14z" }], "20 results by default; the exact point");
    assert.deepEqual(out[0].items.map((i) => [i.type, i.rankGroup, i.title, i.cid]), [["finder", 1, "Rival Detailing", "111"], ["finder", 2, "Garage Guy", "222"]], "businesses only, kept as `finder` (never mixed with the 3-pack), adverts left out");
    assert.deepEqual(out[0].itemTypes, ["finder"]);
    assert.equal(out[0].taskId, "F1");
    assert.deepEqual(trimFinderItems([{ type: "organic" }]), []);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("the provider posts to the Local Finder endpoint by exact point, keeps the businesses in its order as `finder` items");
}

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

// --- the scheduler: the Finder pass --------------------------------------------------------------------------------------------
{
  let clock = Date.parse("2026-10-08T06:00:00Z");
  const st = (await openMarketStore(path.join(dir, "m2.sqlite"))).store;
  const vault = fakeVault({
    project: [
      { id: "on", name: "On Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 }, finderSchedule: { on: true } },
      { id: "off", name: "Off Co", client: "https://off.example/", rankSchedule: { cadence: "daily", depth: 20 } },
    ],
    trackedKeyword: [
      { id: "on|a", projectId: "on", query: "auto detailing naples", status: "active", location: "Naples, FL" },
      { id: "off|a", projectId: "off", query: "other keyword", status: "active", location: "Naples, FL" },
    ],
    serpCheck: [],
  });
  const serp = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: [{ type: "organic", rankGroup: 1, domain: "o.example", url: "https://o.example/" }], itemTypes: ["organic"], taskId: `T-${it.id}` }));
  const asked = [];
  let fxTask = 0;
  let mode = "good";
  const fin = async (items) => {
    asked.push(...items);
    if (mode === "throw") throw new Error("boom");
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: Array.from({ length: mode === "good" ? 20 : 2 }, (_, i) => ({ type: "finder", rankGroup: i + 1, title: `B${i}`, cid: `c${i}` })), itemTypes: ["finder"], taskId: `FX${++fxTask}` }));
  };
  fin.available = () => true;
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const none = createRankScheduler({ vault, store: st, spend, serp, stateFile: path.join(dir, "n.json"), now: () => clock });
  await none.run();
  assert.equal(asked.length, 0, "no Finder function, nothing asked");
  const sched = createRankScheduler({ vault, store: st, spend, serp, finder: fin, stateFile: path.join(dir, "s.json"), now: () => clock });
  const pv = await sched.preview({ projectId: "on" });
  assert.equal(pv.finderDue, 1);
  assert.equal(pv.finderCostUsd, 0.0012);
  const r1 = await sched.run();
  assert.equal(r1.finderChecked, 1, "only the client that switched it on");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].depth, 20);
  assert.ok(reserved.includes(0.0012), "reserved through the spend guard before the call");
  const row = st.latest("on", { kind: "finder" });
  assert.equal(row.length, 1);
  assert.equal(row[0].kind, "finder");
  assert.equal(row[0].items.length, 20);
  assert.equal(st.latest("off", { kind: "finder" }).length, 0);
  assert.equal(st.latest("on", { kind: "maps" }).length, 0, "never mixed with the map pack");
  const org = st.latest("on")[0];
  assert.equal(org.taskId, "T-0", "the scheduled organic check keeps its task id for a screenshot");
  assert.ok(!vault.tables.serpCheck.some((r) => String(r.id).startsWith("finder")), "Finder checks never go in the vault");
  asked.length = 0;
  assert.equal((await sched.run()).finderDue ?? 0, 0, "same day: not due");
  clock += DAY;
  mode = "bad";
  const r2 = await sched.run();
  assert.equal(r2.finderSuspect, 1, "2 of 20: set aside, the good one stays");
  assert.equal(st.latest("on", { kind: "finder" })[0].items.length, 20);
  clock += 61 * 60_000;
  mode = "throw";
  const r3 = await sched.run();
  assert.equal(r3.finderFailed, 1);
  assert.ok(r3.error, "a failing Finder call is reported, not thrown");
  clock += DAY;
  const closed = createRankScheduler({ vault, store: st, spend: { reserve: async () => ({ ok: false, reason: "spend-ceiling" }) }, serp: async () => [], finder: fin, stateFile: path.join(dir, "c.json"), now: () => clock });
  asked.length = 0;
  const r4 = await closed.run({ projectId: "on" });
  assert.equal(asked.length, 0);
  assert.equal(r4.stopped, "spend-ceiling");
  ok("the scheduler: Local Finder checks only where switched on (and Google checks on), through the spend guard first, stored as their own kind, a thin one set aside, a failing call reported, the ceiling stops it");
}

// --- the review's fixes (docs/REVIEW-2026-10-08-ai-volumes-extras.md, #7 #9 #12) ---------------------------------------------------------------
{
  const { finderPositionOf } = await import("../src/lib/market/competitorsView.ts");
  // #7: the shop's own Google listing id first: a listing with no website and another name is still the shop
  const items = [{ type: "finder", rankGroup: 1, title: "Rival", cid: "9" }, { type: "finder", rankGroup: 2, title: "SFSC Detail Studio (new name)", cid: "42" }];
  assert.equal(finderPositionOf(items, "sfsc.example", ["So Fresh Test Detailers"]), null, "by website or name alone it isn't found");
  assert.equal(finderPositionOf(items, "sfsc.example", ["So Fresh Test Detailers"], "42"), 2, "by its cid it is");
  assert.equal(finderPositionOf(items, "", [], "42"), 2, "even with no website at all");
  assert.equal(finderPositionOf(items, "", [], "7"), null);
  assert.equal(finderPositionOf([{ type: "finder", rankGroup: 1, title: "Rival", cid: "9" }, { type: "finder", rankGroup: 3, title: "x", cid: "42" }, { type: "finder", rankGroup: 2, title: "So Fresh Test Detailers", domain: "sfsc.example" }], "sfsc.example", [], "42"), 2, "the best of the cid and the website matches");

  // #9: a Local Services box nobody could read is a placeholder, not "1 competitor runs ads"
  const blank = lsaAdvertisers({ type: "local_services", rank_absolute: 3 });
  assert.deepEqual(blank, [{ type: "local_services", rankGroup: 1, rankAbsolute: 3, placeholder: true }]);
  assert.equal(lsaAdvertisers({ type: "local_services", title: "Local Services" })[0].placeholder, true, "a box with only a heading names nobody: not listed (never one advertiser called by its heading)");
  assert.deepEqual(lsaAdvertisers({ type: "local_services", title: "Local Services", items: [] }).map((r) => r.placeholder), [true]);
  assert.equal(lsaAdvertisers({ type: "local_services", domain: "oneshop.example" })[0].placeholder, undefined, "a box that names an advertiser is one");
  assert.equal(lsaAdvertisers({ type: "local_services", items: [{ title: "A" }] })[0].title, "A");
  const f = lsaOf(blank);
  assert.equal(f.shown, true);
  assert.equal(f.competitors, 0, "no competitor is invented");
  assert.deepEqual(f.advertisers, []);
  assert.match(f.text, /advertisers were not listed/);
  const st9 = (await openMarketStore(path.join(dir, "ph.sqlite"))).store;
  st9.addCheck({ id: "ph1", projectId: "p", keyword: "k", locationName: NAPLES, device: "desktop", depth: 10, checkedAt: Date.now(), items: [{ type: "organic", rankGroup: 1, domain: "o.example", url: "https://o.example/" }, ...blank], itemTypes: ["organic", "local_services"] }, "schedule");
  const back = st9.latest("p")[0].items.filter((i) => i.type === "local_services");
  assert.equal(back.length, 1);
  assert.equal(back[0].placeholder, true, "kept as a placeholder through the store");
  assert.equal(lsaOf(st9.latest("p")[0].items, "client.example").competitors, 0);

  // #12: the Local Finder zoom has a 4z minimum (Maps 3z); an errored check isn't re-posted every pass
  let clock = Date.parse("2026-10-08T06:00:00Z");
  const st = (await openMarketStore(path.join(dir, "zm.sqlite"))).store;
  const P = { id: "z", name: "Z Co", client: "https://z.example/", rankSchedule: { cadence: "daily", depth: 20 }, finderSchedule: { on: true }, mapsSchedule: { on: true, zoom: 2 }, homePoint: { lat: 26.14, lng: -81.79, source: "manual", confirmedAt: 1 } };
  const vault = fakeVault({ project: [P], trackedKeyword: [{ id: "z|a", projectId: "z", query: "auto detailing naples", status: "active", location: "Naples, FL", checkFrom: { kind: "home" } }], serpCheck: [] });
  const serp = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: [{ type: "organic", rankGroup: 1, domain: "o.example", url: "https://o.example/" }], itemTypes: ["organic"] }));
  const reqs = { finder: [], maps: [] };
  let mode = "throw";
  const fin = async (items) => (reqs.finder.push(...items), mode === "throw" ? Promise.reject(new Error("task timed out")) : items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: Array.from({ length: 20 }, (_, i) => ({ type: "finder", rankGroup: i + 1, title: `B${i}`, cid: `c${i}` })), itemTypes: ["finder"] })));
  fin.available = () => true;
  const mp = async (items) => (reqs.maps.push(...items), items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: Array.from({ length: 10 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `B${i}`, cid: `c${i}` })), itemTypes: ["maps"] })));
  mp.available = () => true;
  const reserved = [];
  const sched = createRankScheduler({ vault, store: st, spend: { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } }, serp, maps: mp, finder: fin, stateFile: path.join(dir, "zm.json"), now: () => clock });
  await sched.run();
  assert.match(reqs.finder[0].locationCoordinate, /,4z$/, "the Local Finder minimum is 4z");
  assert.match(reqs.maps[0].locationCoordinate, /,3z$/, "Maps' is 3z");
  assert.equal(reqs.finder.length, 1);
  assert.equal(st.latest("z", { kind: "finder" }).length, 0, "no good Finder check yet");
  // the whole call failed: every keyword is written down as an errored check, and is not posted again for a day
  const failedRows = st.failedChecks("z", "finder");
  assert.equal([...failedRows.values()][0].n, 1);
  for (let i = 0; i < 8; i++) {
    clock += 15 * 60_000;
    await sched.run();
  }
  assert.equal(reqs.finder.length, 1, "8 passes in the next 2 hours posted nothing more");
  clock += 24 * 3_600_000;
  await sched.run();
  assert.equal(reqs.finder.length, 2, "a day later: one more try");
  clock += 24 * 3_600_000;
  await sched.run();
  assert.equal(reqs.finder.length, 3);
  clock += 24 * 3_600_000;
  await sched.run();
  assert.equal(reqs.finder.length, 3, "three failures in a row: a week, not a day");
  clock += 7 * 24 * 3_600_000;
  mode = "ok";
  await sched.run();
  assert.equal(reqs.finder.length, 4);
  assert.equal(st.latest("z", { kind: "finder" }).length, 1, "a check that works is stored and clears the failures");
  clock += 24 * 3_600_000;
  await sched.run();
  assert.equal(reqs.finder.length, 5, "and the schedule is back to normal");
  ok("review #7: the shop's cid finds its Local Finder rank; #9: an unreadable Local Services box is a placeholder (no competitor invented); #12: Local Finder zoom 4z minimum, and a failed check waits a day (a week after three) instead of being bought every pass");
}

// --- screenshots ----------------------------------------------------------------------------------------------------------------
{
  assert.equal(shotsCost(1), 0.004);
  assert.equal(shotsCost(6), 0.024);
  assert.deepEqual(normalizeReportShots(undefined), { on: false, max: DEFAULT_MAX_SHOTS }, "OFF until switched on");
  assert.equal(normalizeReportShots({ on: true, max: 99 }).max, 20);
  assert.equal(normalizeReportShots({ on: true, max: 0 }).max, 1);
  assert.deepEqual(monthlyShotsCost({ on: true }, 16), { usd: 0.024, pictures: 6, perPicture: 0.004 });
  assert.deepEqual(monthlyShotsCost({ on: true, max: 10 }, 3), { usd: 0.012, pictures: 3, perPicture: 0.004 }, "never more than the keywords it has");
  const now = Date.parse("2026-10-08T00:00:00Z");
  const good = { taskId: "T", checkedAt: now - DAY };
  assert.equal(cannotShoot(good, now), null);
  assert.match(cannotShoot(null, now), /not in the server's store yet/);
  assert.match(cannotShoot({ ...good, taskId: null }, now), /no DataForSEO task id/);
  assert.match(cannotShoot({ ...good, kind: "maps" }, now), /only a Google results page/);
  assert.match(cannotShoot({ ...good, error: "x" }, now), /failed/);
  assert.match(cannotShoot({ ...good, checkedAt: now - (TASK_KEPT_DAYS + 1) * DAY }, now), /keeps a search for 30 days/);
  const picks = pickForSet([
    { keyword: "b", checkId: "2", checkedAt: 1, worth: 100, hasShot: false },
    { keyword: "a", checkId: "1", checkedAt: 1, worth: 100, hasShot: false },
    { keyword: "z", checkId: "3", checkedAt: 1, worth: 5, tier: "money", hasShot: false },
    { keyword: "c", checkId: "4", checkedAt: 1, worth: 900, hasShot: true },
    { keyword: "d", checkId: "5", checkedAt: 1, worth: 400, hasShot: false },
  ], 3);
  assert.deepEqual(picks.map((p) => p.keyword), ["z", "d", "a"], "money keywords first, then the most valuable, then A to Z; one already photographed is skipped");
  ok("screenshots: $0.004 each, OFF by default, a set of 6 is $0.024 a month, which checks can be photographed, which keywords make the set");

  // the provider
  const calls = [];
  const IMG = "https://img.dataforseo.example/shot.png";
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith("/v3/serp/screenshot")) return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [{ image: IMG }] }] }] });
    if (u === IMG) return new Response(PNG, { headers: { "content-type": "image/png" } });
    return Response.json({ status_code: 40400 }, { status: 404 });
  };
  try {
    // The picture's own host is fetched through safeFetch in production; here through the fake above.
    const got = await serpScreenshot("TASK9", { login: "l", password: "p", fetchImage: (u, i) => globalThis.fetch(u, i) });
    assert.deepEqual(calls[0].body, [{ task_id: "TASK9" }]);
    assert.equal(Buffer.compare(got.bytes, PNG), 0);
    assert.equal(screenshotUrl({ result: [{ items: [{ image: IMG }] }] }), IMG);
    assert.equal(screenshotUrl({ result: [{}] }), null);
    await assert.rejects(serpScreenshot("", { login: "l", password: "p" }), /no DataForSEO task id/);
    globalThis.fetch = async (url) => (String(url).endsWith("/v3/serp/screenshot") ? Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [{ image: "http://evil.example/x.png" }] }] }] }) : Response.json({}, { status: 500 }));
    await assert.rejects(serpScreenshot("T", { login: "l", password: "p" }), /not https/, "a plain-http link the answer names is not followed");
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("the provider asks for a stored SERP's picture by task id, downloads it, and follows only https links");
}

// --- the tracker: on demand, the monthly set -----------------------------------------------------------------------------------
const filesKept = new Map();
const fakeFiles = (configured = true) => ({
  configured,
  reason: configured ? undefined : "not configured (no R2 key)",
  async put(bytes, { name } = {}) {
    if (!configured) throw new Error("not configured");
    const sha256 = (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex");
    filesKept.set(sha256, { size: bytes.length, name });
    return { sha256, size: bytes.length, contentType: "image/png" };
  },
});
{
  let clock = Date.parse("2026-10-08T06:00:00Z");
  const st = (await openMarketStore(path.join(dir, "m3.sqlite"))).store;
  const add = (id, project, keyword, over = {}) => st.addCheck({ id, projectId: project, keyword, locationName: NAPLES, device: "desktop", depth: 10, checkedAt: clock - 3600_000, items: [{ type: "organic", rankGroup: 1, domain: "o.example", url: "https://o.example/" }], itemTypes: ["organic"], taskId: `TASK-${id}`, ...over }, "schedule");
  add("c1", "on", "money keyword");
  add("c2", "on", "other keyword");
  add("c3", "on", "third keyword");
  add("old", "on", "old keyword", { checkedAt: clock - 40 * DAY });
  add("notask", "on", "no task keyword", { taskId: undefined });
  add("c9", "other", "elsewhere");
  const reserved = [];
  let ceiling = false;
  const spend = { async reserve({ dataforseoUsd }) { if (ceiling) return { ok: false, reason: "spend-ceiling" }; reserved.push(dataforseoUsd); return { ok: true }; } };
  const bought = [];
  let fail = false;
  const provider = { available: () => true, async shoot(taskId) { bought.push(taskId); if (fail) throw new Error("DataForSEO says no"); return { bytes: Buffer.concat([PNG, Buffer.from(taskId)]), contentType: "image/png" }; } };
  const tracker = createShotTracker({ store: st, spend, files: fakeFiles(), provider, now: () => clock });

  // refuses BEFORE spending
  for (const [id, why] of [["nope", /not in the server's store/], ["old", /keeps a search for 30 days/], ["notask", /no DataForSEO task id/]]) {
    const r = await tracker.shoot({ client: "on", checkId: id });
    assert.equal(r.ok, false);
    assert.match(r.message, why);
    assert.equal(r.costUsd, 0);
  }
  assert.match((await tracker.shoot({ client: "on", checkId: "c9" })).message, /another client/);
  const noFiles = createShotTracker({ store: st, spend, files: fakeFiles(false), provider, now: () => clock });
  assert.match((await noFiles.shoot({ client: "on", checkId: "c1" })).message, /file storage is not set up/);
  assert.equal(reserved.length, 0);
  assert.equal(bought.length, 0, "nothing was reserved or bought for any of those");

  // one picture
  const one = await tracker.shoot({ client: "on", checkId: "c1" });
  assert.equal(one.ok, true);
  assert.equal(one.costUsd, 0.004);
  assert.deepEqual(reserved, [0.004], "reserved through the spend guard first");
  assert.deepEqual(bought, ["TASK-c1"]);
  assert.equal(one.shot.url, `/api/files/${one.shot.sha256}`);
  assert.ok(filesKept.has(one.shot.sha256), "the picture is in the file store");
  assert.equal(st.shotOf("c1").keyword, "money keyword");
  const again = await tracker.shoot({ client: "on", checkId: "c1" });
  assert.equal(again.deduped, true);
  assert.equal(again.costUsd, 0);
  assert.equal(bought.length, 1, "a check already photographed is never bought twice");

  // the ceiling, and a provider failure
  ceiling = true;
  const stopped = await tracker.shoot({ client: "on", checkId: "c2" });
  assert.equal(stopped.code, "ceiling");
  assert.equal(bought.length, 1);
  ceiling = false;
  fail = true;
  const failed = await tracker.shoot({ client: "on", checkId: "c2" });
  assert.equal(failed.ok, false);
  assert.match(failed.message, /DataForSEO says no/);
  fail = false;
  assert.equal(st.shotOf("c2"), null);

  // the monthly set
  const tables = {
    project: [
      { id: "on", name: "On Co", reportShots: { on: true, max: 2 } },
      { id: "off", name: "Off Co" },
    ],
    trackedKeyword: [
      { id: "k1", projectId: "on", query: "money keyword", status: "active", tier: "money" },
      { id: "k2", projectId: "on", query: "other keyword", status: "active" },
      { id: "k3", projectId: "on", query: "third keyword", status: "active" },
    ],
  };
  bought.length = 0;
  reserved.length = 0;
  const out = { costUsd: 0 };
  await tracker.run({ project: [{ id: "off", name: "Off Co" }], trackedKeyword: [] }, out, {});
  assert.equal(bought.length, 0, "a client whose switch is off is left alone");
  await tracker.run(tables, out, {});
  assert.deepEqual(bought.sort(), ["TASK-c2", "TASK-c3"], "the money keyword already has its picture, so the set takes the next two");
  assert.equal(out.shotsTaken, 2);
  assert.equal(out.shotsCostUsd, 0.008);
  assert.equal(st.lastShotSetAt("on"), clock);
  bought.length = 0;
  clock += 5 * DAY;
  await tracker.run(tables, { costUsd: 0 }, {});
  assert.equal(bought.length, 0, "a set is taken every 28 days");
  ok("screenshots: refused before any spend (no store row, no task id, too old, another client, no file store); one picture reserved first, copied to the file store, never bought twice; the ceiling and a failure stop it; the monthly set takes the next keywords only for clients whose switch is on");

  // final review #5: the picture's worth is the number for the place the keyword is checked in, not the first city's for every city
  {
    const st3 = (await openMarketStore(path.join(dir, "m5.sqlite"))).store;
    st3.addCheck({ id: "w1", projectId: "on", keyword: "auto detailing", locationName: NAPLES, device: "desktop", depth: 10, checkedAt: clock - 3600_000, items: [], itemTypes: [], taskId: "TW" }, "schedule");
    st3.putVolumes("on", [{ keyword: "auto detailing", volume: 100, cpc: 1 }], { locationName: "Naples,Florida,United States", level: "city", at: clock, place: "Naples,Florida,United States" });
    st3.putVolumes("on", [{ keyword: "auto detailing", volume: 900, cpc: 2 }], { locationName: "Estero,Florida,United States", level: "city", at: clock, place: "Estero,Florida,United States" });
    const t3 = createShotTracker({ store: st3, spend: { async reserve() { return { ok: true }; } }, files: fakeFiles(), provider: { available: () => true, async shoot() { throw new Error("not called"); } }, now: () => clock });
    const k = (location) => ({ id: `on|${location}`, projectId: "on", query: "auto detailing", status: "active", location });
    const worths = (loc) => t3.candidates({ id: "on" }, { trackedKeyword: [k(loc)] })[0].worth;
    assert.equal(worths("Naples, FL"), 28, "100 × 28% × $1");
    assert.equal(worths("Estero, FL"), 504, "900 × 28% × $2: the number for Estero");
  }

  // a failing set waits a day
  const st2 = (await openMarketStore(path.join(dir, "m4.sqlite"))).store;
  st2.addCheck({ id: "x1", projectId: "on", keyword: "kw", locationName: NAPLES, device: "desktop", depth: 10, checkedAt: clock - 3600_000, items: [], itemTypes: [], taskId: "TX" }, "schedule");
  const bad = createShotTracker({ store: st2, spend, files: fakeFiles(), provider: { available: () => true, async shoot() { bought.push("x"); throw new Error("down"); } }, now: () => clock });
  const t2 = { project: [{ id: "on", reportShots: { on: true } }], trackedKeyword: [{ id: "k", projectId: "on", query: "kw", status: "active" }] };
  bought.length = 0;
  await bad.run(t2, { costUsd: 0 }, {});
  await bad.run(t2, { costUsd: 0 }, {});
  assert.equal(bought.length, 1, "a set that produced nothing is not tried again for a day");
  clock += DAY + 1000;
  await bad.run(t2, { costUsd: 0 }, {});
  assert.equal(bought.length, 2);
  ok("a set that produced nothing waits a day before it is tried again");

  // the routes
  const replies = [];
  const send = (res, status, body) => (replies.push({ status, body }), true);
  const projects = { on: tables.project[0] };
  const api = createMarketApi({ store: st, scheduler: null, sendJson: send, spend, shots: tracker, readTables: async () => tables, readProject: async (id) => projects[id] ?? null, now: () => clock });
  const call = async (method, p, q = "") => {
    replies.length = 0;
    const handled = await api({ method }, {}, new URL(`http://x${p}?client=on${q}`));
    assert.ok(handled);
    return replies[0];
  };
  let r = await call("GET", "/api/market/shots", "&check=c3");
  assert.equal(r.body.canTake, false, "c3 was photographed by the set above");
  assert.ok(r.body.shot.url);
  add("c4", "on", "fresh keyword");
  r = await call("GET", "/api/market/shots", "&check=c4");
  assert.deepEqual([r.body.canTake, r.body.costUsd], [true, 0.004]);
  bought.length = 0;
  r = await call("POST", "/api/market/shots/take", "&check=c4");
  assert.equal(r.body.dryRun, true, "without confirm only the cost");
  assert.equal(bought.length, 0);
  r = await call("POST", "/api/market/shots/take", "&check=c4&confirm=1");
  assert.equal(r.status, 200);
  assert.equal(bought.length, 1);
  r = await call("GET", "/api/market/shots");
  assert.ok(r.body.shots.length >= 4);
  r = await call("GET", "/api/market/shots/plan");
  assert.equal(r.body.cost.pictures, 2);
  ok("the routes: a check's status and cost, a dry run without confirm, a picture with confirm, the client's pictures, the monthly plan");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("report_extras_check: all passed");
