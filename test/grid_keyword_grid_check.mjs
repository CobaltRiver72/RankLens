// A grid per keyword, by hand (Kalraj 2026-10-23: Precision's 5 grid keywords stay at 9×9 while new ones start at 7×7).
// Part 1 is pure (lib/grid/schedule.ts): a keyword's own grid survives a change of the client's grid, keepExisting pins the scheduled ones,
// the monthly cost reads each keyword's own grid. Part 2 is a REAL server and MCP client (no DataForSEO key: nothing can spend):
// set_grid_schedule keywordGrid / keyword / keepExisting, dry runs with before and after cost, confirm when it costs more, and the grid
// plan route pricing a keyword with a grid of its own on that grid.
// Run: node test/grid_keyword_grid_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { scanCost } from "../src/lib/grid/geometry.ts";
import { gridMonthlyCost, hasOwnGrid, keywordGridOf, pinKeywordGrids, withClientGrid, withKeywordGrid } from "../src/lib/grid/schedule.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.00015, `${m}: ${a} vs ${b}`);

// ---------------------------------------------------------------- 1. pure
{
  const sched = [{ keyword: "ppf near me", cadence: "weekly" }, { keyword: "tint near me", cadence: "monthly" }];
  const g0 = { size: 7, spacingMiles: 1, zoom: 12, keywordGrid: { "ppf near me": { size: 9 } }, scheduled: sched, weekly: ["ppf near me"] };
  // A partial own grid (size only, as grid_size_plan stores it) is made whole when the client's grid changes: it never follows the client.
  const g1 = withClientGrid(g0, { size: 5, spacingMiles: 2 });
  assert.deepEqual(keywordGridOf(g1, "ppf near me"), { size: 9, spacingMiles: 1, zoom: 12 }, "its own size, and the spacing it had when the client's changed");
  assert.deepEqual(keywordGridOf(g1, "tint near me"), { size: 5, spacingMiles: 2, zoom: 12 }, "a keyword on the client's grid follows it");
  assert.deepEqual(g1.scheduled, sched, "the schedule is kept");
  assert.equal(hasOwnGrid(g1, "PPF  near me"), true);
  assert.equal(hasOwnGrid(g1, "tint near me"), false);
  // keepExisting: every scheduled keyword is pinned at its current grid.
  const g2 = withClientGrid(g0, { size: 5 }, sched.map((x) => x.keyword));
  assert.deepEqual(keywordGridOf(g2, "tint near me"), { size: 7, spacingMiles: 1, zoom: 12 });
  assert.deepEqual(keywordGridOf(g2, "wrap near me"), { size: 5, spacingMiles: 1, zoom: 12 }, "a keyword added later starts at the new default");
  assert.deepEqual(Object.keys(pinKeywordGrids(g2)).sort(), ["ppf near me", "tint near me"]);
  // One keyword's own grid, and back to the client's.
  const g3 = withKeywordGrid(g1, "tint near me", { size: 11 });
  assert.deepEqual(keywordGridOf(g3, "tint near me"), { size: 11, spacingMiles: 2, zoom: 12 });
  assert.equal(hasOwnGrid(withKeywordGrid(g3, "tint near me", null), "tint near me"), false);
  assert.equal(withKeywordGrid({ size: 7 }, "x", null).keywordGrid, undefined, "no empty column");
  // The cost reads each keyword's grid: 9×9 weekly + 7×7 monthly.
  const c = gridMonthlyCost({ size: 7, spacingMiles: 1, zoom: 12 }, sched, { "ppf near me": { size: 9 } });
  near(c.usd, (30 / 7) * scanCost({ size: 9, spacingMiles: 1, zoom: 12 }, 1).perKeywordUsd + 1 * scanCost({ size: 7, spacingMiles: 1, zoom: 12 }, 1).perKeywordUsd, "monthly cost");
  const own = gridMonthlyCost(g1, sched);
  near(own.usd, gridMonthlyCost({ size: 5, spacingMiles: 2, zoom: 12 }, [sched[1]]).usd + (30 / 7) * scanCost({ size: 9, spacingMiles: 1, zoom: 12 }, 1).perKeywordUsd, "the whole setting carries its own grids");
  log("  ok: pure — an own grid survives the client's change, keepExisting pins the scheduled ones, the cost reads each keyword's grid");
}

// ---------------------------------------------------------------- 2. MCP
const HOME = { lat: 26.1421, lng: -81.7948 };
const P = { id: "p-kwgrid", name: "Precision Test Tint", client: "https://precision.invalid/", domain: "precision.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
const KWS = ["ppf near me", "tint near me", "wrap near me", "ceramic near me"];
const srv = await startThrowawayServer({ password: "kw grid check" });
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
  const rows = KWS.map((q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Naples, FL" }));
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: rows, serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "kw grid check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "kw-grid-check", version: "1" });
  await client.connect(b);

  const per7 = scanCost({ size: 7, spacingMiles: 1, zoom: 12 }, 1).perKeywordUsd;
  const per9 = scanCost({ size: 9, spacingMiles: 2, zoom: 12 }, 1).perKeywordUsd;

  // The client's three scheduled keywords, 7×7 weekly.
  await call("set_grid_schedule", { weekly: ["ppf near me", "tint near me", "wrap near me"], size: 7, confirm: true });
  assert.equal(hasOwnGrid((await vaultProject()).mapGrid, "ppf near me"), false);

  // 1. keywordGrid: dry run first, with each keyword's grid and the cost before and after; it costs more, so it needs confirm.
  const ask = { keywordGrid: { "ppf near me": { size: 9, spacingMiles: 2 } } };
  const dry = await call("set_grid_schedule", { ...ask, dryRun: true });
  assert.equal(dry.wrote, false);
  assert.ok(dry.costOver30Days > dry.costBefore30Days, "9×9 two miles apart costs more");
  const ppf = dry.schedule.find((x) => x.keyword === "ppf near me");
  assert.deepEqual([ppf.grid.size, ppf.grid.spacingMiles, ppf.grid.own], [9, 2, true]);
  assert.equal(dry.schedule.find((x) => x.keyword === "tint near me").grid.own, false);
  assert.match(dry.summary, /ppf near me: weekly, 9×9 2 mi \(its own grid\)/);
  const noConfirm = await call("set_grid_schedule", ask);
  assert.equal(noConfirm.wrote, false, "a bigger grid: not without confirm");
  assert.ok(!(await vaultProject()).mapGrid.keywordGrid, "nothing written without confirm");
  const done = await call("set_grid_schedule", { ...ask, confirm: true });
  assert.equal(done.wrote, true);
  assert.deepEqual((await vaultProject()).mapGrid.keywordGrid, { "ppf near me": { size: 9, spacingMiles: 2, zoom: 12 } }, "stored whole");
  near(done.costOver30Days, (30 / 7) * per9 + (30 / 7) * per7 + (30 / 7) * per7, "the cost reads each keyword's grid");
  log("  ok: keywordGrid — dry run lists each keyword's grid and the cost before and after, a bigger grid needs confirm, the grid is stored whole");

  // 2. Changing the client-wide size never changes the keyword that has its own grid.
  const client5 = await call("set_grid_schedule", { size: 5 });
  assert.equal(client5.wrote, true, "5×5 costs less: no confirm");
  const mg = (await vaultProject()).mapGrid;
  assert.deepEqual([mg.size, mg.keywordGrid["ppf near me"].size], [5, 9], "the client's grid changed, the keyword kept 9×9");
  assert.deepEqual(client5.schedule.map((x) => [x.keyword, x.grid.size]), [["ppf near me", 9], ["tint near me", 5], ["wrap near me", 5]]);
  log("  ok: changing the client's size leaves the keyword with its own grid at 9×9");

  // 3. keepExisting: the new default reaches only keywords added later.
  await call("set_grid_schedule", { size: 7, confirm: true });
  const keep = await call("set_grid_schedule", { size: 5, keepExisting: true, dryRun: true });
  assert.deepEqual(keep.schedule.map((x) => [x.keyword, x.grid.size, x.grid.own]), [["ppf near me", 9, true], ["tint near me", 7, true], ["wrap near me", 7, true]]);
  assert.equal(keep.costOver30Days, keep.costBefore30Days, "pinning at today's grid changes no cost");
  const kept = await call("set_grid_schedule", { size: 5, keepExisting: true });
  assert.equal(kept.wrote, true);
  const added = await call("set_grid_schedule", { schedule: [{ keyword: "ceramic near me", cadence: "weekly" }], dryRun: true });
  assert.equal(added.schedule.find((x) => x.keyword === "ceramic near me").grid.size, 5, "a new keyword starts at the client's new size");
  assert.deepEqual(added.schedule.filter((x) => x.keyword !== "ceramic near me").map((x) => x.grid.size), [9, 7, 7], "the others keep theirs");
  const withNew = await call("set_grid_schedule", { schedule: [{ keyword: "ceramic near me", cadence: "weekly" }], confirm: true });
  assert.equal(withNew.wrote, true);
  log("  ok: keepExisting pins every scheduled keyword; a keyword added later starts at the new default");

  // 4. `keyword` + size/spacing/zoom sets that keyword's grid, not the client's; null goes back.
  const one = await call("set_grid_schedule", { keyword: "wrap near me", size: 11, confirm: true });
  assert.equal(one.wrote, true);
  const mg2 = (await vaultProject()).mapGrid;
  assert.equal(mg2.size, 5, "the client's grid is not changed");
  assert.equal(mg2.keywordGrid["wrap near me"].size, 11);
  await call("set_grid_schedule", { keywordGrid: { "wrap near me": null } });
  assert.equal(hasOwnGrid((await vaultProject()).mapGrid, "wrap near me"), false, "back on the client's grid");
  await call("set_grid_schedule", { keyword: "not tracked", size: 9 }, { expectError: true });
  await call("set_grid_schedule", { keyword: "wrap near me" }, { expectError: true });
  log("  ok: keyword + size sets that keyword's grid only; null puts it back; an untracked keyword is refused");

  // 5. A scan of a keyword with its own grid is priced and started on it (the plan route groups keywords by grid).
  const plan = (await srv.app("GET", `/api/market/grid/plan?client=${P.id}&keywords=${encodeURIComponent("ppf near me|tint near me")}`)).body;
  assert.equal(plan.ok, true, JSON.stringify(plan).slice(0, 300));
  assert.equal(plan.grids.length, 2, "two grids: 9×9 for ppf, 7×7 for the other (pinned by keepExisting)");
  near(plan.cost.usd, per9 + per7, "the plan adds each keyword's own scan cost");
  const plain = (await srv.app("GET", `/api/market/grid/plan?client=${P.id}&keywords=${encodeURIComponent("tint near me")}`)).body;
  assert.equal(plain.cfg.size, 7, "a keyword pinned at 7×7 by keepExisting scans on 7×7");
  const forced = (await srv.app("GET", `/api/market/grid/plan?client=${P.id}&keywords=${encodeURIComponent("ppf near me")}&size=3`)).body;
  assert.equal(forced.cfg.size, 3, "a size in the request still wins");
  log("  ok: the grid plan prices each keyword on its own grid; a size in the request still wins");
}
main()
  .then(async () => {
    log("\ngrid per keyword checks passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 200).unref();
  });
