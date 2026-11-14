// The backlink article read (docs/LINKMAP-API-CONTRACT.md §15.2): GET /placements?itemId= carries the kit's title, article, sha, target page, anchor and
// type, and the new plannedPlacement (article | sidebar | footer | author-bio | other, or null). And the MCP's update_link_plan_item sets and clears it.
// Run: node test/lm_ws_placement_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-pp", name: "Placement Test", client: "https://pp.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };
  const vault = {
    project: [P],
    trackedKeyword: [],
    linkPlanItem: [
      { id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://pp.invalid/ceramic/", anchorType: "partial", anchorText: "ceramic coating", plannedPlacement: "sidebar", status: "planned", createdAt: 1, updatedAt: 1 },
      { id: "lp2", projectId: P.id, month: "2026-10", targetPage: "https://pp.invalid/ppf/", anchorType: "branded", status: "planned", createdAt: 1, updatedAt: 1 },
    ],
    placementKit: [{ id: "kit|lp1", projectId: P.id, linkPlanItemId: "lp1", status: "draft", title: "Ceramic coating in Naples", copyText: "A short article about ceramic coating.", copyHtml: "<p>A short article about ceramic coating.</p>", wordCount: 6, link: { anchorText: "ceramic coating", targetUrl: "https://pp.invalid/ceramic/" }, createdAt: 1, updatedAt: 1 }],
    placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  };
  assert.equal((await srv.putVault(vault)).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const get = (q = "") => srv.v1(R, "GET", `/api/v1/clients/${P.id}/placements${q}`);

  // --- the route ---------------------------------------------------------------------------------------------------------------------
  const one = await get("?itemId=lp1");
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal(one.body.items.length, 1);
  const a = one.body.items[0];
  assert.equal(a.itemId, "lp1");
  assert.equal(a.plannedPlacement, "sidebar", "where on the page the link is planned");
  assert.equal(a.kit.title, "Ceramic coating in Naples");
  assert.equal(a.articleText, "A short article about ceramic coating.");
  assert.equal(a.articleSha.length, 64);
  assert.equal(a.truncated, false);
  assert.equal(a.targetPage, "https://pp.invalid/ceramic/");
  assert.equal(a.anchor, "ceramic coating");
  assert.equal(a.anchorType, "partial");
  const two = (await get("?itemId=lp2")).body.items[0];
  assert.equal(two.plannedPlacement, null, "not decided reads as null");
  assert.equal(two.articleText, null, "no kit: no article");
  assert.equal((await get("?itemId=nope")).status, 404);
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/placements?itemId=lp1`)).status, 401);
  ok("placements?itemId=: the article, its sha, the target page, the anchor and its type, and plannedPlacement (null when not decided)");

  // --- the MCP sets and clears it ---------------------------------------------------------------------------------------------
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [x, y] = InMemoryTransport.createLinkedPair();
  await server.connect(x);
  const client = new Client({ name: "ws-check", version: "1" });
  await client.connect(y);
  const call = async (name, args = {}, { expectError = false } = {}) => {
    // A bad argument is refused either as a tool error or, by some SDK versions, as a protocol error: both are a refusal.
    const res = await client.callTool({ name, arguments: args }).catch((e) => (expectError ? { isError: true, content: [{ text: String(e?.message || e) }] } : Promise.reject(e)));
    const text = res.content?.[0]?.text ?? "";
    if (expectError) {
      assert.ok(res.isError, `${name} should have failed: ${text.slice(0, 300)}`);
      return text;
    }
    assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };
  const dry = await call("update_link_plan_item", { id: "lp2", plannedPlacement: "author-bio", dryRun: true });
  assert.equal(dry.item.plannedPlacement, "author-bio");
  assert.equal((await get("?itemId=lp2")).body.items[0].plannedPlacement, null, "a dry run writes nothing");
  const set = await call("update_link_plan_item", { id: "lp2", plannedPlacement: "footer" });
  assert.equal(set.item.plannedPlacement, "footer");
  assert.equal((await get("?itemId=lp2")).body.items[0].plannedPlacement, "footer", "the route reads what the tool wrote");
  await call("update_link_plan_item", { id: "lp2", plannedPlacement: "blog" }, { expectError: true });
  const cleared = await call("update_link_plan_item", { id: "lp2", plannedPlacement: null });
  assert.equal(cleared.item.plannedPlacement, null);
  assert.equal((await get("?itemId=lp2")).body.items[0].plannedPlacement, null, "null clears it");
  const made = await call("create_link_plan_item", { pointsTo: "website", project: P.id, month: "2026-11", targetPage: "https://pp.invalid/tint/", anchorType: "branded", plannedPlacement: "article", dedupeKey: "ws-1" });
  assert.equal(made.item.plannedPlacement, "article");
  ok("MCP: update_link_plan_item and create_link_plan_item take plannedPlacement (null clears; a bad word is refused; a dry run writes nothing)");
} finally {
  await srv.stop();
}
