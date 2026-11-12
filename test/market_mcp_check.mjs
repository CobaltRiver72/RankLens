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

const row = (name, domain, seen, extra = {}) => ({ entityId: domain ?? name, name, domain, cid: null, domains: domain ? [domain] : [], score: 80, places: { google: { seen, of: 4 }, pack: null, maps: { seen: 1, of: 2 }, grid: null, ai: null }, main: null, ahead: { seen: 0, of: 0 }, keywords: [], national: false, chosen: false, seldom: false, gone: false, reasons: "In Google's top 10 for 3 of 4 Window Tinting keywords", ...extra });
const RECOMMEND = {
  asOf: FIXTURE.asOf,
  client: { id: "sfsc", name: "SFSC" },
  services: [
    { service: null, label: "All services", keywords: 6, main: [], measured: { google: 6, pack: 0, maps: 2, grid: 0, ai: 0 }, recommended: [row("Rival", "rival.example", 3)], alsoSeen: [], chosenNotRecurring: [], cutScore: 80, notes: [] },
    { service: "Window Tinting", label: "Window Tinting", keywords: 4, main: ["window tinting wilmington nc"], measured: { google: 4, pack: 0, maps: 2, grid: 0, ai: 0 }, recommended: [row("Rival", "rival.example", 3), row("Maps Only", null, 0)], alsoSeen: [row("Seen Once", "once.example", 1)], chosenNotRecurring: [], cutScore: 80, notes: [] },
  ],
};
const asked = [];
setTransport(async (pathAndQuery, init = {}) => {
  asked.push({ path: pathAndQuery, method: init.method ?? "GET" });
  if (pathAndQuery.startsWith("/__vault/meta")) return Response.json({ mtimeMs: 1 });
  if (pathAndQuery.startsWith("/__vault/tables")) return Response.json({ mtimeMs: 1, tables: { project: [project] } });
  if (pathAndQuery.startsWith("/api/market/overview")) return Response.json({ ok: true, ...FIXTURE });
  if (pathAndQuery.startsWith("/api/market/recommend")) {
    const svc = new URL(pathAndQuery, "http://x").searchParams.get("service");
    if (!svc) return Response.json({ ok: true, ...RECOMMEND });
    const one = RECOMMEND.services.find((x) => x.service && x.service.toLowerCase() === svc.toLowerCase());
    return one ? Response.json({ ok: true, asOf: RECOMMEND.asOf, client: RECOMMEND.client, services: [one] }) : Response.json({ ok: false, code: "no-such-service", message: `No service "${svc}": the services are Window Tinting.` }, { status: 404 });
  }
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
  assert.deepEqual([...tools.keys()].sort(), ["competitor_map", "market_fleet", "market_overview", "market_share", "recommend_competitors", "review_check_locations"]);
  for (const [name, t] of tools) {
    if (name === "review_check_locations") { assert.ok(t.def.inputSchema.dryRun); continue; }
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
  // timeZone: every MCP read names the owner's zone beside its UTC times (toolkit withLocalTimes; fields are only added).
  assert.deepEqual(Object.keys(sec.body).filter((k) => k !== "timeZone").sort(), ["asOf", "checkedFrom", "coverage", "notes", "project", "timeline"].sort());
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
  // recommend_competitors: every service with its reasons; one service; a place; an unknown service says which exist. Read-only.
  const all = await call("recommend_competitors", { project: "sfsc" });
  assert.equal(all.error, false);
  assert.deepEqual(all.body.services.map((x) => x.service), ["All services", "Window Tinting"]);
  assert.match(all.body.services[1].recommended[0].reasons, /Google's top 10 for 3 of 4/);
  assert.equal(all.body.services[1].alsoSeen.length, 1);
  const one = await call("recommend_competitors", { project: "sfsc", service: "window tinting" });
  assert.deepEqual(one.body.services.map((x) => x.service), ["Window Tinting"]);
  const maps = await call("recommend_competitors", { project: "sfsc", service: "Window Tinting", place: "maps" });
  assert.equal(maps.body.place, "maps");
  assert.equal(maps.body.services[0].recommended.length, 2, "both are in Google Maps' top 10 on a keyword");
  const grid = await call("recommend_competitors", { project: "sfsc", service: "Window Tinting", place: "grid" });
  assert.equal(grid.body.services[0].recommended.length, 0, "nobody was seen on a map grid");
  const none = await call("recommend_competitors", { project: "sfsc", service: "Boat detailing" });
  assert.equal(none.error, false);
  assert.match(none.body.note, /No service "Boat detailing"/);
  assert.ok(!asked.some((a) => a.method !== "GET"), "only reads");
  ok("recommend_competitors: per service, one service, a place, an unknown service");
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
