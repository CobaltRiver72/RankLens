// Google check jobs (server/serpJobs.mjs) and qualify_keywords' rule (src/lib/rank/qualify.ts, serpRead.ts).
// Throwaway data only: a fake vault, a fake DataForSEO, a fake spend ceiling. Nothing here can buy anything.
// Run: node test/serp_jobs_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createSerpJobs } from "../server/serpJobs.mjs";
import { readSerp } from "../src/lib/rank/serpRead.ts";
import { DEFAULT_QUALIFY_RULE, judgeAll, normalizeRule, ruleText } from "../src/lib/rank/qualify.ts";
import { serpCheckCost } from "../src/lib/serp/depth.ts";
import { progressOf, resultTable, settled } from "../mcp/serpJob.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-serpjobs-"));
const WHO = { domain: "client.example", phone: "+1 (404) 555-0100", name: "Client Detailing" };

// --- reading one check ------------------------------------------------------------------------
{
  const items = [
    { type: "local_pack", title: "Rival", domain: "rival.example", rankGroup: 1 },
    { type: "local_pack", title: "Client Detailing", rankGroup: 2 },
    { type: "organic", rankGroup: 1, domain: "yelp.com", url: "https://yelp.com/x" },
    { type: "organic", rankGroup: 34, domain: "www.client.example", url: "https://www.client.example/canton/" },
    { type: "organic", rankGroup: 40, domain: "shop.client.example", url: "https://shop.client.example/" },
  ];
  const r = readSerp(items, WHO);
  assert.equal(r.position, 34, "the best organic place, a subdomain counts");
  assert.equal(r.page, "https://www.client.example/canton/");
  assert.equal(r.depth, 40);
  assert.deepEqual(r.mapPack, { shown: true, position: 2 }, "a pack listing with no website matches on the exact business name");
  const none = readSerp([{ type: "organic", rankGroup: 1, domain: "yelp.com" }], WHO);
  assert.equal(none.position, null);
  assert.deepEqual(none.mapPack, { shown: false, position: null });
  ok("readSerp: organic position and page, subdomain, pack by name, 'no pack' vs 'not in pack'");
}

// --- the rule ---------------------------------------------------------------------------------
{
  assert.deepEqual(normalizeRule(null), DEFAULT_QUALIFY_RULE);
  assert.equal(ruleText(DEFAULT_QUALIFY_RULE), "track a keyword if it is found in the top 50 on either device, then check it every 2 weeks");
  assert.throws(() => normalizeRule({ topN: 500 }), /topN/);
  assert.throws(() => normalizeRule({ cadence: "hourly" }), /cadence/);
  const cell = (keyword, device, position, extra = {}) => ({ keyword, location: "Canton, GA", device, status: "answered", position, ...extra });
  const rule = normalizeRule({});
  const v = judgeAll(
    [
      cell("a", "desktop", null), cell("a", "mobile", 31), // found on the phone only: passes (either)
      cell("b", "desktop", 51), cell("b", "mobile", null), // outside the top 50 on both: fails
      cell("c", "desktop", 7), cell("c", "mobile", null, { status: "failed", error: "task failed" }), // found on one, the other failed: still passes
      cell("d", "desktop", null), cell("d", "mobile", null, { status: "failed", error: "task failed" }), // not found where read, one failed: NOT judged
      cell("e", "desktop", null), cell("e", "mobile", null, { status: "pending" }), // waiting
    ],
    rule,
  );
  const by = Object.fromEntries(v.map((x) => [x.keyword, x.pass]));
  assert.deepEqual(by, { a: true, b: false, c: true, d: null, e: null });
  const all = judgeAll([cell("a", "desktop", 10), cell("a", "mobile", 80)], normalizeRule({ devices: "all" }));
  assert.equal(all[0].pass, false, 'rule.devices "all" needs every device');
  const pack = judgeAll([cell("p", "desktop", null, { inPack: true })], normalizeRule({ mapPackPasses: true }));
  assert.equal(pack[0].pass, true);
  ok("the rule: either device, all devices, the pack, a failed check is never 'not found'");
}

// --- the engine ---------------------------------------------------------------------------------
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
function fakeVault() {
  let mtimeMs = 1;
  const tables = { serpCheck: [], project: [] };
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
const answerFor = (it, clientAt) => ({
  id: it.id,
  keyword: it.keyword,
  checkedAt: Date.now(),
  items: clientAt ? [{ type: "organic", rankGroup: clientAt, domain: "client.example", url: `https://client.example/${it.keyword.replace(/\W+/g, "-")}/` }] : [{ type: "organic", rankGroup: 1, domain: "yelp.com" }],
  itemTypes: ["organic"],
  proof: { resultsCount: 50 },
});
const spec = (entries, extra = {}) => ({ client: "p1", kind: "qualify", action: "Claude: qualify_keywords", label: "test", depth: 50, rule: DEFAULT_QUALIFY_RULE, who: WHO, source: "claude-mcp", entries, ...extra });
const entry = (keyword, device) => ({ keyword, location: "Canton,Georgia,United States", scope: "local", locationCode: 1015254, device, from: { kind: "city-center", label: "Canton (city center)" } });
const spendLog = [];
const spend = { async reserve({ dataforseoUsd }) { spendLog.push(dataforseoUsd); return { ok: dataforseoUsd < 1, reason: "spend-ceiling" }; } };

// 1. a job runs in the background, stores each answer once, and is judged by the rule
{
  const asked = [];
  const serp = async (items, hooks) => {
    asked.push(...items);
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `task-${asked.length}-${it.id}` })));
    for (const it of items) hooks.onItem(answerFor(it, it.keyword === "window tint canton ga" ? 31 : null));
    return items.map((it) => answerFor(it, it.keyword === "window tint canton ga" ? 31 : null));
  };
  serp.available = () => true;
  const vault = fakeVault();
  const jobs = createSerpJobs({ vault, store, spend, serp, stateFile: path.join(dir, "a.json") });
  const { job, already } = await jobs.start(spec([entry("window tint canton ga", "desktop"), entry("window tint canton ga", "mobile"), entry("ppf canton ga", "desktop"), entry("ppf canton ga", "mobile")]));
  assert.equal(already, false);
  await jobs.idle(job.id);
  const done = jobs.get(job.id);
  assert.equal(done.status, "done");
  assert.equal(spendLog.length, 1);
  assert.equal(spendLog[0], +(4 * serpCheckCost(50)).toFixed(6), "the spend ceiling is asked once, for the whole job, at the standard queue price");
  assert.equal(asked.length, 4);
  assert.ok(asked.every((x) => x.depth === 50 && x.locationCode === 1015254));
  assert.deepEqual(progressOf(done), { bought: 4, answered: 4, failed: 0, reused: 0, open: 0, posted: 0, queued: 0 });
  assert.ok(settled(done));
  assert.equal(vault.tables.serpCheck.length, 4, "every answer is in the vault, once");
  assert.equal(store.history("p1", "window tint canton ga", { from: 0, items: 5 }).length, 2, "and in the market store, once per device");
  const v = judgeAll(
    done.entries.map((e) => ({ keyword: e.keyword, location: e.location, device: e.device, status: e.status, position: e.result.position, inPack: e.result.inPack })),
    normalizeRule({}),
  );
  assert.deepEqual(v.map((x) => [x.keyword, x.pass]), [["window tint canton ga", true], ["ppf canton ga", false]]);
  const t = resultTable(done, { rule: normalizeRule({}) });
  assert.deepEqual(t.columns, ["keyword", "device", "position", "page", "mapPack", "verdict"]);
  assert.deepEqual(t.rows[0], ["window tint canton ga", "computer", 31, "/window-tint-canton-ga/", "no pack", "pass"]);
  assert.deepEqual(t.rows[2], ["ppf canton ga", "computer", "not in top 50", null, "no pack", "fail"]);
  // one job at a time per client: a repeated call gets the running job, never a second purchase
  const again = await jobs.start(spec([entry("x", "desktop")]));
  assert.equal(again.already, false, "a finished job does not block a new one");
  ok("a job runs in the background, one reserve for the whole job, each answer stored once (vault and market store), judged by the rule, shown as a compact table");
}

// 2. a restart: the paid tasks are read again by id, nothing is bought twice
{
  const posted = [];
  const killed = new Promise(() => {}); // the process "dies" while it waits for Google
  const serp1 = async (items, hooks) => {
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `late-${it.id}` })));
    posted.push(...items);
    await killed;
  };
  serp1.available = () => true;
  const stateFile = path.join(dir, "restart.json");
  const vault1 = fakeVault();
  const jobs1 = createSerpJobs({ vault: vault1, store, spend, serp: serp1, stateFile });
  spendLog.length = 0;
  const { job } = await jobs1.start(spec([entry("tint roswell ga", "desktop"), entry("tint roswell ga", "mobile")], { client: "p2" }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(jobs1.get(job.id).entries.every((e) => e.status === "posted" && e.taskId), true, "every task id was written down at once");
  assert.equal(store.pendingListTasks("qualify").length, 2, "and in the market store's ledger");
  assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8")).jobs[0].entries[0].taskId, "late-0", "and on disk");
  // ...the server restarts: a new engine on the same state file and store
  const polled = [];
  let posts = 0;
  const serp2 = async () => {
    posts++;
    throw new Error("a restart must never buy again");
  };
  serp2.available = () => true;
  serp2.poll = async (tasks, opts, onResult) => {
    polled.push(...tasks.map((t) => t.taskId));
    for (const t of tasks) await onResult({ ...answerFor(t.item, t.id === "0" ? 12 : null), taskId: t.taskId });
  };
  const vault2 = fakeVault();
  const jobs2 = createSerpJobs({ vault: vault2, store, spend, serp: serp2, stateFile });
  const r = await jobs2.resume();
  assert.equal(r.resumed, 1);
  await jobs2.idle(job.id);
  const done = jobs2.get(job.id);
  assert.equal(posts, 0, "nothing was posted again");
  assert.deepEqual(polled.sort(), ["late-0", "late-1"], "the answers were read by task id");
  assert.equal(done.status, "done");
  assert.equal(done.entries[0].result.position, 12);
  assert.equal(spendLog.length, 1, "the ceiling was asked once, at the start: not again for the resumed tasks");
  assert.equal(store.pendingListTasks("qualify").length, 0, "the ledger is closed");
  assert.equal(vault2.tables.serpCheck.length, 2, "the answers reached the vault");
  ok("a restart reads the paid tasks by id (no second purchase), stores the answers, closes the ledger");
}

// 3. a task that was being sent when the process died is not sent again
{
  const stateFile = path.join(dir, "posting.json");
  fs.writeFileSync(stateFile, JSON.stringify({ version: 1, jobs: [{ id: "job_x", client: "p3", kind: "qualify", action: "a", label: "l", depth: 50, who: WHO, source: "claude-mcp", startedAt: 1, status: "running", entries: [{ n: 0, keyword: "k", location: "X", scope: "local", device: "desktop", status: "posting" }, { n: 1, keyword: "k2", location: "X", scope: "local", device: "desktop", status: "queued" }] }] }));
  const sent = [];
  const serp = async (items, hooks) => {
    sent.push(...items.map((i) => i.keyword));
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `t-${it.id}` })));
    return items.map((it) => answerFor(it, 5));
  };
  serp.available = () => true;
  serp.poll = async () => {};
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile });
  await jobs.resume();
  await jobs.idle("job_x");
  const j = jobs.get("job_x");
  assert.deepEqual(sent, ["k2"], "only the never-sent keyword was sent; the one mid-send is not risked twice");
  assert.equal(j.entries[0].status, "failed");
  assert.match(j.entries[0].error, /may have been taken|If DataForSEO took it/);
  assert.equal(j.entries[1].status, "answered");
  ok("a keyword that was mid-send at the crash is marked, not re-bought; a queued one is sent");
}

// 4. a repeated start while one runs returns it; a spend ceiling refuses before anything is posted; reused answers cost nothing
{
  let release;
  const gate = new Promise((r) => (release = r));
  let calls = 0;
  const serp = async (items, hooks) => {
    calls++;
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `g-${it.id}` })));
    await gate;
    return items.map((it) => answerFor(it, 3));
  };
  serp.available = () => true;
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile: path.join(dir, "gate.json") });
  const first = await jobs.start(spec([entry("one", "desktop")], { client: "p4" }));
  const second = await jobs.start(spec([entry("two", "desktop")], { client: "p4" }));
  assert.equal(second.already, true);
  assert.equal(second.job.id, first.job.id, "a tool that timed out and asked again gets the running job");
  release();
  await jobs.idle(first.job.id);
  assert.equal(calls, 1);
  const refused = createSerpJobs({ vault: fakeVault(), store, spend: { reserve: async () => ({ ok: false, reason: "the daily ceiling" }) }, serp, stateFile: path.join(dir, "refused.json") });
  await assert.rejects(() => refused.start(spec([entry("k", "desktop")], { client: "p5" })), (e) => e.status === 429 && /ceiling/.test(e.message));
  assert.equal(refused.list("p5").length, 0, "nothing was recorded or posted");
  const free = createSerpJobs({ vault: fakeVault(), store, spend: { reserve: async () => assert.fail("a reused answer must not reserve spend") }, serp, stateFile: path.join(dir, "free.json") });
  const { job } = await free.start(spec([{ ...entry("old", "desktop"), reuse: { checkId: "c1", checkedAt: 5, result: { position: 9, page: "https://client.example/x/", depth: 50, mapPack: "no pack", inPack: false } } }], { client: "p6" }));
  assert.equal(job.status, "done");
  assert.deepEqual(progressOf(job), { bought: 0, answered: 0, failed: 0, reused: 1, open: 0, posted: 0, queued: 0 });
  ok("one job at a time per client, the ceiling refuses before posting, a reused answer is free");
}

// 5. a late answer (still open at the deadline) is picked up by the sweep
{
  let ready = false;
  const serp = async (items, hooks) => {
    hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `slow-${it.id}` })));
    for (const it of items) hooks.onItem({ id: it.id, keyword: it.keyword, taskId: `slow-${it.id}`, items: [], itemTypes: [], error: "Timed out waiting for DataForSEO (45 minutes). The answer stays retrievable there, free, for 30 days." });
    return [];
  };
  serp.available = () => true;
  serp.poll = async (tasks, opts, onResult) => {
    for (const t of tasks) await onResult(ready ? { ...answerFor(t.item, 20), taskId: t.taskId } : { id: t.id, taskId: t.taskId, error: "Timed out waiting for DataForSEO (45 minutes)." });
  };
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile: path.join(dir, "late.json") });
  const { job } = await jobs.start(spec([entry("late one", "desktop")], { client: "p7" }));
  await jobs.idle(job.id);
  assert.equal(jobs.get(job.id).status, "waiting", "an open task is not a failure and not 'not found'");
  assert.equal(jobs.get(job.id).entries[0].status, "posted");
  assert.equal(await jobs.sweepLate(), 0, "not ready: asked again later");
  ready = true;
  assert.equal(await jobs.sweepLate(), 1);
  assert.equal(jobs.get(job.id).status, "done");
  assert.equal(jobs.get(job.id).entries[0].result.position, 20);
  ok("a late answer is read by the free sweep, never marked 'not found'");
}

console.log("serp_jobs_check: all passed");
fs.rmSync(dir, { recursive: true, force: true });
