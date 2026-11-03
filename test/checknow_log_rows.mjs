// 2026-11-03 (Tint Pros Fresno, "Check again: 1 keyword", run dr_548cbf82b6d28fcc, $0.003, nothing stored, nothing on screen): a check a person starts is a
// row in the Timeline Log from the moment it is posted ("waiting for Google"), for the client it belongs to; when the answer is stored the check's own
// row takes over; a check that failed with nothing stored says so. The spend run that opened with it is not listed a second time.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_log_rows.mjs
import assert from "node:assert/strict";
import { buildChangeLog } from "../src/lib/changelog/merge.ts";

const T = Date.parse("2026-11-03T21:11:00Z");
const run = { id: "dr_548", startedAt: T + 1000, endedAt: null, feature: "", action: "Check again", source: "person", label: "Check again: 1 keyword, Fresno", charged: 0.003, calls: 1 };
const job = (entries) => ({ id: "job_1", startedAt: T, source: "person", label: "Check again: 1 keyword, Fresno", depth: 100, entries });
const kw = { keyword: "car wrap fresno", location: "Fresno,California,United States", device: "desktop" };
const build = (o) => buildChangeLog({ projectId: "tint-pros", spend: [run], checks: [], ...o });

// waiting
{
  const log = build({ serpJobs: [job([{ ...kw, status: "posted" }])] });
  const row = log.find((e) => e.source === "serp-job");
  assert.ok(row, "a row from the moment it is posted");
  assert.equal(row.title, "SERP check: car wrap fresno (waiting for Google)");
  assert.equal(row.who, "you");
  assert.match(row.detail, /Fresno · computer/);
  assert.equal(row.cost.usd, 0.003, "with what it cost so far");
  assert.ok(!log.some((e) => e.source === "spend"), "and the spend run is not listed a second time as 'Paid: …'");
  console.log("  ✓ a posted check is a 'SERP check … waiting for Google' row, for its client, with its cost, and the spend run is not doubled");
}
// stored: the check's own row takes over
{
  const log = build({ serpJobs: [job([{ ...kw, status: "answered", checkId: "job_1|0" }])], checks: [{ id: "job_1|0", keyword: "car wrap fresno", location: "Fresno,California,United States", device: "desktop", depth: 100, checkedAt: T + 120_000, source: "manual" }] });
  assert.ok(!log.some((e) => e.source === "serp-job"), "nothing waiting once the answer is stored");
  const row = log.find((e) => e.source === "market-check");
  assert.equal(row.title, "SERP check: car wrap fresno");
  assert.equal(row.cost?.usd, 0.003);
  console.log("  ✓ once stored, the check's own row is the one shown (with the cost)");
}
// failed, nothing stored
{
  const log = build({ serpJobs: [job([{ ...kw, status: "failed", error: "not posted: HTTP 429 (spend-ceiling)" }])] });
  const row = log.find((e) => e.source === "serp-job");
  assert.equal(row.title, "SERP check failed: car wrap fresno");
  assert.match(row.detail, /not posted/);
  console.log("  ✓ a check that failed with nothing stored says so");
}
console.log("checknow log rows passed");
