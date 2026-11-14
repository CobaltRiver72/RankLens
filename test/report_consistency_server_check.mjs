// FIX 17 stage 1, the server side: the gate's result is stored with the draft, the list carries it, and approve is refused while it lists anything (the shared
// approveMonthly, which the app's route and Slack's Approve button both call).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_consistency_server_check.mjs
import assert from "node:assert/strict";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { monthlyInput } from "./lib/brandFixture.ts";
import { buildReport } from "../src/lib/report/monthly.ts";
import { CONSISTENCY_VERSION } from "../src/lib/report/consistency.ts";
import { createSlackCycle } from "../server/slackCycle.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const { store } = await openReportStore(":memory:");
const p = { id: "gate-shop", name: "Gate Shop", domain: "gate-shop.invalid", reportingClassification: { status: "seo" } };
const svc = createReportService({ store, vault: { read: async () => ({ tables: { project: [p] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04"), buildFor: async (_p, month) => buildReport(monthlyInput({ client: p, month })), log: { warn() {} } });
const id = { clientId: p.id, month: "2026-10" };
const stored = () => store.get(p.id, id.month, { body: true });
const BAD = ["99 leads from Google in October 2026.", "412 people clicked through to your site from Google in October 2026."];

// --- a consistent draft: stored with an empty list, approvable ---
await svc.build(id);
assert.deepEqual(stored().report.consistency, { version: CONSISTENCY_VERSION, findings: [] });
assert.deepEqual((await svc.list(id.month)).find((r) => r.client === p.id).consistency, { version: CONSISTENCY_VERSION, findings: [] }, "the list carries it");
ok("a consistent draft is stored with an empty gate result, and the list carries it");

// --- a contradiction: the owner's headline says 99 leads, the tile says 31 ---
await svc.editHeadline({ ...id, lines: BAD });
const bad = stored().report.consistency;
assert.equal(bad.findings.length, 1, JSON.stringify(bad));
assert.match(bad.findings[0].where, /^This month at a glance and .*The headline/);
assert.match(bad.findings[0].what, /Leads from Google: This month at a glance, Visits and leads and The saved Analytics total say 31; The headline says 99\./);
const row = (await svc.list(id.month)).find((r) => r.client === p.id);
assert.equal(row.consistency.findings.length, 1, "the list says it too, without opening the report");
assert.equal(JSON.stringify(stored().report.consistency), JSON.stringify(bad), "worked out the same way every time (nothing in it changes when nothing changed)");
ok("a seeded contradiction is stored with the draft and shown in the list");

// --- approve is refused, by approveMonthly (the app's route and Slack both call it) ---
const before = stored().builtAt;
await assert.rejects(() => svc.approveMonthly({ client: p.id, month: id.month, expectedBuiltAt: before }), (e) => {
  assert.equal(e.code, "numbers-disagree");
  assert.equal(e.status, 422);
  assert.match(e.message, /^Numbers disagree: This month at a glance and .*The headline.* Fix them, rebuild the draft, then approve\.$/);
  assert.equal(e.findings.length, 1);
  return true;
});
assert.equal(stored().status, "draft", "nothing was approved");
assert.equal(stored().builtAt, before, "and the refusal did not change the draft");
ok("approveMonthly refuses a draft whose numbers disagree, and says where");

// --- Slack's button: Kalraj reads why, the draft stays a draft ---
{
  const db = new Map();
  const slackStore = { kalrajId: () => "UK", approval: (n) => ({ client: p.id, month: id.month, builtAt: before }), claimDelivery: () => true, hasDelivery: () => false, setting: () => 1, setSetting() {} };
  const cycle = createSlackCycle({ store: slackStore, listReports: async () => [], listApprovedReports: async () => [], readReport: async () => stored(), buildReport: async () => {}, reportPdf: async () => ({}), approveReport: (c, m, b) => svc.approveMonthly({ client: c, month: m, expectedBuiltAt: b }) });
  const out = await cycle.approve("nonce", "UK");
  assert.equal(out.ok, false);
  assert.match(out.text, /not approved\. Numbers disagree: This month at a glance and .*The headline/);
  assert.equal(stored().status, "draft");
  void db;
  ok("Slack's Approve button is refused with the same words");
}

// --- fixed: the same edit taken back, the draft agrees, approve works ---
await svc.editHeadline({ ...id, lines: [] });
assert.deepEqual(stored().report.consistency.findings, []);
const done = await svc.approveMonthly({ client: p.id, month: id.month, expectedBuiltAt: stored().builtAt });
assert.equal(done.status, "approved");
ok("fix it, and Approve works");

// --- a stored result of an older gate is worked out again by the next build (an unchanged draft is not left with a stale 'no findings') ---
{
  const q = { id: "gate-shop-2", name: "Gate Shop Two", domain: "gate-two.invalid", reportingClassification: { status: "seo" } };
  const svc2 = createReportService({ store, vault: { read: async () => ({ tables: { project: [q] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04"), buildFor: async (_p, month) => buildReport(monthlyInput({ client: q, month })), log: { warn() {} } });
  await svc2.build({ clientId: q.id, month: "2026-10" });
  const cur = store.get(q.id, "2026-10", { body: true });
  const old = { ...cur.report, consistency: { version: CONSISTENCY_VERSION - 1, findings: [] } };
  store.rerender({ client: q.id, month: "2026-10", report: old, html: cur.html });
  await svc2.build({ clientId: q.id, month: "2026-10" });
  assert.equal(store.get(q.id, "2026-10", { body: true }).report.consistency.version, CONSISTENCY_VERSION);
  ok("a draft stored with an older gate version is checked again by the next build");
}
store.close();
console.log("report consistency server: stored with the draft, in the list, approve refused (approveMonthly and Slack), approved once it agrees");
