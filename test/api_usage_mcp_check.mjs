// The MCP's answer for Ahrefs units, Mangools backlink rows and Semrush units per client (api_usage, and cost_report's `apiUsage`): a real throwaway server
// stands behind it, with a few logged uses written to its cost store before it starts. Nothing real is called and nothing is spent. The fields cost_report had
// before are still there (additive only).
// Run: node test/api_usage_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";
import { openCostStore } from "../server/costStore.mjs";
import { openApiUse } from "../server/apiUse.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const THIS = new Date().toISOString().slice(0, 7);
const now = Date.now();

const srv = await startThrowawayServer({
  password: PASSWORD,
  beforeStart: async (dir) => {
    await seedStores(dir);
    const opened = await openCostStore(path.join(dir, "costs", "costs.sqlite"));
    assert.ok(opened.ok, opened.reason);
    const log = openApiUse(opened.store.db);
    log.record({ source: "ahrefs", feature: "backlinks-pull", units: 3000, client: "c1", basis: "read", askedBy: "person", at: now });
    log.record({ source: "ahrefs", feature: "keyword-difficulty", units: 550, client: "c1", basis: "read", askedBy: "claude-mcp", askedDetail: "keyword_difficulty", at: now });
    log.record({ source: "ahrefs", feature: "domain-traffic", units: 100, client: "c1", basis: "estimated", at: now });
    log.record({ source: "mangools", feature: "backlinks-pull", units: 1500, client: "c1", basis: "counted", at: now });
    log.record({ source: "semrush", feature: "backlinks-pull", units: 80, client: "c1", basis: "counted", at: now });
    log.record({ source: "ahrefs", feature: "domain-traffic", units: 20, basis: "counted", at: now }); // no client
    opened.store.db.close();
  },
});
try {
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  for (let i = 0; i < 150; i++) {
    const h = await (await fetch(`${srv.base}/healthz`)).json();
    if (h.up?.costs && h.market === "on") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "api-usage-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  assert.ok((await client.listTools()).tools.some((t) => t.name === "api_usage"));

  // --- api_usage: per client, in units ---
  const r = await call("api_usage", { month: THIS });
  assert.deepEqual(r.thisMonthAcrossClients, { ahrefsUnits: 3670, mangoolsBacklinkRows: 1500, semrushUnits: 80, dataforseoChargedUsd: 0 });
  assert.match(r.summary, /3,670 Ahrefs units, 1,500 Mangools backlink rows, 80 Semrush units/);
  const demo = r.byClient.find((c) => c.client === "Demo Shop");
  assert.deepEqual({ ahrefsUnits: demo.ahrefsUnits, mangoolsBacklinkRows: demo.mangoolsBacklinkRows, semrushUnits: demo.semrushUnits }, { ahrefsUnits: 3650, mangoolsBacklinkRows: 1500, semrushUnits: 80 }, "named by its project, in its own units");
  assert.deepEqual(demo.estimatedPart, { ahrefsUnits: 100, mangoolsBacklinkRows: 0, semrushUnits: 0 }, "the price list's share is said");
  assert.deepEqual(demo.features[0], { feature: "Backlinks pull", api: "Ahrefs", used: 3000, unit: "units", uses: 1 }, "biggest feature first");
  assert.equal(r.byClient.at(-1).client, "Agency (no client)", "a use with no client is the agency's");
  assert.equal(JSON.stringify(r.byClient).includes("$"), false, "no unit is turned into a dollar figure");
  assert.match(r.note, /never converted|none is converted/i);
  assert.ok(r.startedOn);
  ok("api_usage: Ahrefs units, Mangools rows and Semrush units per client and feature, this month across clients, the estimated share, the agency's own use");

  // --- filters list the uses behind the numbers ---
  const one = await call("api_usage", { month: THIS, project: "Demo Shop", source: "ahrefs" });
  assert.equal(one.byClient.length, 1);
  assert.deepEqual({ ahrefsUnits: one.byClient[0].ahrefsUnits, mangoolsBacklinkRows: one.byClient[0].mangoolsBacklinkRows }, { ahrefsUnits: 3650, mangoolsBacklinkRows: 0 }, "the client's figures follow the filter");
  assert.equal(one.thisMonthAcrossClients.mangoolsBacklinkRows, 1500, "the across-clients total stays the whole month");
  assert.equal(one.uses.total, 3);
  const u = one.uses.rows.find((x) => x.feature === "Keyword difficulty");
  assert.deepEqual({ client: u.client, api: u.api, used: u.used, how: u.how, askedBy: u.askedBy }, { client: "Demo Shop", api: "Ahrefs", used: 550, how: "read back from the account", askedBy: "Claude (MCP): keyword_difficulty" });
  assert.equal(one.uses.rows.find((x) => x.feature === "Domains traffic").how, "estimated (price list)");
  const agency = await call("api_usage", { month: THIS, project: "agency" });
  assert.deepEqual(agency.byClient.map((c) => [c.client, c.ahrefsUnits]), [["Agency (no client)", 20]]);
  await call("api_usage", { month: THIS, project: "nobody.example" }, true);
  assert.equal((await call("api_usage", { month: THIS, feature: "domain-traffic" })).uses.total, 2);
  ok("api_usage: a client, an API or a feature narrows the answer and lists the logged uses with who asked and how the figure was got; 'agency' reads the no-client uses");

  // --- cost_report keeps everything it had and gains apiUsage ---
  const rep = await call("cost_report", { month: THIS });
  assert.ok(rep.report && rep.report.month === THIS, "the report is still there");
  assert.ok(rep.note, "and its note");
  assert.equal(rep.apiUsage.month, THIS);
  assert.deepEqual(rep.apiUsage.thisMonthAcrossClients, { ahrefsUnits: 3670, mangoolsBacklinkRows: 1500, semrushUnits: 80, dataforseoChargedUsd: 0 });
  assert.equal(rep.apiUsage.byClient.find((c) => c.client === "Demo Shop").ahrefsUnits, 3650);
  const empty = await call("cost_report", { month: "2020-01" });
  assert.equal(empty.apiUsage.byClient.length, 0, "a month with no use is an empty list, not an error");
  ok("cost_report: unchanged, plus apiUsage per client (additive)");
} finally {
  await srv.stop();
}
console.log("api usage mcp ok");
process.exit(0);
