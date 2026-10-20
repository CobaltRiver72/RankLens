// The cities a client targets now vs possible new targets (2026-10-19: "it should know which cities / location pages we are targeting
// right now… at the top the cities we have, below the possible targets"), through local_grid and keywords_by_city: every row says
// target: true/false, the answer lists targetCities, and targetOnly leaves out the possible new targets (what LinkMap plans from).
// Both tools are frozen for LinkMap: without targetOnly they return every row, as before.
// Run: node test/local_targets_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const P = {
  id: "p-pas",
  name: "Precision Auto Styling",
  client: "https://www.precisiontintga.invalid/",
  domain: "precisiontintga.invalid",
  gscProperty: "sc-domain:precisiontintga.invalid",
  cities: ["Alpharetta", "Roswell"],
  business: { addressLocality: "Alpharetta", addressRegion: "GA", addressCountry: "US" },
  createdAt: 1,
  updatedAt: 1,
};
const QUERIES = [
  ["ceramic coating alpharetta", 120],
  ["ppf roswell ga", 60],
  ["ceramic coating marietta", 80],
  ["ppf atlanta ga", 50],
  ["ceramic coating near me", 200],
];
const PASSWORD = "throwaway check";
const today = Math.floor(Date.now() / 86_400_000);
const to = today - 5;
const from = to - 27;
const iso = (d) => new Date(d * 86_400_000).toISOString().slice(0, 10);
const srv = await startThrowawayServer({
  password: PASSWORD,
  beforeStart: async (stateDir) => {
    const { openGscStore } = await import("../server/gscStore.mjs");
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = from; d <= to; d++) {
      rows.total.push({ day: d, keys: [], clicks: 1, impressions: 1, position: 1 });
      for (const [q, imp] of QUERIES) rows.query.push({ day: d, keys: [q], clicks: 1, impressions: imp, position: 12 });
    }
    o.store.replaceDays(P.gscProperty, from, to, rows, () => true);
    o.store.setTracked(P.gscProperty, true);
    o.store.close();
  },
});
try {
  assert.equal((await srv.putVault({ project: [P], servicePage: [], sitePage: [], "~tombstones": [] })).status, 200);
  const reg = [{ clientId: P.id, projectId: P.id, name: P.name, domain: P.domain, gscProperty: P.gscProperty, rules: { brandTerms: ["precision auto styling"], cities: P.cities } }];
  assert.equal((await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "local-targets-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name}: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };
  const R = { project: P.id, start: iso(from), end: iso(to) };

  const all = await call("local_grid", R);
  const places = (cells) => [...new Set(cells.map((c) => c.place.toLowerCase()))].sort();
  assert.deepEqual(all.targetCities.map((t) => t.split(",")[0]), ["Alpharetta", "Roswell"], "the client's list");
  assert.ok(all.cells.every((c) => c.target === !c.isOutsideServiceArea), "every cell says target");
  const outside = all.cells.filter((c) => !c.target).map((c) => c.place.toLowerCase());
  assert.ok(outside.includes("marietta") && outside.includes("atlanta"), `possible new targets: ${outside}`);
  assert.ok(all.cells.some((c) => c.isImplicitLocal && c.target), '"near me" counts as a target');
  assert.equal(all.targetOnly, undefined, "without the option, every row as before");
  const only = await call("local_grid", { ...R, targetOnly: true });
  assert.ok(only.cells.every((c) => c.target), "targetOnly: only targets");
  assert.ok(!places(only.cells).includes("marietta") && places(only.cells).includes("alpharetta"));
  assert.equal(only.targetOnly, true);
  assert.equal(only.cellsTotal, all.cellsTotal, "the totals still count everything");
  ok("local_grid: target on every cell, targetCities, targetOnly for LinkMap; without it every row as before");

  const kbc = await call("keywords_by_city", R);
  assert.ok(kbc.cities.every((c) => typeof c.target === "boolean"));
  assert.equal(kbc.cities.find((c) => /marietta/i.test(c.geo))?.target, false);
  assert.equal(kbc.cities.find((c) => /alpharetta/i.test(c.geo))?.target, true);
  assert.equal(kbc.cities.find((c) => c.geo === "near me")?.target, true);
  const kbcOnly = await call("keywords_by_city", { ...R, targetOnly: true });
  assert.ok(kbcOnly.cities.every((c) => c.target) && !kbcOnly.cities.some((c) => /marietta|atlanta/i.test(c.geo)));
  const one = await call("keywords_by_city", { ...R, city: "marietta" });
  assert.equal(one.keywords[0].target, false);
  ok("keywords_by_city: target on every group and keyword; targetOnly leaves out the possible new targets");
} finally {
  await srv.stop();
}
console.log("local targets mcp checks passed");
