// The top bar's activity circle (2026-10-19: "there's no way I can see what is being set up or in progress"): what counts as running
// (an open run, not one a restart left open), Claude's last 30 minutes, the schedule lines, and the route on a throwaway server.
// Run: node test/activity_now_check.mjs
import assert from "node:assert/strict";
import { createActivityApi, openRuns, recentClaude } from "../server/activityApi.mjs";
import { placesOf, scheduleLines } from "../src/lib/activity/now.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.UTC(2026, 9, 19, 20, 0, 0);
const MIN = 60_000;

// --- open runs
const runs = [
  { id: "a", startedAt: NOW - 5 * MIN, endedAt: null, calls: 0 }, // just started
  { id: "b", startedAt: NOW - 20 * MIN, endedAt: null, calls: 0 }, // left open by a restart, nothing done
  { id: "c", startedAt: NOW - 60 * MIN, endedAt: null, calls: 35 }, // a long run still collecting
  { id: "d", startedAt: NOW - 4 * 60 * MIN, endedAt: null, calls: 50 }, // open for hours: left over
  { id: "e", startedAt: NOW - 2 * MIN, endedAt: NOW - MIN, calls: 3 }, // finished
];
assert.deepEqual(openRuns(runs, NOW).map((r) => r.id), ["a", "c"]);
ok("running: open runs only; an empty one after 10 minutes or any after 3 hours is a leftover, not running");

// --- Claude's last 30 minutes
const entries = [
  { at: NOW - 2 * MIN, who: "claude", title: "Filed 12 keywords", kind: "settings", count: 12 },
  { at: NOW - 10 * MIN, who: "you", title: "Logged a change", kind: "notes" },
  { at: NOW - 25 * MIN, who: "claude", title: "Set the rank schedule", kind: "settings" },
  { at: NOW - 45 * MIN, who: "claude", title: "Too old", kind: "settings" },
  { at: NOW - 5 * MIN, who: "claude", title: "A day-only note", kind: "notes", dayOnly: true },
];
assert.deepEqual(recentClaude(entries, NOW).map((e) => e.title), ["Filed 12 keywords", "Set the rank schedule"]);
ok("Claude: its own changes in the last 30 minutes, newest first (a day-only entry has no time to judge)");

// --- the read, with fakes
const api = createActivityApi({
  now: () => NOW,
  names: async () => new Map([["p1", "Precision Auto Styling"], ["p2", "NVS Customs"]]),
  scheduler: () => ({ progressAll: () => [{ client: "p1", total: 71, posted: 71, answered: 30, failed: 1, startedAt: NOW - 3 * MIN, done: false }, { client: "p2", total: 5, answered: 5, done: true }] }),
  ledger: () => ({
    runs: () => [
      { startedAt: NOW - 3 * MIN, endedAt: null, calls: 71, client: "p1", feature: "google-check", label: "Rank checks for one client", source: "person", charged: 0.08 },
      { startedAt: NOW - MIN, endedAt: null, calls: 49, client: "p2", feature: "grid", label: "Map grid: ppf installers", source: "person", charged: 0.0294 },
    ],
  }),
  changeLog: async () => ({ read: async () => ({ entries }) }),
  sendJson: () => {},
});
const r = await api.read("p1");
assert.equal(r.running.length, 2, "the rank pass once (its ledger run is not listed twice) and the grid scan");
assert.deepEqual(r.running[0].progress, { done: 31, total: 71 }, "this client's first, with N of M");
assert.equal(r.running[1].clientName, "NVS Customs", "another client's run is named");
assert.equal(r.claude.count, 13, "12 filed at once + 1");
assert.equal(r.claude.lastAt, NOW - 2 * MIN);
ok("the read: this client's checks first with progress, other clients' runs named, no double counting, Claude's count");

// --- schedule lines
const lines = scheduleLines({ rankSchedule: { cadence: "weekly", depth: 20 }, mapsSchedule: { on: true }, mapGrid: { scheduled: [{ keyword: "a", cadence: "weekly" }, { keyword: "b", cadence: "weekly" }, { keyword: "c", cadence: "monthly" }] }, aiTracking: { on: true, cadence: "weekly" }, gbpTracking: { on: false } }, 71);
assert.deepEqual(lines.map((l) => `${l.label}: ${l.value}`), ["Google results: Weekly · 71 keywords", "Google Maps: Weekly, with Google results", "Map grid: 3 keywords: 2 weekly, 1 monthly", "AI answers: Weekly", "Business Profiles: Off"]);
const off = scheduleLines({}, 0);
assert.ok(off.every((l) => !l.on && l.value.startsWith("Off")), "nothing set: everything off");
assert.equal(scheduleLines({ rankSchedule: { cadence: "off" }, mapsSchedule: { on: true } }, 3)[1].value, "Off (follows Google results)");
ok("schedules in words: cadence and keyword count, Maps following Google results, the grid by cadence, AI, profiles");

// --- which Market card a running item belongs to (most runs carry no feature: the label decides)
const at = (label, kind = "run") => placesOf({ kind, label });
assert.deepEqual(at("Google checks", "rank"), ["organic"]);
for (const l of ["Scheduled rank checks", "Rank checks for one client", "Check now: 35 keywords, Alpharetta", "Check deeper: 8 keywords", "Claude check: ppf alpharetta"]) assert.deepEqual(at(l), ["organic"], l);
assert.deepEqual(at("Map grid: ppf installers"), ["grid"]);
assert.deepEqual(at("Maps checks for one client"), ["mapPack"]);
assert.deepEqual(at("AI visibility pass"), ["ai", "aiKeyword"]);
assert.deepEqual(at("AI run for one client"), ["ai", "aiKeyword"]);
assert.deepEqual(at("Keyword volumes: 40 keywords"), ["demand"]);
assert.deepEqual(at("Backlink pull: nvscustoms.com"), [], "not a Market card: shown only in the top bar");
ok("Market cards: rank checks → Google results, grid scans → Map grid, AI passes → the AI cards, volumes → Demand");

// --- the route
const srv = await startThrowawayServer();
try {
  assert.equal((await srv.putVault({ project: [{ id: "p1", name: "Precision Auto Styling", createdAt: 1, updatedAt: 1 }], "~tombstones": [] })).status, 200);
  const res = await srv.app("GET", "/api/activity/now?client=p1");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.ok(Array.isArray(res.body.running));
  assert.equal(typeof res.body.claude.count, "number");
  const anon = await fetch(`${srv.base}/api/activity/now?client=p1`);
  assert.equal(anon.status, 401, "signed in only");
  ok("GET /api/activity/now answers on the server, signed in only");
} finally {
  await srv.stop();
}
console.log("activity now checks passed");
