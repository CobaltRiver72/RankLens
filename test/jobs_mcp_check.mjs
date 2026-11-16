// The MCP `jobs` tool through a real MCP client against a throwaway server: read-only, and there is no tool that starts or stops a job.
// Run: node test/jobs_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "jobs-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools;
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("jobs"));
  assert.ok(!names.some((n) => /^(start|stop|cancel|run|retry|kill|delete)_?jobs?$|^cancel_job|^stop_job|^start_job/.test(n)), "no tool starts, stops or changes a job");
  const res = await client.callTool({ name: "jobs", arguments: {} });
  assert.ok(!res.isError, res.content?.[0]?.text);
  const out = JSON.parse(res.content[0].text);
  assert.equal(out.busy, false, "a fresh server has no open jobs");
  assert.deepEqual(out.counts, { open: 0, queued: 0, running: 0 });
  assert.deepEqual(out.open, []);
  assert.ok(Array.isArray(out.recent));
  const bad = await client.callTool({ name: "jobs", arguments: { kind: "client_document" } });
  assert.ok(bad.isError, "only the three job kinds can be asked for");
  console.log("  ✓ jobs reads the server's job list (open and recent); nothing can start or stop a job through MCP");
} finally {
  await srv.stop();
}
console.log("jobs_mcp_check: passed");
process.exit(0);
