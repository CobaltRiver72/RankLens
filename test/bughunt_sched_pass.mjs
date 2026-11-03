// Bug hunt 2026-11-02, the scheduled passes (server/rankScheduler.mjs, companion/providers/dataforseo.mjs). Throwaway data only: a fake vault, a fake
// DataForSEO, a fake clock, a fake spend ceiling. Nothing here can call or buy anything.
//   1. one wait for the whole Google pass (not 45 minutes per group); a task still open when it runs out is left pending, not failed
//   2. a posted, unread organic task is never bought again (also on "check now")
//   3. "failing" lists only keywords tracked now; a keyword started again does not inherit the failures from before its stop
//   4. a throw in the Maps pass does not skip the passes after it
//   5. competitor pulls: a refusal backs off a day and does not block the others; a pull stopped part-way is not "done"
//   6. the provider: a refused task is an error at once (never polled), and a pass with no wait left still asks each task once
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_sched_pass.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";
import { serpCheck, businessInfo } from "../companion/providers/dataforseo.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const MIN = 60_000;
const DAY = 86_400_000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bughunt-sched-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;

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
const kw = (projectId, query, extra = {}) => ({ id: `${projectId}|${query}`, projectId, query, status: "active", location: "Naples, FL", ...extra });
const spendOk = { async reserve() { return { ok: true }; } };
const organic = (order) => order.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/p/` }));

// --- 1 + 2: one wait for the pass; a still-open task stays pending and is not bought twice ---------------------------------------------------
{
  let clock = Date.parse("2026-11-02T06:00:00Z");
  const cities = ["Naples, FL", "Miami, FL", "Tampa, FL", "Orlando, FL", "Jacksonville, FL", "Sarasota, FL"];
  const vault = fakeVault({
    project: [{ id: "c1", name: "C One", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 } }],
    trackedKeyword: cities.map((c, i) => kw("c1", `ppf ${i}`, { location: c })),
    serpCheck: [],
  });
  const asked = [];
  const budgets = [];
  let waitedMs = 0;
  // A slow queue: each group's answers take 4 minutes. A caller that waits less than that gets "timed out" for every task of the group.
  const serp = async (items, hooks = {}) => {
    asked.push(...items.map((i) => i.keyword));
    budgets.push(hooks.deadlineMs);
    const wait = typeof hooks.deadlineMs === "number" ? hooks.deadlineMs : 45 * MIN;
    hooks.onPosted?.(items.map((it) => ({ id: it.id, taskId: `T-${it.keyword}` })));
    const slow = wait < 4 * MIN;
    const spent = slow ? wait : 4 * MIN;
    clock += spent;
    waitedMs += spent;
    const out = items.map((it) => (slow
      ? { id: it.id, keyword: it.keyword, taskId: `T-${it.keyword}`, items: [], itemTypes: [], error: "Timed out waiting for DataForSEO (still not answered). The answer stays retrievable there, free, for 30 days." }
      : { id: it.id, keyword: it.keyword, taskId: `T-${it.keyword}`, checkedAt: clock, items: organic(["rival.example", "client.example"]), itemTypes: ["organic"] }));
    for (const r of out) hooks.onItem?.(r);
    return out;
  };
  serp.available = () => true;
  serp.poll = async () => {};
  const sched = createRankScheduler({ vault, store, spend: spendOk, serp, stateFile: path.join(dir, "s1.json"), now: () => clock });

  const r1 = await sched.run();
  assert.equal(asked.length, 6, "every group is still posted (paid, written down)");
  assert.ok(budgets.every((b) => typeof b === "number"), `each group is told how long it may wait: ${budgets}`);
  assert.ok(waitedMs <= 10 * MIN, `the whole pass waited ${waitedMs / MIN} minutes: one budget for all groups, not one per group`);
  assert.equal(r1.checked, 2, "the two groups that fit in the budget were answered");
  assert.equal(r1.failed, 0, "a task still open is not a failed check");
  assert.equal(r1.pending, 4, "the other four are counted as pending");
  assert.equal(store.failedChecks("c1").size, 0, "nothing was stored as an errored check (it would hold the keyword back and count as a failure)");
  const pendingNow = store.pendingListTasks("organic");
  assert.equal(pendingNow.length, 4, "the four open tasks stay in the ledger to be read, free, by a later pass");

  // 2. the next pass (15 minutes on): the answered ones are not due, the four pending ones must NOT be posted again.
  clock += 15 * MIN;
  asked.length = 0;
  const r2 = await sched.run();
  assert.equal(asked.length, 0, `a posted task whose answer is not read yet is never bought again: ${asked}`);
  assert.equal(r2.due, 0);
  assert.equal((await sched.preview({ force: true })).due, 2, "'check now' buys only the two that were answered: the four still on their way (free) are left alone");
  // A day and a bit later with the task still unanswered at DataForSEO: it has plainly been lost, the keyword may be bought again.
  clock += DAY + 2 * 3_600_000;
  assert.ok((await sched.preview()).due >= 4, "after a day with no answer the keyword is due again");
  ok("the Google pass waits once for all its groups; a task still open stays pending (not failed) and is never bought twice");
}

// --- 3. "failing": only keywords tracked now; a restart of tracking clears the old failures ------------------------------------------------------
{
  const clock = Date.parse("2026-11-02T06:00:00Z");
  const vault = fakeVault({
    project: [{ id: "c3", name: "C Three", client: "https://c3.example/", rankSchedule: { cadence: "daily", depth: 20 } }],
    trackedKeyword: [kw("c3", "live one"), kw("c3", "retired one", { status: "retired", stoppedAt: clock - DAY }), kw("c3", "started again", { stoppedAt: clock - 2 * 3_600_000 })],
    serpCheck: [],
  });
  const base = { projectId: "c3", locationName: "Naples,Florida,United States", device: "desktop", depth: 20 };
  store.addCheck({ ...base, keyword: "live one", id: "f-live", checkedAt: clock - 5 * 3_600_000, error: "boom" }, "schedule");
  store.addCheck({ ...base, keyword: "retired one", id: "f-ret", checkedAt: clock - 5 * 3_600_000, error: "boom" }, "schedule");
  // failed 5 hours ago, tracking stopped and started again 2 hours ago: that failure belongs to the earlier life of the keyword.
  store.addCheck({ ...base, keyword: "started again", id: "f-again", checkedAt: clock - 5 * 3_600_000, error: "boom" }, "schedule");
  const sched = createRankScheduler({ vault, store, spend: spendOk, serp: async () => [], stateFile: path.join(dir, "s3.json"), now: () => clock });
  const p = await sched.preview();
  assert.deepEqual(p.failing.map((f) => f.keyword).sort(), ["live one"], "a retired keyword's failures are not listed, nor one from before a stop");
  assert.equal(p.due, 1, "the keyword started again is due now (its old failure does not hold it); 'live one' waits out its day");
  ok("failing lists only keywords tracked now; a keyword started again does not inherit its old failures");
}

// --- 4. a throw in the Maps pass does not skip the passes after it -------------------------------------------------------------------------------
{
  let clock = Date.parse("2026-11-02T06:00:00Z");
  const vault = fakeVault({
    project: [{ id: "c4", name: "C Four", client: "https://c4.example/", rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true } }],
    trackedKeyword: [kw("c4", "ppf naples")],
    serpCheck: [],
  });
  const serp = async (items, hooks = {}) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: organic(["client.example"]), itemTypes: ["organic"] }));
  serp.available = () => true;
  const maps = Object.assign(async () => [], { available() { throw new Error("maps provider exploded"); } });
  const ran = [];
  const sched = createRankScheduler({
    vault, store, spend: spendOk, serp, maps,
    gbp: { async run() { ran.push("gbp"); } },
    shots: { async run() { ran.push("shots"); } },
    stateFile: path.join(dir, "s4.json"), now: () => clock, log: { warn() {}, log() {} },
  });
  const r = await sched.run();
  assert.match(r.mapsError, /exploded/, "the throw is written on the run");
  assert.deepEqual(ran, ["gbp", "shots"], "the Business Profile reads and the screenshots still ran");
  assert.equal(r.checked, 1, "and the Google checks before it were kept");
  ok("a throw in the Maps pass is recorded and the later passes still run");
}

// --- 5. competitor pulls ------------------------------------------------------------------------------------------------------------------------
{
  let clock = Date.parse("2026-11-02T06:00:00Z");
  const comp = (d) => ({ domain: d, chosenBy: "user", since: 1 });
  const vault = fakeVault({
    project: [{ id: "c5", name: "C Five", client: "https://c5.example/", competitorPulls: { cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false } }],
    trackedKeyword: [{ id: "c5|a", projectId: "c5", query: "a", status: "active", competitors: [comp("refused.example"), comp("partial.example"), comp("fine.example")] }],
    serpCheck: [],
  });
  const calls = [];
  const pullCompetitor = async (o) => {
    calls.push(o.competitor);
    if (o.competitor === "refused.example") return { ok: false, stopped: "DataForSEO: Access denied (40101)" };
    if (o.competitor === "partial.example") return { ok: true, rows: 3, stopped: "DataForSEO: Internal Error (50000)" };
    store.beginImport({ id: `imp-${calls.length}`, project: o.project, competitor: o.competitor, tool: o.source, report: "backlinks", source: "api", now: clock });
    store.commitImport(`imp-${calls.length}`);
    return { ok: true, rows: 10 };
  };
  const sched = createRankScheduler({ vault, store, spend: spendOk, serp: null, pullCompetitor, stateFile: path.join(dir, "s5.json"), now: () => clock });
  const r1 = await sched.run();
  assert.deepEqual(calls.sort(), ["fine.example", "partial.example", "refused.example"], "one competitor's refusal does not end the pass for the others");
  assert.equal(r1.pulls.done, 1, "a pull that stopped part-way is not 'done'");
  assert.equal(r1.pulls.refused, 1);
  assert.equal(r1.pulls.partial, 1);
  assert.equal(r1.pulls.stopped, undefined, "a provider refusal is not a spend-ceiling stop");
  calls.length = 0;
  clock += 15 * MIN;
  await sched.run();
  assert.deepEqual(calls, [], "the refused and the partial one wait a day (no re-ask every 15 minutes)");
  clock += DAY;
  await sched.run();
  assert.ok(calls.includes("refused.example"), "and are tried again after it");
  ok("competitor pulls: a refusal backs off a day and does not block the others; a part-way pull is not done");
}

// --- 6. the provider ------------------------------------------------------------------------------------------------------------------------------
{
  const realFetch = globalThis.fetch;
  const gets = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/serp/google/organic/task_post")) {
      return Response.json({ status_code: 20000, tasks: JSON.parse(init.body).map((_, i) => (i === 1 ? { id: "REJ", status_code: 40501, status_message: "Invalid Field: location" } : { id: `T${i}`, status_code: 20100, cost: 0.0012 })) });
    }
    const m = /\/organic\/task_get\/advanced\/(T\d+)$/.exec(u);
    if (m) {
      gets.push(m[1]);
      // T0 is ready, T2 is still queued.
      if (m[1] === "T0") return Response.json({ status_code: 20000, tasks: [{ id: "T0", status_code: 20000, result: [{ keyword: "k", items: [{ type: "organic", rank_group: 1, rank_absolute: 1, domain: "a.com", url: "https://a.com/" }] }] }] });
      return Response.json({ status_code: 20000, tasks: [{ id: m[1], status_code: 40602, status_message: "Task In Queue" }] });
    }
    if (u.endsWith("/business_data/google/my_business_info/task_post")) {
      return Response.json({ status_code: 20000, tasks: [{ id: "B0", status_code: 40501, status_message: "Invalid Field: cid" }] });
    }
    return Response.json({}, { status: 404 });
  };
  try {
    const items = ["one", "two", "three"].map((k, i) => ({ id: `i${i}`, keyword: k, location: "Alpharetta,Georgia,United States", device: "desktop", depth: 20 }));
    const posted = [];
    const seen = [];
    const t0 = Date.now();
    // deadlineMs 0: no wait left in this pass.
    const out = await serpCheck(items, { login: "l", password: "p", deadlineMs: 0, onPosted: (t) => posted.push(...t.map((x) => x.taskId)), onItem: (r) => seen.push(r.id) });
    assert.ok(Date.now() - t0 < 3000, "no initial pause and no waiting when the pass has no wait left");
    assert.deepEqual(posted, ["T0", "T2"], "a task DataForSEO refused is not written down as a posted task");
    assert.match(out[1].error, /did not accept the task \(40501: Invalid Field: location\)/, "DataForSEO's own words");
    assert.equal(out[1].taskId, undefined);
    assert.ok(!gets.includes("REJ"), "the refused task is never polled");
    assert.equal(out[0].error, undefined, "a task that is already answered is read even with no wait left (asked once)");
    assert.equal(out[0].items.length, 1);
    assert.match(out[2].error, /^Timed out waiting for DataForSEO/, "an open one is a timeout that keeps its task id");
    assert.equal(out[2].taskId, "T2");
    assert.deepEqual(seen.sort(), ["i0", "i1", "i2"], "all three reported once");
    const biz = await businessInfo([{ id: "b1", cid: "123" }], { login: "l", password: "p" });
    assert.equal(biz[0].ok, false);
    assert.match(biz[0].error, /did not accept the task \(40501/, "a refused Business Data task is an error at once too");
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("provider: a refused task is an error at once and never polled; with no wait left each task is asked once; Business Data the same");
}

store.close();
console.log("bughunt_sched_pass checks passed");
fs.rmSync(dir, { recursive: true, force: true });
