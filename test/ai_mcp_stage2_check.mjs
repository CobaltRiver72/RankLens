// AI-2's MCP tools against a throwaway server with a fake DataForSEO: the paid ones (run_ai_check, run_ai_pilot, set_ai_tracking) are
// dry runs until confirm: true and then spend exactly what they said; ai_sources reads.
// Run: node test/ai_mcp_stage2_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startFakeDataforseo } from "./lib/fakeDataforseo.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const fake = await startFakeDataforseo();
const srv = await startThrowawayServer({ password: PASSWORD, env: { DATAFORSEO_BASE_URL: fake.base, DATAFORSEO_LOGIN: "l@e.invalid", DATAFORSEO_PASSWORD: "p" } });
try {
  const P = { id: "p-mcp2", name: "MCP Two Detailing", client: "https://mcp2.invalid/", createdAt: 1, updatedAt: 1 };
  const prompts = [{ id: "ai|a", text: "Who is the best for ceramic coating in Naples, FL?", kind: "commercial", starred: false, active: true, createdAt: 1 }, { id: "ai|b", text: "What do customers say about MCP Two in Naples, FL?", kind: "brand", starred: false, active: true, createdAt: 1 }];
  const kw = { id: `${P.id}|ceramic coating naples`, projectId: P.id, query: "ceramic coating naples", status: "active", addedAt: 1, location: "Naples, FL" };
  assert.equal((await srv.putVault({ project: [{ ...P, aiPrompts: prompts }], trackedKeyword: [kw], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "ai2-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["ai_sources", "run_ai_check", "run_ai_pilot", "set_ai_tracking", "ai_discovery", "run_ai_discovery", "client_report", "build_client_report"]) assert.ok(tools.includes(n), n);
  const spent = async () => (await srv.app("GET", "/api/spend")).body.dataforseoUsd;
  const savedTracking = async () => (await call("ai_prompts", { project: P.id })).tracking;

  // run_ai_check needs the switch ON.
  const refused = await call("run_ai_check", { project: P.id }, true);
  assert.match(refused, /off for this client|Turn it on/i);
  assert.equal(fake.log.posts.length, 0);

  // set_ai_tracking: ON is a dry run until confirm; Claude and Perplexity can't be added before their price is measured.
  const dry = await call("set_ai_tracking", { project: P.id, on: true, tier: "core" });
  assert.equal(dry.dryRun, true);
  assert.match(dry.summary, /Would switch tracking ON/);
  assert.ok(dry.costAsSet.monthlyUsd > 0);
  assert.equal((await savedTracking()).on, false, "a dry run changes nothing");
  await call("set_ai_tracking", { project: P.id, on: true, tier: "standard", confirm: true }, true);
  const on = await call("set_ai_tracking", { project: P.id, on: true, tier: "core", confirm: true });
  assert.match(on.summary, /AI tracking is now ON/);
  const t = await savedTracking();
  assert.equal(t.on, true);
  assert.equal(t.tier, "core");
  assert.ok(t.since > 0, "the day it was switched on is kept");
  const off = await call("set_ai_tracking", { project: P.id, on: false });
  assert.match(off.summary, /OFF/, "switching OFF needs no confirm");
  assert.equal((await savedTracking()).on, false);
  await call("set_ai_tracking", { project: P.id, on: true, tier: "core", confirm: true });
  ok("set_ai_tracking: switching ON is a dry run until confirm (with the cost), Standard is refused before the price is measured, OFF needs no confirm");

  // run_ai_check: cost first, then the same number of runs.
  const rdry = await call("run_ai_check", { project: P.id });
  assert.equal(rdry.dryRun, true);
  assert.equal(rdry.wouldSend, 18);
  assert.equal(fake.log.posts.length, 0, "nothing sent without confirm");
  assert.equal(await spent(), 0);
  assert.ok(rdry.confirmToken, "the dry run carries the server's signed quote");
  const bare = await call("run_ai_check", { project: P.id, confirm: true });
  assert.equal(bare.dryRun, true, "confirm: true without the token only answers with the quote");
  assert.equal(fake.log.posts.length, 0, "and sends nothing");
  const real = await call("run_ai_check", { project: P.id, confirm: true, confirmToken: rdry.confirmToken });
  assert.equal(real.sent, 18, "exactly what the dry run said");
  assert.equal(+real.costUsd.toFixed(4), +rdry.costUsd.toFixed(4), "and what it cost");
  assert.equal(+(await spent()).toFixed(4), +rdry.costUsd.toFixed(4));
  await call("run_ai_check", { project: P.id, platforms: ["nope"] }, true);
  ok("run_ai_check: the dry run sends and spends nothing and names the cost; confirm sends exactly those runs for exactly that cost");

  // run_ai_pilot
  const pdry = await call("run_ai_pilot", { project: P.id });
  assert.equal(pdry.dryRun, true);
  assert.equal(pdry.calls, 10);
  assert.equal(fake.log.posts.filter((p) => p.platform === "claude" || p.platform === "perplexity").length, 0);
  assert.equal((await call("run_ai_pilot", { project: P.id, confirm: true })).dryRun, true, "no token, no calls");
  assert.equal(fake.log.posts.filter((p) => p.platform === "claude" || p.platform === "perplexity").length, 0);
  const pgo = await call("run_ai_pilot", { project: P.id, confirm: true, confirmToken: pdry.confirmToken });
  assert.equal(pgo.sent, 10);
  await srv.app("POST", `/api/ai/tick?client=${P.id}`);
  const after = await call("ai_prompts", { project: P.id });
  assert.ok(after.measuredPrices.claude && after.measuredPrices.perplexity, "measured after the answers are read");
  const std = await call("set_ai_tracking", { project: P.id, tier: "standard" });
  assert.equal(std.dryRun, true, "a raise of cost on an already-on client needs the confirm too (a dry run)");
  assert.equal((await savedTracking()).tier, "core", "and changed nothing");
  ok("run_ai_pilot: a dry run sends nothing; confirm sends 10 calls and the prices are measured");

  // ai_sources reads.
  await srv.app("POST", `/api/ai/tick?client=${P.id}`);
  const s = await call("ai_sources", { project: P.id });
  assert.equal(s.clientDomain, "mcp2.invalid");
  assert.ok(s.answers > 0);
  assert.ok(Array.isArray(s.sources) && s.sources.some((x) => x.domain === "yelp.com"));
  assert.ok(Array.isArray(s.searchesTheAIsRan));
  ok("ai_sources: the cited domains, the client's cited pages and the fan-out searches");

  // The report: the monthly client report carries an AI visibility section once answers were read this month.
  const month = new Date().toISOString().slice(0, 7);
  await call("build_client_report", { project: P.id, month });
  const rep = await call("client_report", { project: P.id, month });
  assert.ok(rep.report.ai && rep.report.ai.runs > 0, "the report has the AI part");
  assert.match(rep.html, /<h2>Showing up in AI search<\/h2>/);
  assert.match(rep.html, /Named in/);
  await call("build_client_report", { project: P.id, month: "2020-01" });
  const none = await call("client_report", { project: P.id, month: "2020-01" });
  assert.equal(none.report.ai, null, "a month with no answers has no section");
  assert.doesNotMatch(none.html, /Showing up in AI search/);
  ok("client_report: an AI visibility section for a month with answers, none for a month without");

  // Discovery: off asks nothing; the paid steps are dry runs until confirm.
  const dOff = await call("ai_discovery", { project: P.id });
  assert.equal(dOff.discoveryOn, false);
  assert.equal(dOff.pulledAt, null);
  const refusedRun = await call("run_ai_discovery", { project: P.id, confirm: true }, true);
  assert.match(refusedRun, /off for this client|Turn it on/i);
  assert.equal(fake.log.mentions.length, 0);
  const dryOn = await call("set_ai_tracking", { project: P.id, mentions: true });
  assert.equal(dryOn.dryRun, true, "switching discovery ON costs money: a dry run first");
  assert.match(dryOn.summary, /monthly discovery ON/);
  assert.ok(!(await savedTracking()).mentions, "nothing changed");
  await call("set_ai_tracking", { project: P.id, mentions: true, confirm: true });
  assert.equal((await savedTracking()).mentions, true);
  const rd = await call("run_ai_discovery", { project: P.id });
  assert.equal(rd.dryRun, true);
  assert.ok(rd.requests >= 3, "the site on two platforms and the topics");
  assert.ok(rd.maxCostUsd <= 0.62);
  assert.equal(fake.log.mentions.length, 0, "no confirm: nothing asked");
  assert.equal((await call("run_ai_discovery", { project: P.id, confirm: true })).dryRun, true, "no token, nothing asked");
  assert.equal(fake.log.mentions.length, 0);
  const rg = await call("run_ai_discovery", { project: P.id, confirm: true, confirmToken: rd.confirmToken });
  assert.ok(rg.pulled >= 3);
  assert.equal(fake.log.mentions.length, rg.pulled);
  const dOn = await call("ai_discovery", { project: P.id });
  assert.equal(dOn.discoveryOn, true);
  assert.ok(dOn.pulledAt);
  assert.ok(dOn.answersNamingOrCitingTheSite.google);
  // sentiment switch likewise
  const sDry = await call("set_ai_tracking", { project: P.id, sentiment: true });
  assert.equal(sDry.dryRun, true);
  ok("ai_discovery reads; set_ai_tracking (mentions, sentiment) and run_ai_discovery are dry runs until confirm, and ask nothing while off");
} finally {
  await srv.stop();
  await fake.close();
}
console.log("ai_mcp_stage2_check: all passed");
process.exit(0);
