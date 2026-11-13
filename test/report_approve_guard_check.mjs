// The approve path, on a real throwaway server (2026-11-13 bug hunt). Approval is Kalraj's: it names the draft he reviewed, never covers a month that is still
// running, and a client nobody has decided about can be included from the screen (the same two-step route) instead of staying silently out of the reports.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_approve_guard_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const srv = await startThrowawayServer({ beforeStart: seedStores });
try {
  const now = new Date();
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const thisMonth = now.toISOString().slice(0, 7);
  const newcomer = project({ id: "c2", name: "Newcomer Tint", reportingClassification: undefined });
  assert.equal((await srv.putVault({ ...vault(project()), project: [project(), newcomer] })).status, 200);
  const url = (p, month) => `/api/reports/${p}?client=c1&month=${month}`;

  // --- a draft for last month, and one for the month still running ---
  const built = await srv.app("POST", url("build", lastMonth), {});
  assert.equal(built.status, 200, JSON.stringify(built.body));
  const builtAt = built.body.report.builtAt;
  assert.equal((await srv.app("POST", url("build", thisMonth), {})).status, 200);

  // --- a month still running is never approved, by anyone calling the route ---
  const running = await srv.app("POST", url("approve", thisMonth), { confirm: true });
  assert.equal(running.status, 409, JSON.stringify(running.body));
  assert.equal(running.body.code, "month-running");
  assert.match(running.body.message, /still running/);
  assert.equal((await srv.app("GET", `/api/reports/one?client=c1&month=${thisMonth}`)).body.report.status, "draft", "nothing was approved");
  ok("approving the month still running is refused");

  // --- approve names the draft that was reviewed ---
  assert.equal((await srv.app("POST", url("approve", lastMonth), { confirm: true, expectedBuiltAt: "soon" })).status, 400, "a build time that is not a number is refused");
  const stale = await srv.app("POST", url("approve", lastMonth), { confirm: true, expectedBuiltAt: builtAt - 1 });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, "draft-changed");
  assert.equal((await srv.app("GET", `/api/reports/one?client=c1&month=${lastMonth}`)).body.report.status, "draft", "a stale approval approves nothing");
  assert.equal((await srv.app("POST", url("approve", lastMonth), {})).status, 409, "still needs confirm: true");
  const approved = await srv.app("POST", url("approve", lastMonth), { confirm: true, expectedBuiltAt: builtAt });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.report.status, "approved");
  assert.equal((await fetch(`${srv.base}${approved.body.report.share.path}`)).status, 200, "the private link serves the approved page");
  ok("approve with the draft's build time: a different time or a bad value approves nothing; the right one approves");

  // --- a missing or bad month is a plain 400, not a quiet 404 ---
  assert.equal((await srv.app("POST", "/api/reports/approve?client=c1", { confirm: true })).status, 400);
  ok("approve without a month is refused plainly");

  // --- a client nobody has decided about: out of the reports until the owner says yes, and the screen can say it ---
  const list = (await srv.app("GET", `/api/reports?month=${lastMonth}`)).body;
  const out = list.excluded.find((r) => r.client === "c2");
  assert.ok(out && /classification required/i.test(out.eligibility.reason), JSON.stringify(list.excluded));
  assert.equal((await srv.app("POST", `/api/reports/build?client=c2&month=${lastMonth}`, {})).status, 409);
  const preview = await srv.app("POST", "/api/reports/classification?client=c2", { status: "seo", dryRun: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal((await srv.app("POST", "/api/reports/classification?client=c2", { status: "seo", dryRun: false })).status, 409, "no preview token: refused");
  const applied = await srv.app("POST", "/api/reports/classification?client=c2", { status: "seo", dryRun: false, reviewToken: preview.body.reviewToken });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const after = (await srv.app("GET", `/api/reports?month=${lastMonth}`)).body;
  assert.ok(after.reports.some((r) => r.client === "c2"), "now in the reports list");
  assert.ok(!after.excluded.some((r) => r.client === "c2"));
  ok("a client with no decision is included by the two-step classification the screen uses");
} finally {
  await srv.stop();
}
console.log("report_approve_guard_check: all passed");
