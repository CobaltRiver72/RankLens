// The AI visibility MCP tools through a real MCP client against a throwaway server (no DataForSEO key, tracking OFF: nothing can spend).
// Run: node test/ai_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-ai", name: "AI Test Detailing", client: "https://ai-test.invalid/", createdAt: 1, updatedAt: 1 };
  const tk = (q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, updatedAt: 1, location: "Naples, FL" });
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [tk("ceramic coating naples"), tk("window tinting naples")], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "ai-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["ai_prompts", "suggest_ai_prompts", "set_ai_prompts", "ai_visibility", "ai_answer"]) assert.ok(tools.includes(n), n);

  const start = await call("ai_prompts", { project: P.id });
  assert.equal(start.trackingOn, false, "tracking is off until the user switches it on");
  assert.deepEqual(start.prompts, []);
  assert.equal(start.costAsSet.monthlyUsd >= 0, true);
  ok("ai_prompts: tracking OFF, no prompts yet, the cost as set shown");

  const sug = await call("suggest_ai_prompts", { project: P.id });
  assert.ok(sug.prompts.length >= 2, "prompts are generated from the tracked keywords");
  assert.ok(sug.prompts.every((p) => p.id && p.text && p.kind));
  assert.equal((await call("ai_prompts", { project: P.id })).prompts.length, 0, "suggesting saves nothing");
  ok("suggest_ai_prompts: generated from the tracked keywords and saved nowhere");

  const chosen = sug.prompts.slice(0, 3).map((p, i) => ({ text: p.text, kind: p.kind, starred: i === 0 }));
  const dry = await call("set_ai_prompts", { project: P.id, prompts: chosen, dryRun: true });
  assert.match(dry.summary, /Would save 3 prompts/);
  assert.equal((await call("ai_prompts", { project: P.id })).prompts.length, 0, "dryRun writes nothing");
  const saved = await call("set_ai_prompts", { project: P.id, prompts: [...chosen, chosen[0]] });
  assert.equal(saved.prompts.length, 3, "a repeated prompt is one");
  const after = await call("ai_prompts", { project: P.id });
  assert.equal(after.prompts.length, 3);
  assert.equal(after.trackingOn, false, "saving prompts never switches tracking on");
  assert.equal(after.prompts.filter((p) => p.starred).length, 1);
  ok("set_ai_prompts: dryRun writes nothing, a save stores the list, a repeat is one, tracking stays off");

  await call("set_ai_prompts", { project: P.id, prompts: [{ text: "Is Shop Positioner good?", kind: "question" }] }, true);
  await call("set_ai_prompts", { project: P.id, prompts: [{ text: "best coating", kind: "commercial" }, { text: "disavow links", kind: "question" }] }, true);
  await call("set_ai_prompts", { project: P.id, prompts: Array.from({ length: 6 }, (_, i) => ({ text: `starred ${i}`, kind: "commercial", starred: true })) }, true);
  assert.equal((await call("ai_prompts", { project: P.id })).prompts.length, 3, "refusals wrote nothing");
  ok("set_ai_prompts refuses the agency name, 'disavow' and more than 5 starred; nothing written");

  const vis = await call("ai_visibility", { project: P.id });
  assert.equal(vis.runs, 0);
  assert.deepEqual(vis.changes, []);
  assert.equal(vis.matrix.prompts.length, 3);
  const ans = await call("ai_answer", { project: P.id, prompt: after.prompts[0].text, platform: "chatgpt" });
  assert.deepEqual(ans.runs, []);
  assert.equal(ans.platform.id, "chatgpt");
  ok("ai_visibility and ai_answer: empty and honest before anything has run");
} finally {
  await srv.stop();
}
