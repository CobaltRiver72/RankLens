// Scheduled rank checks, the market store and competitors per keyword (docs/COMPETITOR-PLAN.md, Phase 1).
// Throwaway data only: a fake vault, a fake DataForSEO, a fake spend ceiling.
// Run: node test/rank_schedule_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cadenceDays, effectiveSchedule, isDue, monthlyCost, normalizeSchedule } from "../src/lib/rank/schedule.ts";
import { positionOf, suggestCompetitors, topDomains, topOrganicPick, withCompetitors } from "../src/lib/rank/competitors.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler, scheduledRowId } from "../server/rankScheduler.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-rank-"));

// --- the rules --------------------------------------------------------------------------
{
  assert.equal(cadenceDays({ cadence: "daily" }), 1);
  assert.equal(cadenceDays({ cadence: "weekly" }), 7);
  assert.equal(cadenceDays({ cadence: "custom", everyDays: 3 }), 3);
  assert.equal(cadenceDays({ cadence: "custom" }), null);
  assert.equal(cadenceDays({ cadence: "off" }), null);
  assert.equal(effectiveSchedule({}, {}), null, "no schedule: off, nothing spends");
  assert.equal(effectiveSchedule({ rankSchedule: { cadence: "off" } }, {}), null);
  assert.deepEqual(effectiveSchedule({ rankSchedule: { cadence: "daily", depth: 20 } }, {}), { everyDays: 1, depth: 20, device: "desktop", devices: ["desktop"] });
  assert.equal(effectiveSchedule({ rankSchedule: { cadence: "daily" } }, { schedule: { cadence: "off" } }), null, "a keyword can opt out");
  assert.equal(effectiveSchedule({ rankSchedule: { cadence: "weekly" } }, { schedule: { cadence: "daily" } }).everyDays, 1, "a money keyword daily on a weekly client");
  assert.equal(effectiveSchedule({ rankSchedule: { cadence: "daily" } }, { status: "retired" }), null);
  const t = Date.parse("2026-10-03T06:10:00Z");
  assert.equal(isDue(t, 1, t + DAY - 3 * 3_600_000), false);
  assert.equal(isDue(t, 1, t + DAY - 2 * 3_600_000), true, "two hours of slack so a daily check never drifts later");
  assert.equal(isDue(null, 7, t), true);
  const cost = monthlyCost({ rankSchedule: { cadence: "daily", depth: 20 } }, [{ location: "Naples, FL" }, { location: "Naples, FL", schedule: { cadence: "weekly" } }, {}]);
  assert.equal(cost.keywords, 2);
  assert.equal(cost.skipped, 1, "no location: can't be checked, counted apart");
  assert.equal(cost.usd, +(30 * 0.0012 + (30 / 7) * 0.0012).toFixed(2));
  assert.throws(() => normalizeSchedule({ cadence: "hourly" }), /cadence must be/);
  assert.throws(() => normalizeSchedule({ cadence: "custom", everyDays: 0 }), /everyDays/);
  assert.deepEqual(normalizeSchedule({ cadence: "daily" }), { cadence: "daily", depth: 20 }, "default depth: top 20");
  ok("cadence, a keyword's override, due with slack, the monthly cost, and safe input");
}
{
  const items = [
    { type: "organic", rankGroup: 1, domain: "www.yelp.com", url: "https://www.yelp.com/x" },
    { type: "organic", rankGroup: 2, domain: "rival.example", url: "https://rival.example/ceramic/" },
    { type: "organic", rankGroup: 3, domain: "client.example", url: "https://client.example/ceramic/" },
    { type: "organic", rankGroup: 4, domain: "rival.example", url: "https://rival.example/other/" },
    { type: "organic", rankGroup: 5, domain: "shop.other.example" },
    { type: "local_pack", title: "Rival Detailing", domain: "rival.example" },
  ];
  assert.deepEqual(topDomains(items, 3).map((d) => d.domain), ["yelp.com", "rival.example", "client.example"]);
  assert.equal(positionOf(items, "rival.example"), 2);
  assert.equal(positionOf(items, "other.example"), 5, "a subdomain counts for its domain");
  assert.equal(positionOf(items, "absent.example"), null);
  const s = suggestCompetitors(items, { clientDomain: "https://www.client.example/", clientCompetitors: ["rival.example"] });
  assert.deepEqual(s.map((x) => x.domain), ["rival.example", "shop.other.example", "yelp.com"], "the client left out; directories last");
  assert.equal(s[0].knownForClient, true);
  assert.equal(s[2].directory, true);
  assert.deepEqual(topOrganicPick(s, 5), ["rival.example", "shop.other.example"], "the top-5 button: real businesses by position, no directory, never the client");
  const many = Array.from({ length: 8 }, (_, i) => ({ domain: `r${i}.example`, position: 8 - i, directory: i === 7, knownForClient: false, chosen: false }));
  assert.deepEqual(topOrganicPick(many, 5), ["r6.example", "r5.example", "r4.example", "r3.example", "r2.example"], "at most 5, best position first");
  const now = 1000;
  const c1 = withCompetitors(undefined, ["https://Rival.example/", "rival.example", "b.example"], "user", now);
  assert.deepEqual(c1.map((c) => c.domain), ["rival.example", "b.example"]);
  const c2 = withCompetitors(c1, ["b.example", "c.example"], "claude", 2000);
  assert.equal(c2[0].since, 1000, "a kept competitor keeps its date and who chose it");
  assert.equal(c2[1].chosenBy, "claude");
  assert.throws(() => withCompetitors([], ["client.example"], "user", 1, "client.example"), /client's own site/);
  assert.throws(() => withCompetitors([], ["not a domain"], "user", 1), /not a domain/);
  ok("competitor suggestions (own site out, directories marked), positions, and choosing");
}

// --- the store ------------------------------------------------------------------------------
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
const serpItems = (order) => order.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/page/`, title: `T ${d}` }));
{
  const base = { projectId: "p1", keyword: "Ceramic  Coating Naples", locationName: "Naples,Florida,United States", device: "desktop", depth: 20 };
  assert.equal(store.addCheck({ ...base, id: "a", checkedAt: 1000, items: serpItems(["rival.example", "client.example", "b.example"]) }), true);
  assert.equal(store.addCheck({ ...base, id: "a", checkedAt: 1000, items: [] }), false, "the same check twice is a no-op");
  store.addCheck({ ...base, id: "b", checkedAt: 2000, items: serpItems(["client.example", "rival.example", "b.example"]) }, "schedule");
  store.addCheck({ ...base, id: "e", checkedAt: 3000, error: "boom" }, "schedule");
  const latest = store.latest("p1");
  assert.equal(latest.length, 1);
  assert.equal(latest[0].id, "b", "an error is never the latest");
  assert.equal(latest[0].previous.id, "a");
  assert.equal(latest[0].keyword, "ceramic coating naples", "keyed like the roster");
  const pos = store.positions("p1", "ceramic coating naples", ["client.example", "rival.example", "gone.example"], { from: 0, to: 10_000 });
  assert.deepEqual(pos.map((x) => x.positions), [
    { "client.example": 2, "rival.example": 1, "gone.example": null },
    { "client.example": 1, "rival.example": 2, "gone.example": null },
  ]);
  assert.equal(store.history("p1", "Ceramic coating naples", { from: 0, to: 10_000 }).length, 3);
  assert.equal(store.lastChecked("p1").get("ceramic coating naples|naples,florida,united states|desktop").at, 2000);
  // A newer links import from the same tool retires an older referring-domains import for that competitor.
  store.beginImport({ id: "rd", project: "p9", competitor: "c.example", tool: "dataforseo", report: "refdomains", now: 1 });
  store.addLinkRows("rd", [{ sourceDomain: "old-only.example", linkCount: 3 }]);
  store.commitImport("rd");
  assert.deepEqual(store.currentImports("p9").map((i) => i.id), ["rd"]);
  store.beginImport({ id: "bl", project: "p9", competitor: "c.example", tool: "dataforseo", report: "backlinks", now: 2 });
  store.addLinkRows("bl", [{ sourceUrl: "https://new.example/a", sourceDomain: "new.example", anchor: "C", nofollow: false }]);
  store.commitImport("bl");
  assert.deepEqual(store.currentImports("p9").map((i) => i.id), ["bl"], "the older referring-domains pull is retired");
  store.beginImport({ id: "ah", project: "p9", competitor: "c.example", tool: "ahrefs", report: "refdomains", now: 3 });
  store.commitImport("ah");
  assert.deepEqual(store.currentImports("p9").map((i) => i.id).sort(), ["ah", "bl"], "another tool's refdomains is not retired");
  ok("the market store: once per check, latest + previous, positions per domain, history; a newer links pull retires an older referring-domains pull");
}

// --- the scheduler ----------------------------------------------------------------------------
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
  let clock = Date.parse("2026-10-03T06:00:00Z");
  const kw = (projectId, query, extra = {}) => ({ id: `${projectId}|${query}`, projectId, query, status: "active", location: "Naples, FL", ...extra });
  const vault = fakeVault({
    project: [
      { id: "on", name: "On Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 } },
      { id: "off", name: "Off Co", client: "https://off.example/" },
      { id: "gone", name: "Trashed", client: "https://t.example/", trashedAt: 1, rankSchedule: { cadence: "daily" } },
    ],
    trackedKeyword: [
      kw("on", "ceramic coating naples"),
      kw("on", "ppf naples", { schedule: { cadence: "weekly" } }),
      kw("on", "no place", { location: undefined }),
      kw("on", "retired one", { status: "retired" }),
      kw("off", "never checked"),
      kw("gone", "trashed client"),
    ],
    serpCheck: [{ id: "manual-1", projectId: "on", keyword: "old manual", locationName: "Naples,Florida,United States", device: "desktop", depth: 10, checkedAt: clock - 5 * DAY, items: serpItems(["client.example"]) }],
  });
  let spent = 0;
  let ceiling = 1;
  const spend = { async reserve({ dataforseoUsd }) { if (spent + dataforseoUsd > ceiling) return { ok: false, reason: "spend-ceiling" }; spent += dataforseoUsd; return { ok: true }; } };
  const asked = [];
  const serp = async (items) => {
    asked.push(...items);
    return items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: serpItems(["rival.example", "client.example", "b.example"]), itemTypes: ["organic"] }));
  };
  const sched = createRankScheduler({ vault, store, spend, serp, stateFile: path.join(dir, "schedule.json"), now: () => clock });

  const preview = await sched.preview();
  assert.equal(preview.due, 2, "only the switched-on client's active keywords with a location");
  // Neither keyword has a stored computer check yet: each first check also asks for the Google AI Overview (+$0.0006, src/lib/rank/aiBox.ts).
  assert.equal(preview.costUsd, +(2 * (0.0012 + 0.0006)).toFixed(4));
  assert.ok(preview.skipped.some((s) => s.keyword === "no place"));

  const r1 = await sched.run();
  assert.equal(r1.checked, 2);
  assert.equal(r1.mirrored, 1, "the hand-made check was copied into the store");
  assert.ok(store.has("manual-1"));
  assert.deepEqual(asked.map((a) => [a.keyword, a.depth, a.locationName, a.device]), [
    ["ceramic coating naples", 20, "Naples,Florida,United States", "desktop"],
    ["ppf naples", 20, "Naples,Florida,United States", "desktop"],
  ]);
  assert.equal(spent, +(2 * (0.0012 + 0.0006)).toFixed(6), "spent only through the ceiling, before the call (a first computer check adds the AI Overview's $0.0006)");
  const rowId = scheduledRowId("on", "ceramic coating naples", "Naples,Florida,United States", "desktop");
  const latestRow = vault.tables.serpCheck.find((r) => r.id === rowId);
  assert.ok(latestRow, "the latest scheduled check is in the vault for the SERP Tracker");
  assert.equal(latestRow.createdBy, "rank-schedule");
  assert.ok(!vault.tables.serpCheck.some((r) => r.projectId === "off"), "a client switched off never spends");

  // A day later: only the daily one is due; the weekly one waits. The vault still has ONE row per keyword.
  clock += DAY;
  asked.length = 0;
  const r2 = await sched.run();
  assert.equal(r2.checked, 1);
  assert.deepEqual(asked.map((a) => a.keyword), ["ceramic coating naples"]);
  assert.equal(vault.tables.serpCheck.filter((r) => r.id === rowId).length, 1, "the vault keeps one row per keyword, however many days");
  assert.equal(store.history("on", "ceramic coating naples", { from: 0, to: clock + 1 }).length, 2, "the store keeps every day");

  // The ceiling: nothing is called once it is reached, and the run says why.
  clock += DAY;
  ceiling = spent; // no room left
  asked.length = 0;
  const r3 = await sched.run();
  assert.equal(asked.length, 0);
  assert.equal(r3.stopped, "spend-ceiling");
  assert.equal((await sched.status()).lastError.message, "spend-ceiling");

  // A 412 from a browser save in between: the scheduler re-reads and puts its rows again.
  ceiling = 10;
  const realPatch = vault.patch;
  let once = true;
  vault.patch = async (ops, base) => (once ? ((once = false), { ok: false, status: 412, body: {} }) : realPatch(ops, base));
  const r4 = await sched.run({ projectId: "on", force: true });
  assert.equal(r4.checked, 2, "force: every scheduled keyword of that client, due or not");
  assert.equal(r4.vault, undefined, "written after the retry");
  vault.patch = realPatch;

  // A check that ERRORED (a timed-out standard task is already paid for) is not a check: it used to leave the keyword due on
  // every pass, bought again each time. It waits a day, and a week after three in a row, until one works or "check now" is used.
  {
    const failStore = (await openMarketStore(path.join(dir, "failed.sqlite"))).store;
    const failVault = fakeVault({
      project: [{ id: "fp", name: "F Co", client: "https://f.example/", rankSchedule: { cadence: "daily", depth: 20 } }],
      trackedKeyword: [kw("fp", "slow keyword")],
    });
    let failClock = Date.parse("2026-10-03T06:00:00Z");
    const failSched = createRankScheduler({ vault: failVault, store: failStore, spend: { async reserve() { return { ok: true }; } }, serp: async () => [], stateFile: path.join(dir, "failed.json"), now: () => failClock });
    const base = { projectId: "fp", keyword: "slow keyword", locationName: "Naples,Florida,United States", device: "desktop", depth: 20 };
    failStore.addCheck({ ...base, id: "f1", checkedAt: failClock - 5 * 3_600_000, error: "timed out" }, "schedule");
    assert.equal((await failSched.preview()).due, 0, "a check that failed hours ago is not bought again on the next pass");
    failClock += DAY + 3_600_000;
    assert.equal((await failSched.preview()).due, 1, "after a day it is tried again");
    failStore.addCheck({ ...base, id: "f2", checkedAt: failClock - 3_600_000, error: "timed out" }, "schedule");
    failStore.addCheck({ ...base, id: "f3", checkedAt: failClock - 1_800_000, error: "timed out" }, "schedule");
    failClock += 2 * DAY;
    assert.equal((await failSched.preview()).due, 0, "after three failures in a row it waits a week, not a day");
    failClock += 6 * DAY;
    assert.equal((await failSched.preview()).due, 1, "and is tried again once the week is up");
    assert.equal((await failSched.preview({ force: true })).due, 1, "and \"check now\" always goes ahead");
    failStore.close?.();
  }

  // The API over the same store.
  const sendJson = (res, code, body) => Object.assign(res, { code, body });
  const api = createMarketApi({ store, scheduler: sched, sendJson, now: () => clock });
  const call = async (method, q) => {
    const res = {};
    assert.equal(await api({ method }, res, new URL(`http://x${q}`)), true);
    return res;
  };
  const latest = await call("GET", "/api/market/latest?client=on");
  assert.equal(latest.code, 200);
  assert.ok(latest.body.checks.some((c) => c.keyword === "ceramic coating naples" && c.previous));
  const pts = await call("GET", "/api/market/positions?client=on&keyword=ceramic%20coating%20naples&domains=rival.example,client.example");
  assert.ok(pts.body.points.length >= 3 && pts.body.points.every((p) => p.positions["rival.example"] === 1));
  assert.equal((await call("GET", "/api/market/latest")).code, 400);
  assert.equal((await call("GET", "/api/market/status")).body.store.checks > 0, true);
  ok("the schedule: only switched-on clients, due by cadence, through the spend ceiling, one vault row per keyword, every check in the store, API");
}

// --- monthly competitor pulls ----------------------------------------------------------------
{
  let clock = Date.parse("2026-10-06T06:00:00Z");
  const comp = (d) => ({ domain: d, chosenBy: "user", since: 1 });
  const vault = fakeVault({
    project: [
      { id: "pulls", name: "Pulls Co", client: "https://pc.example/", competitorPulls: { cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false } },
      { id: "nopulls", name: "Off Co", client: "https://oc.example/" },
    ],
    trackedKeyword: [
      { id: "pulls|a", projectId: "pulls", query: "a", status: "active", competitors: [comp("r1.example"), comp("r2.example")] },
      { id: "pulls|b", projectId: "pulls", query: "b", status: "active", competitors: [comp("r2.example"), comp("r3.example"), comp("r4.example"), comp("r5.example"), comp("r6.example"), comp("r7.example")] },
      { id: "pulls|old", projectId: "pulls", query: "old", status: "retired", competitors: [comp("retired-only.example")] },
      { id: "nopulls|a", projectId: "nopulls", query: "a", status: "active", competitors: [comp("never.example")] },
    ],
    serpCheck: [],
  });
  const pulled = [];
  let failNext = null;
  const pullCompetitor = async (o) => {
    if (o.competitor === failNext) throw new Error("DataForSEO: Internal Error (50000)");
    pulled.push(o.competitor);
    const id = `pull-${pulled.length}-${clock}`;
    store.beginImport({ id, project: o.project, competitor: o.competitor, tool: o.source, report: "backlinks", source: "api", now: clock });
    store.commitImport(id);
    return { ok: true, rows: 10 };
  };
  const sched = createRankScheduler({ vault, store, spend: { reserve: async () => ({ ok: true }) }, serp: null, pullCompetitor, stateFile: path.join(dir, "schedule-pulls.json"), now: () => clock });
  const r1 = await sched.run();
  assert.equal(r1.pulls.due, 7, "the 7 competitors on the client's ACTIVE keywords, each once; never a client switched off");
  assert.equal(r1.pulls.done, 5, "at most 5 a pass");
  clock += 15 * 60_000;
  failNext = "r7.example";
  const r2 = await sched.run();
  assert.equal(r2.pulls.done, 1);
  assert.equal(r2.pulls.failed, 1);
  assert.ok(!pulled.includes("never.example") && !pulled.includes("retired-only.example"));
  clock += 15 * 60_000;
  failNext = null;
  const r3 = await sched.run();
  assert.equal(r3.pulls.done, 0, "a failed pull waits a day; the rest are fresh");
  clock += 86_400_000;
  const r4 = await sched.run();
  assert.equal(r4.pulls.done, 1, "after a day the failed one is tried again");
  clock += 20 * 86_400_000;
  assert.equal((await sched.run()).pulls.due, 0, "nothing again inside the month");
  clock += 10 * 86_400_000;
  assert.equal((await sched.run()).pulls.due, 7, "a month on, all due again");
  ok("monthly competitor pulls: switched-on clients only, active keywords' competitors once each, 5 a pass, a day's wait after a failure, monthly");
}

store.close();
console.log("rank schedule checks passed");
