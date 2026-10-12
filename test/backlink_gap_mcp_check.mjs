// The MCP's backlink_gap (docs/COMP-GAP-PLAN.md Part B): a real throwaway server, a real MCP client. The same numbers as the
// /api/v1 comparison (one function behind both), the whole-client view, the refusals, and that nothing is pulled or spent.
// Run: node test/backlink_gap_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { KW, P, PAGE, seedStore, vaultBase } from "./lib/gapFixture.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD, beforeStart: (dir) => seedStore(dir) });
let client;
try {
  assert.equal((await srv.putVault(vaultBase())).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "backlink-gap-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, { expectError = false } = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    if (expectError) {
      assert.ok(res.isError, `${name} should have failed: ${text.slice(0, 300)}`);
      return text;
    }
    assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
    return JSON.parse(text);
  };
  assert.ok((await client.listTools()).tools.some((t) => t.name === "backlink_gap"), "the tool is registered");
  const spendBefore = (await srv.app("GET", "/api/spend")).body;

  // One keyword: the same numbers as the /api/v1 comparison.
  const g = await call("backlink_gap", { project: P.id, keyword: KW });
  assert.equal(g.weightVersion, "ea-v0");
  assert.deepEqual([g.client.page, g.client.pageLinkingDomains, g.client.position], [PAGE, 1, 5]);
  assert.deepEqual(g.competitors.map((c) => [c.domain, c.pageLinkingDomains]), [["rival.invalid", 2], ["rival2.invalid", 3]]);
  assert.equal(g.median.pageLinkingDomains, 2.5);
  assert.equal(g.behind.pageLinkingDomains, 1.5);
  assert.deepEqual(g.gapSites.items.map((s) => s.domain), ["blog-b.example", "shared.example"], "spam and the client's own sites left out; ranked by weight");
  assert.ok(Math.abs(g.gapSites.items[0].weight - 0.805) < 1e-6);
  assert.equal(g.competitors[0].excluded.spam, 1, "the spam-marked domain is counted apart, never in the numbers");
  const v1 = await srv.v1((await srv.app("POST", "/api/settings/integration-tokens", { name: "r", scopes: ["read"] })).body.token, "GET", `/api/v1/clients/${P.id}/competitors/compare?keyword=${encodeURIComponent(KW)}`);
  assert.deepEqual(v1.body.result.gapSites.items.map((s) => [s.domain, s.weight]), g.gapSites.items.map((s) => [s.domain, s.weight]), "the MCP and the API agree");
  assert.equal(v1.body.result.median.pageLinkingDomains, g.median.pageLinkingDomains);
  ok("backlink_gap (one keyword): the page against each competitor's ranking page, median, behind, gap sites by weight; the same as the /api/v1 comparison");

  // The whole client: the site-level gap and one line per keyword.
  const w = await call("backlink_gap", { project: P.id });
  assert.equal(w.mode, "client");
  assert.deepEqual(w.competitorsChosen.sort(), ["rival.invalid", "rival2.invalid"]);
  assert.equal(w.keywords.length, 1);
  assert.deepEqual([w.keywords[0].keyword, w.keywords[0].client.pageLinkingDomains, w.keywords[0].median.pageLinkingDomains, w.keywords[0].behind.pageLinkingDomains], [KW, 1, 2.5, 1.5]);
  assert.ok(w.competitors.every((c) => c.page === null), "site-wide: no ranking page");
  assert.equal(w.gapSites.scope, "site");
  assert.ok(w.gapSites.items.length >= 3, "fresh.example links to rival's home page: a site-level gap site");
  ok("backlink_gap (the whole client): site-level gap against every chosen competitor, one line per keyword");

  // Refusals are plain statements.
  assert.match(await call("backlink_gap", { project: P.id, keyword: "not tracked" }, { expectError: true }), /not tracked/);
  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing spent");
  ok("backlink_gap: an untracked keyword is refused plainly; nothing pulled, nothing spent");
  console.log("backlink gap MCP: all checks passed");
} finally {
  await srv.stop();
}
process.exit(0);
