// backup_status through a real MCP client against a throwaway server (no R2 set up). Read-only, and no tool can change the cap.
// Run: node test/backup_mcp_check.mjs        (mcp/node_modules installed)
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
  const client = new Client({ name: "backup-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes("backup_status"));
  assert.ok(!tools.some((n) => /(^|_)cap($|_)|run_backup|backup_now|set_backup|delete_backup|remove_backup/.test(n)), "no tool changes the cap or runs/removes a backup");
  const res = await client.callTool({ name: "backup_status", arguments: {} });
  assert.ok(!res.isError, res.content?.[0]?.text);
  const out = JSON.parse(res.content[0].text);
  assert.equal(out.configured, false);
  assert.match(out.reason, /RANKLENS_R2/);
  assert.deepEqual(out.alerts, []);
  assert.equal(out.lastBackup, null);
  console.log("  ✓ backup_status reads the server's backup record; with R2 not set up it says so; no tool can change the cap");
} finally {
  await srv.stop();
}
console.log("backup_mcp_check: passed");
process.exit(0);
