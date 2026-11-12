// Long paid checks on DataForSEO's standard queue survive a server restart, and show their progress (docs/LOCAL-AND-AI-PLAN.md, L2 / R):
//   - the map grid: each point's task id is written down when posted, each answer is saved as it arrives (a partial scan shows its dots), progress is
//     readable, and after a restart the open tasks are polled again WITHOUT buying anything twice;
//   - scheduled map and Local Finder checks: the same ledger and resume;
//   - the provider's post / poll halves.
// A fake DataForSEO and a fake spend ceiling only. Run: node test/restart_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { finderPoll, finderPost, mapsPoll, mapsPost } from "../companion/providers/dataforseo.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGridScanner, scanSummary } from "../server/gridScanner.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-restart-"));
const MIN = 60_000;
const realFetch = globalThis.fetch;
const P = { id: "p1", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", homePoint: { lat: 26.14, lng: -81.79, cid: "42", source: "manual", confirmedAt: 1 }, mapGrid: { size: 5, spacingMiles: 1, zoom: 14 } };
const answerFor = (item) => ({ id: item.id, keyword: item.keyword, checkedAt: Date.now(), items: [{ type: "maps", rankGroup: 1, title: "Rival", cid: "9" }, { type: "maps", rankGroup: 2, title: "So Fresh Test Detailers", cid: "42", domain: "sofresh.invalid" }, ...[3, 4, 5].map((n) => ({ type: "maps", rankGroup: n, title: `Other ${n}`, cid: `o${n}` }))], itemTypes: ["maps"] }); // five businesses: fewer is a thin answer
const open = async (name) => (await openMarketStore(path.join(dir, name))).store;
const never = () => new Promise(() => {});

// --- the provider's two halves ---------------------------------------------------------------------------------------------------------------
{
  const calls = [];
  const state = new Map(); // taskId → rounds until ready
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ u, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith("/serp/google/maps/task_post")) return Response.json({ status_code: 20000, tasks: JSON.parse(init.body).map((_, i) => (i === 2 ? { id: "REJ", status_code: 40501, status_message: "Invalid Field" } : { id: `M${i}`, status_code: 20100 })) });
    const m = /\/maps\/task_get\/advanced\/(M\d+)$/.exec(u);
    if (m) {
      const n = (state.get(m[1]) ?? 0) + 1;
      state.set(m[1], n);
      const lag = { M0: 1, M1: 3, M3: 99 }[m[1]] ?? 1;
      if (n < lag) return Response.json({ status_code: 20000, tasks: [{ id: m[1], status_code: 40602, status_message: "Task In Queue." }] });
      if (lag === 99) return Response.json({ status_code: 20000, tasks: [{ id: m[1], status_code: 40602 }] });
      return Response.json({ status_code: 20000, tasks: [{ id: m[1], status_code: 20000, result: [{ items: [{ type: "maps_search", rank_group: 1, title: "X", cid: "1" }] }] }] });
    }
    return Response.json({ status_code: 40400 }, { status: 404 });
  };
  try {
    const items = [0, 1, 2, 3].map((i) => ({ id: `${i}:0`, keyword: "k", locationCoordinate: "26.1,-81.7,14z", device: "desktop" }));
    const posted = await mapsPost(items, { login: "l", password: "p" });
    assert.deepEqual(posted.map((p) => [p.id, p.taskId ?? null, !!p.error]), [["0:0", "M0", false], ["1:0", "M1", false], ["2:0", null, true], ["3:0", "M3", false]], "a task DataForSEO rejected (an id but not 20100) is an error, not a task to wait for");
    assert.equal(calls.filter((c) => c.u.endsWith("/task_post")).length, 1, "100 to a POST");
    const got = [];
    const t0 = Date.now();
    await mapsPoll(posted.filter((p) => p.taskId).map((p) => ({ id: p.id, taskId: p.taskId, item: items.find((i) => i.id === p.id) })), { login: "l", password: "p", deadline: Date.now() + 400, initialDelayMs: 0, delayMs: 10 }, (r) => got.push([r.id, r.error ? "error" : "ok", r.taskId]));
    assert.deepEqual(got.map((g) => g[0]).sort(), ["0:0", "1:0", "3:0"]);
    assert.equal(got.find((g) => g[0] === "0:0")[1], "ok");
    assert.equal(got.findIndex((g) => g[0] === "0:0") < got.findIndex((g) => g[0] === "1:0"), true, "each answer is handed over AS IT ARRIVES, not at the end");
    assert.equal(got.find((g) => g[0] === "3:0")[1], "error", "a task still open at the deadline is an error that says its answer stays retrievable");
    assert.ok(Date.now() - t0 < 5000);
    assert.equal(got.every((g) => g[2]), true, "the task id travels with every result");
    // the Local Finder halves hit their own endpoint
    calls.length = 0;
    await finderPost([{ id: "0", keyword: "k", locationName: "Naples,Florida,United States", device: "desktop" }], { login: "l", password: "p" }).catch(() => {});
    assert.ok(calls[0].u.endsWith("/serp/google/local_finder/task_post"));
    assert.equal(typeof finderPoll, "function");
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("provider: tasks are posted 100 to a POST with their ids returned; a rejected task is an error; polling hands each answer over as it arrives and gives up (saying the answer stays retrievable) at the deadline");
}

// --- the grid: progress, points saved as they arrive ----------------------------------------------------------------------------------------
let scanId;
{
  const store = await open("g1.sqlite");
  let clock = Date.parse("2026-10-08T10:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  let released;
  const gate = new Promise((r) => (released = r));
  const posts = [];
  const maps = Object.assign(async () => assert.fail("the one-call path must not be used when post / poll exist"), {
    available: () => true,
    post: async (items) => (posts.push(items.length), items.map((it) => ({ id: it.id, taskId: `TK-${it.id}` }))),
    poll: async (tasks, opts, onResult) => {
      assert.equal(tasks.length, 25);
      for (const t of tasks.slice(0, 10)) await onResult({ ...answerFor(t.item), taskId: t.taskId });
      await gate;
      for (const t of tasks.slice(10)) await onResult({ ...answerFor(t.item), taskId: t.taskId });
    },
  });
  const grid = createGridScanner({ preflight: false, store, spend, maps, now: () => clock, log: { warn() {} } });
  const r = await grid.start(P, ["auto detailing"], {}, {});
  assert.equal(r.ok, true);
  scanId = r.started[0].id;
  await new Promise((res) => setTimeout(res, 50));
  clock += 2 * MIN + 5000;
  let sc = store.scanById("p1", scanId);
  assert.equal(sc.status, "running");
  assert.deepEqual([sc.progress.answered, sc.progress.failed, sc.progress.total], [10, 0, 25], "10 of 25 points answered");
  assert.equal(store.scanProgress(sc, clock).elapsedMs, 2 * MIN + 5000, "running for 2:05");
  assert.equal(scanSummary(store, sc).points.length, 10, "a partial scan already shows its dots");
  assert.equal(store.gridTasksOf(scanId, "pending").length, 15);
  assert.equal(store.gridTasksOf(scanId, "done").length, 10);
  assert.equal(store.scansOf("p1")[0].progress.answered, 10, "the list carries it too");
  assert.equal(posts.length, 1);
  assert.equal(reserved.length, 1);
  released();
  await grid.idle();
  sc = store.scanById("p1", scanId);
  assert.equal(sc.status, "done");
  assert.equal(sc.progress, undefined, "no progress once it is over");
  assert.equal(scanSummary(store, sc).points.length, 25);
  assert.equal(store.gridTasksOf(scanId, "pending").length, 0);
  ok("grid progress: the task ids are written down when posted, each point is saved as its answer arrives (10 of 25 are on the map while 15 wait), progress and elapsed time are readable, and it closes when all are in");
}

// --- a restart in the middle: resumed, nothing bought twice ------------------------------------------------------------------------------------
{
  const file = "g2.sqlite";
  let store = await open(file);
  let clock = Date.parse("2026-10-08T10:00:00Z");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const postedIds = [];
  const mapsA = Object.assign(async () => assert.fail("one-call path"), {
    available: () => true,
    post: async (items) => (postedIds.push(...items.map((i) => i.id)), items.map((it) => ({ id: it.id, taskId: `TK-${it.id}` }))),
    poll: async (tasks, opts, onResult) => {
      for (const t of tasks.slice(0, 10)) await onResult({ ...answerFor(t.item), taskId: t.taskId });
      await never(); // the process dies here
    },
  });
  const gridA = createGridScanner({ preflight: false, store, spend, maps: mapsA, now: () => clock, log: { warn() {} } });
  const r = await gridA.start(P, ["ceramic coating"], {}, {});
  const id = r.started[0].id;
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(store.scanById("p1", id).progress.answered, 10);
  store.close(); // the old process is gone
  clock += 20 * MIN;
  store = await open(file); // the new one opens the same database
  assert.equal(store.scanById("p1", id).status, "running", "still running: nothing failed it");
  const polled = [];
  const mapsB = Object.assign(async () => assert.fail("one-call path"), {
    available: () => true,
    post: async () => assert.fail("a restart must not buy the checks again"),
    poll: async (tasks, opts, onResult) => {
      polled.push(...tasks.map((t) => t.taskId));
      assert.equal(opts.initialDelayMs, 0, "the open tasks are asked at once");
      assert.equal(opts.deadline, Date.parse("2026-10-08T10:00:00Z") + 45 * MIN, "the 45 minutes count from when they were posted");
      for (const t of tasks.slice(0, 14)) await onResult({ ...answerFor(t.item), taskId: t.taskId });
      await onResult({ id: tasks[14].id, error: "The task failed at DataForSEO", taskId: tasks[14].taskId });
    },
  });
  const gridB = createGridScanner({ preflight: false, store, spend, maps: mapsB, now: () => clock, log: { warn() {} } });
  const out = await gridB.resume(async () => [P]);
  assert.deepEqual(out, { resumed: 1, finished: 0, failed: 0 });
  assert.equal((await gridB.start(P, ["ceramic coating"], {}, {})).started.length, 0, "while it is resumed, the same keyword can't be started again (and bought)");
  await gridB.idle();
  assert.equal(polled.length, 15, "exactly the 15 open tasks were polled");
  assert.deepEqual(polled.sort(), postedIds.filter((x) => !store.scanPoints(id).points.slice(0, 0).length).map((x) => `TK-${x}`).filter((t) => polled.includes(t)).sort());
  const sc = store.scanById("p1", id);
  assert.equal(sc.status, "partial", "one point's task failed: it is flagged, the rest stand");
  const pts = store.scanPoints(id).points;
  assert.equal(pts.length, 25);
  assert.equal(pts.filter((p) => p.suspect).length, 1);
  assert.match(sc.error, /1 of 25 points had no usable answer/);
  assert.equal(reserved.length, 1, "the restart reserved nothing and posted nothing");
  assert.equal(postedIds.length, 25);
  ok("restart mid-scan: the scan stays running, the new process polls exactly the 15 open tasks (nothing bought again), a failed task flags only its point, and the same keyword can't be started while it resumes");
}

// --- resume edge cases -----------------------------------------------------------------------------------------------------------------------
{
  const store = await open("g3.sqlite");
  let clock = Date.parse("2026-10-08T10:00:00Z");
  const spend = { async reserve() { return { ok: true }; } };
  const mk = (id, over = {}) => store.createScan({ id, client: "p1", keyword: `kw ${id}`, center: { lat: 26.14, lng: -81.79 }, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: clock - 50 * MIN, cost: 0.015, ...over });
  // 1: stopped before anything was posted
  mk("s_none");
  // 2: some points saved, no tasks left
  mk("s_points");
  store.addGridPoints("s_points", [{ row: 0, col: 0, lat: 26.2, lng: -81.8, rank: 2, top: ["9", "42"] }], [{ key: "42", title: "x", domain: null }]);
  // 3: open tasks, but past the 45 minutes (posted 50 minutes ago): one answer is still there, the rest time out
  mk("s_old");
  store.addGridTasks("s_old", [{ row: 0, col: 0, taskId: "A" }, { row: 0, col: 1, taskId: "B" }], clock - 50 * MIN);
  // 4: the client was trashed / deleted
  mk("s_gone", { client: "gone" });
  store.addGridTasks("s_gone", [{ row: 0, col: 0, taskId: "C" }], clock - 5 * MIN);
  const maps = Object.assign(async () => assert.fail("one-call"), {
    available: () => true,
    post: async () => assert.fail("must not buy"),
    poll: async (tasks, opts, onResult) => {
      assert.ok(opts.deadline < clock, "the deadline has already passed");
      await onResult({ ...answerFor(tasks[0].item), taskId: tasks[0].taskId }); // answered at the first look
      await onResult({ id: tasks[1].id, error: "Timed out waiting for DataForSEO (45 minutes). The answer stays retrievable there, free, for 30 days.", taskId: tasks[1].taskId });
    },
  });
  const grid = createGridScanner({ preflight: false, store, spend, maps, now: () => clock, log: { warn() {} } });
  const out = await grid.resume(async () => [P, { ...P, id: "p2", trashedAt: 1 }]);
  await grid.idle();
  assert.deepEqual(out, { resumed: 1, finished: 1, failed: 2 });
  const by = (id) => store.scanById(id === "s_gone" ? "gone" : "p1", id);
  assert.equal(by("s_none").status, "failed");
  assert.match(by("s_none").error, /restarted before this scan's checks were posted/);
  assert.equal(by("s_points").status, "partial", "closed from the point it has");
  assert.equal(by("s_old").status, "partial");
  assert.equal(store.scanPoints("s_old").points.filter((p) => p.suspect).length, 1, "the answer found at the first look is kept; only the task that timed out is flagged");
  assert.match(store.scanPoints("s_old").points.find((p) => p.suspect).suspect, /Timed out waiting for DataForSEO \(45 minutes\)/);
  assert.equal(by("s_gone").status, "failed");
  assert.match(by("s_gone").error, /client is gone/);
  // a provider that is down for a moment never fails a scan: it waits and polls again
  const s2 = await open("g4.sqlite");
  s2.createScan({ id: "s_blip", client: "p1", keyword: "kw blip", center: { lat: 26.14, lng: -81.79 }, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: clock - 5 * MIN, cost: 0.015 });
  s2.addGridTasks("s_blip", Array.from({ length: 25 }, (_, i) => ({ row: Math.floor(i / 5), col: i % 5, taskId: `Z${i}` })), clock - 5 * MIN);
  let tries = 0;
  const flaky = Object.assign(async () => assert.fail("one-call"), { available: () => true, post: async () => assert.fail("must not buy"), poll: async (tasks, opts, onResult) => { if (++tries === 1) throw new Error("socket hang up"); for (const t of tasks) await onResult({ ...answerFor(t.item), taskId: t.taskId }); } });
  const g2 = createGridScanner({ preflight: false, store: s2, spend, maps: flaky, now: () => clock, log: { warn() {} }, pollRetryMs: 10 });
  await g2.resume(async () => [P]);
  await g2.idle();
  assert.equal(tries, 2, "polled again after the error");
  assert.equal(s2.scanById("p1", "s_blip").status, "done");
  ok("resume edge cases: stopped before posting → failed with the reason; saved points but no tasks → closed from them; tasks past the 45 minutes → answers found at the first look kept, the rest flagged; a deleted client fails; a poll error never fails a scan (it polls again)");
}

// --- final review #2 and #3: a scan never stays running for ever, an unreadable vault never fails one, a task without a status is no task ----------------
{
  // a task DataForSEO returns with an id but no status_code is not accepted work
  globalThis.fetch = async (url) => (String(url).endsWith("/task_post") ? Response.json({ status_code: 20000, tasks: [{ id: "NOSTATUS" }, { id: "OK1", status_code: 20100 }] }) : Response.json({}, { status: 404 }));
  try {
    const posted = await mapsPost([{ id: "a", keyword: "k", locationCoordinate: "26.1,-81.7,14z", device: "desktop" }, { id: "b", keyword: "k", locationCoordinate: "26.1,-81.7,14z", device: "desktop" }], { login: "l", password: "p" });
    assert.equal(posted[0].taskId, undefined, "an id without 20100 is not a task");
    assert.ok(posted[0].error);
    assert.equal(posted[1].taskId, "OK1");
  } finally {
    globalThis.fetch = realFetch;
  }

  const store = await open("g5.sqlite");
  let clock = Date.parse("2026-10-08T10:00:00Z");
  const spend = { async reserve() { return { ok: true }; } };
  const mk = (id, kw, over = {}) => store.createScan({ id, client: "p1", keyword: kw, center: { lat: 26.14, lng: -81.79 }, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: clock - 20 * MIN, cost: 0.015, ...over });
  const all = (scanId, at) => store.addGridTasks(scanId, Array.from({ length: 25 }, (_, i) => ({ row: Math.floor(i / 5), col: i % 5, taskId: `${scanId}-${i}` })), at);
  let key = false;
  const polls = [];
  const maps = Object.assign(async () => assert.fail("one-call"), {
    available: () => key,
    post: async () => assert.fail("must not buy"),
    poll: async (tasks, opts, onResult) => {
      polls.push(tasks.length);
      for (const t of tasks) await onResult({ ...answerFor(t.item), taskId: t.taskId });
    },
  });
  const grid = createGridScanner({ preflight: false, store, spend, maps, now: () => clock, log: { warn() {} } });

  // (2) no key at start-up: the scan stays running and blocks its keyword; the scheduler's pass picks it up once a key is there
  mk("s_nokey", "no key");
  all("s_nokey", clock - 20 * MIN);
  const tablesOf = (projects) => ({ project: projects, trackedKeyword: [] });
  const run1 = {};
  await grid.run(tablesOf([P]), run1);
  assert.equal(store.scanById("p1", "s_nokey").status, "running", "no key: nothing failed, nothing polled");
  assert.deepEqual(polls, []);
  key = true;
  const run2 = {};
  await grid.run(tablesOf([P]), run2);
  await grid.idle();
  assert.deepEqual(run2.gridResumed, { resumed: 1, finished: 0, failed: 0 }, "the pass says so");
  assert.equal(store.scanById("p1", "s_nokey").status, "done", "the scheduler's pass resumed it with the key back, and it finished");
  assert.deepEqual(polls, [25]);

  // (2) open tasks older than DataForSEO's 30 days (and no key to ask with): answers saved stay, the rest are flagged, the scan ends
  key = false;
  mk("s_stale", "stale", { startedAt: clock - 31 * 86_400_000 });
  all("s_stale", clock - 31 * 86_400_000);
  store.addGridPoints("s_stale", [{ row: 0, col: 0, lat: 26.2, lng: -81.8, rank: 2, top: ["9", "42", "70", "71", "72"] }], [{ key: "42", title: "x", domain: null }]);
  store.finishGridTask("s_stale", 0, 0);
  const out = await grid.resume(async () => [P]);
  assert.equal(out.failed, 1);
  const stale = store.scanById("p1", "s_stale");
  assert.equal(stale.status, "partial", "the answer already saved is kept");
  assert.equal(store.scanPoints("s_stale").points.length, 25);
  assert.equal(store.scanPoints("s_stale").points.filter((p) => p.suspect).length, 24);
  assert.match(store.scanPoints("s_stale").points.find((p) => p.suspect).suspect, /30 days/);
  assert.equal(store.gridTasksOf("s_stale", "pending").length, 0);
  // even when the client is gone from the vault, the old scan ends
  mk("s_stale2", "stale two", { startedAt: clock - 40 * 86_400_000 });
  all("s_stale2", clock - 40 * 86_400_000);
  await grid.resume(async () => []);
  assert.equal(store.scanById("p1", "s_stale2").status, "failed", "none of its points could be read");

  // (3) an unreadable vault throws: the scan is NOT failed as "client is gone", its keyword stays held, and the next try reads it
  key = true;
  polls.length = 0;
  mk("s_vault", "vault");
  all("s_vault", clock - 5 * MIN);
  let release;
  const gate = new Promise((r) => (release = r));
  const first = grid.resume(async () => (await gate, (() => { throw new Error("the vault could not be read yet"); })()));
  assert.equal((await grid.start({ ...P, id: "p1" }, ["vault"], {}, {})).started.length, 0, "while the vault is being read, a manual start can't buy the same keyword");
  release();
  await assert.rejects(first, /vault could not be read/);
  assert.equal(store.scanById("p1", "s_vault").status, "running", "an empty/unreadable vault did not fail the scan or throw its paid answers away");
  assert.equal((await grid.start(P, ["vault"], {}, {})).started.length, 0, "and the running scan still holds its keyword after the failed try");
  const ok2 = await grid.resume(async () => [P]);
  await grid.idle();
  assert.equal(ok2.resumed, 1);
  assert.equal(store.scanById("p1", "s_vault").status, "done");
  // two resumes at the same moment (start-up try and the scheduler pass) poll the tasks once
  mk("s_twice", "twice");
  all("s_twice", clock - 5 * MIN);
  polls.length = 0;
  const [r1, r2] = await Promise.all([grid.resume(async () => [P]), grid.resume(async () => [P])]);
  await grid.idle();
  assert.deepEqual(polls, [25], "polled once");
  assert.equal(r1, r2);
  ok("final review #2/#3: a scan with no key at start-up is resumed by the scheduler's pass; tasks older than 30 days close it (saved answers kept); an unreadable vault throws instead of failing the scan, the keyword stays held, a task id without 20100 is no task, two resumes poll once");
}

// --- scheduled map and Local Finder checks: the same ledger ----------------------------------------------------------------------------------------
for (const kind of ["finder", "maps"]) {
  const file = `l-${kind}.sqlite`;
  let store = await open(file);
  let clock = Date.parse("2026-10-08T06:00:00Z");
  const Q = { id: "q", name: "Q Co", client: "https://q.example/", rankSchedule: { cadence: "daily", depth: 20 }, [kind === "finder" ? "finderSchedule" : "mapsSchedule"]: { on: true } };
  const tracked = [{ id: "q|a", projectId: "q", query: "auto detailing naples", status: "active", location: "Naples, FL" }, { id: "q|b", projectId: "q", query: "ppf naples", status: "active", location: "Naples, FL" }];
  const vault = () => ({ async read(names) { return { mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, n === "project" ? [Q] : n === "trackedKeyword" ? tracked : []])) }; }, async patch() { return { ok: true, status: 200, body: {} }; } });
  const serp = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: [{ type: "organic", rankGroup: 1, domain: "o.example", url: "https://o.example/" }], itemTypes: ["organic"], taskId: `O-${it.id}` }));
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const listItem = (it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: Array.from({ length: 12 }, (_, i) => ({ type: kind === "finder" ? "finder" : "maps", rankGroup: i + 1, title: `B${i}`, cid: `c${i}` })), itemTypes: [kind === "finder" ? "finder" : "maps"] });
  const hang = Object.assign(async () => assert.fail("one-call"), {
    available: () => true,
    post: async (items) => items.map((it) => ({ id: it.id, taskId: `${kind}-T${it.id}` })),
    poll: async (tasks, opts, onResult) => {
      await onResult({ ...listItem(tasks[0].item), taskId: tasks[0].taskId }); // one answer arrives, then the process dies
      await never();
    },
  });
  const schedA = createRankScheduler({ vault: vault(), store, spend, serp, [kind]: hang, stateFile: path.join(dir, `${kind}-a.json`), now: () => clock, log: { warn() {}, log() {} } });
  void schedA.run();
  await new Promise((res) => setTimeout(res, 200));
  assert.equal(store.pendingListTasks(kind).length, 1, "one task was never answered: written down");
  assert.equal(store.latest("q", { kind }).length, 1, "the answer that did arrive is already stored");
  store.close();
  clock += 20 * MIN;
  store = await open(file);
  let asked = 0;
  const resumedPolls = [];
  const back = Object.assign(async () => assert.fail("one-call"), {
    available: () => true,
    post: async () => (asked++, assert.fail("a restart must not buy the checks again")),
    poll: async (tasks, opts, onResult) => {
      resumedPolls.push(...tasks.map((t) => t.taskId));
      for (const t of tasks) await onResult({ ...listItem(t.item), taskId: t.taskId });
    },
  });
  const reservedBefore = reserved.length;
  const schedB = createRankScheduler({ vault: vault(), store, spend, serp, [kind]: back, stateFile: path.join(dir, `${kind}-b.json`), now: () => clock, log: { warn() {}, log() {} } });
  const run = await schedB.run();
  assert.equal(run.listsResumed, 1, "the interrupted task is read first");
  assert.equal(resumedPolls.length, 1);
  assert.equal(store.pendingListTasks(kind).length, 0);
  assert.equal(store.latest("q", { kind }).length, 2, "both keywords have their check now");
  assert.equal(asked, 0);
  assert.equal(reserved.length, reservedBefore + 0, "nothing was reserved: the keywords are not due again");
  ok(`scheduled ${kind} checks: each posted task is written down; after a restart the open one is read (free) and stored, the other is not asked for again, nothing is reserved or posted twice`);
}

console.log("restart_check: all passed");
process.exit(0);
