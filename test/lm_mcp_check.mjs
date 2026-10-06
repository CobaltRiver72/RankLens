// The LinkMap MCP tools (request_linkmap_score, linkmap_results) through a real MCP client against a throwaway server:
// queued only while the client's switch is on, dryRun queues nothing, results come back guarded and labelled.
// Run: node test/lm_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
let client;
try {
  const P = { id: "p-lmcp", name: "LM MCP Test", client: "https://lm-mcp.invalid/", createdAt: 1, updatedAt: 1 };
  const base = (extra = {}) => ({
    project: [{ ...P, ...extra }],
    trackedKeyword: [],
    linkPlanItem: [{ id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://lm-mcp.invalid/a/", anchorType: "partial", anchorText: "coating", status: "planned", createdAt: 1, updatedAt: 1 }],
    placementKit: [],
    placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal((await srv.putVault(base())).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "lm-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, { expectError = false } = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    if (expectError) assert.ok(res.isError, `${name} should have failed: ${text.slice(0, 300)}`);
    else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
    return body;
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes("request_linkmap_score") && tools.includes("linkmap_results"));

  // Switch OFF: nothing can be queued, however it is asked.
  const off = await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "lp1" });
  assert.equal(off.queued, false);
  assert.equal(off.sendToLinkmap, false);
  assert.match(off.summary, /off for this client/);
  assert.equal((await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body.counts.queued, 0);
  const offRes = await call("linkmap_results", { project: P.id });
  assert.equal(offRes.sendToLinkmap, false);
  assert.deepEqual(offRes.results, []);
  ok("switch off: request_linkmap_score queues nothing and says why; linkmap_results says it is off");

  // Switch ON: dryRun queues nothing; a real request queues; a second replaces the first queued one.
  assert.equal((await srv.putVault(base({ linkmapSync: { on: true, since: Date.now() - 1000 } }))).status, 200);
  const dry = await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "lp1", stage: "draft", dryRun: true });
  assert.equal(dry.queued, false);
  assert.match(dry.summary, /Would queue score_placement/);
  assert.equal((await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body.counts.queued, 0, "a dry run queues nothing");
  const real = await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "lp1" });
  assert.equal(real.queued, true);
  assert.equal(real.job.status, "queued");
  assert.deepEqual(real.job.subject, { itemId: "lp1", stage: "draft" });
  const second = await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "lp1" });
  assert.equal(second.replacedQueued, 1, "the newer request replaces the older queued one");
  assert.equal((await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body.counts.queued, 1);
  await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "no-such-item" }, { expectError: true });
  await call("request_linkmap_score", { project: P.id, kind: "score_page" }, { expectError: true });
  ok("switch on: dryRun queues nothing, a request queues one job, a newer one replaces it; an unknown item and a missing page are refused");

  // A worker posts a result (with text that must not be shown); linkmap_results shows it guarded and labelled.
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
  const [j] = (await srv.v1(T, "POST", "/api/v1/jobs/claim", { max: 1 })).body.jobs;
  const posted = await srv.v1(T, "POST", `/api/v1/jobs/${j.id}/complete`, {
    result: { schemaVersion: 1, value: 0.6, upperBound: true, verdict: null, jev: { run: false }, reasons: ["Jev was not run.", "Shop<b></b>Positioner placed it"], suggestions: [{ what: "Disavow first", why: "x" }, { what: "use a partial anchor", why: "natural" }], estimate: true },
    costUsd: 0,
    linkmapVersion: "w1",
    lease: j.lease,
  });
  assert.equal(posted.status, 200);
  const one = await call("linkmap_results", { project: P.id, itemId: "lp1", stage: "draft" });
  assert.equal(one.result.payload.value, 0.6);
  assert.equal(one.result.payload.estimate, true, "an estimate");
  assert.equal(one.result.payload.jev.run, false, "Jev not run");
  assert.equal(one.result.payload.upperBound, true);
  assert.equal(one.result.withheld, 2, "two texts withheld");
  assert.ok(!/positioner|disavow/i.test(JSON.stringify(one)), "nothing the rules forbid comes through the MCP");
  assert.equal(one.result.payload.suggestions[1].what, "use a partial anchor");
  assert.equal(one.waiting, null);
  const list = await call("linkmap_results", { project: P.id });
  assert.equal(list.results.length, 1);
  assert.equal(list.results[0].subject, "lp1|draft");
  assert.equal(list.counts.done, 1);
  ok("linkmap_results: the newest result, an estimate, 'Jev not run' and upper bound kept, forbidden text withheld; the list with counts");
} finally {
  try {
    await client?.close();
  } catch {}
  await srv.stop();
}
console.log("lm_mcp_check: all passed");
process.exit(0);
