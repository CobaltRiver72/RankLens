// "Check now" that survives (2026-10-16): 71 Google checks were posted and paid for, the proxy answered 504, then a restart cut the
// wait off and none was stored. Now: every task id is written down the moment it is posted; each answer is stored as it arrives
// (with a progress count the app draws); a run cut off is read later, free; and checks the spend ledger shows as paid but never
// stored are recovered from their task ids. Throwaway data only. Run: node test/run_progress_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-progress-"));
function fakeVault(tables) {
  let mtimeMs = 1;
  return {
    async read(names) {
      return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) };
    },
    async patch(ops) {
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
const items = (ownAt) => Array.from({ length: 10 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: i + 1 === ownAt ? "client.example" : `r${i}.example`, url: `https://${i + 1 === ownAt ? "client.example" : `r${i}.example`}/` }));
const project = { id: "p", name: "P", client: "https://client.example/", rankSchedule: { cadence: "weekly", depth: 20 } };
const kws = ["a", "b", "c"].map((q) => ({ id: `p|${q}`, projectId: "p", query: q, status: "active", location: "Naples, FL" }));
let clock = Date.parse("2026-10-16T20:56:00Z");

{
  // A run that is cut off after posting: every task is written down at once; nothing answered; the next pass reads them, free.
  const store = (await openMarketStore(path.join(dir, "cut.sqlite"))).store;
  const vault = fakeVault({ project: [project], trackedKeyword: kws });
  let polled = 0;
  const serp = async (req, hooks) => {
    await hooks.onPosted(req.map((it, i) => ({ id: it.id, taskId: `task-${i}` })));
    throw new Error("the server restarted while it waited");
  };
  serp.poll = async (tasks, _o, onResult) => {
    polled += tasks.length;
    for (const t of tasks) onResult({ id: t.id, taskId: t.taskId, items: items(3), itemTypes: ["organic"] });
  };
  const sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: true }; } }, serp, stateFile: path.join(dir, "cut.json"), now: () => clock });
  await sched.run({ projectId: "p", force: true });
  assert.equal(store.pendingListTasks("organic").length, 3, "all three paid tasks written down before anything was answered");
  assert.equal(sched.progress("p").posted, 3);
  clock += 15 * 60_000;
  const r = await sched.run();
  assert.equal(r.collected, 3, "the next pass reads them by task id");
  assert.equal(polled, 3);
  assert.equal(store.pendingListTasks("organic").length, 0);
  ok("a run cut off after posting loses nothing: every task id written down at once, read on the next pass, free");
}
{
  // Answers stored one by one, with progress, and the task ids closed as they land.
  const store = (await openMarketStore(path.join(dir, "live.sqlite"))).store;
  const vault = fakeVault({ project: [project], trackedKeyword: kws });
  const seen = [];
  let sched;
  const serp = async (req, hooks) => {
    await hooks.onPosted(req.map((it, i) => ({ id: it.id, taskId: `t-${i}` })));
    const out = [];
    for (const it of req) {
      const r = { id: it.id, taskId: `t-${it.id}`, checkedAt: clock, items: items(2), itemTypes: ["organic"] };
      await hooks.onItem(r);
      seen.push({ ...sched.progress("p") });
      out.push(r);
    }
    return out;
  };
  sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: true }; } }, serp, stateFile: path.join(dir, "live.json"), now: () => clock });
  const r = await sched.run({ projectId: "p", force: true });
  assert.equal(r.checked, 3, "each stored once, not twice (as it arrived and again at the end)");
  assert.deepEqual(seen.map((x) => [x.total, x.posted, x.answered]), [[3, 3, 1], [3, 3, 2], [3, 3, 3]], "progress: due, posted, answered as each lands");
  assert.equal(sched.progress("p").done, true);
  assert.equal(store.pendingListTasks("organic").length, 0, "each task closed when its answer was stored");
  ok("each answer stored the moment it arrives; progress 1, 2, 3 of 3; the run says done");
}
{
  // Paid in the ledger, never stored, never written down (the old code): recovered and read, free; recent or LinkMap's own left alone.
  const store = (await openMarketStore(path.join(dir, "recover.sqlite"))).store;
  const vault = fakeVault({ project: [project], trackedKeyword: kws });
  const serp = async () => [];
  serp.poll = async (tasks, _o, onResult) => {
    for (const t of tasks) onResult({ id: t.id, taskId: t.taskId, items: items(5), itemTypes: ["organic"] });
  };
  const at = clock - 60 * 60_000;
  const ledger = [
    { taskId: "lost-a", client: "p", what: "a", depth: 20, at, source: "person" },
    { taskId: "lost-b", client: "p", what: "b", depth: 20, at, source: "person" },
    { taskId: "too-new", client: "p", what: "c", depth: 20, at: clock - 60_000, source: "person" },
    { taskId: "linkmap", client: "p", what: "c", depth: 20, at, source: "linkmap-reported" },
    { taskId: "untracked", client: "p", what: "not tracked", depth: 20, at, source: "person" },
  ];
  const sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: true }; } }, serp, paidChecks: () => ledger, stateFile: path.join(dir, "recover.json"), now: () => clock });
  const r = await sched.run();
  assert.equal(r.recovered, 2, "the two lost, paid, tracked checks");
  assert.equal(r.collected, 2, "read by task id, free");
  const again = await sched.run();
  assert.equal(again.recovered ?? 0, 0, "known now: never recovered twice");
  ok("checks the spend ledger shows as paid but never stored are recovered and read, free; a check under 20 minutes old, LinkMap's own, or an untracked keyword is left alone");
}
{
  // A keyword on both devices: each paid task is filed on the device it was bought for, not always the computer's.
  const store = (await openMarketStore(path.join(dir, "recover-both.sqlite"))).store;
  const both = [{ id: "p|d", projectId: "p", query: "d", status: "active", location: "Naples, FL", device: "both" }, { id: "p|e", projectId: "p", query: "e", status: "active", location: "Naples, FL", device: "both" }];
  const vault = fakeVault({ project: [project], trackedKeyword: both });
  const asked = new Map();
  const serp = async () => [];
  serp.poll = async (tasks, _o, onResult) => {
    for (const t of tasks) {
      asked.set(t.taskId, t.item.device);
      onResult({ id: t.id, taskId: t.taskId, items: items(5), itemTypes: ["organic"] });
    }
  };
  const at = clock - 60 * 60_000;
  const ledger = [
    { taskId: "d-desk", client: "p", what: "d", depth: 20, at, source: "person", device: "desktop" },
    { taskId: "d-phone", client: "p", what: "d", depth: 20, at, source: "person", device: "mobile" },
    { taskId: "e-legacy", client: "p", what: "e", depth: 20, at, source: "person" },
  ];
  const sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: true }; } }, serp, paidChecks: () => ledger, stateFile: path.join(dir, "recover-both.json"), now: () => clock });
  const r = await sched.run();
  assert.equal(r.recovered, 3);
  assert.equal(asked.get("d-desk"), "desktop");
  assert.equal(asked.get("d-phone"), "mobile", "the phone's paid check is filed as the phone's, not the computer's");
  assert.equal(asked.get("e-legacy"), "desktop", "a ledger row from before the device was kept falls back to the keyword's first device");
  ok("a recovered paid check on a keyword with both devices is filed on the device it was bought for");
}
console.log("run progress checks passed");
