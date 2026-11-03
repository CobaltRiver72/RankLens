// Every paid check started from the app is durable (2026-11-03, 407 Sunset Customs: "Check again" was paid for, answered at DataForSEO two minutes later,
// and never stored, because the page held the task). The page now only starts a job on the server (server/serpJobs.mjs, source "person") and follows it.
//
// A real market API and Google check jobs on a local HTTP server, with a fake vault and a fake DataForSEO that answers when the test says so; the browser
// code (src/lib/serp/serpCheck.ts) talks to it through a fetch shim. Nothing here can reach DataForSEO or spend anything.
//   a. the page starts the job on the server, not on the companion, and the task id is on disk the moment it is posted
//   b. the page is closed (the poll dropped, Stop) before the answer: the server still stores it, in the market store and the vault, and a screen read returns it
//   c. a reload while it waits: the form finds the running job and says "waiting", then collects the result; nothing is posted twice
//   d. a person's checks are not Claude's, two lists run side by side, and the same list is never bought twice
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_durable.ts
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { openMarketStore } from "../server/marketStore.mjs";
import { createSerpJobs } from "../server/serpJobs.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { createPaidConfirm } from "../server/paidConfirm.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const g = globalThis as unknown as Record<string, unknown>;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-checknow-durable-"));

// ---- browser stand-ins --------------------------------------------------------------------------------------------------------------------
class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, String(v));
  removeItem = (k: string) => void this.m.delete(k);
}
g.localStorage = new MemoryStorage();
g.sessionStorage = new MemoryStorage();
const realSetTimeout = globalThis.setTimeout;

// ---- the server ---------------------------------------------------------------------------------------------------------------------------
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;

const vault = {
  mtimeMs: 1,
  tables: { serpCheck: [] as Record<string, unknown>[], project: [] as unknown[] },
  async read(names: string[]) {
    return { mtimeMs: this.mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify((this.tables as Record<string, unknown[]>)[n] || []))])) };
  },
  async patch(ops: { table: string; row: { id: string } }[], base: number) {
    if (base !== this.mtimeMs) return { ok: false, status: 412, body: {} };
    for (const o of ops) {
      const rows = ((this.tables as Record<string, { id: string }[]>)[o.table] ||= []);
      const at = rows.findIndex((r) => r.id === o.row.id);
      if (at >= 0) rows[at] = o.row;
      else rows.push(o.row);
    }
    this.mtimeMs++;
    return { ok: true, status: 200, body: { ok: true, mtimeMs: this.mtimeMs } };
  },
};

/** DataForSEO, as far as the jobs see it: tasks are taken at once and answered when `release()` is called. */
let released: Promise<void> = Promise.resolve();
let release: () => void = () => {};
const holdAnswers = () => (released = new Promise<void>((r) => (release = r)));
let posts = 0;
const answerFor = (it: { id: string; keyword: string }) => ({
  id: it.id,
  keyword: it.keyword,
  checkedAt: Date.now(),
  items: [
    { type: "organic", rankGroup: 1, rankAbsolute: 1, domain: "other.example", url: "https://other.example/" },
    { type: "organic", rankGroup: 7, rankAbsolute: 8, domain: "client.example", url: "https://client.example/ceramic/" },
  ],
  itemTypes: ["organic"],
  proof: { resultsCount: 100, costUsd: 0.0012 },
});
const taskOf = (it: { keyword: string; device: string }) => `T-${it.keyword.replace(/\W+/g, "-")}-${it.device}`;
const serp: any = async (items: { id: string; keyword: string; device: string }[], hooks: any) => {
  posts += items.length;
  hooks.onPosted(items.map((it) => ({ id: it.id, taskId: taskOf(it) })));
  await released; // DataForSEO has the task and has not answered
  for (const it of items) hooks.onItem({ ...answerFor(it), taskId: taskOf(it) });
  return [];
};
serp.available = () => true;
serp.poll = async (tasks: { id: string; taskId: string }[], _o: unknown, onResult: (r: unknown) => void) => {
  await released;
  for (const t of tasks) onResult({ ...answerFor({ id: t.id, keyword: t.taskId.replace(/^T-|-(desktop|mobile)$/g, "").replace(/-/g, " ") }), taskId: t.taskId });
};

const stateFile = path.join(dir, "serp-jobs.json");
const quiet = { warn() {}, log() {} } as unknown as Console;
const spend = { async reserve() { return { ok: true }; } };
const serpJobs = createSerpJobs({ vault: vault as never, store, spend, serp, stateFile, log: quiet });

const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const market = createMarketApi({
  store,
  sendJson,
  spend,
  paid: createPaidConfirm({ secret: "s".repeat(64) }),
  serpJobs,
  readProject: async () => null,
  readTables: async () => ({ trackedKeyword: [], project: [] }),
});
const server = http.createServer(async (req, res) => {
  try {
    if (!(await market(req, res, new URL(req.url || "/", "http://x")))) sendJson(res, 404, { ok: false, code: "no-route" });
  } catch (e) {
    sendJson(res, 500, { ok: false, message: String((e as Error)?.message || e) });
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// The browser's relative URLs go to that server; every request is recorded.
const realFetch = globalThis.fetch;
const seen: { method: string; path: string; body?: Record<string, unknown> }[] = [];
g.fetch = ((input: string, init?: { method?: string; body?: string }) => {
  const u = String(input);
  seen.push({ method: init?.method ?? "GET", path: u.replace(/\?.*$/, ""), body: init?.body ? JSON.parse(init.body) : undefined });
  return realFetch(u.startsWith("/") ? base + u : u, init as never);
}) as unknown;
const starts = () => seen.filter((c) => c.method === "POST" && c.path === "/api/market/serp-jobs/start");

const sj = await import("@/lib/serp/serpCheck");
{
  // The price shown before a check is the one the server charges (the standard queue), whatever Verify says about "live" for index checks.
  const { setProviderCaps } = await import("@/lib/backlinks/verifyConfig");
  const { serpCheckCost } = await import("@/lib/serp/depth");
  localStorage.setItem("ranklens:verify", JSON.stringify({ provider: "dataforseo", dataforseoMode: "live" }));
  setProviderCaps({ dataforseo: true });
  assert.equal(sj.serpCheckQueryCost(100), serpCheckCost(100, "standard"), "hosted: the standard price");
  assert.notEqual(serpCheckCost(100, "live"), serpCheckCost(100, "standard"));
  setProviderCaps({});
  assert.equal(sj.serpCheckQueryCost(100), serpCheckCost(100, "live"), "a local run through the companion alone keeps the chosen mode");
  localStorage.removeItem("ranklens:verify");
  ok("e: the price shown is the standard queue's on a hosted server");
}
const PLACE = { projectId: "p1", locationScope: "local" as const, locationCode: 1015254, locationName: "Kissimmee,Florida,United States", device: "desktop" as const, depth: 100, action: "Check again" };
const until = async (what: string, f: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400; i++) {
    if (await f()) return;
    await new Promise((r) => realSetTimeout(r, 10));
  }
  assert.fail(`never: ${what}`);
};
const readState = () => JSON.parse(fs.readFileSync(stateFile, "utf8")).jobs as { id: string; source: string; entries: { status: string; taskId?: string }[] }[];

// a + b. the page starts the job, the task id is written down at once, the page is closed, the answer is still stored ------------------------------------
{
  holdAnswers();
  const run = sj.runSerpChecks({ ...PLACE, keywords: ["ceramic coating kissimmee"] });
  await until("the task id is on disk", () => fs.existsSync(stateFile) && readState().some((j) => j.entries.some((e) => e.taskId)));
  assert.equal(starts().length, 1);
  assert.ok(!seen.some((c) => c.path.startsWith("/v1/")), "the page never talks to the companion");
  const body = starts()[0].body as Record<string, unknown>;
  assert.equal(body.source, "person");
  assert.equal(body.action, "Check again");
  assert.equal(body.depth, 100);
  assert.deepEqual((body.entries as Record<string, unknown>[])[0], { keyword: "ceramic coating kissimmee", location: "Kissimmee,Florida,United States", scope: "local", locationCode: 1015254, device: "desktop", from: { kind: "city-center", label: "Kissimmee (city center)" } });
  const job = readState()[0];
  assert.equal(job.source, "person");
  assert.equal(job.entries[0].status, "posted");
  assert.equal(job.entries[0].taskId, "T-ceramic-coating-kissimmee-desktop");
  await until("the page has written it down", () => sj.inflightSerpJobs().some((j) => j.jobId === job.id && j.server)); // after the start call returns
  assert.ok(sj.inflightSerpJobs().some((j) => j.jobId === job.id && j.server), "and the page keeps it written down while it waits");
  ok("a: the job runs on the server, its task id is on disk the moment it is posted, and the page does not touch the companion");

  // The page is closed: its poll is dropped before the answer exists.
  sj.stopSerpJob(job.id);
  const out = await run;
  assert.equal(out.stopped, true);
  assert.equal(out.onServer, true);
  assert.ok(!seen.some((c) => c.method === "DELETE"), "closing the page cancels nothing on the server");
  const { db } = await import("@/lib/db");
  assert.equal(await db.serpCheck.count(), 0, "the page stored nothing itself");
  assert.equal(store.has(`${job.id}|0`), false, "nothing is stored yet: Google has not answered");

  release(); // DataForSEO answers, with no page open
  await serpJobs.idle(job.id);
  assert.ok(store.has(`${job.id}|0`), "the answer is in the market store");
  assert.equal(vault.tables.serpCheck.length, 1, "and in the vault's serpCheck table, which is what the SERP Explorer drawer reads");
  const row = vault.tables.serpCheck[0] as Record<string, unknown>;
  assert.equal(row.keyword, "ceramic coating kissimmee");
  assert.equal(row.depth, 100);
  assert.equal(row.costUsd, 0.0012, "with the price DataForSEO charged");
  assert.ok(!("createdBy" in row), "and it is the person's check, not Claude's");
  const res = await realFetch(`${base}/api/market/history?client=p1&keyword=${encodeURIComponent("ceramic coating kissimmee")}&days=30`);
  const hist = (await res.json()) as { checks: { checkedAt: number; source?: string }[] };
  assert.equal(hist.checks.length, 1, "the screen read (SERP Tracker history) returns the new check");
  ok("b: the page was closed before Google answered; the server stored the answer in both places and a screen read returns it");
}

// c. a reload while it waits: "waiting", then the result -------------------------------------------------------------------------------------------
{
  for (const j of sj.inflightSerpJobs()) sj.forgetSerpJob(j.jobId); // a's job (stopped watching: it stays written down until collected)
  holdAnswers();
  const before = starts().length;
  const run = sj.runSerpChecks({ ...PLACE, keywords: ["paint protection film kissimmee"], depth: 50, action: "Check deeper" });
  await until("posted", () => readState().some((j) => j.entries.some((e) => e.taskId === "T-paint-protection-film-kissimmee-desktop")));
  const job = readState().find((j) => j.entries.some((e) => e.taskId === "T-paint-protection-film-kissimmee-desktop"))!;
  sj.stopSerpJob(job.id);
  await run;
  // The page is reloaded: nothing in memory or in this browser's storage.
  sj.forgetSerpJob(job.id);
  assert.equal(sj.inflightSerpJobs().length, 0);
  await sj.adoptServerJobs("p1");
  const found = sj.inflightSerpJobs().find((j) => j.jobId === job.id);
  assert.ok(found?.server, "the form finds the job the server is still running, and says it is waiting");
  assert.deepEqual(found?.keywords, ["paint protection film kissimmee"]);
  const collected = sj.collectSerpJob(found!);
  await new Promise((r) => realSetTimeout(r, 30));
  release();
  const out = await collected;
  assert.equal(out.checked, 1);
  assert.equal(out.errors, 0);
  assert.equal(out.pending, undefined);
  assert.equal(starts().length, before + 1, "nothing was posted again by the reload");
  assert.equal(sj.inflightSerpJobs().length, 0, "and it is crossed off once the server has the answer");
  ok("c: after a reload the running job is found, waited for and collected; nothing was bought twice");
}

// d. two lists side by side; the same list never twice; a deeper ask is a new purchase -------------------------------------------------------------
{
  holdAnswers();
  const a = sj.runSerpChecks({ ...PLACE, keywords: ["window tint kissimmee"], depth: 20 });
  await until("a posted", () => readState().some((j) => j.entries.some((e) => e.taskId === "T-window-tint-kissimmee-desktop")));
  const postsBefore = posts;
  const b = sj.runSerpChecks({ ...PLACE, keywords: ["car wrap kissimmee"], depth: 20 });
  await until("b posted", () => readState().some((j) => j.entries.some((e) => e.taskId === "T-car-wrap-kissimmee-desktop")));
  assert.equal(posts, postsBefore + 1, "a different list is not held up behind the first one");
  const jobs = readState().filter((j) => j.entries.some((e) => /window-tint|car-wrap/.test(e.taskId ?? "")));
  assert.equal(new Set(jobs.map((j) => j.id)).size, 2, "it is its own job");
  // The same list asked again (a double click) joins the running job; a deeper ask for it is a second purchase.
  const again = await realFetch(`${base}/api/market/serp-jobs/start?client=p1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client: "p1", kind: "check", source: "person", depth: 20, entries: [{ keyword: "window tint kissimmee", location: "Kissimmee,Florida,United States", scope: "local", locationCode: 1015254, device: "desktop" }] }) });
  const j2 = (await again.json()) as { alreadyRunning: boolean };
  assert.equal(j2.alreadyRunning, true, "the same check is not bought twice");
  assert.equal(posts, postsBefore + 1);
  const deeper = await realFetch(`${base}/api/market/serp-jobs/start?client=p1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client: "p1", kind: "check", source: "person", depth: 100, entries: [{ keyword: "window tint kissimmee", location: "Kissimmee,Florida,United States", scope: "local", locationCode: 1015254, device: "desktop" }] }) });
  const j3 = (await deeper.json()) as { alreadyRunning: boolean };
  assert.equal(j3.alreadyRunning, false, "a deeper read of it is a different purchase");
  release();
  await Promise.all([a, b]);
  const list = (await (await realFetch(`${base}/api/market/serp-jobs?client=p1`)).json()) as { jobs: { entries: number; open: number; answered: number; keywords: string[] }[] };
  assert.ok(list.jobs.every((j) => typeof j.entries === "number" && typeof j.open === "number" && Array.isArray(j.keywords)), "the list says how far each job is");
  ok("d: lists run side by side, the same check is never bought twice, a deeper ask is its own purchase, the list shows counts");
}

server.close();
g.fetch = realFetch;
console.log("checknow durable checks passed");
process.exit(0);
