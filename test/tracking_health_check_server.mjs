// Tracking health, the server half (server/trackingHealth.mjs, trackingHealthApi.mjs): a REAL market store on a throwaway file, a fake vault
// (readTables), fake scheduler and AI scheduler statuses, a fake clock. Nothing is called, nothing is spent.
// Run: node test/tracking_health_check_server.mjs        (or TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/tracking_health_check_server.mjs)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createTrackingHealth } from "../server/trackingHealth.mjs";
import { createTrackingHealthApi } from "../server/trackingHealthApi.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let NOW = Date.parse("2026-11-03T12:00:00Z");
const now = () => NOW;
const PLACE = "Naples,Florida,United States";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-health-"));
const store = (await openMarketStore(path.join(dir, "m.sqlite"))).store;

const check = (id, projectId, keyword, ago, extra = {}) => store.addCheck({ id, projectId, keyword, checkedAt: NOW - ago, locationName: PLACE, device: "desktop", depth: 20, items: [], ...extra }, "schedule");

// --- client p1: Google daily + Maps on + a map grid keyword + Business Profile tracking ----------------------------------------------
const P1 = {
  id: "p1",
  name: "Client One",
  rankSchedule: { cadence: "daily", depth: 20 },
  mapsSchedule: { on: true, depth: 20 },
  gbpTracking: { on: true },
  mapGrid: { scheduled: [{ keyword: "ppf near me", cadence: "weekly" }] },
};
const K = (projectId, query, extra = {}) => ({ id: `${projectId}|${query}`, projectId, query, status: "active", location: "Naples, FL", addedAt: NOW - 60 * DAY, updatedAt: NOW - 60 * DAY, ...extra });
const keywords = [K("p1", "ppf naples"), K("p1", "tint naples"), K("p1", "wrap naples"), K("p1", "old retired", { status: "retired", stoppedAt: NOW - 30 * DAY }), K("p2", "detail miami", { location: "Miami, FL" })];
for (const q of ["ppf naples", "tint naples", "wrap naples"]) check(`o-${q}`, "p1", q, 2 * HOUR);
check("m-ppf", "p1", "ppf naples", 2 * HOUR, { kind: "maps" });
check("m-tint", "p1", "tint naples", 4 * DAY, { kind: "maps" }); // quiet for 4 days
// wrap naples: Maps failed three times in a row, never a good one
for (let i = 1; i <= 3; i++) check(`mf-${i}`, "p1", "wrap naples", i * 5 * HOUR, { kind: "maps", error: "task timed out" });
// the retired keyword has failures and no checks: said nothing about
check("old-f", "p1", "old retired", HOUR, { error: "x" });
// the grid keyword: two failed scans in a row
for (const [id, ago] of [["g1", 3 * DAY], ["g2", 2 * DAY]]) {
  store.createScan({ id, client: "p1", keyword: "ppf near me", center: { lat: 26.1, lng: -81.8 }, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: NOW - ago, cost: 0 });
  store.finishScan(id, { status: "failed", finishedAt: NOW - ago + 60_000, error: "no pin on the listing" });
}
store.markGbpRun("p1", "cid-1", "reviews", true, NOW - 3 * DAY);
store.markGbpRun("p1", "cid-1", "reviews", false, NOW - HOUR, "429 too many requests");

// --- client p2: fine ------------------------------------------------------------------------------------------------------------------
const P2 = { id: "p2", name: "Client Two", rankSchedule: { cadence: "daily", depth: 20 } };
check("o-miami", "p2", "detail miami", HOUR, { locationName: "Miami,Florida,United States" });
const P3 = { id: "p3", name: "Trashed", trashedAt: NOW - DAY, rankSchedule: { cadence: "daily" } };

const readTables = async () => ({ project: [P1, P2, P3], trackedKeyword: keywords });
let rankLast = NOW - 2 * HOUR; // the rank scheduler has not finished a run for two hours
const scheduler = { status: async () => ({ on: true, lastRunAt: rankLast, lastRun: { googleError: "DataForSEO 502" } }), progress: () => ({ running: true }) };
const aiStatus = { on: true, lastTickAt: NOW - 60_000 };
const aiScheduler = { status: () => aiStatus, failing: (id) => (id === "p1" ? [{ platform: "chatgpt", label: "ChatGPT", runs: 3, error: "401 unauthorised", tries: 2, since: NOW - DAY }] : []) };

// Count the batch reads: one per client and kind, never one per keyword.
const calls = { lastChecked: 0, failedChecks: 0 };
for (const f of Object.keys(calls)) {
  const orig = store[f];
  store[f] = (...a) => (calls[f]++, orig(...a));
}
const startedAt = NOW - 30 * DAY;
const mk = () => createTrackingHealth({ store, readTables, scheduler, ai: () => aiScheduler, now, startedAt, log: { warn: () => {} } });

// --- one client ---------------------------------------------------------------------------------------------------------------------
{
  const health = mk();
  const h = await health.forClient("p1");
  assert.equal(h.client, "p1");
  assert.equal(h.name, "Client One");
  assert.equal(h.ok, false);
  assert.equal(h.level, "bad");
  assert.equal(h.checkedAt, NOW);
  const by = (rule, kind) => h.items.find((i) => i.rule === rule && (!kind || i.kind === kind));
  const sched = by("scheduler", "rank");
  assert.ok(sched, "the rank scheduler has been silent for two hours");
  assert.equal(sched.scope, "fleet");
  assert.match(sched.summary, /rank scheduler has not finished a run in 2 hours/);
  assert.equal(by("scheduler", "ai"), undefined, "the AI scheduler ticked a minute ago");
  assert.deepEqual(by("stale", "maps").keywords, ["tint naples"], "quiet 4 days on Maps; the failing one is said under failing, the retired one not at all");
  assert.deepEqual(by("failing", "maps").keywords, ["wrap naples"]);
  assert.equal(by("failing", "maps").severity, "bad", "three failures in a row");
  assert.match(by("failing", "maps").detail, /task timed out/);
  assert.equal(by("stale", "organic"), undefined, "Google results are all fresh");
  assert.equal(by("failing", "organic"), undefined, "the retired keyword's failure is not held against anything");
  assert.deepEqual(by("grid-gave-up").keywords, ["ppf near me"]);
  assert.match(by("grid-gave-up").detail, /no pin on the listing/, "the same gave-up logic as the Map grid's keyword list");
  assert.match(by("pass-failing", "gbp").summary, /1 business/);
  assert.match(by("pass-failing", "ai").summary, /3 AI answers could not be posted to ChatGPT/);
  assert.match(by("pass-failing", "organic").summary, /last scheduled Google check pass failed: DataForSEO 502/);
  ok("one client: stale, failing, grid gave up, Business Profile, AI and a failed pass, from a real store");

  // Cached for five minutes: no second read of the store.
  const reads = calls.lastChecked;
  assert.equal((await health.forClient("p1")).checkedAt, NOW);
  assert.equal(calls.lastChecked, reads, "served from the cache");
  // Past the TTL: the last answer at once, marked stale, a fresh one behind it.
  NOW += 6 * 60_000;
  const stale = await health.forClient("p1");
  assert.equal(stale.stale, true);
  await new Promise((r) => setTimeout(r, 50));
  const again = await health.forClient("p1");
  assert.equal(again.stale, undefined);
  assert.equal(again.checkedAt, NOW, "worked out again behind the stale answer");
  // fresh always works it out
  const before = calls.lastChecked;
  await health.forClient("p1", { fresh: true });
  assert.ok(calls.lastChecked > before);
  assert.equal(await health.forClient("nobody"), null);
  assert.equal(await health.forClient("p3"), null, "a trashed client is not there");
  ok("cached 5 minutes, the last answer served stale while a fresh one is worked out, fresh=1 recomputes");
}

// --- the whole fleet -----------------------------------------------------------------------------------------------------------------
{
  const health = mk();
  calls.lastChecked = 0;
  calls.failedChecks = 0;
  const f = await health.fleet();
  assert.deepEqual(f.clients.map((c) => c.client), ["p1", "p2"], "the trashed client is left out, the rest by name");
  assert.equal(calls.lastChecked, 3, "p1 Google + Maps, p2 Google: one batch read per client and kind, not per keyword");
  assert.equal(calls.failedChecks, 3);
  const p2 = f.clients.find((c) => c.client === "p2");
  assert.deepEqual(p2.items.map((i) => `${i.rule}:${i.kind}`), ["scheduler:rank", "pass-failing:organic"], "p2's keywords are fine: the scheduler, and the failed Google pass (its Google is on)");
  assert.equal(f.counts.bad, 2);
  assert.equal(f.counts.ok, 0);
  assert.equal(f.fleetItems.length, 1, "the scheduler problem is said once for the whole server");
  assert.equal(f.fleetItems[0].kind, "rank");
  // The scheduler recovers: both clients lose the item once the answer is worked out again.
  rankLast = NOW - 60_000;
  const fresh = await health.fleet({ fresh: true });
  assert.equal(fresh.fleetItems.length, 0);
  const p2b = fresh.clients.find((c) => c.client === "p2");
  assert.deepEqual(p2b.items.map((i) => i.rule), ["pass-failing"], "only the last run's failed Google pass is left");
  ok("the fleet: one batch read per client and kind, the scheduler said once, recovery clears it");
}

// --- the routes -----------------------------------------------------------------------------------------------------------------------
{
  const sent = [];
  const sendJson = (res, status, body) => sent.push({ status, body });
  const api = createTrackingHealthApi({ store, scheduler: null, readTables, sendJson, now });
  // (no scheduler given: this API builds its own health without the schedulers, so the schedulers' items are absent and nothing is silent)
  const get = (u) => api({ method: "GET" }, {}, new URL(u, "http://x"));
  assert.equal(await get("/api/market/health?client=p1"), true);
  assert.equal(sent.at(-1).status, 200);
  assert.equal(sent.at(-1).body.ok, true);
  assert.equal(sent.at(-1).body.health.client, "p1");
  assert.equal(sent.at(-1).body.health.ok, false, "the client's own ok (healthy?) is kept apart from the route's");
  assert.ok(sent.at(-1).body.health.items.some((i) => i.rule === "stale" && i.kind === "maps"));
  assert.equal(await get("/api/market/health"), true);
  assert.equal(sent.at(-1).status, 400);
  assert.equal(await get("/api/market/health?client=nobody"), true);
  assert.equal(sent.at(-1).status, 404);
  assert.equal(await get("/api/market/health/fleet"), true);
  assert.equal(sent.at(-1).status, 200);
  assert.equal(sent.at(-1).body.clients.length, 2);
  assert.ok(sent.at(-1).body.clients.every((c) => c.items.every((i) => !("keywords" in i))), "the fleet answer is brief: no keyword lists");
  assert.equal(await get("/api/market/health/fleet?full=1"), true);
  assert.ok(sent.at(-1).body.clients.find((c) => c.client === "p1").items.some((i) => i.keywords?.length), "full keeps them");
  assert.equal(await get("/api/market/health?client=all"), true);
  assert.ok(sent.at(-1).body.clients, "client=all is the fleet");
  assert.equal(await api({ method: "POST" }, {}, new URL("/api/market/health?client=p1", "http://x")), false, "read only");
  assert.equal(await get("/api/market/status"), false, "other routes are not its");
  ok("routes: /api/market/health and /health/fleet answer, brief by default, read only");

  // Mounted in the market API like its other routes.
  const out = [];
  const handle = createMarketApi({ store, scheduler: null, sendJson: (res, status, body) => out.push({ status, body }), readTables, readProject: async (id) => (id === "p1" ? P1 : null) });
  assert.equal(await handle({ method: "GET" }, {}, new URL("/api/market/health?client=p2", "http://x")), true);
  assert.equal(out.at(-1).status, 200);
  assert.equal(out.at(-1).body.health.client, "p2");
  ok("mounted in /api/market");
}

store.close();
console.log("tracking health server checks passed");
