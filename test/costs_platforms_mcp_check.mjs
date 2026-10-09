// The MCP's CloudPush platform tools (docs/COSTS-PLAN.md §9): list_platforms, set_platforms, platform_costs, set_platform_costs. Claude fills a month's grid from the
// platforms' billing reports: a dry run lists every cell before → after, a client or platform it cannot match is listed and never guessed, and sending the same report twice
// changes nothing. A real throwaway server stands behind it.
// Run: node test/costs_platforms_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, vault } from "./lib/baselineSeed.mjs";
import { addMonths } from "../src/lib/costs/model.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const PREV = addMonths(new Date().toISOString().slice(0, 7), -1);
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  assert.equal((await srv.putVault({ ...vault(project()), project: [project(), { id: "c2", name: "Second Shop", createdAt: 1, updatedAt: 1 }] })).status, 200);
  for (let i = 0; i < 150; i++) {
    const h = await (await fetch(`${srv.base}/healthz`)).json();
    if (h.up?.costs) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "platforms-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["list_platforms", "set_platforms", "platform_costs", "set_platform_costs"]) assert.ok(tools.includes(n), n);
  assert.ok(!tools.some((n) => /platform/.test(n) && /delete|remove|drop/.test(n)), "no tool deletes a platform or an amount");

  // --- the list ---
  const list = await call("list_platforms");
  assert.equal(list.count, 14);
  assert.ok(list.platforms.every((p) => p.amountsEntered === 0 && !p.retired));
  assert.deepEqual(list.platforms.map((p) => p.name).slice(-3), ["UpCloud", "Scaleway", "Netlify"]);
  assert.match(await call("set_platforms", {}, true), /at least one/);
  const dryAdd = await call("set_platforms", { add: ["Hetzner"], retire: ["Bunny"], dryRun: true });
  assert.equal(dryAdd.dryRun, true);
  assert.equal(dryAdd.wrote, false);
  assert.match(dryAdd.summary, /^Would change the platform list/);
  assert.equal((await call("list_platforms")).count, 14, "a dry run changed nothing");
  const added = await call("set_platforms", { add: ["Hetzner"], retire: ["Bunny"] });
  assert.equal(added.wrote, true);
  assert.equal(added.platforms.find((p) => p.id === "bunny").retired, true);
  assert.match(await call("set_platforms", { add: ["hetzner"] }, true), /already on the list/);
  assert.match(await call("set_platforms", { retire: ["nowhere"] }, true), /No platform \\?"nowhere/, "an unknown platform is refused, with the list");
  await call("set_platforms", { restore: ["Bunny"] });
  ok("list_platforms and set_platforms: the 14, add / retire / restore, a duplicate name and an unknown platform are refused, a dry run changes nothing");

  // --- the month ---
  const empty = await call("platform_costs", { month: PREV });
  assert.equal(empty.entered, 0);
  assert.equal(empty.expected, 30, "two active clients × 15 platforms (the 14 and Hetzner)");
  assert.match(empty.summary, /^0 of 30 entered/);
  assert.equal(empty.missing.length, 15);
  assert.equal(empty.missing[0].count, 2);
  assert.deepEqual(empty.missing[0].clients, ["Demo Shop", "Second Shop"]);
  assert.match(await call("platform_costs", { month: addMonths(PREV, 2) }, true), /not started/);

  const rows = [
    { platform: "aws", client: "Demo Shop", amount: 100 },
    { platform: "Azure", client: "Second Shop", amount: 7.5 },
    { platform: "OVH cloud", client: "demo-shop.invalid", amount: 20, currency: "usd" },
    { platform: "Netlify", client: "shared", amount: 55 },
    { platform: "Linode", client: "Demo Shop", amount: 0 },
    { platform: "Equinix", client: "Demo Shop", amount: 3 },
    { platform: "aws", client: "Nobody", amount: 4 },
    { platform: "Vultr", client: "Second Shop", amount: 5 },
    { platform: "Vultr", client: "Second Shop", amount: 6 },
  ];
  const dry = await call("set_platform_costs", { month: PREV, rows, evidence: "billing-reports-2026-09.zip", dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /^Would set 5 cells for /);
  assert.deepEqual([dry.counts.added, dry.counts.corrected, dry.counts.unchanged], [5, 0, 0]);
  assert.equal(dry.changes.length, 5, "every cell is listed, before → after");
  assert.deepEqual(dry.changes.find((c) => c.platform === "AWS"), { platform: "AWS", client: "Demo Shop", status: "added", before: null, after: { amount: 100, currency: "USD" } });
  assert.deepEqual(dry.skipped.map((s) => s.row), [6, 7], "an unknown platform and an unknown client are listed, never guessed");
  assert.deepEqual(dry.conflicts.map((c) => c.row), [9]);
  assert.match(dry.note, /Nothing was guessed/);
  assert.equal((await call("platform_costs", { month: PREV })).entered, 0, "the dry run wrote nothing");
  const real = await call("set_platform_costs", { month: PREV, rows, evidence: "billing-reports-2026-09.zip" });
  assert.equal(real.wrote, true);
  assert.equal(real.counts.added, 5);
  const again = await call("set_platform_costs", { month: PREV, rows, evidence: "billing-reports-2026-09.zip" });
  assert.equal(again.wrote, false);
  assert.equal(again.counts.unchanged, 5, "the same report twice changes nothing");
  ok("set_platform_costs: a dry run lists every cell, clients match by name / domain / 'shared', an unknown platform or client is skipped and listed, a conflict is applied as neither, the same report twice changes nothing");

  const month = await call("platform_costs", { month: PREV });
  assert.equal(month.entered, 4, "aws, ovh and linode (a typed 0) for Demo Shop, azure for Second Shop; the shared Netlify bill is outside the count");
  assert.match(month.summary, /^4 of 30 entered \(plus 1 outside/);
  const demo = month.clients.find((c) => c.client === "Demo Shop");
  assert.deepEqual(demo.cells, { AWS: "$100", OVHcloud: "$20", Linode: "$0" }, "a typed $0 is an amount; nothing else is shown for a cell that is not entered");
  assert.deepEqual(month.shared, { Netlify: { amount: 55, currency: "USD", lineId: month.shared.Netlify.lineId } });
  assert.equal(month.monthTotal.USD, 100 + 7.5 + 20 + 55);
  assert.equal(month.platformTotals.AWS.USD, 100);
  assert.equal(month.missing.find((m) => m.platform === "AWS").clients[0], "Second Shop");
  assert.equal(month.missing.find((m) => m.platform === "Linode").count, 1);
  const aws = await call("platform_costs", { month: PREV, platform: "aws" });
  assert.deepEqual(Object.keys(aws.platformTotals), ["AWS"]);
  assert.equal(aws.clients.find((c) => c.client === "Demo Shop").cells.AWS, "$100");
  await call("platform_costs", { month: PREV, platform: "equinix" }, true);
  ok("platform_costs: what is entered per client, the totals, the shared row and what is missing, by platform");

  // a corrected figure, a cleared cell, a zero
  const fix = await call("set_platform_costs", { month: PREV, rows: [{ platform: "AWS", client: "Demo Shop", amount: 110 }, { platform: "Azure", client: "Second Shop", amount: null }, { platform: "Wasabi", client: "Demo Shop", amount: 0 }] });
  assert.deepEqual([fix.counts.corrected, fix.counts.cleared, fix.counts.added], [1, 1, 1]);
  assert.deepEqual(fix.changes.find((c) => c.platform === "AWS").before, { amount: 100, currency: "USD" });
  assert.equal((await call("platform_costs", { month: PREV })).entered, 4, "one corrected, one cleared, one zero added");
  assert.match(await call("set_platform_costs", { month: PREV, rows: [{ platform: "aws", client: "Demo Shop", amount: 1 }], evidence: "pay with 4242 4242 4242 4242" }, true), /card number/);
  ok("a figure can be corrected, a cell cleared with null, and a $0 entered; a card number in the evidence is refused");

  // the ledger a person reads leaves the cells out
  const ledger = await call("list_costs", { ledger: true });
  assert.equal(ledger.count, 0);
  assert.ok(ledger.platformGridCells >= 5);
  assert.match(ledger.note, /platform_costs/);
  const rep = await call("cost_report", { month: PREV });
  assert.equal(rep.report.byCategory.find((c) => c.category === "publishing").entered.USD, 110 + 20 + 55);
  ok("the amounts count in the cost report and stay out of the ledger list");
  console.log("costs_platforms_mcp_check: all passed");
} catch (e) {
  console.error(e);
  console.error(srv.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await srv.stop();
}
process.exit(process.exitCode ?? 0);
