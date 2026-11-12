// The MCP's list_requests and update_request (mcp/tools/requests.mjs) against the real Requests routes (server/slackApi.mjs) and store, through the
// in-process transport (no network). Run: node test/slack_requests_mcp_check.mjs
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { openSlackStore } from "../server/slackStore.mjs";
import { createSlackApi } from "../server/slackApi.mjs";
import { setTransport } from "../mcp/vaultSource.mjs";
import { registerRequestTools } from "../mcp/tools/requests.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const { store } = await openSlackStore(":memory:");
const told = [];
const bot = { status: () => ({}), notify: async (r) => (told.push(`${r.id}:${r.status}:${r.note ?? ""}`), store.markNotified(r.id, r.status), true) };
const handle = createSlackApi({ store, bot, sendJson: (res, code, body) => ((res.code = code), (res.body = body), true), log: { warn() {} } });

setTransport(async (pathAndQuery, init = {}) => {
  const url = new URL(pathAndQuery, "http://x");
  const req = Readable.from(init.body ? [Buffer.from(init.body)] : []);
  req.method = init.method || "GET";
  req.headers = { ...(init.headers || {}) };
  const res = {};
  assert.ok(await handle(req, res, url));
  return new Response(JSON.stringify(res.body), { status: res.code, headers: { "content-type": "application/json" } });
});

const tools = new Map();
registerRequestTools({ registerTool: (name, _c, h) => tools.set(name, h) });
assert.deepEqual([...tools.keys()].sort(), ["list_requests", "update_request"]);
const run = async (name, args) => {
  const r = await tools.get(name)(args);
  return { isError: !!r.isError, data: JSON.parse(r.content[0].text) };
};

store.addRequest({ fromName: "Carlos", fromSlackId: "UCARLOS01", forName: "Kalraj", clientId: "p1", clientName: "NVS Customs", what: "add a keyword", summary: "Add keyword", channel: "C1", threadTs: "1.1", messageTs: "1.1" });
store.addRequest({ fromName: "Dana", fromSlackId: "UDANA0001", forName: "Kalraj", clientName: "Jev Tint", what: "run a scan", summary: "Run a scan", channel: "C1", threadTs: "2.1", messageTs: "2.1" });

{
  const all = await run("list_requests", {});
  assert.equal(all.data.total, 2);
  assert.equal(all.data.requests[0].from, "Dana", "newest first");
  assert.equal((await run("list_requests", { from: "carlos" })).data.total, 1, "from, any case");
  assert.equal((await run("list_requests", { client: "nvs" })).data.total, 1);
  assert.equal((await run("list_requests", { status: ["done"] })).data.total, 0);
  assert.equal((await run("list_requests", { for: "kalraj", status: ["new", "accepted"] })).data.total, 2);
  ok("list_requests: filters by who asked, who it is for, status and client");
}
{
  const dry = await run("update_request", { id: 1, status: "done", note: "Added", dryRun: true });
  assert.equal(dry.data.dryRun, true);
  assert.match(dry.data.wouldPostInSlack, /<@UCARLOS01> #1 is done: Added/);
  assert.equal(store.getRequest(1).status, "new", "a dry run changes nothing");
  assert.equal(told.length, 0);
  const real = await run("update_request", { id: 1, status: "done", note: "Added" });
  assert.equal(real.data.request.status, "done");
  assert.equal(real.data.slackNotified, true);
  assert.deepEqual(told, ["1:done:Added"]);
  assert.equal(store.history(1).at(-1).by, "Kalraj", "a plain call is Kalraj's");
  assert.equal((await run("update_request", { id: 99, status: "done" })).isError, true);
  assert.equal((await run("update_request", { id: 1 })).isError, true, "needs a status or a note");
  ok("update_request: dry run shows the Slack message and changes nothing; the real call marks done, tells Slack once; unknown id and empty call are errors");
}
console.log("slack requests MCP checks passed");
