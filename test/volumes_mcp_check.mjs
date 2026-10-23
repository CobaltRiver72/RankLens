// Search volume per city end to end (docs/LOCAL-AND-AI-PLAN.md, phase D): a REAL server on a throwaway state directory (no DataForSEO key: nothing can
// spend), seeded answers, a real MCP client reading them and pricing the switch, and the LinkMap read route.
// Run: node test/volumes_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const now = Date.now();
const P = { id: "p-vol", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1 };
const kw = (query, location = "Naples, FL") => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location });

const srv = await startThrowawayServer({
  password: "volumes check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    store.putVolumes(P.id, [{ keyword: "auto detailing near me", volume: 1300, cpc: 4.8 }, { keyword: "ceramic coating naples", volume: 480, cpc: 12.4 }], { locationName: "Naples,Florida,United States", level: "city", at: now });
    store.putVolumes(P.id, [{ keyword: "tint estero", volume: 5400, cpc: 6.1 }, { keyword: "wrap estero", volume: null, cpc: null }], { locationName: "Florida,United States", level: "state", at: now, place: "Estero,Florida,United States" });
    store.close();
  },
});
let client;
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 300)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return body;
}
const vaultProject = async () => ((await (await fetch(`${srv.base}/__vault/tables?names=project`, { headers: { cookie: srv.cookie } })).json()).tables.project ?? [])[0];

async function main() {
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [kw("auto detailing near me"), kw("ceramic coating naples"), kw("tint estero", "Estero, FL"), kw("wrap estero", "Estero, FL")], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "volumes check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "volumes-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["keyword_volumes", "set_keyword_volumes"]) assert.ok(tools.includes(t), t);

  const v = await call("keyword_volumes");
  assert.equal(v.switchOn, false);
  assert.deepEqual(v.keywords.map((k) => k.keyword), ["tint estero", "auto detailing near me", "ceramic coating naples", "wrap estero"], "sorted by what #1 is worth; no number last");
  const tint = v.keywords[0];
  assert.deepEqual([tint.searchesPerMonth, tint.area, tint.areaLevel, tint.worthPerMonthAtRank1], [5400, "Florida", "state", 9223], "the state's number is labelled as the state's");
  assert.equal(tint.place, "Estero,Florida,United States", "the output says which place a number is for");
  assert.equal(v.keywords[1].worthPerMonthAtRank1, 1747, "1,300 × 28% × $4.8");
  assert.equal(v.keywords[3].searchesPerMonth, null, "no number stays null, never zero");
  assert.match(v.estimateNote, /an estimate/);
  log("  ok: keyword_volumes — sorted by worth, each number labelled with its area, an estimate said to be one, no number stays null");

  // Refreshing needs the switch; the switch shows its cost and needs confirm.
  await call("keyword_volumes", { refresh: true }, { expectError: true });
  const ask = await call("set_keyword_volumes", { on: true });
  assert.equal(ask.wrote, false);
  assert.deepEqual(ask.cost, { places: 2, keywords: 4, tasks: 2, usd: 0.12, worstUsd: 0.36 });
  assert.ok(!(await vaultProject()).keywordVolumes, "nothing is written without confirm");
  const on = await call("set_keyword_volumes", { on: true, confirm: true });
  assert.equal(on.wrote, true);
  assert.equal((await vaultProject()).keywordVolumes.on, true);
  const dry = await call("keyword_volumes", { refresh: true });
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /posts 2 task\(s\) for 2 place\(s\): \$0\.12/);
  const real = await srv.app("POST", `/api/market/volumes/pull?client=${P.id}&confirm=1`);
  assert.ok([400, 429].includes(real.status), "no DataForSEO key on this server: nothing is posted: " + JSON.stringify(real.body));
  const off = await call("set_keyword_volumes", { on: false });
  assert.equal(off.wrote, true, "off needs no confirm");
  assert.equal((await vaultProject()).keywordVolumes.on, false);
  log("  ok: set_keyword_volumes — off by default, the cost first, confirm to switch on, none to switch off; a refresh needs the switch and confirm");

  // Read ONCE: one-time cost, no monthly refresh; the flag is kept.
  const askOnce = await call("set_keyword_volumes", { on: true, once: true });
  assert.equal(askOnce.wrote, false);
  assert.equal(askOnce.once, true);
  assert.match(askOnce.summary, /ONCE, \$0\.12 one time.*no monthly refresh/);
  const onceOn = await call("set_keyword_volumes", { on: true, once: true, confirm: true });
  assert.equal(onceOn.wrote, true);
  assert.deepEqual([(await vaultProject()).keywordVolumes.on, (await vaultProject()).keywordVolumes.once], [true, true]);
  assert.equal((await srv.app("GET", `/api/market/volumes?client=${P.id}`)).body.once, true, "the volumes route says it reads once");
  await call("set_keyword_volumes", { on: false });
  log("  ok: set_keyword_volumes once — a one-time cost said as one, the flag kept, the route reports it");

  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const v1 = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/volumes`);
  assert.equal(v1.status, 200, JSON.stringify(v1.body));
  assert.equal(v1.body.items.length, 4);
  const t1 = v1.body.items.find((i) => i.keyword === "tint estero");
  assert.deepEqual([t1.searchesPerMonth, t1.area, t1.areaLevel, t1.worthPerMonthAtRank1], [5400, "Florida", "state", 9223]);
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/volumes`)).status, 401);
  log("  ok: /api/v1/clients/:id/volumes — the numbers with their area and level; token required");
}

main()
  .then(async () => {
    log("\nvolumes MCP check: passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1; // a failed check must fail the run even when the timer below is cut short
    setTimeout(() => process.exit(1), 200).unref();
  });
