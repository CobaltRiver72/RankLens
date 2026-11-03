// Sweep 2026-11-03, server/serpJobs.mjs (found while checking the new person path):
//   a. a check run from a shop pin kept its origin in the market store (it was stored as "city center", then read as a false change of origin)
//   b. a "Nationwide" check stays national (it was stored as local, so it was never "fresh" and was bought again)
//   c. a deeper ask is not handed a shallower WAITING job (Check deeper did nothing and said done)
//   d. an answer stored but not in the vault is put there by the next sweep, not only by a restart or another job
//   e. an answer for a job that dropped out of the state file also reaches the vault row SERP Explorer reads
// Throwaway fakes only. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_sweep_serpjobs.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createSerpJobs } from "../server/serpJobs.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-sweep-serpjobs-"));
const store = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const quiet = { warn() {}, log() {} };
const spend = { async reserve() { return { ok: true }; } };
function fakeVault() {
  let mtimeMs = 1;
  const v = {
    down: false,
    tables: { serpCheck: [], project: [] },
    async read(names) { return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(v.tables[n] || []))])) }; },
    async patch(ops, base) {
      if (v.down) return { ok: false, status: 503, body: {} };
      if (base !== mtimeMs) return { ok: false, status: 412, body: {} };
      for (const o of ops) { const rows = (v.tables[o.table] ||= []); const at = rows.findIndex((r) => r.id === o.row.id); if (at >= 0) rows[at] = o.row; else rows.push(o.row); }
      mtimeMs++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs } };
    },
  };
  return v;
}
const answer = (it, taskId) => ({ id: it.id, keyword: it.keyword, taskId, checkedAt: Date.now(), items: [{ type: "organic", rankGroup: 5, rankAbsolute: 5, domain: "client.example", url: "https://client.example/x/" }], itemTypes: ["organic"], proof: { sent: { locationName: "Canton,Georgia,United States" }, resultsCount: 50 } });
const instantSerp = (tag) => {
  const serp = async (items, hooks) => { hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `${tag}-${it.id}` }))); for (const it of items) hooks.onItem(answer(it, `${tag}-${it.id}`)); return []; };
  serp.available = () => true;
  serp.poll = async () => {};
  return serp;
};
const spec = (entries, extra = {}) => ({ client: "p1", kind: "check", action: "Check now", label: "t", depth: 50, who: { domain: "client.example" }, source: "person", entries, ...extra });
const entry = (keyword, extra = {}) => ({ keyword, location: "Canton,Georgia,United States", scope: "local", locationCode: 1015254, device: "desktop", ...extra });

// a + b
{
  const vault = fakeVault();
  const jobs = createSerpJobs({ vault, store, spend, serp: instantSerp("ab"), stateFile: path.join(dir, "ab.json"), log: quiet });
  const from = { kind: "shop-pin", label: "Shop (shop pin)", lat: 34.2, lng: -84.4 };
  const { job } = await jobs.start(spec([entry("tint canton", { coordinate: "34.2,-84.4,17z", from }), entry("tint usa", { scope: "national", locationCode: 2840, location: "United States" })]));
  await jobs.idle(job.id);
  assert.deepEqual(store.checkRow(`${job.id}|0`).checkedFrom, from, "the origin of a pin check is kept in the market store");
  assert.equal(vault.tables.serpCheck.find((r) => r.id === `${job.id}|0`).checkedFrom.label, "Shop (shop pin)");
  assert.equal(vault.tables.serpCheck.find((r) => r.id === `${job.id}|1`).locationScope, "national", "a nationwide check stays national in the vault");
  ok("a, b: a pin check keeps where it was run from; a nationwide check stays national");
}

// c. a deeper ask is not joined to a shallower waiting job
{
  let calls = 0;
  const serp = async (items, hooks) => { calls++; hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `c${calls}-${it.id}` }))); for (const it of items) hooks.onItem({ id: it.id, keyword: it.keyword, taskId: `c${calls}-${it.id}`, items: [], itemTypes: [], error: "Timed out waiting for DataForSEO (still not answered)." }); return []; };
  serp.available = () => true;
  serp.poll = async () => {};
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile: path.join(dir, "c.json"), log: quiet });
  const first = await jobs.start(spec([entry("deeper one")], { depth: 20, client: "pc" }));
  await jobs.idle(first.job.id);
  assert.equal(jobs.get(first.job.id).status, "waiting");
  assert.equal((await jobs.start(spec([entry("deeper one")], { depth: 20, client: "pc" }))).already, true, "the same depth joins it");
  const deeper = await jobs.start(spec([entry("deeper one")], { depth: 100, client: "pc" }));
  assert.equal(deeper.already, false, "a top-100 ask is not answered by a top-20 job still waiting");
  assert.equal(calls, 2);
  ok("c: a deeper ask is its own purchase, not the shallower waiting job");
}

// d. vault down when the answer came; the next sweep puts it there
{
  const vault = fakeVault();
  vault.down = true;
  const jobs = createSerpJobs({ vault, store, spend, serp: instantSerp("d"), stateFile: path.join(dir, "d.json"), log: quiet });
  const { job } = await jobs.start(spec([entry("vault down")], { client: "pd" }));
  await jobs.idle(job.id);
  assert.equal(vault.tables.serpCheck.length, 0);
  vault.down = false;
  await jobs.sweepLate(); // nothing is late: the sweep still tries the vault again
  assert.equal(vault.tables.serpCheck.length, 1, "SERP Explorer has the check without waiting for a restart or another job");
  ok("d: the sweep writes answers the vault refused earlier");
}

// e. a job no longer kept: the vault row is made from the ledger
{
  const store = (await openMarketStore(path.join(dir, "e.sqlite"))).store; // its own ledger: the other cases leave tasks pending
  let ready = false;
  const serp = async (items, hooks) => { hooks.onPosted(items.map((it) => ({ id: it.id, taskId: `e-${it.id}` }))); for (const it of items) hooks.onItem({ id: it.id, keyword: it.keyword, taskId: `e-${it.id}`, items: [], itemTypes: [], error: "Task Not Found (persisted past the 900s grace window)" }); return []; };
  serp.available = () => true;
  serp.poll = async (tasks, _o, onResult) => { for (const t of tasks) if (ready) await onResult({ ...answer({ id: t.id, keyword: "orphan kw" }, t.taskId) }); else await onResult({ id: t.id, taskId: t.taskId, error: "Timed out waiting for DataForSEO" }); };
  const jobs = createSerpJobs({ vault: fakeVault(), store, spend, serp, stateFile: path.join(dir, "e.json"), log: quiet });
  const { job } = await jobs.start(spec([entry("orphan kw")], { client: "pe" }));
  await jobs.idle(job.id);
  const vault2 = fakeVault();
  const lost = createSerpJobs({ vault: vault2, store, spend, serp, stateFile: path.join(dir, "e-lost.json"), log: quiet });
  ready = true;
  assert.equal(await lost.sweepLate(), 1);
  assert.ok(store.has(`${job.id}|0`));
  const row = vault2.tables.serpCheck.find((r) => r.id === `${job.id}|0`);
  assert.ok(row, "the vault row SERP Explorer reads exists");
  assert.equal(row.projectId, "pe");
  assert.equal(row.keyword, "orphan kw");
  assert.ok(!("createdBy" in row), "a person's check is not Claude's");
  ok("e: an answer for a job no longer kept reaches the vault too");
}
console.log("checknow sweep serpjobs checks passed");
