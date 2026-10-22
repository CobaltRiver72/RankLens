// The MCP side of evidence: a work item carries a plain client line (refused if it breaks a hard rule) and can carry a redirect test;
// the item shows its proof. Run: node test/evidence_mcp_check.mjs   (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-ev", name: "Evidence Test", client: "https://ev.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "ev-check", version: "1" });
  await client.connect(b);
  const call = async (name, args, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 400)}`);
    return expectError ? text : JSON.parse(text);
  };
  const good = await call("create_work_item", { project: P.id, kind: "copy", title: "Rewrite the intro", clientLine: "Rewrote the introduction on your home page.", dedupeKey: "t1" });
  assert.equal(good.item.clientLine, "Rewrote the introduction on your home page.");
  const bad = await call("create_work_item", { project: P.id, kind: "copy", title: "x", clientLine: "Shop Positioner rewrote your page.", dedupeKey: "t2" }, true);
  assert.match(bad, /clientLine: That text breaks a RankLens rule/);
  const bad2 = await call("update_work_item", { id: good.item.id, clientLine: "We will disavow nothing." }, true);
  assert.match(bad2, /clientLine/);
  const upd = await call("update_work_item", { id: good.item.id, clientLine: "Rewrote the introduction so it says what you do." });
  assert.equal(upd.item.clientLine, "Rewrote the introduction so it says what you do.");
  const rd = await call("create_work_item", { project: P.id, kind: "redirect", title: "301 the old page", redirect: { from: "https://ev.invalid/old/", to: "https://ev.invalid/new/" }, dedupeKey: "t3" });
  assert.deepEqual(rd.item.redirectTest, { from: "https://ev.invalid/old/", to: "https://ev.invalid/new/", last: null });
  assert.equal(rd.item.status, "planned", "a redirect item is open until the test passes");
  ok("create_work_item and update_work_item take a plain client line, refuse one that breaks a hard rule, and a redirect item carries its own test");
} finally {
  await srv.stop();
}
console.log("evidence_mcp_check: all passed");
process.exit(0);
