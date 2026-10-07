// Every shop in the area end to end (docs/LOCAL-AND-AI-PLAN.md, phase L3): a REAL server on a throwaway state directory (no DataForSEO key: nothing
// can spend), a seeded pull, a real MCP client reading the shops and pricing the switch, and the LinkMap read route.
// Run: node test/area_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const now = Date.now();
const HOME = { lat: 26.1421, lng: -81.7948 };
const P = { id: "p-area", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" }, competitorDomains: ["rival.invalid"] };
const shop = (cid, title, dlat, extra = {}) => ({ cid, title, category: "Window tinting service", categories: [], rating: 4.5, reviews: 50, claimed: true, domain: `${title.toLowerCase().replace(/\W+/g, "")}.invalid`, lat: HOME.lat + dlat, lng: HOME.lng, listedSince: null, ...extra });

const srv = await startThrowawayServer({
  password: "area check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    store.putArea(P.id, now - 40 * DAY, [shop("1", "Rival Detailing", 0.02, { domain: "rival.invalid", category: "Car detailer" }), shop("2", "Gulf Tint", 0.1)], { total: 40, cost: 0.026, radiusKm: 25 });
    store.putArea(P.id, now - 2 * DAY, [shop("1", "Rival Detailing", 0.02, { domain: "rival.invalid", category: "Car detailer" }), shop("2", "Gulf Tint", 0.1), shop("3", "Fresh Tint Co", 0.036)], { total: 41, cost: 0.026, radiusKm: 25 });
    store.addCheck({ id: "m1", projectId: P.id, keyword: "auto detailing", kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: now - DAY, items: [{ type: "maps", rankGroup: 2, title: "Rival Detailing", cid: "1", domain: "rival.invalid" }] }, "schedule");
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
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  const health = await (await fetch(`${srv.base}/healthz`)).json();
  assert.equal(health.market, "on", "/healthz says the market store is up");
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "area check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "area-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["area_businesses", "set_area_shops"]) assert.ok(tools.includes(t), t);

  const all = await call("area_businesses");
  assert.equal(all.count, 3);
  assert.equal(all.switchOn, false, "the switch is off (this data was seeded)");
  assert.equal(all.shops[0].name, "Fresh Tint Co", "new shops first");
  assert.equal(all.shops[0].isNew, true);
  const rival = all.shops.find((s) => s.name === "Rival Detailing");
  assert.deepEqual([rival.ranksForKeywordsInMapPack, rival.bestMapPosition, rival.onCompetitorList, rival.isNew], [1, 2, true, false]);
  assert.ok(Math.abs(all.shops[0].kmFromShop - 4) < 0.3);
  assert.equal((await call("area_businesses", { newOnly: true })).count, 1);
  log("  ok: area_businesses — distance, the map pack keywords, new and watched flags; new first");

  const ask = await call("set_area_shops", { on: true });
  assert.equal(ask.wrote, false);
  assert.equal(ask.costMaxPerPullUsd, 0.066);
  assert.match(ask.summary, /at most \$0\.066 a pull/);
  assert.ok(!(await vaultProject()).areaShops, "nothing is written without confirm");
  const on = await call("set_area_shops", { on: true, radiusKm: 40, confirm: true });
  assert.equal(on.wrote, true);
  const row = await vaultProject();
  assert.deepEqual([row.areaShops.on, row.areaShops.radiusKm], [true, 40]);
  const off = await call("set_area_shops", { on: false });
  assert.equal(off.wrote, true, "off needs no confirm");
  assert.equal((await vaultProject()).areaShops.on, false);
  log("  ok: set_area_shops — off by default, the most a pull costs shown first, confirm to switch on, none to switch off");

  // Pulling with no DataForSEO key: the cost first, then it refuses.
  await call("set_area_shops", { on: true, confirm: true });
  const est = await srv.app("POST", `/api/market/area/pull?client=${P.id}`);
  assert.equal(est.status === 200 || est.status === 400, true);
  const real = await srv.app("POST", `/api/market/area/pull?client=${P.id}&confirm=1`);
  assert.ok([400, 429].includes(real.status), JSON.stringify(real.body));
  log("  ok: pull — nothing is spent without a key on the server");

  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const v1 = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/area`);
  assert.equal(v1.status, 200, JSON.stringify(v1.body));
  assert.equal(v1.body.items.length, 3);
  assert.equal(v1.body.items[0].isNew, true);
  assert.equal((await srv.v1(T, "GET", `/api/v1/clients/${P.id}/area?newOnly=1`)).body.items.length, 1);
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/area`)).status, 401);
  log("  ok: /api/v1/clients/:id/area — the shops with their flags; token required");
}

main()
  .then(async () => {
    log("\narea MCP check: passed");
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
