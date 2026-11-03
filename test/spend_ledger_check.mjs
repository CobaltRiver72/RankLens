// The DataForSEO spend ledger (docs/PROMPT-SPEND-LEDGER.md), the parts that need no network: charged against expected and the flags, which runs shared the
// account, top-ups, what nobody can account for (by the hour and the day), a month's totals per client, feature and source, and the wrapper recording a call
// (a fake fetch): the rows, the run's balance before and after, who asked, a failed write that never fails the call, LinkMap's own reports.
// Run: node test/spend_ledger_check.mjs
import assert from "node:assert/strict";
import {
  DROP_OVER,
  OVER_MIN,
  aggregateRows,
  balanceIntervals,
  DEDUCT_LAG_MS,
  beforeLedger,
  callsCsv,
  dayOf,
  groupRows,
  hourOf,
  isShared,
  monthSummary,
  overExpected,
  planCheck,
  rowOver,
  runDrop,
  runFlags,
  runTopUp,
  sharedRunIds,
  unexplainedByDay,
  unexplainedByHour,
  unexplainedDays,
} from "../src/lib/spend/ledger.ts";
import { dfsContext, dfsFetch, runScope, setSpendHooks, withDfsContext } from "../server/dfsClient.mjs";
import { openCostStore } from "../server/costStore.mjs";
import { expectedFor, featureOfCall, openSpendLedger, whatOf } from "../server/spendLedger.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ""} ${a} vs ${b}`);

// --- charged against expected ------------------------------------------------------------------------------------------------
assert.equal(overExpected(0.0006, 0.0006), false, "exactly the list price is fine");
assert.equal(overExpected(0.00064, 0.0006), false, "under 10% and under half a hundredth of a cent");
assert.equal(overExpected(0.0013, 0.0006), true, "more than double");
assert.equal(overExpected(0.0100, 0.0090), true, "11% over and over $0.0005");
assert.equal(overExpected(0.0094, 0.0090), false, "4% over: not flagged");
assert.equal(overExpected(0.0004, 0.0002), false, "100% over but under $0.0005: noise");
assert.equal(overExpected(0.0007, 0.0002), true, "100% over and over $0.0005");
assert.equal(overExpected(0.5, 0.03, true), false, "an estimate is never judged");
assert.equal(overExpected(1, null), false, "no list price: nothing to judge against");
assert.equal(rowOver({ charged: 0.006, expected: 0.006, estimate: false }), false);
assert.equal(rowOver({ charged: 0.012, expected: 0.006, estimate: false }), true);
ok("charged over expected: more than 10% and at least $0.0005; an estimate or a missing price is never judged");

// --- runs: the drop against what the calls charged ----------------------------------------------------------------------------------
const R = (o = {}) => ({ id: "r1", startedAt: 1000, endedAt: 2000, client: "c1", feature: "google-check", action: null, source: "schedule", sourceDetail: null, label: "Scheduled rank checks", balanceBefore: 10, balanceAfter: 9.99, shared: false, calls: 10, expected: 0.01, charged: 0.01, ...o });
assert.equal(runDrop(R()), 0.01);
assert.equal(runDrop(R({ balanceAfter: null })), null);
assert.equal(runDrop(R({ balanceAfter: 11 })), 0, "a rise is never a negative drop");
assert.equal(runTopUp(R({ balanceAfter: 11 })), true);
assert.deepEqual(runFlags(R()).reasons, [], "the drop equals what the calls charged: nothing");
assert.equal(runFlags(R({ balanceAfter: 9.99 + 0.0015 })).dropOverCharged, false, "within $0.002");
const bad = runFlags(R({ balanceAfter: 9.99 - 0.01 }));
assert.equal(bad.dropOverCharged, true, "fell $0.02 where the calls charged $0.01");
assert.match(bad.reasons.join(" "), /balance fell/);
assert.equal(runFlags(R({ balanceAfter: 9.9, shared: true })).dropOverCharged, false, "a shared run is not judged");
assert.equal(runFlags(R({ balanceAfter: 9.9, endedAt: null })).dropOverCharged, false, "a run still open is not judged");
assert.equal(runFlags(R({ balanceAfter: 12 })).dropOverCharged, false, "a top-up inside a run is not judged");
assert.equal(runFlags(R({ expected: 0.01, charged: 0.02 })).overExpected, true, "a run charged double what was expected");
assert.equal(runFlags(R({ expected: 0.03, charged: 0.2, expectedJudged: 0, chargedJudged: 0 })).overExpected, false, "a run of only estimates is judged on nothing");
assert.ok(DROP_OVER === 0.002 && OVER_MIN === 0.0005);
ok("a run's balance drop is judged against what its calls charged (not shared, not a top-up, not still open)");

// --- shared runs: anything else charging while the window was open ---------------------------------------------------------------------
const charges = [
  { at: 1100, runId: "A", charged: 0.01 },
  { at: 1500, runId: "B", charged: 0.01 },
  { at: 3100, runId: null, charged: 0.01 },
  { at: 1600, runId: "A", charged: 0 },
];
assert.equal(isShared("A", { from: 1000, to: 2000 }, charges), true, "B charged inside A's window");
assert.equal(isShared("B", { from: 1400, to: 1550 }, charges), true, "A charged just before B's window: its deduction can land inside it");
assert.equal(isShared("B", { from: 1100 + DEDUCT_LAG_MS + 1, to: 1100 + DEDUCT_LAG_MS + 50 }, [{ at: 1100, runId: "A", charged: 0.01 }]), false, "a charge older than the lag is not shared");
assert.equal(isShared("A", { from: 3000, to: 3200 }, charges), true, "a call that belongs to no run also shares the account");
assert.equal(isShared("A", { from: 3100 + DEDUCT_LAG_MS + 1, to: 3100 + DEDUCT_LAG_MS + 900 }, charges), false, "nothing else in that window or the lag before it");
assert.equal(isShared("A", { from: 1550, to: 1700 }, [{ at: 1600, runId: "B", charged: 0 }]), false, "a free call changes no balance");
assert.deepEqual([...sharedRunIds([{ id: "A", before: 1000, after: 2000 }, { id: "B", before: 1400, after: 1550 }], charges)].sort(), ["A", "B"]);
ok("shared-run detection: another run's (or an unscoped call's) charge inside the window, or within the deduction lag before it");

// --- top-ups, spending and the unexplained -------------------------------------------------------------------------------------------
const H = 3_600_000;
const t0 = Date.parse("2026-10-14T10:00:00Z");
const pts = [
  { at: t0, balance: 10 },
  { at: t0 + H, balance: 9.9 }, // fell 0.10, RankLens charged 0.04 -> 0.06 unexplained
  { at: t0 + 2 * H, balance: 9.9 }, // nothing
  { at: t0 + 3 * H, balance: 29.89 }, // topped up 20 (and RankLens charged 0.01 in that stretch)
  { at: t0 + 4 * H, balance: 29.89 - 0.02 }, // fell 0.02, charged 0.03: spent less than charged -> 0 unexplained
];
const ch = [
  { at: t0 + 0.5 * H, charged: 0.04 },
  { at: t0 + 2.5 * H, charged: 0.01 },
  { at: t0 + 3.5 * H, charged: 0.03 },
];
const iv = balanceIntervals(pts, ch);
assert.equal(iv.length, 4);
near(iv[0].spent, 0.1, "spent");
near(iv[0].charged, 0.04);
near(iv[0].unexplained, 0.06, "unexplained");
assert.equal(iv[1].unexplained, 0);
assert.equal(iv[2].topUp > 19.99, true, "a rise is a top-up");
near(iv[2].topUp, 20, "the top-up is the rise plus what RankLens charged in the same stretch (9.90 + 20 − 0.01)");
assert.equal(iv[2].spent, 0, "a rise is never negative spend");
assert.equal(iv[2].unexplained, 0);
near(iv[3].spent, 0.02);
assert.equal(iv[3].unexplained, 0, "never negative");
ok("top-up detection: a rise is a top-up, never negative spend; a fall beyond RankLens's charges is unexplained");

const byHour = unexplainedByHour(iv);
assert.equal(byHour.find((b) => b.key === hourOf(t0 + H)).unexplained > 0.059, true);
assert.equal(byHour.every((b) => b.key.length === 13), true, "hours are yyyy-mm-ddThh");
const byDay = unexplainedByDay(iv);
assert.equal(byDay.length, 1);
assert.equal(byDay[0].key, dayOf(t0));
near(byDay[0].unexplained, 0.06, "the day's unexplained");
assert.equal(unexplainedDays(iv).length, 1, "$0.06 is over $0.01 a day");
assert.equal(unexplainedDays(balanceIntervals([{ at: t0, balance: 5 }, { at: t0 + H, balance: 4.995 }], [])).length, 0, "half a cent is under the day's threshold");
// the same money charged by LinkMap (reported) is a charge like any other: it is subtracted
const withLm = balanceIntervals(pts.slice(0, 2), [{ at: t0 + 0.5 * H, charged: 0.1 }]);
assert.equal(withLm[0].unexplained, 0, "a reported call explains the fall");
// the hour tells when it happened
const split = unexplainedByHour(balanceIntervals([{ at: t0, balance: 5 }, { at: t0 + H, balance: 5 }, { at: t0 + 2 * H, balance: 4.5 }], []));
assert.deepEqual(split.filter((b) => b.unexplained > 0).map((b) => b.key), [hourOf(t0 + 2 * H)], "the unexplained money is in the hour it left");
ok("unexplained per hour and per day: the hour points to when; a reported call subtracts");

// DataForSEO takes some charges off a few minutes late (seen live 2026-10-14: charged $0.0162, the balance down $0.0108 a minute
// later). The late part is paid out of what is owed, never "unexplained"; something still owed after the lag is let go.
const m = 60_000;
const late = balanceIntervals(
  [{ at: t0, balance: 47.05474 }, { at: t0 + 2 * m, balance: 47.04394 }, { at: t0 + 6 * m, balance: 47.03854 }],
  [{ at: t0 + 1 * m, charged: 0.0162 }],
);
near(late[0].spent, 0.0108);
assert.equal(late[0].unexplained, 0);
near(late[1].spent, 0.0054);
assert.equal(late[1].unexplained, 0, "the late $0.0054 was owed, not unexplained");
const stale = balanceIntervals([{ at: t0, balance: 10 }, { at: t0 + 20 * m, balance: 10 }, { at: t0 + 40 * m, balance: 9.98 }], [{ at: t0 + 1 * m, charged: 0.02 }]);
near(stale[1].unexplained, 0.02, "a charge never deducted within the lag does not hide a later unexplained fall");
ok("a late deduction is paid from what is owed; owed charges expire after the lag");

// --- month totals per client, feature and source -----------------------------------------------------------------------------------------
const row = (o) => ({ id: Math.random().toString(36), at: Date.parse("2026-10-05T12:00:00Z"), client: "c1", feature: "google-check", action: null, endpoint: "/v3/serp/google/organic/task_post", queue: "standard", taskId: null, what: "kw", depth: 100, source: "schedule", sourceDetail: null, expected: 0.006, estimate: false, charged: 0.006, status: "ok", runId: null, ...o });
const rows = [
  row({}),
  row({ charged: 0.012 }), // over
  row({ client: "c2", feature: "map-pack", expected: 0.0006, charged: 0.0006 }),
  row({ client: "c2", feature: "map-grid", expected: 0.0006, charged: 0.0006, source: "claude-mcp", sourceDetail: "grid_scan" }),
  row({ client: "agency", feature: "index-check", expected: 0.0006, charged: 0.0006, source: "person" }),
  row({ client: "c1", feature: "ai-questions", expected: 0.03, estimate: true, charged: 0.2 }), // an estimate: not judged, and not on the plan
];
const agg = aggregateRows(rows);
near(agg.c1.charged, 0.006 + 0.012 + 0.2);
assert.equal(agg.c1.flagged, 1);
near(agg.c1.over, 0.006, "charged minus expected on the flagged call only");
near(agg.c1.planned, 0.018, "only the lines the plan covers (not AI)");
const groups = groupRows(rows, (r) => r.feature);
assert.equal(groups.find((g) => g.key === "google-check").calls, 2);
assert.equal(groupRows(rows, (r) => r.source).find((g) => g.key === "claude-mcp").charged, 0.0006);
const month = monthSummary("2026-10", agg, [], iv, { clientName: (c) => ({ c1: "NVS Customs", c2: "Shop Two" }[c] ?? c), plan: { c1: { usd: 0.005, lines: {} }, c2: { usd: 5, lines: {} } } });
assert.equal(month.calls, 6);
assert.equal(month.flaggedCalls, 1);
const kinds = month.flags.map((f) => f.kind).sort();
assert.deepEqual(kinds, ["over-expected", "over-plan", "unexplained"], "over expected, over its plan, and the unexplained day");
assert.match(month.flags.find((f) => f.kind === "over-expected").text, /DataForSEO charged \$0\.0060 more than expected for NVS Customs in October 2026/);
assert.equal(month.flags.some((f) => f.client === "c2"), false, "c2 is under its plan");
assert.equal(planCheck(1.1, 1).over, false, "10% over a plan is allowed");
assert.equal(planCheck(1.2, 1).over, true, "20% over a plan is flagged");
assert.equal(planCheck(0.012, 0).over, true, "a switch off but money spent");
assert.equal(planCheck(0.005, 0).over, false, "under a cent of overshoot is noise");
assert.equal(beforeLedger("2026-09", Date.parse("2026-10-10T00:00:00Z")), true);
assert.equal(beforeLedger("2026-10", Date.parse("2026-10-10T00:00:00Z")), false);
const csv = callsCsv(rows.slice(0, 2), (c) => (c === "c1" ? "NVS, Customs" : c));
assert.match(csv.split("\n")[0], /^time,client,feature/);
assert.match(csv.split("\n")[2], /"NVS, Customs"/, "a comma in a name is quoted");
assert.match(csv.split("\n")[2], /yes/, "the red call says so");
ok("month totals per client, feature and source; the three flags; the plan check; CSV");

// --- the endpoint tables ---------------------------------------------------------------------------------------------------------------
assert.equal(featureOfCall("/v3/serp/google/organic/task_post", { keyword: "site:https://x.com/a" }), "index-check");
// The AI pass's own Overview tasks carry a `tag` (the run id); a rank check that also asks for the Overview has none and stays a Google check.
assert.equal(featureOfCall("/v3/serp/google/organic/task_post", { keyword: "plumber", load_async_ai_overview: true, tag: "run1" }), "ai-overview");
assert.equal(featureOfCall("/v3/serp/google/organic/task_post", { keyword: "plumber", load_async_ai_overview: true }), "google-check");
assert.equal(featureOfCall("/v3/serp/google/organic/task_post", { keyword: "plumber" }), "google-check");
assert.equal(featureOfCall("/v3/serp/google/maps/task_post", {}), "map-pack");
assert.equal(featureOfCall("/v3/serp/google/local_finder/task_post", {}), "local-finder");
assert.equal(featureOfCall("/v3/keywords_data/google_ads/search_volume/task_post", {}), "volumes");
assert.equal(featureOfCall("/v3/backlinks/backlinks/live", {}), "backlinks-pull");
assert.equal(featureOfCall("/v3/business_data/business_listings/search/live", {}), "shops-nearby");
assert.equal(expectedFor("/v3/serp/google/organic/task_post", { depth: 100 }, "standard").usd, 0.006);
assert.equal(expectedFor("/v3/serp/google/organic/live/advanced", { depth: 10 }, "live").usd, 0.002);
assert.equal(expectedFor("/v3/serp/google/maps/task_post", { depth: 100 }, "standard").usd, 0.0006);
assert.equal(expectedFor("/v3/serp/screenshot", {}, "").usd, 0.004);
assert.equal(expectedFor("/v3/ai_optimization/claude/llm_responses/task_post", {}, "standard").estimate, true);
assert.equal(expectedFor("/v3/nothing/known", {}, ""), null);
assert.equal(whatOf({ keyword: "  best   plumber " }), "best plumber");
ok("the endpoint tables: feature, what was asked, the list price");

// --- the wrapper recording a call, with a fake fetch --------------------------------------------------------------------------------------
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return { json: async () => body }; } });
const opened = await openCostStore(":memory:");
assert.ok(opened.ok, opened.reason);
let clock = Date.parse("2026-10-14T10:00:00Z");
let balance = 10;
const reads = [];
const ledger = openSpendLedger(opened.store.db, { now: () => clock, readBalance: async () => (reads.push(clock), balance), log: { warn() {} } });
ledger.install();

// the fake DataForSEO: a task_post of N tasks, each charged 0.0006 (and one charged double)
const dfs = (over = {}) => async (url, init) => {
  const body = JSON.parse(init.body);
  const tasks = body.map((t, i) => ({ id: `task-${i}`, status_code: 20100, cost: over.cost?.[i] ?? 0.0006, data: t }));
  balance = +(balance - tasks.reduce((n, t) => n + t.cost, 0)).toFixed(6);
  clock += 1000;
  return json({ status_code: 20000, cost: tasks.reduce((n, t) => n + t.cost, 0), tasks });
};
const post = (fetchImpl, keywords, extra = {}) => dfsFetch("https://api.dataforseo.com/v3/serp/google/maps/task_post", { method: "POST", headers: {}, body: JSON.stringify(keywords.map((k) => ({ keyword: k, depth: 100, ...extra }))) }, { fetchImpl });

// one run: two clients' keywords in one POST, the second charged double
await runScope({ client: "c1", action: "Check now", label: "Check now: 2 keywords", source: "person" }, async () => {
  await withDfsContext({ tasks: [{ client: "c1", what: "plumber naples" }, { client: "c2", what: "roofer naples" }] }, () => post(dfs({ cost: [0.0006, 0.0014] }), ["plumber naples", "roofer naples"]));
});
let list = ledger.rows({ month: "2026-10" });
assert.equal(list.total, 2, "one row per task");
const r1 = list.rows.find((r) => r.what === "plumber naples");
const r2 = list.rows.find((r) => r.what === "roofer naples");
assert.equal(r1.client, "c1");
assert.equal(r2.client, "c2", "each task says whose it is");
assert.equal(r1.feature, "map-pack");
assert.equal(r1.source, "person");
near(r1.expected, 0.0006);
near(r1.charged, 0.0006);
near(r2.charged, 0.0014);
assert.equal(r2.status, "ok");
assert.equal(ledger.rows({ month: "2026-10", flaggedOnly: true }).total, 1, "only the double charge is red");
assert.equal(ledger.rows({ flaggedOnly: true }).rows[0].id, r2.id);
assert.equal(r1.taskId, "task-0");
// the run: the balance read before and after, the drop equal to what was charged
let runs = ledger.runs({});
assert.equal(runs.length, 1);
assert.equal(runs[0].calls, 2);
near(runs[0].charged, 0.002);
assert.equal(runs[0].balanceBefore, 10);
near(runs[0].balanceAfter, 9.998);
assert.equal(runs[0].shared, false);
assert.equal(runs[0].flags.dropOverCharged, false, "the balance fell by exactly what was charged");
assert.equal(runs[0].flags.overExpected, true, "the run charged 0.002 against 0.0012 expected");
assert.equal(reads.length, 2, "one balance read before, one after");
ok("the wrapper writes one row per task (client, feature, source, expected, charged) and the run's balance before and after");

// an open run keeps calls 0 / charged 0 on its row until it ends: openProgress counts what it has bought so far (the top bar's circle)
await runScope({ client: "c1", label: "Map grid: open run" }, async () => {
  await post(dfs(), ["x", "y", "z"]);
  const open = ledger.runs({}).filter((r) => r.endedAt == null);
  assert.equal(open.length, 1);
  assert.equal(open[0].calls, 0, "the row itself knows nothing yet");
  const p = ledger.openProgress([open[0].id]).get(open[0].id);
  assert.equal(p.calls, 3);
  near(p.charged, 0.0018);
  assert.ok(p.lastAt > 0);
});
ok("openProgress: an open run's calls, charge and last call, counted from the calls written down");

// the device a task was posted for is kept on its row (a paid check never stored is filed on the right device); rows without one say null
await runScope({ client: "c1", label: "device rows" }, async () => {
  await post(dfs(), ["phone kw"], { device: "mobile" });
  await post(dfs(), ["computer kw"], { device: "desktop" });
  await post(dfs(), ["no device kw"]);
});
{
  const devs = Object.fromEntries(ledger.rows({}).rows.filter((r) => ["phone kw", "computer kw", "no device kw"].includes(r.what)).map((r) => [r.what, r.device]));
  assert.deepEqual(devs, { "phone kw": "mobile", "computer kw": "desktop", "no device kw": null });
}
{
  // A ledger kept before the column existed opens, and gains it.
  const { DatabaseSync } = await import("node:sqlite");
  const old = new DatabaseSync(":memory:");
  old.exec("CREATE TABLE dfs_call (id TEXT PRIMARY KEY, at INTEGER NOT NULL, month TEXT NOT NULL, client TEXT NOT NULL, feature TEXT NOT NULL, action TEXT, endpoint TEXT NOT NULL, queue TEXT NOT NULL DEFAULT '', task_id TEXT, what TEXT NOT NULL DEFAULT '', depth INTEGER, source TEXT NOT NULL, source_detail TEXT, expected REAL, estimate INTEGER NOT NULL DEFAULT 0, charged REAL NOT NULL, status TEXT NOT NULL, run_id TEXT, over INTEGER NOT NULL DEFAULT 0)");
  old.exec("INSERT INTO dfs_call (id, at, month, client, feature, endpoint, source, charged, status) VALUES ('old1', 1000, '2026-10', 'c1', 'google-check', '/v3/serp', 'schedule', 0.0006, 'ok')");
  const l2 = openSpendLedger(old, { now: () => clock, log: { warn() {} } });
  assert.equal(l2.rows({}).rows[0].device, null, "an old row has no device");
}
ok("the device a task was posted for is kept on its ledger row; an older ledger gains the column");

// the call itself is untouched: the same Response comes back and can be read
const res = await runScope({ client: "c1" }, () => post(dfs(), ["a"]));
assert.equal((await res.json()).tasks[0].id, "task-0");
ok("the wrapper hands back the answer as it came");

// a free read is not a purchase; a balance read is not spend
const before = ledger.rows({}).total;
await dfsFetch("https://api.dataforseo.com/v3/serp/google/maps/task_get/advanced/abc", { method: "GET" }, { fetchImpl: async () => json({ tasks: [{ id: "abc", cost: 0 }] }) });
await dfsFetch("https://api.dataforseo.com/v3/appendix/user_data", { headers: {} }, { fetchImpl: async () => json({ tasks: [{ result: [{ money: { balance: 5 } }] }] }) });
assert.equal(ledger.rows({}).total, before, "task_get and user_data are free: nothing recorded");
ok("a free read (a task answer, the balance) is not recorded as spend");

// who asked: Claude's MCP tool, from the context
await withDfsContext({ source: "claude-mcp", sourceDetail: "grid_scan" }, () => runScope({ client: "c1", source: "schedule" }, () => post(dfs(), ["from claude"])));
const claude = ledger.rows({ source: "claude-mcp" });
assert.equal(claude.total, 1);
assert.equal(claude.rows[0].sourceDetail, "grid_scan");
assert.equal(ledger.runs({ source: "claude-mcp" }).length, 1, "the run says who asked too");
ok("who asked: a request's source stands over a pass's default");

// a call outside any run marks the runs that overlap as shared
let release;
const gate = new Promise((r) => (release = r));
const slow = async (url, init) => {
  await gate;
  return dfs()(url, init);
};
const A = runScope({ client: "c1" }, () => post(slow, ["slow"]));
await new Promise((r) => setTimeout(r, 10));
await post(dfs(), ["outside any run"]); // no run: lands inside A's window
release();
await A;
const shared = ledger.runs({ limit: 1 })[0];
assert.equal(shared.shared, true, "a call outside any run landed while the run was open");
assert.equal(shared.flags.dropOverCharged, false, "so it is not judged");
ok("a call outside any run makes the open run shared");

// failures: charged or not, and retried
const failing = async (url, init) => json({ status_code: 20000, cost: 0.0006, tasks: JSON.parse(init.body).map(() => ({ id: "f1", status_code: 40501, status_message: "bad", cost: 0.0006 })) });
await runScope({ client: "c1" }, () => post(failing, ["will fail"]));
const failedCharged = ledger.rows({ status: "failed-charged" });
assert.equal(failedCharged.total, 1, "failed but still charged");
assert.equal(failedCharged.rows[0].charged, 0.0006);
const down = async () => {
  throw new Error("network down");
};
await assert.rejects(() => runScope({ client: "c1" }, () => post(down, ["no network"])), /network down/, "the call fails exactly as it did");
const failedFree = ledger.rows({ status: "failed-not-charged" });
assert.equal(failedFree.total, 1);
assert.equal(failedFree.rows[0].charged, 0);
// the same thing again, working: "retried"
await runScope({ client: "c1" }, async () => {
  await post(down, ["flaky"]).catch(() => {});
  await post(dfs(), ["flaky"]);
});
assert.equal(ledger.rows({ status: "retried" }).total, 1, "the same ask that failed in this run and then worked is a retry");
ok("failed-but-charged, failed-not-charged and retried");

// an LLM Responses task is charged for its tokens when it is read back: the difference goes on as one more row
await runScope({ client: "c1" }, () => dfsFetch("https://api.dataforseo.com/v3/ai_optimization/claude/llm_responses/task_post", { method: "POST", body: JSON.stringify([{ user_prompt: "who is best?", model_name: "claude-haiku-4-5" }]) }, { fetchImpl: async () => json({ status_code: 20000, tasks: [{ id: "llm-1", status_code: 20100, cost: 0.0002 }] }) }));
await dfsFetch("https://api.dataforseo.com/v3/ai_optimization/claude/llm_responses/task_get/llm-1", { method: "GET" }, { fetchImpl: async () => json({ tasks: [{ id: "llm-1", status_code: 20000, cost: 0.0002, result: [{ money_spent: 0.0215 }] }] }) });
const llm = ledger.rows({ q: "llm-1" });
assert.equal(llm.total, 2, "the post's row and the read-back's");
near(llm.charged, 0.0215, "together they add up to what the answer says was spent");
await dfsFetch("https://api.dataforseo.com/v3/ai_optimization/claude/llm_responses/task_get/llm-1", { method: "GET" }, { fetchImpl: async () => json({ tasks: [{ id: "llm-1", status_code: 20000, cost: 0.0002, result: [{ money_spent: 0.0215 }] }] }) });
assert.equal(ledger.rows({ q: "llm-1" }).total, 2, "reading it again adds nothing");
assert.equal(ledger.rows({ q: "llm-1" }).rows.find((r) => r.endpoint.includes("llm_responses/task_post")).estimate, true, "the post's price was an estimate: not judged");
ok("an LLM Responses charge that arrives on the read-back is added once");

// a failed ledger write never fails the call
const prior = ledger.hooks();
setSpendHooks({ ...prior, record() { throw new Error("disk full"); }, beforeCall() { throw new Error("balance unreadable"); } });
const survived = await post(dfs(), ["ledger is broken"]);
assert.equal((await survived.json()).tasks.length, 1, "the answer still comes back");
setSpendHooks({ ...prior, beginRun() { throw new Error("cannot open"); }, endRun() { throw new Error("cannot close"); } });
await assert.doesNotReject(() => runScope({ client: "c1" }, () => post(dfs(), ["no run row"])));
setSpendHooks(prior);
ok("a failed ledger write (the row, the run, the balance) never fails the DataForSEO call");

// a run that bought nothing leaves no row and reads no balance
const readsBefore = reads.length;
const runsBefore = ledger.runs({}).length;
await runScope({ client: "c1", label: "an empty pass" }, async () => {});
assert.equal(reads.length, readsBefore, "no paid call: no balance read");
assert.equal(ledger.runs({}).length, runsBefore, "and no run row");
ok("a run with no paid call costs nothing and leaves no trace");

// the balance log, top-ups and the unexplained, from real readings
const log = ledger.balances(0, Date.now() + 1e12);
assert.ok(log.length >= 4, "every real reading is kept");
const ivl = ledger.intervals(0, Date.now() + 1e12);
assert.ok(ivl.every((i) => i.unexplained >= 0 && i.topUp >= 0));
ok("the balance log keeps every reading");

// month totals from the store (SQL), per client and feature
const a = ledger.agg("2026-10");
assert.ok(a.c1.calls >= 1 && a.c2.calls === 1);
near(a.c2.charged, 0.0014);
assert.equal(a.c2.flagged, 1);
const cf = ledger.groups("2026-10", "clientFeature");
assert.ok(cf.some((g) => g.client === "c2" && g.feature === "map-pack"));
const ci = ledger.chargedItems(0, Date.now() + 1e12);
assert.ok(ci.every((x) => typeof x.month === "string" && x.charged >= 0));
ok("month totals per client, feature and source from the store");

// LinkMap's own calls (contract §17, proposed): idempotent by task id, subtracted from the unexplained
const rep = ledger.reportExternal([
  { taskId: "lm-1", at: new Date(clock).toISOString(), client: "c1", feature: "google-check", endpoint: "/v3/serp/google/organic/task_post", charged: 0.006, jobId: "job-9" },
  { taskId: "lm-2", at: clock, client: "c1", feature: "nonsense", endpoint: "/v3/serp/google/maps/task_post", charged: 0.0006 },
  { taskId: "", at: clock, charged: 1 },
  { taskId: "lm-3", at: clock, charged: -1 },
]);
assert.equal(rep.accepted, 2);
assert.equal(rep.rejected.length, 2);
const again = ledger.reportExternal([{ taskId: "lm-1", at: clock, client: "c1", feature: "google-check", endpoint: "/v3/serp/google/organic/task_post", charged: 0.006, jobId: "job-9" }]);
assert.equal(again.accepted, 0);
assert.equal(again.duplicates, 1, "the same task id twice counts once");
const lm = ledger.rows({ source: "linkmap-reported" });
assert.equal(lm.total, 2);
assert.equal(lm.rows.find((r) => r.taskId === "lm-1").sourceDetail, "job-9");
assert.equal(lm.rows.find((r) => r.taskId === "lm-2").feature, "map-pack", "an unknown feature is read from the endpoint");
assert.equal(ledger.linkmapReportOn(), false, "the switch is OFF until LinkMap agrees");
ledger.setLinkmapReport(true);
assert.equal(ledger.linkmapReportOn(), true);
ok("LinkMap's reports: idempotent by task id, tagged linkmap-reported with its job id, behind a switch that starts OFF");

// the context travels through awaits and does not leak
assert.deepEqual(dfsContext(), {});
await withDfsContext({ client: "c9" }, async () => {
  await new Promise((r) => setTimeout(r, 1));
  assert.equal(dfsContext().client, "c9");
});
assert.equal(dfsContext().client, undefined);
ok("the context follows the work and nothing else");

setSpendHooks(null);
console.log("spend ledger: all checks passed");
