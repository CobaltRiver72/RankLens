// Bug hunt 2026-11-02, Google check jobs for Claude (server/serpJobs.mjs, mcp/serpJob.mjs planChecks). Throwaway data only: a fake vault, a fake
// DataForSEO, a fake spend ceiling. Nothing here can call or buy anything.
//   a. an answer that never reached the vault (vault down) is put there after a restart
//   b. "Task Not Found" past the grace window, and a job that dropped out of the state file, leave the task pending (answers are free for 30 days)
//   c. a job with late tasks ("waiting") is live: asking again for the same checks does not buy them twice; planChecks skips checks still on their way
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_sched_serpjobs.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createSerpJobs } from "../server/serpJobs.mjs";
import { planChecks } from "../mcp/serpJob.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bughunt-serpjobs-"));
const WHO = { domain: "client.example", phone: null, name: "Client Detailing" };
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;

function fakeVault({ down = false } = {}) {
  let mtimeMs = 1;
  const v = {
    down,
    tables: { serpCheck: [], project: [] },
    async read(names) {
      return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(v.tables[n] || []))])) };
    },
    async patch(ops, base) {
      if (v.down) return { ok: false, status: 503, body: {} };
      if (base !== mtimeMs) return { ok: false, status: 412, body: {} };
      for (const o of ops) {
        const rows = (v.tables[o.table] ||= []);
        const at = rows.findIndex((r) => r.id === o.row.id);
        if (at >= 0) rows[at] = o.row;
        else rows.push(o.row);
      }
      mtimeMs++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs } };
    },
  };
  return v;
}
const answerFor = (it, at) => ({ id: it.id, keyword: it.keyword, checkedAt: Date.now(), items: [{ type: "organic", rankGroup: at, domain: "client.example", url: `https://client.example/${it.keyword.replace(/\W+/g, "-")}/` }], itemTypes: ["organic"], proof: { resultsCount: 50 } });
const spec = (entries, extra = {}) => ({ client: "p1", kind: "check", action: "Claude: run_serp_check", label: "test", depth: 50, who: WHO, source: "claude-mcp", entries, ...extra });
const entry = (keyword, device = "desktop") => ({ keyword, location: "Canton,Georgia,United States", scope: "local", locationCode: 1015254, device, from: { kind: "city-center", label: "Canton (city center)" } });
const spend = { async reserve() { return { ok: true }; } };
const quiet = { warn() {}, log() {} };

// a. the vault was down when the answers arrived: after a restart they are put there
{
  const serp = async (items, hooks) => {
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `a-${it.id}` })));
    for (const it of items) hooks.onItem({ ...answerFor(it, 12), taskId: `a-${it.id}` });
    return [];
  };
  serp.available = () => true;
  const stateFile = path.join(dir, "a.json");
  const vault1 = fakeVault({ down: true });
  const jobs1 = createSerpJobs({ vault: vault1, store, spend, serp, stateFile, log: quiet });
  const { job } = await jobs1.start(spec([entry("window tint canton ga")], { client: "pa" }));
  await jobs1.idle(job.id);
  assert.equal(vault1.tables.serpCheck.length, 0, "the vault was down: nothing there");
  assert.ok(store.has(`${job.id}|0`), "but the paid answer is in the market store");
  assert.equal(jobs1.get(job.id).entries[0].vaultPending, true, "and the entry says it is waiting to go to the vault");
  // The server restarts: the in-memory queue is gone, the vault is back.
  const vault2 = fakeVault();
  const jobs2 = createSerpJobs({ vault: vault2, store, spend, serp, stateFile, log: quiet });
  const r = await jobs2.resume();
  await jobs2.flush();
  assert.equal(r.vaultRequeued, 1);
  assert.equal(vault2.tables.serpCheck.length, 1, "the check is in the vault, so SERP Explorer shows what was paid for");
  const row = vault2.tables.serpCheck[0];
  assert.equal(row.id, `${job.id}|0`);
  assert.equal(row.keyword, "window tint canton ga");
  assert.equal(row.locationName, "Canton,Georgia,United States");
  assert.equal(row.items[0].domain, "client.example");
  assert.equal(row.depth, 50);
  assert.equal(jobs2.get(job.id).entries[0].vaultPending, undefined, "and it is no longer waiting");
  ok("a: an answer stored but not in the vault is put there after a restart");
}

// b. "Not Found" and a job that is no longer kept leave the task pending
{
  let mode = "notfound";
  const serp = async (items, hooks) => {
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `b-${it.id}` })));
    for (const it of items) hooks.onItem({ id: it.id, keyword: it.keyword, taskId: `b-${it.id}`, items: [], itemTypes: [], error: "Task Not Found (persisted past the 900s grace window)" });
    return [];
  };
  serp.available = () => true;
  serp.poll = async (tasks, opts, onResult) => {
    for (const t of tasks) await onResult(mode === "ready" ? { ...answerFor(t.item, 7), taskId: t.taskId } : { id: t.id, taskId: t.taskId, error: "Timed out waiting for DataForSEO (still not answered)." });
  };
  const stateFile = path.join(dir, "b.json");
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile, log: quiet });
  const { job } = await jobs.start(spec([entry("ppf canton ga")], { client: "pb" }));
  await jobs.idle(job.id);
  assert.equal(jobs.get(job.id).entries[0].status, "posted", "not found for now is not a result");
  assert.equal(jobs.get(job.id).status, "waiting");
  assert.ok(store.pendingListTasks("qualify").some((t) => t.taskId === `b-0`), "the task is still pending: it is read again by the sweep");
  assert.equal(store.has(`${job.id}|0`), false, "no errored check was written for it");

  // The job falls out of the 40 kept in the state file: a brand-new state, same ledger.
  const lost = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile: path.join(dir, "b-lost.json"), log: quiet });
  assert.equal(await lost.sweepLate(), 0, "not ready yet");
  assert.ok(store.pendingListTasks("qualify").some((t) => t.taskId === `b-0`), "a task whose job is no longer kept is NOT finished: its answer is free for 30 days");
  mode = "ready";
  assert.equal(await lost.sweepLate(), 1, "when it is ready it is read from what the ledger kept");
  assert.ok(store.has(`${job.id}|0`), "and stored in the market store");
  assert.ok(!store.pendingListTasks("qualify").some((t) => t.taskId === `b-0`), "then it is finished");
  ok("b: 'Task Not Found' and a job that is no longer kept leave the task pending; the answer is still stored when it arrives");
}

// c. a waiting job is live: the same checks are not bought twice
{
  let calls = 0;
  const serp = async (items, hooks) => {
    calls++;
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `c${calls}-${it.id}` })));
    for (const it of items) hooks.onItem({ id: it.id, keyword: it.keyword, taskId: `c${calls}-${it.id}`, items: [], itemTypes: [], error: "Timed out waiting for DataForSEO (still not answered)." });
    return [];
  };
  serp.available = () => true;
  serp.poll = async () => {};
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile: path.join(dir, "c.json"), log: quiet });
  const first = await jobs.start(spec([entry("one"), entry("two")], { client: "pc" }));
  await jobs.idle(first.job.id);
  assert.equal(jobs.get(first.job.id).status, "waiting");
  const again = await jobs.start(spec([entry("two"), entry("three")], { client: "pc" }));
  assert.equal(again.already, true, "asking again for a check that is still on its way gets that job, not a second purchase");
  assert.equal(again.job.id, first.job.id);
  assert.equal(calls, 1, "nothing was posted");
  const other = await jobs.start(spec([entry("four")], { client: "pc" }));
  assert.equal(other.already, false, "a different list is not held up behind the waiting job");
  await jobs.idle(other.job.id);

  // planChecks leaves out what is still on its way, so only the new one is bought.
  const p = { id: "pc", name: "C", client: "https://client.example/" };
  const wanted = [{ keyword: "two", location: "Canton, GA", devices: ["desktop"] }, { keyword: "three", location: "Canton, GA", devices: ["desktop"] }];
  const open = [{ keyword: "Two", location: "Canton,Georgia,United States", device: "desktop" }];
  const planned = planChecks({ p, tables: { serpCheck: [] }, roster: [], wanted, depth: 50, recheck: true, open });
  assert.deepEqual(planned.entries.map((e) => e.keyword), ["three"]);
  assert.match(planned.skipped[0].reason, /already bought/);
  assert.equal(planChecks({ p, tables: { serpCheck: [] }, roster: [], wanted, depth: 50, recheck: true }).entries.length, 2, "without the open list both are bought (as before)");
  ok("c: a waiting job is live for the same checks; planChecks skips checks still on their way");
}

store.close();
console.log("bughunt_sched_serpjobs checks passed");
fs.rmSync(dir, { recursive: true, force: true });
