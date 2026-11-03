// Computer AND phone rankings (docs/PROMPT-DEVICE-TRACKING.md): the device choice (desktop / mobile / both) on a client and a keyword, its
// cost (both = twice), the scheduler (a keyword on both is due once PER device, Maps and Local Finder follow), and which stored check
// answers on which device. Throwaway data only: a fake vault, a fake DataForSEO, a fake spend ceiling: nothing is ever bought.
// Run: node test/device_tracking_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEVICE_CHOICES, DEVICE_LABEL, devicesOf, deviceChoiceOf, effectiveSchedule, followSchedule, keywordDevices, monthlyCost, normalizeSchedule } from "../src/lib/rank/schedule.ts";
import { effectiveMapsSchedule, mapsMonthlyCost } from "../src/lib/rank/mapsSchedule.ts";
import { effectiveFinderSchedule, finderMonthlyCost } from "../src/lib/rank/finderSchedule.ts";
import { trackingCostChange, trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { checkFor, checkOnDevice } from "../src/lib/rank/deviceCheck.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler, scheduledRowId } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-device-"));

// --- the rules --------------------------------------------------------------------------
{
  assert.deepEqual(DEVICE_CHOICES, ["desktop", "mobile", "both"]);
  assert.deepEqual(devicesOf("both"), ["desktop", "mobile"], "computer first");
  assert.deepEqual(devicesOf("mobile"), ["mobile"]);
  assert.deepEqual(devicesOf("desktop"), ["desktop"]);
  assert.deepEqual(devicesOf(undefined), ["desktop"], "nothing chosen: a computer");
  assert.deepEqual(devicesOf("tablet"), ["desktop"], "an unknown value is a computer");
  assert.equal(DEVICE_LABEL.both, "Computer and phone");

  const daily = { rankSchedule: { cadence: "daily", depth: 20 } };
  assert.equal(deviceChoiceOf(daily, {}), "desktop");
  assert.equal(deviceChoiceOf({ rankSchedule: { ...daily.rankSchedule, device: "mobile" } }, {}), "mobile", "the client's device when the keyword has none");
  assert.equal(deviceChoiceOf({ rankSchedule: { ...daily.rankSchedule, device: "mobile" } }, { device: "desktop" }), "desktop", "the keyword's own over the client's");
  assert.deepEqual(keywordDevices({ rankSchedule: { ...daily.rankSchedule, device: "both" } }, {}), ["desktop", "mobile"], "a client on both: every keyword with none of its own");
  assert.deepEqual(keywordDevices({ rankSchedule: { ...daily.rankSchedule, device: "both" } }, { device: "mobile" }), ["mobile"], "a keyword can still pick one");

  assert.deepEqual(effectiveSchedule(daily, { device: "both" }), { everyDays: 1, depth: 20, device: "desktop", devices: ["desktop", "mobile"] }, "the list of devices; `device` is the first");
  assert.equal(effectiveSchedule(daily, {}).devices.length, 1, "one device as ever");
  assert.equal(effectiveSchedule(daily, { status: "retired", device: "both" }), null);

  assert.equal(normalizeSchedule({ cadence: "daily", device: "both" }).device, "both", "both is saved on the client's schedule");
  assert.equal(normalizeSchedule({ cadence: "daily", device: "tablet" }).device, undefined, "anything else is dropped");
  assert.equal(followSchedule(daily, { device: "both" }, "weekly").devices.length, 2);
  assert.deepEqual(followSchedule({}, { device: "both" }, "weekly").devices, ["desktop", "mobile"], "an own cadence follows the keyword's devices too");

  // The cost: both is twice, per keyword.
  const kws = [{ location: "Naples, FL" }, { location: "Naples, FL" }];
  const one = monthlyCost(daily, kws);
  const both = monthlyCost(daily, [{ location: "Naples, FL", device: "both" }, { location: "Naples, FL" }]);
  assert.equal(one.usd, +(2 * 30 * 0.0012).toFixed(2));
  assert.equal(both.usd, +(3 * 30 * 0.0012).toFixed(2), "one keyword on both: three checks a day, not two");
  assert.equal(both.checks, 90);
  assert.equal(both.keywords, 2, "still two keywords");
  assert.equal(monthlyCost({ rankSchedule: { ...daily.rankSchedule, device: "both" } }, kws).usd, +(4 * 30 * 0.0012).toFixed(2), "a client on both: every keyword twice");
  assert.equal(monthlyCost(daily, [{ device: "both" }]).skipped, 1, "no location: skipped, device or not");

  // Maps and Local Finder follow the same device list.
  const withMaps = { ...daily, mapsSchedule: { on: true }, finderSchedule: { on: true } };
  assert.deepEqual(effectiveMapsSchedule(withMaps, { device: "both" }).devices, ["desktop", "mobile"]);
  assert.deepEqual(effectiveFinderSchedule(withMaps, { device: "both" }).devices, ["desktop", "mobile"]);
  assert.deepEqual(effectiveMapsSchedule({ ...withMaps, mapsSchedule: { on: true, cadence: "weekly" } }, { device: "both" }).devices, ["desktop", "mobile"], "also on a cadence of its own");
  const m1 = mapsMonthlyCost(withMaps, [{ location: "Naples, FL" }]);
  const m2 = mapsMonthlyCost(withMaps, [{ location: "Naples, FL", device: "both" }]);
  assert.equal(m2.usd, +(m1.checks * 2 * m1.perCheck).toFixed(2), "Maps: twice");
  assert.equal(m2.checks, m1.checks * 2);
  const f1 = finderMonthlyCost(withMaps, [{ location: "Naples, FL" }]);
  const f2 = finderMonthlyCost(withMaps, [{ location: "Naples, FL", device: "both" }]);
  assert.equal(f2.checks, f1.checks * 2, "Local Finder: twice the checks");
  assert.equal(f2.usd, +(f2.checks * f2.perCheck).toFixed(2), "and twice the price");

  // Tracking setup's total, before → after: switching the client to both raises Google, Maps and Local Finder, and asks first.
  const roster = [{ query: "a", location: "Naples, FL", status: "active" }, { query: "b", location: "Naples, FL", status: "active" }];
  const setup = { ...withMaps };
  const after = { ...setup, rankSchedule: { ...setup.rankSchedule, device: "both" } };
  const change = trackingCostChange(setup, after, roster);
  assert.ok(change.after > change.before && Math.abs(change.after - change.before * 2) < 0.02, `both doubles the three lines: ${change.before} → ${change.after}`);
  assert.deepEqual(change.raised.map((r) => r.line).sort(), ["finder", "google", "maps"], "the lines that cost more: the save asks a second click");
  assert.equal(trackingMonthlyCost(after, roster).lines.google, +(2 * monthlyCost(setup, roster).usd).toFixed(2));
  assert.ok(trackingCostChange(after, setup, roster).raised.length === 0, "back to one device: lower, saves at once");
  ok("the device choice (own over the client's, both = two devices), the cost counts each device for Google, Maps and Local Finder, the setup total before → after");
}

// --- which check answers, on which device -------------------------------------------------------
{
  const c = (id, keyword, device, checkedAt, location = "Naples,Florida,United States") => ({ id, keyword, location, device, checkedAt });
  const checks = [c("d1", "ceramic coating", "desktop", 100), c("m1", "ceramic coating", "mobile", 200), c("o", "other", "mobile", 50), c("m2", "ceramic coating", "mobile", 150, "Fort Myers,Florida,United States")];
  const k = { query: "Ceramic  Coating", location: "Naples, FL" };
  assert.equal(checkFor(checks, { ...k, device: "mobile" }).id, "m1", "a phone keyword: the phone's check");
  assert.equal(checkFor(checks, { ...k, device: "desktop" }).id, "d1");
  assert.equal(checkFor(checks, { ...k, device: "both" }).id, "d1", "both: the one column reads the computer's");
  assert.equal(checkFor(checks, k, "mobile").id, "m1", "no device of its own: the client's");
  assert.equal(checkFor(checks, { query: "ceramic coating", location: "Tampa, FL" }).id, "m1", "no check at its place: the newest, as ever");
  assert.equal(checkOnDevice(checks, k, "desktop").id, "d1");
  assert.equal(checkOnDevice(checks, k, "mobile").id, "m1", "this place's phone check, not the other place's");
  assert.equal(checkOnDevice(checks.filter((x) => x.device === "desktop"), k, "mobile"), null, "never the other device's check");
  assert.equal(checkOnDevice(checks, { query: "ceramic coating", location: "Tampa, FL" }, "mobile"), null, "a place it was never checked at: none");
  assert.equal(checkOnDevice(checks, { query: "ceramic coating" }, "mobile").id, "m1", "no place: the device's newest");
  ok("checkFor reads the keyword's device (both: the computer), checkOnDevice reads one device and never the other");
}

// --- the scheduler -----------------------------------------------------------------------------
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
const serpItems = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: d }));
const mapItems = (n) => Array.from({ length: n }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `Biz ${i + 1}`, cid: `c${i + 1}`, domain: `biz${i + 1}.example` }));
{
  const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;
  let clock = Date.parse("2026-10-20T06:00:00Z");
  const kw = (projectId, query, extra = {}) => ({ id: `${projectId}|${query}`, projectId, query, status: "active", location: "Naples, FL", ...extra });
  const vault = fakeVault({
    project: [
      { id: "c", name: "Both Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true }, finderSchedule: { on: true } },
      { id: "ph", name: "Phone Co", client: "https://phone.example/", rankSchedule: { cadence: "daily", depth: 20, device: "mobile" } },
      { id: "cb", name: "Client Both Co", client: "https://cb.example/", rankSchedule: { cadence: "daily", depth: 20, device: "both" } },
    ],
    trackedKeyword: [
      kw("c", "both kw", { device: "both" }),
      kw("c", "desktop kw", { device: "desktop" }),
      kw("c", "plain kw"),
      kw("ph", "client phone kw"),
      kw("ph", "own computer kw", { device: "desktop" }),
      kw("cb", "client both kw"),
      kw("cb", "client both but phone kw", { device: "mobile" }),
    ],
    serpCheck: [],
  });
  let spent = 0;
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); spent += dataforseoUsd; return { ok: true }; } };
  const asked = { serp: [], maps: [], finder: [] };
  const answer = (kind, domains) => async (items) => {
    asked[kind].push(...items);
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: kind === "serp" ? serpItems(domains) : mapItems(10), itemTypes: [kind === "serp" ? "organic" : "maps"] }));
  };
  const sched = createRankScheduler({ vault, store, spend, serp: answer("serp", ["rival.example", "client.example"]), maps: answer("maps"), finder: answer("finder"), stateFile: path.join(dir, "schedule.json"), now: () => clock });
  const askedOf = (kind) => asked[kind].map((a) => `${a.keyword}|${a.device}`).sort();

  // What is due, and the price: one check per device, the price counts every one.
  const pre = await sched.preview();
  assert.equal(pre.due, 2 /* both kw */ + 1 + 1 + 1 + 1 + 2 /* client both kw */ + 1, "a keyword on both is due once per device");
  // Each first COMPUTER check (nothing stored yet) also asks for the Google AI Overview, +$0.0006; a phone check never does (5 computer checks here).
  assert.equal(pre.costUsd, +(pre.due * 0.0012 + 5 * 0.0006 + pre.mapsDue * 0.0006 + pre.finderDue * 0.0012).toFixed(4));
  assert.equal(pre.mapsDue, 4, "Maps follow the same devices (only client c has Maps on): both kw ×2, desktop kw, plain kw");

  const r1 = await sched.run();
  assert.equal(r1.checked, pre.due);
  assert.deepEqual(askedOf("serp"), [
    "both kw|desktop", "both kw|mobile",
    "client both but phone kw|mobile",
    "client both kw|desktop", "client both kw|mobile",
    "client phone kw|mobile",
    "desktop kw|desktop",
    "own computer kw|desktop",
    "plain kw|desktop",
  ].sort(), "each device asked for, and the client's own device is used when a keyword has none (phone client → phone)");
  assert.deepEqual(asked.serp.filter((a) => a.aiOverview).map((a) => a.device), ["desktop", "desktop", "desktop", "desktop", "desktop"], "only the computer checks ask for the AI Overview");
  assert.ok(!asked.maps.some((a) => a.aiOverview) && !asked.finder.some((a) => a.aiOverview), "never a Maps or Local Finder check");
  assert.deepEqual(askedOf("maps"), ["both kw|desktop", "both kw|mobile", "desktop kw|desktop", "plain kw|desktop"]);
  assert.deepEqual(askedOf("finder"), askedOf("maps"), "the Local Finder follows too");
  assert.ok(Math.abs(spent - (r1.costUsd)) < 1e-9, "the spend guard was asked for every check, both devices included");
  assert.equal(r1.costUsd, pre.costUsd, "the run's cost is the preview's");

  // Each device has its own vault row and its own last-checked key.
  const rowD = scheduledRowId("c", "both kw", "Naples,Florida,United States", "desktop");
  const rowM = scheduledRowId("c", "both kw", "Naples,Florida,United States", "mobile");
  assert.notEqual(rowD, rowM);
  assert.ok(vault.tables.serpCheck.some((r) => r.id === rowD && r.device === "desktop") && vault.tables.serpCheck.some((r) => r.id === rowM && r.device === "mobile"), "two rows for the two devices");
  const last = store.lastChecked("c");
  assert.ok(last.has("both kw|naples,florida,united states|desktop") && last.has("both kw|naples,florida,united states|mobile"));

  // A day on, the computer check of "both kw" is fresh but its phone check was lost: only the phone's is due.
  clock += DAY;
  for (const k of ["desktop kw", "plain kw"]) store.addCheck({ id: `fresh-${k}`, projectId: "c", keyword: k, locationName: "Naples,Florida,United States", device: "desktop", checkedAt: clock, items: serpItems(["client.example"]), itemTypes: ["organic"], depth: 20 }, "manual");
  store.addCheck({ id: "fresh-both-desktop", projectId: "c", keyword: "both kw", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: clock, items: serpItems(["client.example"]), itemTypes: ["organic"], depth: 20 }, "manual");
  const due2 = await sched.preview({ projectId: "c" });
  assert.equal(due2.due, 1, "a fresh computer check never hides a stale phone one");
  asked.serp.length = 0;
  await sched.run({ projectId: "c" });
  assert.deepEqual(askedOf("serp"), ["both kw|mobile"]);

  // The ceiling stops the whole run before a call, both devices.
  clock += DAY;
  asked.serp.length = 0;
  const closed = createRankScheduler({ vault, store, spend: { reserve: async () => ({ ok: false, reason: "spend-ceiling" }) }, serp: answer("serp", ["x.example"]), stateFile: path.join(dir, "s2.json"), now: () => clock });
  const rc = await closed.run({ projectId: "c" });
  assert.equal(asked.serp.length, 0);
  assert.equal(rc.stopped, "spend-ceiling");
  ok("the scheduler: one due check per device, each with its own key and vault row, the client's device used, Maps and Local Finder follow, the spend guard and the run's cost count both, the ceiling stops all");
}

console.log("device tracking checks passed");
