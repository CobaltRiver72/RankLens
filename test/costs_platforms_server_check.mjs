// The CloudPush platforms and the month grid on a real throwaway server (docs/COSTS-PLAN.md §9): the list, one cell at a time, a whole billing report at once (dry run,
// matched by name / domain / "shared", nothing guessed, the same report twice changes nothing), what reaches the Overview, the ledger that leaves the cells out, a rename,
// a client left out of the shares, and sign-in.
// Run: node test/costs_platforms_server_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, vault } from "./lib/baselineSeed.mjs";
import { addMonths } from "../src/lib/costs/model.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ""} ${a} vs ${b}`);
const THIS = new Date().toISOString().slice(0, 7);
const PREV = addMonths(THIS, -1);

const srv = await startThrowawayServer();
try {
  const get = (p) => srv.app("GET", p).then((r) => r.body);
  const post = (p, b) => srv.app("POST", p, b);
  let h;
  for (let i = 0; i < 150; i++) {
    h = await (await fetch(`${srv.base}/healthz`)).json();
    if (h.up?.costs) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(h.up.costs, true);
  const data = { ...vault(project()), project: [project(), { id: "c2", name: "Second Shop", createdAt: 1, updatedAt: 1 }, { id: "c3", name: "My First Project", createdAt: 1, updatedAt: 1 }] };
  assert.equal((await srv.putVault(data)).status, 200);

  for (const p of ["/api/costs/platforms", `/api/costs/platforms/grid?month=${PREV}`]) assert.equal((await fetch(`${srv.base}${p}`)).status, 401, `${p} needs a session`);

  // --- the list ---
  const list = (await get("/api/costs/platforms")).platforms;
  assert.equal(list.length, 14);
  assert.deepEqual(list.slice(0, 3).map((p) => p.name), ["AWS", "Azure", "DigitalOcean"]);
  assert.ok(list.every((p) => p.cells === 0 && p.retired === false), "no amount is seeded");
  const empty = (await get(`/api/costs/platforms/grid?month=${PREV}`)).grid;
  assert.deepEqual([empty.entered, empty.expected], [0, 28], "0 of 28: two active clients × 14 platforms (the sample project is left out)");
  assert.deepEqual(empty.rows.map((r) => r.key), ["c1", "c2", "shared"]);
  assert.deepEqual(empty.total, {});
  assert.equal((await get("/api/costs/report?month=" + PREV)).report.entered.USD, undefined, "nothing entered, nothing counted");
  ok("the 14 platforms, no amounts, and an empty grid reads 0 of 28");

  // --- one cell at a time ---
  const cell = (b) => post("/api/costs/platforms/cell", { month: PREV, ...b });
  const one = await cell({ platform: "AWS", client: "c1", amount: 12.5 });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal(one.body.result.status, "added");
  assert.equal((await cell({ platform: "azure", client: "Second Shop", amount: 7.5 })).body.result.client, "c2", "a client by name");
  assert.equal((await cell({ platform: "aws", client: "c1", amount: 12.5 })).body.result.status, "unchanged");
  assert.equal((await cell({ platform: "aws", client: "c1", amount: 15 })).body.result.status, "corrected");
  let grid = (await get(`/api/costs/platforms/grid?month=${PREV}`)).grid;
  assert.equal(grid.entered, 2);
  assert.equal(grid.rows.find((r) => r.key === "c1").cells.aws.amount, 15);
  assert.equal(grid.rows.find((r) => r.key === "c2").cells.azure.amount, 7.5);
  assert.equal(grid.rows.find((r) => r.key === "c1").cells.azure, undefined, "a cell that is not entered is absent, not $0");
  assert.equal((await cell({ platform: "aws", client: "c2", amount: 0 })).body.result.status, "added");
  assert.equal((await get(`/api/costs/platforms/grid?month=${PREV}`)).grid.entered, 3, "a typed $0 is entered");
  assert.equal((await cell({ platform: "aws", client: "c2", amount: null })).body.result.status, "cleared");
  assert.equal((await get(`/api/costs/platforms/grid?month=${PREV}`)).grid.entered, 2);
  assert.equal((await cell({ platform: "aws", client: "Nobody", amount: 1 })).body.code, "unknown-client");
  assert.equal((await cell({ platform: "nowhere", client: "c1", amount: 1 })).body.code, "unknown-platform");
  assert.equal((await cell({ platform: "aws", client: "c1", amount: "12" })).status, 400);
  assert.equal((await cell({ platform: "aws", client: "c1" })).status, 400, "an amount (or null to clear) is required");
  assert.equal((await post("/api/costs/platforms/cell", { month: addMonths(THIS, 1), platform: "aws", client: "c1", amount: 1 })).body.code, "future-month");
  assert.equal((await get(`/api/costs/platforms/grid?month=${addMonths(THIS, 1)}`)).code, "future-month");
  ok("one cell: added, unchanged, corrected, a $0, cleared; an unknown client or platform, a future month and no amount are refused");

  // --- a whole report ---
  const rows = [
    { platform: "aws", client: "Demo Shop", amount: 100 },
    { platform: "OVH cloud", client: "demo-shop.invalid", amount: 20 },
    { platform: "Azure", client: "shared", amount: 55 },
    { platform: "Hetzner", client: "Demo Shop", amount: 1 },
    { platform: "aws", client: "Nobody", amount: 1 },
    { platform: "aws", client: "Second Shop", amount: 5 },
    { platform: "aws", client: "Second Shop", amount: 6 },
    { platform: "aws", client: "Demo Shop", amount: -1 },
  ];
  const countGrid = async () => (await get(`/api/costs/platforms/grid?month=${PREV}`)).grid;
  const beforeGrid = JSON.stringify((await countGrid()).rows);
  const dry = await post("/api/costs/platforms/costs", { month: PREV, rows, evidence: "billing-reports-2026.zip", dryRun: true, createdBy: "claude" });
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  assert.equal(dry.body.dryRun, true);
  assert.equal(dry.body.counts.added, 2, "OVHcloud for Demo Shop and Azure shared; AWS for Demo Shop is already there at 15");
  assert.equal(dry.body.counts.corrected, 1);
  assert.deepEqual(dry.body.results.map((r) => [r.platform, r.client, r.status]).sort(), [["AWS", "Demo Shop", "corrected"], ["Azure", "shared", "added"], ["OVHcloud", "Demo Shop", "added"]]);
  assert.deepEqual(dry.body.results.find((r) => r.platform === "AWS").before, { amount: 15, currency: "USD" });
  assert.deepEqual(dry.body.skipped.map((s) => s.row), [4, 5, 8], "an unknown platform, an unknown client and a negative amount are listed, not guessed");
  assert.match(dry.body.skipped[0].reason, /no platform "Hetzner"/);
  assert.match(dry.body.skipped[1].reason, /no client "Nobody"/);
  assert.deepEqual(dry.body.conflicts.map((c) => c.row), [7], "one cell given two different figures is applied as neither");
  assert.equal(JSON.stringify((await countGrid()).rows), beforeGrid, "a dry run wrote nothing");
  const real = await post("/api/costs/platforms/costs", { month: PREV, rows, evidence: "billing-reports-2026.zip", createdBy: "claude" });
  assert.deepEqual([real.body.counts.added, real.body.counts.corrected], [2, 1]);
  const again = await post("/api/costs/platforms/costs", { month: PREV, rows, evidence: "billing-reports-2026.zip", createdBy: "claude" });
  assert.deepEqual([again.body.counts.added, again.body.counts.corrected, again.body.counts.unchanged], [0, 0, 3], "the same report twice changes nothing");
  grid = await countGrid();
  assert.equal(grid.entered, 3, "aws and ovh for Demo Shop, azure for Second Shop; the shared azure is outside the count");
  assert.equal(grid.extra, 1);
  assert.equal(grid.rows.find((r) => r.key === "c1").cells.aws.amount, 100);
  assert.equal(grid.rows.find((r) => r.key === "shared").cells.azure.amount, 55);
  assert.equal(grid.rows.find((r) => r.key === "c2").cells.aws, undefined, "neither conflicting figure was applied");
  assert.equal((await post("/api/costs/platforms/costs", { month: PREV, rows: [] })).status, 400);
  assert.equal((await post("/api/costs/platforms/costs", { month: PREV, rows: Array.from({ length: 1001 }, () => ({ platform: "aws", client: "c1", amount: 1 })) })).body.code, "too-many-rows");
  ok("a whole report: a dry run shows every cell before → after; clients match by name, domain or 'shared'; nothing is guessed; the same report twice changes nothing");

  // --- the ledger and the Overview ---
  const lines = await get("/api/costs/lines");
  assert.equal(lines.gridLines, 4, "aws and ovh for Demo Shop, azure for Second Shop and the shared azure");
  assert.equal(lines.lines.length, 0, "the ledger a person reads leaves the grid's lines out");
  const withGrid = await get("/api/costs/lines?grid=1");
  assert.equal(withGrid.lines.filter((l) => !l.voidedAt).length, 4);
  assert.equal(withGrid.lines.filter((l) => l.voidedAt).length, 1, "the cell that was cleared is kept, voided");
  assert.equal(withGrid.lines.find((l) => l.voidedAt).voidReason, "cleared in the grid");
  const aws = withGrid.lines.find((l) => l.vendor === "AWS" && l.client === "c1" && !l.voidedAt);
  assert.deepEqual([aws.category, aws.recurrence, aws.month, aws.client, aws.dedupeKey], ["publishing", "once", PREV, "c1", `platform|aws|c1|${PREV}`]);
  const rep = (await get(`/api/costs/report?month=${PREV}`)).report;
  near(rep.entered.USD, 100 + 20 + 55 + 7.5);
  assert.equal(rep.byCategory.find((c) => c.category === "publishing").entered.USD, 182.5);
  assert.equal(rep.byVendor.find((v) => v.vendor === "AWS").total.USD, 100);
  const own = (id) => rep.perClient.find((c) => c.client.id === id).items.filter((i) => i.source === "entered").reduce((n, i) => n + i.amount, 0);
  near(own("c1"), 120);
  near(own("c2"), 7.5);
  assert.ok(rep.sharedTotal.USD >= 55, "the shared bill is split across the active clients like any shared cost");
  const items = await get(`/api/costs/items?month=${PREV}&vendor=AWS`);
  assert.equal(items.items[0].amount, 100);
  ok("a cell is a ledger line: it counts in by category, by vendor and per client; the ledger leaves the grid's lines out and says how many there are");

  // --- editing the list ---
  const dryEdit = await post("/api/costs/platforms", { add: ["Hetzner"], rename: [{ platform: "aws", name: "Amazon AWS" }], retire: ["bunny"], dryRun: true });
  assert.equal(dryEdit.body.changes.length, 3);
  assert.equal((await get("/api/costs/platforms")).platforms.length, 14, "a dry run changes nothing");
  const edit = await post("/api/costs/platforms", { add: ["Hetzner"], rename: [{ platform: "aws", name: "Amazon AWS" }], retire: ["bunny"], createdBy: "claude" });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const after = (await get("/api/costs/platforms")).platforms;
  assert.equal(after.length, 15);
  assert.equal(after.find((p) => p.id === "aws").name, "Amazon AWS");
  assert.equal(after.find((p) => p.id === "aws").cells, 1);
  assert.equal(after.find((p) => p.id === "bunny").retired, true);
  assert.equal((await post("/api/costs/platforms", { add: ["hetzner"] })).status, 409);
  assert.equal((await post("/api/costs/platforms", { rename: [{ platform: "nowhere", name: "X" }] })).status, 404);
  grid = await countGrid();
  assert.equal(grid.platforms.length, 14, "bunny is retired and holds nothing: not a column; Hetzner is");
  assert.equal(grid.expected, 28);
  assert.equal((await get("/api/costs/lines?grid=1")).lines.find((l) => l.dedupeKey === `platform|aws|c1|${PREV}`).vendor, "Amazon AWS");
  assert.equal((await get(`/api/costs/report?month=${PREV}`)).report.byVendor.find((v) => v.vendor === "Amazon AWS").total.USD, 100);
  const newName = await post("/api/costs/platforms/costs", { month: PREV, rows: [{ platform: "Amazon AWS", client: "Demo Shop", amount: 100 }] });
  assert.equal(newName.body.counts.unchanged, 1, "a cell is still found by its platform after the rename");
  ok("platforms can be added, renamed and retired (dry run first); the amounts take the new name and are still found");

  // --- a client left out of the shares ---
  assert.equal((await post("/api/costs/settings", { excludedClients: ["c2"] })).status, 200);
  grid = await countGrid();
  assert.equal(grid.expected, 14, "one active client left");
  const c2 = grid.rows.find((r) => r.key === "c2");
  assert.equal(c2.active, false, "its row stays, because it holds an amount");
  assert.equal(grid.entered, 2);
  ok("a client left out of the shares drops out of the count and keeps the amount it holds");

  console.log("costs_platforms_server_check: all passed");
} catch (e) {
  console.error(e);
  console.error(srv.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await srv.stop();
}
process.exit(process.exitCode ?? 0);
