// The SERP Tracker redesign (docs/PROMPT-SERP-TRACKER-REDESIGN.md): "Every 2 weeks", a cadence of their own for the map pack and the Local
// Finder (and the server's due logic for them), a cadence per keyword on the map grid (old `weekly` lists read as weekly), the monthly
// totals of the Tracking setup tab, and the client's own Google Maps position. Throwaway data only: a fake vault, fake providers, a fake
// spend guard. No paid call is made.
// Run: node test/st_redesign_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CADENCE_LABEL, cadenceDays, followSchedule, isDue, monthlyCost, normalizeSchedule, scheduleText } from "../src/lib/rank/schedule.ts";
import { effectiveMapsSchedule, mapsMonthlyCost, normalizeMapsSchedule } from "../src/lib/rank/mapsSchedule.ts";
import { effectiveFinderSchedule, finderMonthlyCost, normalizeFinderSchedule } from "../src/lib/rank/finderSchedule.ts";
import { gridCadenceOf, gridConfigOut, gridMonthlyCost, gridScanDue, gridSchedule, withGridSchedule } from "../src/lib/grid/schedule.ts";
import { scanCost } from "../src/lib/grid/geometry.ts";
import { mapsIdentity, mapsPositionRead, mapsPositionText } from "../src/lib/rank/mapsPosition.ts";
import { trackingCostChange, trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { mapsCheckCost, serpCheckCost } from "../src/lib/serp/depth.ts";
import { localFinderCost } from "../src/lib/dataforseo/prices.ts";
import { monthlyVolumesCost } from "../src/lib/volumes/volumes.ts";
import { monthlyShotsCost } from "../src/lib/shots/shots.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";
import { createGridScanner, weeklyDue } from "../server/gridScanner.mjs";
import { createShotTracker } from "../server/shots.mjs";
import { NATIONWIDE, locationLabel, toSerpLocation } from "../src/lib/serp/location.ts";
import { checkedFromLabel, resolveCheckPoint } from "../src/lib/serp/point.ts";
import { addressLocation, clientKeywordLocation, keywordScopeOf, resolveKeywordLocation, samePlace, stateOf } from "../src/lib/rank/keywordLocation.ts";
import { firstShootable, needsFirstPicture } from "../src/lib/shots/shots.ts";
import { rosterKey } from "../src/lib/rank/types.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-st-redesign-"));
const KW = (query, extra = {}) => ({ query, status: "active", location: "Naples, FL", ...extra });

// --- "Every 2 weeks" for the Google checks ------------------------------------------------------------------------------------------
{
  assert.equal(cadenceDays({ cadence: "biweekly" }), 14);
  assert.equal(CADENCE_LABEL.biweekly, "Every 2 weeks");
  assert.deepEqual(normalizeSchedule({ cadence: "biweekly" }), { cadence: "biweekly", depth: 20 });
  assert.throws(() => normalizeSchedule({ cadence: "fortnightly" }), /biweekly/);
  assert.equal(scheduleText({ cadence: "biweekly" }), "Every 2 weeks");
  assert.equal(scheduleText({ cadence: "custom", everyDays: 3 }), "Every 3 days");
  assert.equal(scheduleText(null), "Off");
  const c = monthlyCost({ rankSchedule: { cadence: "biweekly", depth: 20 } }, [KW("a"), KW("b"), { query: "c", status: "active" }]);
  assert.equal(c.keywords, 2);
  assert.equal(c.skipped, 1);
  assert.equal(c.usd, +(2 * (30 / 14) * serpCheckCost(20)).toFixed(2));
  ok("Every 2 weeks: 14 days, its label, accepted as typed, and priced like the others");
}

// --- the map pack and the Local Finder: the same as the Google checks, or a cadence of their own -------------------------------------
{
  const daily = { cadence: "daily", depth: 20 };
  const off = { cadence: "off" };
  // No cadence: exactly as before.
  assert.equal(effectiveMapsSchedule({ rankSchedule: daily, mapsSchedule: { on: true } }, KW("a")).everyDays, 1);
  assert.equal(effectiveMapsSchedule({ rankSchedule: { cadence: "weekly" }, mapsSchedule: { on: true } }, KW("a", { schedule: { cadence: "daily" } })).everyDays, 1, "a keyword's own Google cadence still counts");
  assert.equal(effectiveMapsSchedule({ rankSchedule: off, mapsSchedule: { on: true } }, KW("a")), null, "no cadence of its own and the Google checks off: nothing");
  assert.equal(effectiveMapsSchedule({ mapsSchedule: { on: true } }, KW("a")), null);
  // A cadence of its own: whether the Google checks are on or not.
  assert.deepEqual(effectiveMapsSchedule({ rankSchedule: off, mapsSchedule: { on: true, cadence: "weekly" } }, KW("a")), { everyDays: 7, depth: 100, device: "desktop", devices: ["desktop"] });
  assert.equal(effectiveMapsSchedule({ rankSchedule: daily, mapsSchedule: { on: true, cadence: "monthly" } }, KW("a")).everyDays, 30, "its own cadence over the Google one");
  assert.equal(effectiveMapsSchedule({ rankSchedule: daily, mapsSchedule: { on: true, cadence: "biweekly" } }, KW("a", { schedule: { cadence: "daily" } })).everyDays, 14, "and over the keyword's own Google cadence");
  assert.equal(effectiveMapsSchedule({ rankSchedule: daily, mapsSchedule: { on: true, cadence: "weekly" } }, KW("a", { schedule: { cadence: "off" } })), null, "a keyword switched off stays off");
  assert.equal(effectiveMapsSchedule({ rankSchedule: daily, mapsSchedule: { on: true, cadence: "weekly" } }, KW("a", { status: "retired" })), null);
  assert.equal(effectiveMapsSchedule({ rankSchedule: daily, mapsSchedule: { on: false, cadence: "weekly" } }, KW("a")), null, "the switch off: nothing");
  assert.equal(effectiveMapsSchedule({ rankSchedule: { ...daily, device: "mobile" }, mapsSchedule: { on: true, cadence: "weekly" } }, KW("a")).device, "mobile", "the client's device when the keyword has none");
  assert.equal(followSchedule({ rankSchedule: off }, KW("a", { device: "mobile" }), "daily").device, "mobile");
  // Made safe as typed.
  assert.deepEqual(normalizeMapsSchedule({ on: true, cadence: "biweekly" }), { on: true, depth: 100, cadence: "biweekly" });
  assert.deepEqual(normalizeMapsSchedule({ on: true, cadence: "hourly" }), { on: true, depth: 100 }, "an unknown cadence is dropped: the same as the Google checks");
  assert.deepEqual(normalizeMapsSchedule({ on: true }), { on: true, depth: 100 }, "no cadence: the old shape, unchanged");
  assert.deepEqual(normalizeFinderSchedule({ on: true, cadence: "weekly" }), { on: true, depth: 20, cadence: "weekly" });
  assert.deepEqual(normalizeFinderSchedule({ on: true, depth: 20 }), { on: true, depth: 20 });
  // The Local Finder the same way.
  assert.equal(effectiveFinderSchedule({ rankSchedule: daily, finderSchedule: { on: true } }, KW("a")).everyDays, 1);
  assert.equal(effectiveFinderSchedule({ rankSchedule: off, finderSchedule: { on: true } }, KW("a")), null);
  assert.deepEqual(effectiveFinderSchedule({ rankSchedule: off, finderSchedule: { on: true, cadence: "biweekly" } }, KW("a")), { everyDays: 14, depth: 20, device: "desktop", devices: ["desktop"] });
  // The costs follow the cadence; a keyword without a location is counted apart, never priced.
  const kws = [KW("a"), KW("b"), { query: "c", status: "active" }];
  const m = mapsMonthlyCost({ rankSchedule: off, mapsSchedule: { on: true, cadence: "weekly" } }, kws);
  assert.equal(m.keywords, 2);
  assert.equal(m.skipped, 1, "an own cadence still needs a location");
  assert.equal(m.usd, +(2 * (30 / 7) * mapsCheckCost(100)).toFixed(2));
  assert.equal(mapsMonthlyCost({ rankSchedule: off, mapsSchedule: { on: true } }, kws).usd, 0, "following Google checks that are off: $0");
  const f = finderMonthlyCost({ rankSchedule: daily, finderSchedule: { on: true, cadence: "monthly" } }, kws);
  assert.equal(f.usd, +(2 * 1 * localFinderCost(20)).toFixed(2), "monthly: one check a keyword over 30 days");
  // Due: 14 days less the two hours of slack.
  const t = Date.parse("2026-10-01T06:00:00Z");
  assert.equal(isDue(t, 14, t + 13 * DAY), false);
  assert.equal(isDue(t, 14, t + 14 * DAY - 2 * 3_600_000), true);
  ok("map pack and Local Finder: no cadence follows the Google checks as before; a cadence of their own runs on its own, Google on or off; a keyword switched off or without a location is never checked or priced");
}

// --- the server's due logic for them (what "Check now" and the timer ask) -----------------------------------------------------------
{
  let clock = Date.parse("2026-10-14T06:00:00Z");
  const store = (await openMarketStore(path.join(dir, "due.sqlite"))).store;
  const tables = {
    project: [
      { id: "own", name: "Own cadence, Google off", client: "https://own.example/", rankSchedule: { cadence: "off" }, mapsSchedule: { on: true, cadence: "weekly" } },
      { id: "fin", name: "Finder every 2 weeks", client: "https://fin.example/", rankSchedule: { cadence: "daily", depth: 20 }, finderSchedule: { on: true, cadence: "biweekly" } },
      { id: "old", name: "Maps following Google, Google off", client: "https://old.example/", mapsSchedule: { on: true } },
    ],
    trackedKeyword: [
      { id: "own|a", projectId: "own", query: "auto detailing naples", status: "active", location: "Naples, FL" },
      { id: "own|b", projectId: "own", query: "ppf naples", status: "active", location: "Naples, FL" },
      { id: "own|c", projectId: "own", query: "no place", status: "active" },
      { id: "fin|a", projectId: "fin", query: "tint naples", status: "active", location: "Naples, FL" },
      { id: "old|a", projectId: "old", query: "old keyword", status: "active", location: "Naples, FL" },
    ],
    serpCheck: [],
  };
  const vault = { async read(names) { return { mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) }; }, async patch() { return { ok: true, status: 200, body: { ok: true, mtimeMs: 2 } }; } };
  const never = async () => {
    throw new Error("no paid call in this test");
  };
  const sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: false, reason: "test" }; } }, serp: never, maps: never, finder: never, stateFile: path.join(dir, "due.json"), now: () => clock });
  const p0 = await sched.preview({ projectId: "own" });
  assert.equal(p0.due, 0, "Google checks off: no organic check");
  assert.equal(p0.mapsDue, 2, "a weekly map check of its own: due for the two keywords with a place");
  assert.equal((await sched.preview({ projectId: "old" })).mapsDue, 0, "no cadence of its own and the Google checks off: never due (as before)");
  assert.equal((await sched.preview({ projectId: "fin" })).finderDue, 1);
  // Checked 3 days ago: the weekly one waits; 8 days: due again.
  const add = (id, project, keyword, kind, at) => store.addCheck({ id, projectId: project, keyword, locationName: NAPLES, device: "desktop", checkedAt: at, items: [{ type: kind, rankGroup: 1, title: "Biz", cid: "1" }], itemTypes: [kind], depth: kind === "maps" ? 100 : 20, kind }, "schedule");
  add("m1", "own", "auto detailing naples", "maps", clock - 3 * DAY);
  add("m2", "own", "ppf naples", "maps", clock - 3 * DAY);
  add("f1", "fin", "tint naples", "finder", clock - 7 * DAY);
  assert.equal((await sched.preview({ projectId: "own" })).mapsDue, 0, "weekly: not within the week");
  assert.equal((await sched.preview({ projectId: "fin" })).finderDue ?? 0, 0, "every 2 weeks: not after 7 days, though the Google checks are daily");
  clock += 5 * DAY;
  assert.equal((await sched.preview({ projectId: "own" })).mapsDue, 2, "8 days later: due");
  assert.equal((await sched.preview({ projectId: "fin" })).finderDue ?? 0, 0, "12 days: still not");
  clock += 2 * DAY;
  assert.equal((await sched.preview({ projectId: "fin" })).finderDue, 1, "14 days: due");
  ok("the server's due logic: a map check of its own runs with the Google checks off, an every-2-weeks Local Finder waits 14 days on a daily client, and one without a cadence still follows Google");
}

// --- the map grid: a cadence per keyword, old weekly lists read as weekly ----------------------------------------------------------------
{
  // Reading.
  assert.deepEqual(gridSchedule({ weekly: ["Auto Detailing", "ppf naples"] }), [{ keyword: "Auto Detailing", cadence: "weekly" }, { keyword: "ppf naples", cadence: "weekly" }], "an old weekly list is weekly");
  assert.deepEqual(gridSchedule({ weekly: ["auto detailing"], scheduled: [{ keyword: "Auto Detailing", cadence: "monthly" }] }), [{ keyword: "Auto Detailing", cadence: "monthly" }], "the keyword's own cadence wins over the old list");
  assert.deepEqual(gridSchedule({ scheduled: [{ keyword: "a", cadence: "daily" }, { keyword: " ", cadence: "weekly" }, { keyword: "b", cadence: "biweekly" }] }), [{ keyword: "b", cadence: "biweekly" }], "an unknown cadence or an empty keyword is dropped");
  assert.deepEqual(gridSchedule(null), []);
  assert.equal(gridCadenceOf({ weekly: ["x"] }, "X"), "weekly");
  assert.equal(gridCadenceOf({ weekly: ["x"] }, "y"), null);
  // Writing: every keyword in `scheduled`, the weekly ones also in `weekly` (an older server scans those weekly and nothing more often).
  const w = withGridSchedule({ size: 5, weekly: ["old"] }, [{ keyword: "a", cadence: "weekly" }, { keyword: "b", cadence: "biweekly" }, { keyword: "c", cadence: "monthly" }]);
  assert.deepEqual(w, { size: 5, weekly: ["a"], scheduled: [{ keyword: "a", cadence: "weekly" }, { keyword: "b", cadence: "biweekly" }, { keyword: "c", cadence: "monthly" }] });
  assert.deepEqual(withGridSchedule({ weekly: ["old"] }, []), { weekly: [], scheduled: [] }, "an empty schedule clears the old list too");
  assert.deepEqual(gridConfigOut({ weekly: ["a"] }), { size: 7, spacingMiles: 1, zoom: 12, weekly: ["a"], scheduled: [{ keyword: "a", cadence: "weekly" }] });
  // Due.
  const now = Date.parse("2026-10-14T12:00:00Z");
  const S = (status, daysAgo) => ({ status, startedAt: now - daysAgo * DAY });
  assert.equal(gridScanDue([S("done", 8)], now, 7).due, true);
  assert.equal(gridScanDue([S("done", 8)], now, 14).due, false, "every 2 weeks: not after 8 days");
  assert.equal(gridScanDue([S("done", 14)], now, 14).due, true);
  assert.equal(gridScanDue([S("done", 29)], now, 30).why, "fresh", "monthly: not after 29 days");
  assert.equal(gridScanDue([S("done", 30)], now, 30).due, true);
  assert.equal(gridScanDue([S("running", 0), S("done", 40)], now, 30).why, "running");
  assert.equal(gridScanDue([S("failed", 2), S("failed", 3)], now, 30).stopped, true, "two failures in a row stop it, whatever the cadence");
  assert.deepEqual(weeklyDue([S("done", 8)], now), gridScanDue([S("done", 8)], now, 7), "the old weeklyDue is the 7-day rule");
  // Cost: one scan per keyword every 7, 14 or 30 days.
  const per = scanCost({ size: 7 }, 1).perKeywordUsd;
  const gc = gridMonthlyCost({ size: 7 }, [{ keyword: "a", cadence: "weekly" }, { keyword: "b", cadence: "biweekly" }, { keyword: "c", cadence: "monthly" }]);
  assert.equal(gc.usd, +((30 / 7 + 30 / 14 + 1) * per).toFixed(4));
  assert.equal(gc.perScanUsd, per);
  assert.equal(gridMonthlyCost({ size: 9 }, [{ keyword: "a", cadence: "monthly" }]).usd, +scanCost({ size: 9 }, 1).perKeywordUsd.toFixed(4), "monthly: one scan over 30 days");
  assert.ok(gridMonthlyCost({ size: 9 }, [{ keyword: "a", cadence: "monthly" }]).usd > gridMonthlyCost({ size: 7 }, [{ keyword: "a", cadence: "monthly" }]).usd, "a bigger grid costs more a scan");
  ok("map grid: old weekly lists read as weekly, a keyword's own cadence wins, `weekly` keeps only the weekly ones on a write; due after 7, 14 or 30 days; priced per scan");
}
{
  // Through the scanner: the monthly keyword once a month, the old weekly list weekly.
  const store = (await openMarketStore(path.join(dir, "grid.sqlite"))).store;
  let clock = Date.parse("2026-10-07T12:00:00Z");
  const calls = [];
  const maps = async (items) => {
    calls.push(items);
    return items.map((it) => ({ id: it.id, items: [{ type: "maps", rankGroup: 1, title: "Shop", domain: "shop.invalid", cid: "42" }, ...[2, 3, 4, 5].map((n) => ({ type: "maps", rankGroup: n, title: `Rival ${n}`, domain: `r${n}.invalid`, cid: String(100 + n) }))], itemTypes: ["maps"], proof: {} })); // five businesses: fewer is a thin answer
  };
  const scanner = createGridScanner({ store, spend: { async reserve() { return { ok: true }; } }, maps, now: () => clock });
  const project = { id: "p", name: "Shop", client: "https://shop.invalid/", homePoint: { lat: 26.1421, lng: -81.7948, source: "gbp", confirmedAt: 1, cid: "42" }, mapGrid: { size: 5, weekly: ["weekly one"], scheduled: [{ keyword: "monthly one", cadence: "monthly" }] } };
  const run = async () => {
    const r = {};
    await scanner.run({ project: [project], trackedKeyword: [] }, r, {});
    await scanner.idle();
    return r.grid?.scans ?? 0;
  };
  assert.equal(await run(), 2, "both scanned the first time");
  clock += 8 * DAY;
  assert.equal(await run(), 1, "8 days later: only the weekly one");
  assert.equal(calls.at(-1)[0].keyword, "weekly one");
  clock += 23 * DAY;
  assert.equal(await run(), 2, "31 days after the first: the monthly one again, and the weekly one");
  ok("the scanner: an old weekly list still scans weekly, a monthly keyword once a month");
}

// --- the monthly totals of the Tracking setup tab -----------------------------------------------------------------------------------
{
  const kws = [KW("a", { tier: "money" }), KW("b"), { query: "c", status: "active" }, KW("gone", { status: "retired" })];
  const active = kws.filter((k) => k.status === "active");
  const setup = {
    rankSchedule: { cadence: "daily", depth: 20 },
    mapsSchedule: { on: true, cadence: "weekly" },
    finderSchedule: { on: true },
    mapGrid: { size: 7, scheduled: [{ keyword: "a", cadence: "biweekly" }] },
    keywordVolumes: { on: true },
    reportShots: { on: true, max: 2 },
  };
  const t = trackingMonthlyCost(setup, kws);
  assert.equal(t.lines.google, monthlyCost(setup, active).usd, "every line comes from its own switch's cost function");
  assert.equal(t.lines.maps, mapsMonthlyCost(setup, active).usd);
  assert.equal(t.lines.finder, finderMonthlyCost(setup, active).usd);
  assert.equal(t.lines.grid, gridMonthlyCost(setup.mapGrid, gridSchedule(setup.mapGrid)).usd);
  assert.equal(t.lines.volumes, monthlyVolumesCost(active).usd);
  assert.equal(t.lines.shots, monthlyShotsCost(setup.reportShots, active.length).usd);
  assert.equal(t.usd, +Object.values(t.lines).reduce((n, x) => n + x, 0).toFixed(4));
  assert.equal(trackingMonthlyCost({}, kws).usd, 0, "nothing switched on: $0");
  assert.equal(trackingMonthlyCost({ ...setup, keywordVolumes: { on: false }, reportShots: { on: false, max: 2 } }, kws).lines.volumes, 0, "a switch that is off costs nothing");
  // Before → after.
  const up = trackingCostChange({ rankSchedule: { cadence: "weekly", depth: 20 } }, { rankSchedule: { cadence: "daily", depth: 20 } }, kws);
  assert.ok(up.delta > 0);
  assert.deepEqual(up.raised.map((r) => r.line), ["google"], "checking more often raises the Google line: a second click");
  const down = trackingCostChange(setup, { ...setup, rankSchedule: { cadence: "off" } }, kws);
  assert.ok(down.delta < 0);
  assert.equal(down.raised.length, 0, "switching off raises nothing: saves at once");
  const swap = trackingCostChange({ rankSchedule: { cadence: "daily", depth: 100 } }, { rankSchedule: { cadence: "weekly", depth: 20 }, reportShots: { on: true, max: 1 } }, kws);
  assert.ok(swap.delta < 0, "the total falls…");
  assert.deepEqual(swap.raised.map((r) => r.line), ["shots"], "…but a paid thing switched on still asks the second click");
  ok("the Tracking setup totals: each line from its own cost function, retired keywords never counted; any raised line asks first, lowering or off saves at once");
}

// --- the client's own Google Maps position --------------------------------------------------------------------------------------------
{
  const project = { name: "So Fresh Detailers", business: { gmbName: "So Fresh So Clean Detailers" }, homePoint: { cid: "42", confirmedAt: 1 } };
  const id = mapsIdentity(project, "sofresh.example");
  assert.deepEqual(id, { domain: "sofresh.example", names: ["So Fresh So Clean Detailers", "So Fresh Detailers"], cid: "42" });
  assert.equal(mapsIdentity({ name: "X", homePoint: { cid: "42" } }, null).cid, null, "an unconfirmed pin's cid is not used");
  const maps = (list) => list.map(([pos, extra]) => ({ type: "maps", rankGroup: pos, title: `Biz ${pos}`, cid: `c${pos}`, ...extra }));
  // By its own listing id, with no website on the listing.
  const byCid = { items: maps([[1], [2], [14, { cid: "42", title: "Some Other Name" }]]), depth: 100, checkedAt: 5, previous: { items: maps([[1], [17, { cid: "42" }]]) } };
  const r = mapsPositionRead(byCid, id);
  assert.deepEqual(r, { position: 14, previous: 17, moved: 3, depth: 100, checkedAt: 5 });
  assert.equal(mapsPositionText(r), "#14");
  // By its website.
  assert.equal(mapsPositionRead({ items: maps([[1], [3, { domain: "www.sofresh.example" }]]), depth: 100, checkedAt: 1 }, { ...id, cid: null }).position, 3);
  // By its business name, with no website and no pin.
  assert.equal(mapsPositionRead({ items: maps([[1], [6, { title: "So Fresh So Clean Detailers" }]]), depth: 100, checkedAt: 1 }, { ...id, cid: null }).position, 6);
  // Not in the 100 read.
  const none = mapsPositionRead({ items: maps([[1], [2]]), depth: 100, checkedAt: 1, previous: { items: maps([[9, { cid: "42" }]]) } }, id);
  assert.deepEqual([none.position, none.previous, none.moved], [null, 9, null]);
  assert.equal(mapsPositionText(none), "not in the top 100");
  assert.equal(mapsPositionRead({ items: maps([[1]]), depth: 100, checkedAt: 1 }, id).previous, undefined, "no map check before: no move");
  assert.equal(mapsPositionRead(null, id), null, "no map check: nothing (the column shows the 3-pack instead)");
  assert.equal(mapsPositionRead({ items: maps([[2, { cid: "42" }]]), depth: 100, checkedAt: 1 }, { domain: "", names: [], cid: null }).position, null, "nothing to match on: not found, never a guess");
  // A 3-pack item in the same list is not the Maps position.
  assert.equal(mapsPositionRead({ items: [{ type: "local_pack", rankGroup: 1, cid: "42" }, ...maps([[20, { cid: "42" }]])], depth: 100, checkedAt: 1 }, id).position, 20);
  ok("Maps position: matched by the confirmed listing id, the website or the business name; #1–100 with its move, or not in the top 100");
}

// --- where keywords are checked: local by default, the state or the whole country when chosen ------------------------------------------
{
  // Nationwide is readable, and only when asked for.
  for (const t of ["United States", "USA", "US", "nationwide", "The whole country"]) assert.deepEqual(toSerpLocation(t), NATIONWIDE, t);
  assert.equal(toSerpLocation("Wilmington, NC").scope, "local", "a city is still a city");
  assert.equal(toSerpLocation("Wilmington,North Carolina,United States").locationName, "Wilmington,North Carolina,United States");
  assert.equal(locationLabel("Wilmington, North Carolina"), "Wilmington, NC");
  assert.equal(locationLabel("North Carolina"), "NC statewide");
  assert.equal(locationLabel("United States"), "Nationwide");
  assert.equal(locationLabel("Nowhere at all"), null);
  // The client's default: the business address's city until one is saved.
  const business = { addressLocality: "Wilmington", addressRegion: "NC" };
  assert.equal(addressLocation(business), "Wilmington, NC");
  assert.equal(addressLocation({ addressLocality: "Wilmington", addressRegion: "North Carolina" }), "Wilmington, NC");
  assert.equal(addressLocation({ addressRegion: "NC" }), null, "no city: nothing");
  assert.deepEqual(clientKeywordLocation({ business }), { location: "Wilmington, NC", scope: "local", serp: toSerpLocation("Wilmington, NC"), fromAddress: true });
  assert.equal(clientKeywordLocation({ business, keywordLocation: { scope: "local", place: "Leland, NC" } }).location, "Leland, NC");
  assert.equal(clientKeywordLocation({ business, keywordLocation: { scope: "state" } }).location, "North Carolina", "the state: the address's state when none is typed");
  assert.equal(clientKeywordLocation({ business, keywordLocation: { scope: "nationwide" } }).location, "United States");
  assert.equal(clientKeywordLocation({}), null);
  assert.equal(resolveKeywordLocation({ scope: "local", place: "North Carolina" }).ok, false, "a state is not a city");
  assert.match(resolveKeywordLocation({ scope: "local", place: "Atlantis" }).error, /can't be read/);
  assert.equal(stateOf("Wilmington, NC"), "North Carolina");
  assert.equal(stateOf("United States"), null);
  assert.equal(samePlace("Wilmington, NC", "Wilmington,North Carolina,United States"), true);
  assert.equal(samePlace("Wilmington, NC", "Leland, NC"), false);
  assert.deepEqual(["Wilmington, NC", "NC", "USA", ""].map(keywordScopeOf), ["local", "state", "nationwide", null]);
  // A state or nationwide keyword is never moved to the shop's pin, even "near me".
  const pinned = { homePoint: { lat: 34.2, lng: -77.9, confirmedAt: 1 }, checkLocation: { mode: "pin" }, business: { addressLocality: "Wilmington" } };
  assert.equal(resolveCheckPoint(pinned, { query: "tint near me", location: "Wilmington, NC" })?.kind, "home");
  assert.equal(resolveCheckPoint(pinned, { query: "tint near me", location: "North Carolina" }), null);
  assert.equal(resolveCheckPoint(pinned, { query: "ppf wilmington", location: "United States" }), null);
  assert.equal(checkedFromLabel(null, "United States"), "The whole country");
  assert.equal(checkedFromLabel(null, "North Carolina"), "North Carolina (the whole state)");
  // A nationwide keyword can be scheduled and is priced like any other check.
  assert.equal(monthlyCost({ rankSchedule: { cadence: "daily", depth: 20 } }, [{ query: "a", status: "active", location: "United States" }]).keywords, 1);
  ok("keyword location: the business address's city by default, the state or the whole country when chosen; labels for the rows; never the shop's pin for a wider search");
}

// --- the first picture of each new keyword ------------------------------------------------------------------------------------------
{
  const T0 = Date.parse("2026-10-10T06:00:00Z");
  // The rule.
  const kws = [
    { query: "before the switch", status: "active", addedAt: T0 - DAY },
    { query: "New One", status: "active", addedAt: T0 + 3_600_000 },
    { query: "already pictured", status: "active", addedAt: T0 + 3_600_000 },
    { query: "retired", status: "retired", addedAt: T0 + 3_600_000 },
    { query: "given up", status: "active", addedAt: T0 + 3_600_000 },
  ];
  const need = needsFirstPicture(kws, { since: T0, pictured: new Set(["already pictured"]), gaveUp: new Set(["given up"]), keyOf: rosterKey });
  assert.deepEqual(need.map((k) => k.query), ["New One"], "only a keyword added while the switch was on, not pictured, not given up");
  assert.deepEqual(needsFirstPicture(kws, { since: null, pictured: new Set(), keyOf: rosterKey }), [], "no 'since': none (never a burst on old data)");
  const now = T0 + 2 * DAY;
  const checks = [
    { id: "late", checkedAt: T0 + DAY, taskId: "B" },
    { id: "early", checkedAt: T0 + 2 * 3_600_000, taskId: "A" },
    { id: "before", checkedAt: T0 - DAY, taskId: "Z" },
    { id: "notask", checkedAt: T0 + 3 * 3_600_000 },
  ];
  assert.equal(firstShootable(checks, T0 + 3_600_000, now).id, "early", "the earliest check since it was added that can be photographed");
  assert.equal(firstShootable([{ id: "x", checkedAt: T0 + 2 * 3_600_000, taskId: "A", suspect: "looked wrong" }], T0, now), null, "never a check set aside");

  // Through the tracker: one picture of the new keyword, through the spend guard; none again; a bought failure is not bought twice.
  let clock = now;
  const st = (await openMarketStore(path.join(dir, "first.sqlite"))).store;
  const add = (id, keyword, at, taskId) => st.addCheck({ id, projectId: "fp", keyword, locationName: NAPLES, device: "desktop", depth: 20, checkedAt: at, items: [{ type: "organic", rankGroup: 1, domain: "o.example", url: "https://o.example/" }], itemTypes: ["organic"], taskId }, "schedule");
  add("o-old", "before the switch", T0 + 3_600_000, "T-old");
  add("o-new", "new one", T0 + 2 * 3_600_000, "T-new");
  add("o-bad", "broken one", T0 + 2 * 3_600_000, "T-bad");
  st.markGbpRun("fp", "-", "shots", true, clock); // the monthly set was just taken: this test is about first pictures only
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const bought = [];
  const provider = { available: () => true, async shoot(taskId) { bought.push(taskId); if (taskId === "T-bad") throw new Error("no picture"); return { bytes: Buffer.from(`png-${taskId}`), contentType: "image/png" }; } };
  const files = { configured: true, async put(bytes) { return { sha256: (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex"), size: bytes.length, contentType: "image/png" }; } };
  const tracker = createShotTracker({ store: st, spend, files, provider, now: () => clock });
  const tables = {
    project: [{ id: "fp", name: "First Pictures", reportShots: { on: true, max: 6, since: T0 } }],
    trackedKeyword: [
      { id: "fp|a", projectId: "fp", query: "before the switch", status: "active", addedAt: T0 - DAY },
      { id: "fp|b", projectId: "fp", query: "new one", status: "active", addedAt: T0 + 3_600_000 },
      { id: "fp|c", projectId: "fp", query: "broken one", status: "active", addedAt: T0 + 3_600_000 },
      { id: "fp|d", projectId: "fp", query: "no check yet", status: "active", addedAt: T0 + 3_600_000 },
    ],
  };
  const out1 = {};
  await tracker.run(tables, out1);
  assert.deepEqual(bought.sort(), ["T-bad", "T-new"], "the two new keywords with a check; not the one added before the switch, not the one with no check yet");
  assert.equal(out1.shotsFirst, 1);
  assert.deepEqual(reserved, [0.004, 0.004], "each through the spend guard first");
  assert.equal(st.shotOf("o-new").source, "first");
  bought.length = 0;
  clock += DAY;
  await tracker.run(tables, {});
  assert.deepEqual(bought, [], "pictured: never again; bought and failed: given up, left for a person");
  // Its first check lands later: the next pass takes it.
  add("o-later", "no check yet", clock - 3_600_000, "T-later");
  await tracker.run(tables, {});
  assert.deepEqual(bought, ["T-later"]);
  ok("first pictures: one for each keyword added while the switch is on, after its first check, through the spend guard; never twice; a failure bought once is not retried");
}

console.log("st_redesign_check: all passed");
