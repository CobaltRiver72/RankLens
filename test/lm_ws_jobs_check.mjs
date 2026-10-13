// The job list across all clients and RankLens's own schedules (docs/LINKMAP-API-CONTRACT.md §15.5) over a real throwaway server with tokens:
// scopes, filters, paging, the fields a Jobs page needs to show a stuck job (attempts, leaseUntil, lastError), the subject summary (no payload),
// the hard-rule guard, and the schedule rows from each scheduler's own state. Nothing spends.
// Run: node test/lm_ws_jobs_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { DAY, KW, P, P2, seedStore, vaultBase } from "./lib/gapFixture.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

const srv = await startThrowawayServer({ beforeStart: (dir) => seedStore(dir) });
try {
  const vault = vaultBase();
  // The client has a daily Google schedule, the map pack on, monthly competitor pulls and a gbp switch; the second has nothing on.
  vault.project = [{ ...P, rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true }, competitorPulls: { cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false }, gbpTracking: { on: true } }, P2];
  assert.equal((await srv.putVault(vault)).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const J = await mk("jobs only", ["jobs"]);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;

  // --- auth ------------------------------------------------------------------------------------------------------------------------------
  assert.equal((await srv.v1(null, "GET", "/api/v1/jobs")).status, 401);
  assert.equal((await srv.v1(J, "GET", "/api/v1/jobs")).status, 403, "the list needs the read scope");
  assert.equal((await srv.v1(J, "GET", "/api/v1/schedules")).status, 403);
  assert.equal((await srv.v1(R, "GET", "/api/v1/jobs?status=bogus")).status, 400);
  assert.equal((await srv.v1(R, "GET", "/api/v1/jobs?kind=bogus")).status, 400);
  ok("jobs and schedules: 401 without a token, 403 without read, 400 for a bad status or kind");

  // --- an empty queue ------------------------------------------------------------------------------------------------------------------
  const empty = await srv.v1(R, "GET", "/api/v1/jobs");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.items, []);
  assert.equal(empty.body.nextCursor, null);

  // --- jobs in several states ----------------------------------------------------------------------------------------------------------
  // A page score (queued), a gap job with a big payload (claimed, then failed with a retry), one that breaks a hard rule in its error.
  const queueJob = async (kind, subject) => (await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind, subject })).body;
  const page = await queueJob("score_page", { pageUrl: "https://client.invalid/ceramic-coating/", keyword: KW });
  assert.equal(page.ok, true, JSON.stringify(page));
  const page2 = await queueJob("score_page", { pageUrl: "https://client.invalid/other/", keyword: "other" });
  const claimed = (await srv.v1(W, "POST", "/api/v1/jobs/claim", { kinds: ["score_page"], max: 1 })).body.jobs;
  assert.equal(claimed.length, 1);
  const c0 = claimed[0];
  const list = await srv.v1(R, "GET", "/api/v1/jobs");
  assert.equal(list.body.items.length, 2);
  assert.deepEqual(Object.keys(list.body.items[0]).sort(), ["attempts", "claimedAt", "client", "createdAt", "finishedAt", "id", "kind", "lastError", "leaseUntil", "priority", "status", "subject"]);
  const running = list.body.items.find((j) => j.id === c0.id);
  assert.equal(running.status, "claimed");
  assert.equal(running.attempts, 1);
  assert.ok(Date.parse(running.leaseUntil) > Date.now() + 5 * 60_000, "leaseUntil is the lease's end, so a stuck job shows");
  assert.ok(running.claimedAt);
  assert.deepEqual(running.subject, { pageUrl: c0.subject.pageUrl, keyword: c0.subject.keyword }, "a summary of the subject");
  assert.equal(list.body.counts.queued, 1);
  assert.equal(list.body.counts.claimed, 1);
  ok("jobs: every client's jobs with attempts, claimedAt and leaseUntil; counts by status");

  // A retryable failure puts it back with the error shown.
  assert.equal((await srv.v1(W, "POST", `/api/v1/jobs/${c0.id}/fail`, { error: "Jev timed out", retryable: true, lease: c0.lease })).status, 200);
  const after = (await srv.v1(R, "GET", `/api/v1/jobs?status=queued`)).body.items.find((j) => j.id === c0.id);
  assert.equal(after.lastError, "Jev timed out");
  assert.equal(after.leaseUntil, null, "no lease on a queued job");
  assert.equal(after.attempts, 1);
  // A hard failure whose text breaks a rule is withheld.
  const c1 = (await srv.v1(W, "POST", "/api/v1/jobs/claim", { kinds: ["score_page"], max: 1 })).body.jobs[0];
  assert.equal((await srv.v1(W, "POST", `/api/v1/jobs/${c1.id}/fail`, { error: "Shop Positioner could not read it", retryable: false, lease: c1.lease })).status, 200);
  const failed = (await srv.v1(R, "GET", "/api/v1/jobs?status=failed")).body.items;
  assert.equal(failed.length, 1);
  assert.match(failed[0].lastError, /withheld/, "the error text passes the hard-rule guard");
  assert.equal((await srv.v1(R, "GET", "/api/v1/jobs?status=running")).body.items.length, 0, "running is claimed");
  assert.equal((await srv.v1(R, "GET", `/api/v1/jobs?kind=score_page&client=${P.id}`)).body.items.length, 2);
  assert.equal((await srv.v1(R, "GET", "/api/v1/jobs?client=nobody")).body.items.length, 0);
  assert.equal((await srv.v1(R, "GET", "/api/v1/jobs?kind=site_plan")).body.items.length, 0);
  ok("jobs: filter by status (running = claimed), kind and client; a failed job's error shown, withheld when it breaks a hard rule");

  // Paging: limit and cursor.
  for (let i = 0; i < 3; i++) await queueJob("score_page", { pageUrl: `https://client.invalid/p${i}/`, keyword: `k${i}` });
  const p1 = (await srv.v1(R, "GET", "/api/v1/jobs?limit=2")).body;
  assert.equal(p1.items.length, 2);
  assert.ok(p1.nextCursor);
  const p2 = (await srv.v1(R, "GET", `/api/v1/jobs?limit=2&cursor=${p1.nextCursor}`)).body;
  assert.equal(p2.items.length, 2);
  assert.notEqual(p2.items[0].id, p1.items[0].id);
  assert.equal(p1.total, 5);
  ok("jobs: paged with cursor and limit");

  // The payload stays out: a gap job's subject is summarised.
  const sub = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "site_plan", subject: { pages: ["https://client.invalid/a/", "https://client.invalid/b/"], reason: "prune" } });
  assert.equal(sub.body.ok, true, JSON.stringify(sub.body));
  const sp = (await srv.v1(R, "GET", "/api/v1/jobs?kind=site_plan")).body.items[0];
  assert.deepEqual(sp.subject, { pagesCount: 2, reason: "prune" }, "a list in the subject is a count");

  // --- schedules -------------------------------------------------------------------------------------------------------------------------
  const sch = await srv.v1(R, "GET", "/api/v1/schedules");
  assert.equal(sch.status, 200, JSON.stringify(sch.body));
  const kinds = ["rank-checks", "map-pack", "gbp", "ai", "competitor-pulls", "page-watch", "url-inspection", "reports"];
  const mine = sch.body.items.filter((r) => r.client === P.id);
  assert.deepEqual(mine.map((r) => r.what), kinds, "one row per kind per client");
  assert.equal(sch.body.items.filter((r) => r.client === P2.id).length, kinds.length);
  const row = (what, id = P.id) => sch.body.items.find((r) => r.client === id && r.what === what);
  for (const r of sch.body.items) assert.deepEqual(Object.keys(r).filter((k) => ["client", "what", "on", "cadence", "lastRunAt", "nextRunAt", "lastError"].includes(k)).length, 7, "every row has the contract's fields");
  assert.equal(row("rank-checks").on, true);
  assert.equal(row("rank-checks").cadence, "daily");
  // The seeded check was a day ago: due about two hours ago (a daily check is due 2 hours early).
  assert.ok(Math.abs(Date.parse(row("rank-checks").lastRunAt) - (Date.now() - DAY)) < 120_000, "lastRunAt is the newest good check");
  // This throwaway server runs with the rank timer off (RANKLENS_RANK_SCHEDULER=0): no next run, and it says why.
  assert.deepEqual([row("rank-checks").nextRunAt, row("rank-checks").timerOff], [null, true], "the timer is off here: no next run, timerOff says so");
  assert.equal(row("map-pack").on, true, "the map pack's switch, with the Google checks on");
  assert.equal(row("map-pack").lastRunAt, null, "no map check stored yet");
  assert.equal(row("gbp").on, true);
  assert.equal(row("ai").on, false);
  assert.equal(row("ai").nextRunAt, null, "off: no next run");
  assert.equal(row("competitor-pulls").on, true);
  assert.equal(row("competitor-pulls").cadence, "monthly");
  // Both competitors were pulled a day ago from dataforseo: the next pull is a month after the OLDER of them.
  assert.ok(Math.abs(Date.parse(row("competitor-pulls").lastRunAt) - (Date.now() - DAY)) < 120_000);
  // The pulls run on the rank scheduler's timer, which is off on this throwaway server.
  assert.deepEqual([row("competitor-pulls").nextRunAt, row("competitor-pulls").timerOff], [null, true]);
  assert.equal(row("rank-checks", P2.id).on, false);
  assert.equal(row("rank-checks", P2.id).nextRunAt, null);
  assert.equal(row("url-inspection").on, false, "no Search Console connection, no inspection");
  assert.equal(row("reports").on, true);
  assert.ok(Date.parse(row("reports").nextRunAt) >= Date.now() - 5_000, "the next report is the next 4th, or now when this month's is missing");
  assert.equal((await srv.v1(R, "GET", `/api/v1/schedules?client=${P.id}&what=gbp`)).body.items.length, 1);
  ok("schedules: one row per client per kind, the switch, the cadence, the last run from each scheduler's own store, the next run by its rule");

  const spendAfter = (await srv.app("GET", "/api/spend")).body;
  assert.deepEqual(spendAfter, spendBefore, "nothing here spends");
  ok("nothing spent");
} finally {
  await srv.stop();
}
