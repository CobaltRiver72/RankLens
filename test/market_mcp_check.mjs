// The MCP's market_overview and market_fleet (docs/MARKET-PLAN.md): registered, read-only, they ask the server's /api/market/overview and
// /fleet and trim the answer. The server is a fake transport that answers with test/fixtures/market-overview.json (MK-PAGE's SFSC state);
// nothing real is read and nothing can spend.
// Run: node test/market_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTransport } from "../mcp/vaultSource.mjs";
import { registerMarketTools } from "../mcp/tools/market.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const FIXTURE = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures/market-overview.json"), "utf8"));
const FLEET = { asOf: FIXTURE.asOf, clients: [{ client: { id: "sfsc", name: "SFSC" }, markets: FIXTURE.markets.length, won: 1, lost: 4, coverage: { measured: 1, partial: 2, off: 2 }, services: [] }] };
const project = { id: "sfsc", name: "SFSC", domain: "sfsc.example" };

const asked = [];
setTransport(async (pathAndQuery, init = {}) => {
  asked.push({ path: pathAndQuery, method: init.method ?? "GET" });
  if (pathAndQuery.startsWith("/__vault/meta")) return Response.json({ mtimeMs: 1 });
  if (pathAndQuery.startsWith("/__vault/tables")) return Response.json({ mtimeMs: 1, tables: { project: [project] } });
  if (pathAndQuery.startsWith("/api/market/overview")) return Response.json({ ok: true, ...FIXTURE });
  if (pathAndQuery.startsWith("/api/market/fleet")) return Response.json({ ok: true, ...FLEET });
  return Response.json({ ok: false, code: "not-found" }, { status: 404 });
});

const tools = new Map();
registerMarketTools({ registerTool: (name, def, handler) => tools.set(name, { def, handler }) });
const call = async (name, args) => {
  const r = await tools.get(name).handler(args);
  return { error: !!r.isError, body: JSON.parse(r.content[0].text) };
};

{
  assert.deepEqual([...tools.keys()].sort(), ["competitor_map", "market_fleet", "market_overview"]);
  for (const [name, t] of tools) {
    const shape = t.def.inputSchema ?? {};
    assert.ok(!("dryRun" in shape) && !("confirm" in shape), `${name} is read-only: nothing to confirm`);
    assert.match(t.def.description, /Read-only/);
  }
  ok("registered: market_overview and market_fleet, read-only");
}

{
  const r = await call("market_overview", { project: "sfsc" });
  assert.equal(r.error, false);
  assert.equal(r.body.project.id, "sfsc");
  assert.equal(r.body.markets.length, FIXTURE.markets.length);
  assert.equal(r.body.coverage.length, 7, "six places (AI · keyword included) and demand");
  assert.ok(r.body.competitors.length > 0 && r.body.moves.length > 0 && r.body.causes.length > 0);
  assert.equal(r.body.timeline, undefined, "the timeline is long: only when asked for");
  assert.ok(r.body.notes.length > 0);
  const mapPack = r.body.coverage.find((c) => c.place === "mapPack");
  assert.equal(mapPack.state, "off");
  assert.ok(mapPack.switch.tool, "an off place names the tool that switches it on");
  assert.ok(!asked.some((a) => a.method !== "GET"), "only reads");
  ok("market_overview: the markets, coverage, competitors, causes and moves; no timeline unless asked");
}

{
  const sec = await call("market_overview", { project: "SFSC", sections: ["coverage", "timeline"] });
  assert.deepEqual(Object.keys(sec.body).sort(), ["asOf", "checkedFrom", "coverage", "notes", "project", "timeline"].sort());
  const id = FIXTURE.markets[0].id;
  const one = await call("market_overview", { project: "sfsc", market: id, sections: ["markets", "causes", "moves", "timeline"] });
  assert.deepEqual(one.body.markets.map((m) => m.id), [id]);
  assert.ok(one.body.causes.every((c) => c.markets.includes(id)), "only the causes that touch this market");
  assert.ok(one.body.moves.every((m) => m.markets.includes(id)));
  assert.deepEqual(Object.keys(one.body.timeline), [id]);
  const none = await call("market_overview", { project: "sfsc", market: "nothing|nowhere", sections: ["markets"] });
  assert.deepEqual(none.body.markets, []);
  assert.match(none.body.note, /No market "nothing\|nowhere"/);
  ok("sections trim the answer; market narrows to one market's row, causes, moves and timeline; an unknown market says which exist");
}

{
  const f = await call("market_fleet", {});
  assert.equal(f.error, false);
  assert.equal(f.body.clients.length, 1);
  assert.equal(f.body.clients[0].client.id, "sfsc");
  const bad = await call("market_overview", { project: "no such client" });
  assert.equal(bad.error, true, "an unknown client is a tool error, not a crash");
  ok("market_fleet: one row per client; an unknown client is an error the caller can read");
}

setTransport(null);
console.log("market mcp: all good");
