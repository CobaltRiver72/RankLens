// The MCP's tracking_health_check (mcp/tools/trackingHealthCheck.mjs): registered, read-only, asks the server's /api/market/health and
// /health/fleet and says it in plain words. A fake transport answers; nothing real is read and nothing can spend.
// Run: node test/tracking_health_check_mcp.mjs
import assert from "node:assert/strict";
import { setTransport } from "../mcp/vaultSource.mjs";
import { registerTrackingHealthCheckTools } from "../mcp/tools/trackingHealthCheck.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-11-03T12:00:00Z");
const project = { id: "p1", name: "Client One", domain: "one.example" };
const stale = { rule: "stale", severity: "bad", kind: "maps", scope: "client", summary: "9 keywords have no Google Maps result in 3 days: ppf fresno, tint fresno and 7 more.", keywords: ["ppf fresno", "tint fresno"], since: NOW - 3 * 86_400_000, detail: "The oldest has been quiet since 2026-10-31." };
const sched = { rule: "scheduler", severity: "bad", kind: "rank", scope: "fleet", summary: "The rank scheduler has not finished a run in 2 hours (it runs every 15 minutes)." };
const H1 = { client: "p1", name: "Client One", ok: false, level: "bad", items: [sched, stale], checkedAt: NOW };
const H2 = { client: "p2", name: "Client Two", ok: true, level: "ok", items: [], checkedAt: NOW };
const asked = [];
setTransport(async (pathAndQuery, init = {}) => {
  asked.push({ path: pathAndQuery, method: init.method ?? "GET" });
  if (pathAndQuery.startsWith("/__vault/meta")) return Response.json({ mtimeMs: 1 });
  if (pathAndQuery.startsWith("/__vault/tables")) return Response.json({ mtimeMs: 1, tables: { project: [project, { id: "p2", name: "Client Two", domain: "two.example" }] } });
  if (pathAndQuery.startsWith("/api/market/health/fleet")) return Response.json({ ok: true, checkedAt: NOW, counts: { ok: 1, warn: 0, bad: 1 }, fleetItems: [sched], clients: [H1, H2] });
  if (pathAndQuery.startsWith("/api/market/health")) return Response.json({ ok: true, health: new URL(pathAndQuery, "http://x").searchParams.get("client") === "p1" ? H1 : H2 });
  return Response.json({ ok: false, code: "not-found" }, { status: 404 });
});

const tools = new Map();
registerTrackingHealthCheckTools({ registerTool: (name, def, handler) => tools.set(name, { def, handler }) });
const call = async (name, args) => {
  const r = await tools.get(name).handler(args);
  return { error: !!r.isError, body: JSON.parse(r.content[0].text) };
};

{
  assert.deepEqual([...tools.keys()], ["tracking_health_check"], "not `tracking_health`, which is the Analytics tag check");
  const t = tools.get("tracking_health_check");
  assert.match(t.def.description, /^Read-only/);
  assert.ok(!("dryRun" in t.def.inputSchema) && !("confirm" in t.def.inputSchema));
  ok("registered as tracking_health_check, read-only");
}
{
  const r = await call("tracking_health_check", { project: "p1" });
  assert.equal(r.error, false);
  assert.equal(r.body.project.id, "p1");
  assert.equal(r.body.level, "bad");
  assert.equal(r.body.ok, false);
  assert.equal(r.body.checkedAt, "2026-11-03T12:00:00.000Z");
  assert.match(r.body.headline, /^2 problems found/);
  assert.equal(r.body.items[1].summary, stale.summary);
  assert.deepEqual(r.body.items[1].keywords, ["ppf fresno", "tint fresno"]);
  assert.equal(r.body.items[1].since, "2026-10-31T12:00:00.000Z", "times as dates");
  assert.ok(asked.some((a) => a.path.startsWith("/api/market/health?client=p1") && a.method === "GET"));
  const good = await call("tracking_health_check", { project: "p2" });
  assert.equal(good.body.ok, true);
  assert.match(good.body.headline, /^No problems/);
  ok("one client: the items in plain words, times as dates");
}
{
  const r = await call("tracking_health_check", {});
  assert.match(r.body.headline, /^1 of 2 clients have a tracking problem/);
  assert.equal(r.body.fleetProblems.length, 1, "the scheduler once");
  assert.equal(r.body.clients.length, 1, "only clients with a problem");
  assert.deepEqual(r.body.clients[0].problems.map((p) => p.rule), ["stale"], "the scheduler is not repeated under the client");
  assert.equal(r.body.okClients, 1);
  assert.deepEqual((await call("tracking_health_check", { project: "all" })).body.counts, { ok: 1, warn: 0, bad: 1 });
  ok("all clients: the ones with a problem, the schedulers said once");
}
console.log("tracking health mcp checks passed");
