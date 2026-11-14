// FIX 17 stage 1 on a REAL throwaway server: the app's approve route and the MCP reads. A draft whose page says "October 5, 2026" in an edited headline (an exact
// day, which report_check.py refuses) lists a finding; the Reports list and the slim read carry it; POST /api/reports/approve answers 422 numbers-disagree;
// client_report and client_reports add a `consistency` field; fixing the headline lets Approve through. No tool approves.
// Run: node test/report_consistency_route_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD, beforeStart: seedStores });
try {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  const url = (p) => `/api/reports/${p}?client=c1&month=${month}`;
  const built = await srv.app("POST", url("build"), {});
  assert.equal(built.status, 200, JSON.stringify(built.body).slice(0, 400));
  const one = async () => (await srv.app("GET", `${url("one")}&slim=1`)).body.report;

  // --- the built draft carries the gate's result (whatever it finds on the seeded data, it is a list) ---
  const start = (await one()).report.consistency;
  assert.equal(typeof start.version, "number");
  assert.ok(Array.isArray(start.findings));
  const baseline = start.findings.length;
  ok(`a built draft carries a gate result (${baseline} finding${baseline === 1 ? "" : "s"} on the seeded client)`);

  // --- an exact day in the owner's headline: a finding, in the slim read, in the list, in the full read ---
  const set = await srv.app("POST", url("headline"), { lines: ["The link went live on October 5, 2026."] });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const withBad = (await one()).report.consistency;
  assert.ok(withBad.findings.some((f) => f.what.startsWith("An exact day")), JSON.stringify(withBad));
  assert.ok(withBad.findings.length > baseline);
  const list = (await srv.app("GET", `/api/reports?month=${month}`)).body.reports.find((r) => r.client === "c1");
  assert.ok(list.consistency.findings.some((f) => f.what.startsWith("An exact day")), "the Reports list row carries it");
  const full = (await srv.app("GET", url("one"))).body.report;
  assert.ok(full.report.consistency.findings.some((f) => f.what.startsWith("An exact day")), "the full read carries it");
  ok("the findings are in the slim read, the full read and the list row");

  // --- the app's route refuses Approve ---
  const refused = await srv.app("POST", url("approve"), { confirm: true, expectedBuiltAt: (await one()).builtAt });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "numbers-disagree");
  assert.match(refused.body.message, /^Numbers disagree: /);
  assert.equal((await one()).status, "draft", "nothing was approved");
  ok("POST /api/reports/approve answers 422 numbers-disagree and approves nothing");

  // --- the MCP reads add `consistency`; no tool approves ---
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "consistency-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name}: ${text.slice(0, 400)}`);
    return JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!tools.some((n) => /approve/.test(n) && /report/.test(n) && !/pr_release/.test(n)), "no MCP tool approves a monthly report");
  const cr = await call("client_report", { project: "c1", month, includeHtml: false });
  assert.ok(cr.consistency.findings.some((f) => f.what.startsWith("An exact day")), JSON.stringify(cr.consistency));
  assert.equal(cr.consistency.version, withBad.version);
  for (const k of ["status", "builtAt", "headline", "report", "approvedVersions", "headlineEdited", "hasPrivateLink"]) assert.ok(k in cr, `client_report still has ${k}`);
  const crs = await call("client_reports", { month, projects: ["c1"] });
  assert.ok(crs.reports[0].consistency.findings.length > baseline, "client_reports rows carry it");
  ok("client_report and client_reports add a consistency field; no tool approves");

  // --- fixed: back to the built headline, then Approve goes through ---
  assert.equal((await srv.app("POST", url("headline"), { lines: [] })).status, 200);
  const clean = await one();
  assert.equal(clean.report.consistency.findings.length, baseline);
  if (baseline === 0) {
    const approved = await srv.app("POST", url("approve"), { confirm: true, expectedBuiltAt: clean.builtAt });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.report.status, "approved");
    ok("fixed, Approve goes through");
  } else ok(`fixed back to the ${baseline} finding(s) of the seeded data (Approve stays refused: ${baseline} finding(s) remain)`);
} finally {
  await srv.stop();
}
console.log("report consistency route + MCP: finding in slim/full/list, approve 422, MCP field added, approve after the fix");
