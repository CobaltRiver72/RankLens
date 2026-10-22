// The MCP read tools for the baseline, the monthly summaries and the reports (docs/DATA-PLAN.md §5.2, §6): reads and drafts only; nothing approves.
// Run: node test/baseline_report_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { START, project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD, beforeStart: seedStores });
try {
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "baseline-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["client_baseline", "client_monthly_summaries", "client_since_report", "client_year_review", "portfolio_report", "build_since_report", "build_year_review"]) assert.ok(tools.includes(n), n);
  assert.ok(!tools.some((n) => /approve/.test(n) && /since|year|baseline|portfolio/.test(n)), "no tool approves a report");

  const none = await call("client_baseline", { project: "c1" });
  assert.equal(none.written, false);
  assert.equal(none.startedOn, START);
  await srv.app("POST", "/api/reports/baseline?client=c1");
  const bl = await call("client_baseline", { project: "c1" });
  assert.equal(bl.written, true);
  assert.equal(bl.baseline.startedOn, START);
  assert.equal(bl.snapshot.kind, "start");
  assert.ok(Array.isArray(bl.snapshot.gaps));
  ok("client_baseline: says when none is written, then returns the locked snapshot with its gaps");

  assert.equal((await call("client_since_report", { project: "c1" })).stored, false);
  assert.equal((await call("build_since_report", { project: "c1", dryRun: true })).dryRun, true);
  const built = await call("build_since_report", { project: "c1" });
  assert.equal(built.status, "draft");
  assert.match(built.note, /DRAFT/);
  const rep = await call("client_since_report", { project: "c1", includeHtml: true });
  assert.equal(rep.stored, true);
  assert.match(rep.html, /Where you started and where you are now/);
  ok("the Since we started report: dry run, draft, read back; always a draft");

  await srv.app("POST", "/api/reports/summaries/run");
  const all = await call("client_monthly_summaries", { project: "c1" });
  assert.ok(all.months >= 1);
  const one = await call("client_monthly_summaries", { project: "c1", month: all.summaries[0].month });
  assert.equal(one.stored, true);
  assert.equal((await call("client_monthly_summaries", { project: "c1", month: "2001-01" })).stored, false);
  const yr = await call("build_year_review", { project: "c1" });
  assert.equal(yr.status, "draft");
  assert.match((await call("client_year_review", { project: "c1", includeHtml: true })).html, /of 12 months covered/);
  const pf = await call("portfolio_report", {});
  assert.match(pf.note, /Internal/);
  assert.equal(pf.report.rows.length, 1);
  ok("monthly summaries, the year in review and the internal portfolio read back");
  console.log("baseline_report_mcp_check: all passed");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await srv.stop();
}
process.exit(process.exitCode ?? 0);
