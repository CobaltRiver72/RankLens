// recover_lost_checks through a real MCP client against a throwaway server (no DataForSEO key: nothing here can reach DataForSEO or spend).
// The dry run says how many lost checks there are and that it is free; confirm with no key on the server reads nothing and says so.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/recover_lost_checks_mcp.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const PASSWORD = "recover check";
const now = Date.now();
const srv = await startThrowawayServer({
  password: PASSWORD,
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const err = { projectId: "p1", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, items: [], itemTypes: [], error: "Task Not Found. (persisted past the 120s grace window)" };
    store.addCheck({ ...err, id: "e1", keyword: "ppf naples", checkedAt: now - 3 * 86_400_000, taskId: "T-1" }, "schedule");
    store.addCheck({ ...err, id: "e2", keyword: "tint naples", checkedAt: now - 2 * 86_400_000, taskId: "T-2" }, "schedule");
    store.addCheck({ ...err, id: "e3", keyword: "no id naples", checkedAt: now - 2 * 86_400_000 }, "schedule");
    store.close();
  },
});
try {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "recover-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools;
  const tool = tools.find((t) => t.name === "recover_lost_checks");
  assert.ok(tool, "recover_lost_checks is registered");
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["confirm"], "its only parameter is confirm");
  assert.match(tool.description, /FREE: reads answers DataForSEO already holds, no new tasks/);
  const call = async (args) => {
    const res = await client.callTool({ name: "recover_lost_checks", arguments: args });
    assert.ok(!res.isError, res.content?.[0]?.text);
    return JSON.parse(res.content[0].text);
  };

  const dry = await call({});
  assert.equal(dry.dryRun, true, "without confirm it is a dry run");
  assert.equal(dry.candidates, 2, "the two errored rows with a task id (not the one without)");
  assert.equal(dry.recovered, 0);
  assert.deepEqual(dry.byClient, { p1: { candidates: 2, recovered: 0, stillNotFound: 0 } });
  assert.match(dry.report, /Free: reads answers DataForSEO already holds, no new tasks/);
  console.log("  ✓ the dry run: 2 candidates, free, nothing read");

  const run = await call({ confirm: true });
  assert.equal(run.dryRun, undefined);
  assert.equal(run.candidates, 2);
  assert.equal(run.recovered, 0, "the server has no DataForSEO key here");
  assert.equal(run.errors, 2);
  assert.match(run.error, /no DataForSEO key/);
  console.log("  ✓ confirm with no key on the server: nothing read, counted as errors, nothing stored");
} finally {
  await srv.stop();
}
console.log("recover_lost_checks_mcp: passed");
process.exit(0);
