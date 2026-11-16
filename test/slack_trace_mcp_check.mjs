// The trace through the app's route (server/slackApi.mjs GET /api/slack/trace) and the MCP's slack_trace (mcp/tools/slackTrace.mjs), through the
// in-process transport (no network): read-only, filters, the 90-day window, and no way to change or delete a trace. The tool is registered in the real
// MCP server beside no write tool for it.
// Run: node test/slack_trace_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { openSlackStore } from "../server/slackStore.mjs";
import { createSlackApi } from "../server/slackApi.mjs";
import { setTransport } from "../mcp/vaultSource.mjs";
import { registerSlackTraceTool } from "../mcp/tools/slackTrace.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-11-15T20:00:00Z");
let clock = NOW;
const { store } = await openSlackStore(":memory:", { now: () => clock });
const handle = createSlackApi({ store, bot: { status: () => ({}) }, sendJson: (res, code, body) => ((res.code = code), (res.body = body), true), log: { warn() {} } });
const methods = [];
setTransport(async (pathAndQuery, init = {}) => {
  const url = new URL(pathAndQuery, "http://x");
  const req = Readable.from(init.body ? [Buffer.from(init.body)] : []);
  req.method = init.method || "GET";
  methods.push(req.method);
  req.headers = { ...(init.headers || {}) };
  const res = {};
  assert.ok(await handle(req, res, url));
  return new Response(JSON.stringify(res.body), { status: res.code, headers: { "content-type": "application/json" } });
});

const tools = new Map();
registerSlackTraceTool({ registerTool: (name, config, h) => tools.set(name, { config, h }) });
assert.deepEqual([...tools.keys()], ["slack_trace"]);
const call = async (args) => {
  const r = await tools.get("slack_trace").h(args);
  return { isError: !!r.isError, data: JSON.parse(r.content[0].text) };
};
{
  const cfg = tools.get("slack_trace").config;
  assert.match(cfg.description, /^Read-only/);
  assert.ok(!["dryRun", "confirm", "confirmToken", "force", "id"].some((k) => k in cfg.inputSchema), "no write switch, nothing to point at one trace to change it");
  ok("slack_trace is registered as a read: no write switch");
}

const t1 = store.beginTrace({ channel: "C1", threadTs: "10.1", messageTs: "10.1", askerId: "UKALRAJ01", askerName: "Kalraj Virk", isOwner: true, question: "OCT, Fick's Detailing Refresh", model: "gpt-4.1" });
store.addTraceStep(t1, { kind: "tool", name: "refresh_report", args: "project=Fick's, month=2026-10", outcome: "done, nothing changed", detail: "I rebuilt Fick's Detailing October 2026: nothing in its data changed", proof: { action: "refresh_report", happened: true, changed: false, before: { builtAt: 1, builds: 61 }, after: { builtAt: 1, builds: 61 } }, ms: 412 });
store.addTraceStep(t1, { kind: "answer", detail: "I rebuilt Fick's Detailing October 2026: nothing in its data changed since Sun 15 Nov 5:11 AM PT", outcome: "answered" });
clock = NOW + 60_000;
const t2 = store.beginTrace({ channel: "C1", threadTs: "20.1", messageTs: "20.1", askerId: "UALI00001", askerName: "Ali Asghar", isOwner: false, question: "where does nvs rank?", model: "gpt-4.1" });
store.addTraceStep(t2, { kind: "tool", name: "rank_positions", args: "project=nvs", outcome: "ok", ms: 90 });
store.addTraceStep(t2, { kind: "answer", detail: "NVS is #3.\n\nChecked: rank positions", outcome: "answered" });
clock = NOW + 120_000;
{
  const all = await call({});
  assert.equal(all.isError, false);
  assert.equal(all.data.total, 2);
  assert.equal(all.data.windowDays, 90);
  assert.equal(all.data.answers[0].asker, "Ali Asghar", "newest first");
  const fick = all.data.answers[1];
  assert.equal(fick.question, "OCT, Fick's Detailing Refresh");
  assert.equal(fick.tools[0].name, "refresh_report");
  assert.equal(fick.tools[0].proof.changed, false);
  assert.equal(fick.tools[0].proof.before.builds, 61);
  assert.equal(fick.tools[0].ms, 412);
  assert.equal(fick.answer.outcome, "answered");
  assert.ok(fick.atLocal || fick.at, "times are given");
  ok("slack_trace: the question, each tool with its outcome and proof, and the answer, newest first");
}
{
  assert.equal((await call({ asker: "ali" })).data.total, 1);
  assert.equal((await call({ tool: "refresh_report" })).data.answers[0].asker, "Kalraj Virk");
  assert.equal((await call({ channel: "C1", threadTs: "20.1" })).data.total, 1);
  assert.equal((await call({ limit: 1 })).data.shown, 1);
  assert.equal((await call({ tool: "not_a_tool" })).data.total, 0);
  ok("filters: by asker, tool, thread, limit");
}
{
  clock = NOW + 95 * 86400_000;
  assert.equal((await call({})).data.total, 0, "after 90 days the old rows are not shown…");
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM slack_trace").get().n, 2, "…and are still stored");
  clock = NOW + 120_000;
  assert.ok(methods.every((m) => m === "GET"), "the tool only ever sent GET");
  // The route has no way to change or delete: any other method is refused.
  for (const method of ["POST", "PUT", "DELETE"]) {
    const req = Readable.from([]);
    req.method = method;
    req.headers = {};
    const res = {};
    await handle(req, res, new URL("/api/slack/trace", "http://x"));
    assert.equal(res.code, 405, `${method} /api/slack/trace is refused`);
  }
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM slack_trace").get().n, 2);
  ok("90-day window (older rows stay stored); the route answers GET only");
}
{
  process.env.RANKLENS_URL ||= "http://127.0.0.1:9";
  process.env.RANKLENS_PASSWORD ||= "unused";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "trace-check", version: "1" });
  await client.connect(b);
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes("slack_trace"), "slack_trace is registered in the real MCP server");
  assert.ok(!names.some((n) => /slack_trace_|(delete|clear|edit|update|remove)_?(slack_)?trace/.test(n)), "no tool changes or deletes a trace");
  ok("the real MCP server lists slack_trace and no tool that changes a trace");
}
console.log("slack_trace_mcp_check: passed");
process.exit(0);
