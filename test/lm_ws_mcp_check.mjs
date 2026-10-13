// The MCP's linkmap_workspace tool (docs/LINKMAP-API-CONTRACT.md §15) through a real MCP client against a throwaway server: the requests LinkMap asked for with the total
// price (and that nothing was spent), the page patches it handed over (also on the client's timeline), and the edited articles waiting for the owner.
// Run: node test/lm_ws_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-wsm", name: "WS MCP Test", client: "https://ws-mcp.invalid/", createdAt: 1, updatedAt: 1, linkmapSync: { on: true, since: 1 } };
  const vault = {
    project: [P],
    trackedKeyword: [],
    linkPlanItem: [{ id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://ws-mcp.invalid/a/", anchorType: "partial", anchorText: "coating", status: "planned", createdAt: 1, updatedAt: 1 }],
    placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  };
  assert.equal((await srv.putVault(vault)).status, 200);
  const W = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap worker", scopes: ["read", "jobs", "results"] })).body.token;
  const spendBefore = (await srv.app("GET", "/api/spend")).body;

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "ws-mcp-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };
  assert.ok((await client.listTools()).tools.some((t) => t.name === "linkmap_workspace"));

  // Nothing yet.
  const none = await call("linkmap_workspace", { project: P.id });
  assert.equal(none.open, 0);
  assert.equal(none.estimate.totalUsd, 0);
  assert.deepEqual(none.requests, []);

  // LinkMap asks for three checks; the tool shows them with the price and says nothing was spent.
  const asked = await srv.v1(W, "POST", `/api/v1/clients/${P.id}/serp/requests`, { searches: [1, 2, 3].map((i) => ({ query: `search ${i}`, location: "Naples, FL", why: `reason ${i}`, page: "https://ws-mcp.invalid/a/" })) });
  assert.equal(asked.body.kept.length, 3, JSON.stringify(asked.body));
  const req = await call("linkmap_workspace", { project: P.id, what: "requests" });
  assert.equal(req.open, 3);
  assert.deepEqual(req.estimate, { checks: 3, depth: 10, perCheckUsd: 0.0006, totalUsd: 0.0018, queue: "standard", note: "DataForSEO's standard queue; live mode costs more." });
  assert.deepEqual(req.requests.map((r) => [r.query, r.location, r.device, r.why, r.page]), [1, 2, 3].map((i) => [`search ${i}`, "Naples, FL", "desktop", `reason ${i}`, "https://ws-mcp.invalid/a/"]));
  assert.match(req.note, /Nothing has been spent/);
  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "reading the requests spends nothing");
  ok("linkmap_workspace requests: the open requests with why and page, the total price at depth 10, nothing spent");

  // Page patches: listed, one page's, and on the timeline.
  const patch = (id, page, day) => ({ schemaVersion: 1, patchId: id, page, handedOverAt: day, summary: `Patch ${id}`, changes: [{ type: "title", what: "New title" }], scores: { content: { before: 0.4, after: 0.7 }, links: { before: 0.1, after: 0.2 } }, layer: "core", version: "Working v1" });
  assert.equal((await srv.v1(W, "POST", `/api/v1/clients/${P.id}/page-patches`, patch("a", "https://ws-mcp.invalid/a/", "2026-09-01"))).status, 200);
  assert.equal((await srv.v1(W, "POST", `/api/v1/clients/${P.id}/page-patches`, patch("b", "https://ws-mcp.invalid/b/", "2026-09-02"))).status, 200);
  const all = await call("linkmap_workspace", { project: P.id, what: "patches" });
  assert.deepEqual(all.patches.map((x) => x.patchId), ["b", "a"], "newest first");
  assert.equal(all.patches[0].layer, "core");
  assert.equal((await call("linkmap_workspace", { project: P.id, what: "patches", page: "https://ws-mcp.invalid/a/" })).patches.length, 1);
  const tl = await call("client_timeline", { project: P.id, source: "patch" });
  assert.deepEqual(tl.events.map((e) => [e.id, e.day, e.page]), [["pp|a", "2026-09-01", "https://ws-mcp.invalid/a/"], ["pp|b", "2026-09-02", "https://ws-mcp.invalid/b/"]], "a patch is a dated event on the timeline");
  ok("linkmap_workspace patches: newest first, one page's, and each is an event on client_timeline");

  // An edited article waiting for the owner.
  const rv = await srv.v1(W, "POST", `/api/v1/clients/${P.id}/placements/lp1/revisions`, { schemaVersion: 1, title: "T", text: "An edited article about coating.", anchor: "coating", note: "tighter", scores: { before: 0.2, after: 0.4 } });
  assert.equal(rv.status, 200, JSON.stringify(rv.body));
  const revs = await call("linkmap_workspace", { project: P.id, what: "revisions" });
  assert.equal(revs.total, 1);
  assert.equal(revs.revisions[0].state, "open");
  assert.equal(revs.revisions[0].fromLinkmap, true);
  const one = await call("linkmap_workspace", { project: P.id, what: "revisions", itemId: "lp1" });
  assert.equal(one.revisions[0].text, "An edited article about coating.");
  ok("linkmap_workspace revisions: the open edits (one item's with its text), marked from LinkMap");

  // Planned placement through the MCP is covered in lm_ws_placement_check.mjs.
  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing here spends");
  ok("nothing spent");
} finally {
  await srv.stop();
}
