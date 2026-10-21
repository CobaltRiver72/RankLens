// Claude's channel tools (profile_visits, ai_visits, link_visitors, tracking_health) end to end: a REAL server on a throwaway state directory
// with a seeded Analytics store (no Google at all), a real MCP client. The numbers must equal the routes' (the screens').
// Run: node test/mcp_ga4_channels_check.mjs      (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openGa4Store } from "../server/ga4Store.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { seedStore, START, END } from "./lib/ga4ChannelsFixture.mjs";

const P1 = { id: "p-1", name: "Precision Auto Styling", client: "https://precisionx.com/", domain: "precisionx.com", createdAt: 1, updatedAt: 1, ga4: { propertyId: "111", leadEvents: null, hosts: ["precisionx.com"] } };
const P2 = { id: "p-none", name: "No Analytics Shop", client: "https://nogo.invalid/", domain: "nogo.invalid", createdAt: 1, updatedAt: 1 };

const srv = await startThrowawayServer({
  password: "ga4 channels",
  env: { RANKLENS_GA4_INGEST: "0" },
  async beforeStart(stateDir) {
    const opened = await openGa4Store(path.join(stateDir, "ga4", "ga4.sqlite"));
    assert.ok(opened.ok, opened.reason);
    seedStore(opened.store, { profile: false });
    opened.store.close();
  },
});
let client;
async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return JSON.parse(text);
}
try {
  const put = await srv.putVault({ project: [P1, P2], trackedKeyword: [], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "ga4 channels";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "ga4-channels-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["profile_visits", "ai_visits", "link_visitors", "tracking_health"]) assert.ok(tools.includes(t), t);

  // The same numbers as the route the screens read.
  const route = (await srv.app("GET", `/api/ga4/channels/ai?client=p-1&start=${START}&end=${END}`)).body;
  const ai = await call("ai_visits", { project: "p-1", start: START, end: END });
  assert.equal(ai.thisPeriod.visits, route.totals.sessions);
  assert.equal(ai.thisPeriod.leads, route.totals.leads);
  assert.equal(ai.assistants[0].assistant, "ChatGPT");
  assert.match(ai.leadsAre, /click_call/);

  // The fixture has no tagged Business Profile visits: the tool says so and gives the link to use.
  const prof = await call("profile_visits", { project: "Precision", start: START, end: END });
  assert.equal(prof.thisPeriod.visits, 0);
  assert.match(prof.warning, /untagged/);
  assert.equal(prof.linkToUse, "https://precisionx.com/?utm_source=GBP&utm_medium=organic");

  // Backlinks: a link that went live 30 Mar sent visitors since; one that never did did not; m. and www. fold into the linking site.
  const lv = await call("link_visitors", {
    project: "p-1",
    start: START,
    end: END,
    links: [
      { domain: "https://www.detailersguide.com/best-detailers", since: "2026-04-01" },
      { domain: "newlink.example.org", since: "2026-03-30" },
      { domain: "deadlink.example.net", since: "2026-03-30" },
    ],
  });
  const by = Object.fromEntries(lv.links.map((l) => [l.domain.replace(/^https?:\/\/(www\.)?/, "").split("/")[0], l]));
  assert.equal(by["detailersguide.com"].sentVisitors, true);
  assert.ok(by["detailersguide.com"].visits > 0);
  assert.equal(by["newlink.example.org"].sentVisitors, true);
  assert.equal(by["newlink.example.org"].visits, 16);
  assert.equal(by["deadlink.example.net"].sentVisitors, false);
  assert.equal(by["deadlink.example.net"].visits, 0);
  const early = await call("link_visitors", { project: "p-1", start: "2026-04-01", end: END, links: [{ domain: "newlink.example.org", since: "2026-03-30" }] });
  assert.match(early.links[0].warning, /went live/);

  // Health: one client, and the portfolio.
  const h = await call("tracking_health", { project: "p-1" });
  assert.equal(h.checks.find((c) => c.check.startsWith("Business Profile link")).status, "FIX");
  assert.match(h.checks.find((c) => c.check.startsWith("Business Profile link")).whatToDo, /utm_source=GBP/);
  assert.ok(h.openFixes >= 1);
  const all = await call("tracking_health", {});
  assert.ok(all.clients.find((c) => c.id === "p-1"));
  assert.ok(!all.clients.find((c) => c.id === "p-none"), "only connected clients");

  // A client without Analytics: said plainly, never connected by Claude.
  for (const name of ["profile_visits", "ai_visits", "link_visitors", "tracking_health"]) {
    const r = await call(name, { project: "No Analytics Shop" });
    assert.equal(r.connected, false, name);
    assert.match(r.note, /only the owner connects/i);
  }
  console.log("mcp_ga4_channels_check: ok");
} finally {
  await srv.stop();
}
process.exit(0);
