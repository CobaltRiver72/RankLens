// "Whose reports are approved?" (2026-11-13): one call lists every client's report status for a month. Run: node test/slack_reports_status_check.mjs
import assert from "node:assert/strict";
import { openSlackStore } from "../server/slackStore.mjs";
import { createSlackTools } from "../server/slackTools.mjs";
const NOW = Date.parse("2026-11-13T19:00:00Z");
const { store } = await openSlackStore(":memory:");
let asked = null;
const rows = [
  { client: "a", name: "407 Sunset Customs", status: "approved", approvedAt: Date.parse("2026-11-06T18:00:00Z"), eligibility: { included: true } },
  { client: "b", name: "SoFlo Suds", status: "approved", approvedAt: Date.parse("2026-11-12T18:00:00Z"), eligibility: { included: true } },
  { client: "c", name: "DecoTinting", status: "draft", builtAt: Date.parse("2026-11-10T18:00:00Z"), eligibility: { included: true } },
  { client: "d", name: "Fick's Detailing", status: "none", eligibility: { included: true } },
  { client: "e", name: "Acme Plumbing (Sample)", status: "none", eligibility: { included: false } },
];
const tools = createSlackTools({ handlers: {}, store, listClients: async () => [], readReport: async () => null, now: () => NOW, listReports: async (m) => ((asked = m), rows) });
assert.ok(tools.definitions.some((d) => d.function.name === "reports_status"));
const out = await tools.run("reports_status", {}, { fromName: "Kalraj", fromSlackId: "U1", text: "whose reports are approved?" });
const j = JSON.parse(out.text);
assert.equal(asked, "2026-10", "no month: the last full month");
assert.equal(out.wrote, false);
assert.deepEqual(j.counts, { approved: 2, draft: 1, notBuilt: 1, leftOut: 1 });
assert.deepEqual(j.approved, [{ client: "407 Sunset Customs", approvedOn: "2026-11-06" }, { client: "SoFlo Suds", approvedOn: "2026-11-12" }]);
assert.deepEqual(j.draftNotApproved, [{ client: "DecoTinting", builtOn: "2026-11-10" }]);
assert.deepEqual(j.leftOutByReportRules, ["Acme Plumbing (Sample)"]);
await tools.run("reports_status", { month: "2026-09" }, { fromName: "K", fromSlackId: "U1", text: "x" });
assert.equal(asked, "2026-09");
console.log("  ✓ reports_status: every client's approved / draft / not built for the last full month (or a named one), read only");
const { wantsReportsStatus } = await import("../server/slackBot.mjs");
for (const t of ["Report, Check Who's Reports are approved?", "which reports are still drafts", "how many reports are left to approve?"]) assert.equal(wantsReportsStatus(t), true, t);
for (const t of ["send the SoFlo report PDF", "refresh the 407 report", "what should Naveed do?"]) assert.equal(wantsReportsStatus(t), false, t);
console.log("  ✓ 'whose reports are approved' forces reports_status; PDFs, refreshes and tasks do not");
console.log("slack_reports_status_check: all passed");
