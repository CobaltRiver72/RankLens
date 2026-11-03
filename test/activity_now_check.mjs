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

// --- open runs: an open run's calls are counted from the ledger's calls so far (the run row keeps its own only when it ends)
const runs = [
  { id: "a", startedAt: NOW - 5 * MIN, endedAt: null }, // just started, no call yet
  { id: "b", startedAt: NOW - 20 * MIN, endedAt: null }, // left open by a restart, nothing done
  { id: "c", startedAt: NOW - 60 * MIN, endedAt: null }, // a long run still collecting: its last call was 2 minutes ago
  { id: "d", startedAt: NOW - 4 * 60 * MIN, endedAt: null }, // open for hours: left over
  { id: "e", startedAt: NOW - 2 * MIN, endedAt: NOW - MIN }, // finished
  { id: "f", startedAt: NOW - 90 * MIN, endedAt: null }, // calls, but none for 40 minutes: a restart cut it off
];
const progress = new Map([["c", { calls: 35, charged: 0.05, lastAt: NOW - 2 * MIN }], ["d", { calls: 50, charged: 0.1, lastAt: NOW - MIN }], ["f", { calls: 12, charged: 0.02, lastAt: NOW - 40 * MIN }]]);
const open = openRuns(runs, NOW, progress);
assert.deepEqual(open.map((r) => r.id), ["a", "c"]);
assert.equal(open[1].calls, 35, "a long run past 10 minutes stays, with the checks made so far");
assert.equal(open[1].charged, 0.05);
ok("running: open runs only; one quiet for 15 minutes or open for 3 hours is a leftover, not running; a long run keeps its count");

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
      // As the ledger writes them: no feature on a rank pass, "agency" for a run for every client, calls only once a run ends.
      { id: "r1", startedAt: NOW - 3 * MIN, endedAt: null, calls: 0, client: "p1", feature: "", label: "Rank checks for one client", source: "person", charged: 0 },
      { id: "r2", startedAt: NOW - MIN, endedAt: null, calls: 0, client: "p2", feature: "grid", label: "Map grid: ppf installers", source: "person", charged: 0 },
      { id: "r3", startedAt: NOW - 2 * MIN, endedAt: null, calls: 0, client: "agency", feature: "", label: "Scheduled rank checks", source: "schedule", charged: 0 },
    ],
    openProgress: () => new Map([["r1", { calls: 31, charged: 0.08, lastAt: NOW - 5_000 }], ["r2", { calls: 49, charged: 0.0294, lastAt: NOW - 20_000 }], ["r3", { calls: 3, charged: 0.01, lastAt: NOW - 20_000 }]]),
  }),
  changeLog: async () => ({ read: async () => ({ entries }) }),
  sendJson: () => {},
});
const r = await api.read("p1");
assert.equal(r.running.length, 2, "the rank pass once (its ledger run, which has no feature, and the all-clients pass are not listed twice) and the grid scan");
assert.deepEqual(r.running[0].progress, { done: 30, total: 71 }, "this client's first, N of M: a failed answer is already one of the answered");
assert.equal(r.running[1].clientName, "NVS Customs", "another client's run is named");
assert.equal(r.running[1].checks, 49, "an open run's checks are the calls written down so far");
const apiAll = createActivityApi({ now: () => NOW, names: async () => new Map(), scheduler: () => ({ progressAll: () => [] }), ledger: () => ({ runs: () => [{ id: "r3", startedAt: NOW - 2 * MIN, endedAt: null, client: "agency", feature: "", label: "Scheduled rank checks", source: "schedule" }], openProgress: () => new Map([["r3", { calls: 3, charged: 0.01, lastAt: NOW - 20_000 }]]) }), changeLog: async () => null, sendJson: () => {} });
const all = await apiAll.read("p1");
assert.equal(all.running[0].client, null, "a run for every client has no client (not the ledger's 'agency')");
assert.equal(r.claude.count, 13, "12 filed at once + 1");
assert.equal(r.claude.lastAt, NOW - 2 * MIN);
ok("the read: this client's checks first with progress, other clients' runs named, no double counting, Claude's count");

// --- a Google check the server is waiting on is listed by client and keyword (2026-11-03: Tint Pros Fresno, nothing to see after a reload)
{
  const job = { id: "job_1", client: "p2", action: "Check again", label: "Check again: 1 keyword, Fresno", source: "person", startedAt: NOW - 3 * MIN, depth: 100, status: "running", entries: [{ keyword: "car wrap fresno", location: "Fresno,California,United States", device: "desktop", status: "posted" }] };
  const withJob = createActivityApi({
    now: () => NOW,
    names: async () => new Map([["p2", "Tint Pros Fresno"]]),
    scheduler: () => ({ progressAll: () => [] }),
    serpJobs: () => ({ list: () => [job, { ...job, id: "job_2", entries: [{ ...job.entries[0], status: "answered" }] }] }),
    // The spend run that opened with it is not a second row.
    ledger: () => ({ runs: () => [{ id: "r9", startedAt: NOW - 3 * MIN + 1000, endedAt: null, client: "p2", feature: "", label: "Check again: 1 keyword, Fresno", source: "person", charged: 0.003 }], openProgress: () => new Map([["r9", { calls: 1, charged: 0.003, lastAt: NOW - MIN }]]) }),
    changeLog: async () => null,
    sendJson: () => {},
  });
  const out = await withJob.read(null);
  assert.equal(out.running.length, 1, "one row: the waiting check (an answered job is not waiting, and its spend run is not listed twice)");
  const row = out.running[0];
  assert.deepEqual([row.kind, row.clientName, row.keywords, row.device, row.place, row.jobId], ["check", "Tint Pros Fresno", ["car wrap fresno"], "desktop", "Fresno", "job_1"]);
  ok("running: a Google check the server is waiting on is listed with its client and keyword, once");
}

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
