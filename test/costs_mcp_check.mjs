// The MCP's cost tools (docs/COSTS-PLAN.md §6): add_cost, update_cost, list_costs, cost_report, cost_comparison, set_comparison_price. Claude adds a cost with
// its evidence and a dedupeKey, corrects one month, stops a line, voids one with a reason, reads the month's report and edits a comparison price. Nothing is deleted
// and a card or bank number is refused. A real throwaway server stands behind it.
// Run: node test/costs_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const THIS = new Date().toISOString().slice(0, 7);
const srv = await startThrowawayServer({ password: PASSWORD, beforeStart: seedStores });
try {
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  for (let i = 0; i < 150; i++) {
    const h = await (await fetch(`${srv.base}/healthz`)).json();
    if (h.up?.costs && h.market === "on") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "costs-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["add_cost", "update_cost", "list_costs", "cost_report", "cost_comparison", "set_comparison_price"]) assert.ok(tools.includes(n), n);
  assert.ok(!tools.some((n) => /cost|comparison/.test(n) && /delete|remove|drop/.test(n)), "no tool deletes a cost");

  // --- add ---
  const dry = await call("add_cost", { vendor: "Ahrefs", category: "seo-tools", amount: 129, recurrence: "monthly", month: THIS, evidence: "Invoice email of 2026-10-02", dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /^Would add \$129 monthly from/);
  assert.equal(dry.line.client, null, "no project: a shared cost");
  assert.equal((await call("list_costs", { ledger: true })).count, 0, "a dry run wrote nothing");
  const added = await call("add_cost", { vendor: "Ahrefs", category: "seo-tools", amount: 129, recurrence: "monthly", month: THIS, evidence: "Invoice email of 2026-10-02", dedupeKey: "ahrefs-standard", note: "Standard plan" });
  assert.equal(added.wrote, true);
  assert.equal(added.changes[0].status, "inserted");
  assert.equal(added.line.createdBy, "claude");
  const id = added.line.id;
  const again = await call("add_cost", { vendor: "Ahrefs", category: "seo-tools", amount: 129, dedupeKey: "ahrefs-standard" });
  assert.equal(again.wrote, false);
  assert.equal(again.line.id, id);
  assert.match(again.summary, /Already recorded/);
  const own = await call("add_cost", { vendor: "Mangools", category: "seo-tools", amount: 30, recurrence: "once", month: THIS, project: "Demo Shop" });
  assert.equal(own.line.client, "c1", "a project by name");
  await call("add_cost", { vendor: "CloudPush: Medium", category: "publishing", amount: 6, recurrence: "monthly", month: THIS, dedupeKey: "cloudpush|medium|" + THIS });
  assert.match(await call("add_cost", { vendor: "X", category: "other", amount: 1, invoiceRef: "4242 4242 4242 4242" }, true), /card number/);
  assert.match(await call("add_cost", { vendor: "X", category: "other", amount: 1, note: "pay to routing number 021000021" }, true), /bank/);
  await call("add_cost", { vendor: "X", category: "other", amount: 1, project: "nobody.example" }, true);
  ok("add_cost: a dry run, a shared cost, one for a client, once per dedupeKey, createdBy claude; a card or bank number and an unknown project are refused");

  // --- update ---
  assert.match(await call("update_cost", { id, correctMonth: THIS, amount: 100, stopAfter: THIS }, true), /exactly one/);
  assert.match(await call("update_cost", { id, correctMonth: THIS }, true), /go together|exactly one/);
  const dryFix = await call("update_cost", { id, correctMonth: THIS, amount: 100, dryRun: true });
  assert.match(dryFix.summary, /^Would change Ahrefs/);
  assert.equal(dryFix.wrote, false);
  assert.equal((await call("list_costs", { month: THIS, vendor: "Ahrefs" })).total.USD, 129, "the dry run changed nothing");
  const fix = await call("update_cost", { id, correctMonth: THIS, amount: 100, correctionNote: "first-month discount" });
  assert.equal(fix.wrote, true);
  assert.equal(fix.correction.amount, 100);
  assert.equal(fix.changes[0].before.amount, 129);
  assert.equal((await call("list_costs", { month: THIS, vendor: "Ahrefs" })).total.USD, 100, "that month is corrected");
  const stop = await call("update_cost", { id, stopAfter: THIS });
  assert.equal(stop.line.endMonth, THIS);
  const mang = own.line.id;
  const voided = await call("update_cost", { id: mang, voidReason: "entered twice" });
  assert.equal(voided.line.voided, true);
  assert.equal(voided.line.voidReason, "entered twice");
  assert.match(await call("update_cost", { id: mang, note: "again" }, true), /voided/);
  const edited = await call("update_cost", { id, note: "Standard plan, 2 seats", project: "Demo Shop" });
  assert.equal(edited.line.client, "c1");
  assert.equal((await call("update_cost", { id, project: "shared" })).line.client, null, "back to shared");
  assert.match(await call("update_cost", { id, invoiceRef: "4242424242424242" }, true), /card number/);
  ok("update_cost: one kind of change at a time; a corrected month, a stop, a void with its reason, a re-assigned client; a dry run changes nothing");

  // --- read ---
  const ledger = await call("list_costs", { ledger: true });
  assert.equal(ledger.count, 3);
  assert.ok(ledger.lines.find((l) => l.id === mang).voided, "a voided line is kept in the ledger");
  assert.equal(ledger.corrections.length, 1);
  const month = await call("list_costs", { month: THIS, groupBy: "vendor" });
  assert.ok(month.groups.some((g) => g.key === "Ahrefs"));
  assert.ok(!month.items.some((i) => i.vendor === "Mangools"), "a voided line is not in the month");
  assert.equal((await call("list_costs", { month: THIS, project: "shared", source: "entered" })).items.every((i) => i.client == null), true);
  assert.equal((await call("list_costs", { month: THIS, category: "publishing" })).count, 1);
  assert.ok((await call("list_costs", { from: THIS, to: THIS, source: "measured" })).entered.USD === undefined, "measured only");
  const rep = await call("cost_report", { month: THIS });
  assert.equal(rep.report.month, THIS);
  assert.equal(rep.report.items, undefined, "items only on request");
  assert.equal(rep.report.entered.USD, 106, "100 corrected + 6 for CloudPush; the voided line counts for nothing");
  assert.ok(rep.report.trend.length === 12 && rep.report.previous.month);
  assert.ok((await call("cost_report", { month: THIS, includeItems: true })).report.items.length >= 2);
  assert.match(rep.note, /Internal/);
  ok("list_costs and cost_report read the ledger and the measured costs, a voided line out of the month");

  // --- the comparison ---
  const cmp = await call("cost_comparison", {});
  assert.equal(cmp.rows.length, 5);
  assert.match(cmp.note, /range/);
  assert.ok(cmp.savings.rows.length === 5 && /^about/.test(cmp.savings.text));
  const dryPrice = await call("set_comparison_price", { id: "cmp_brightlocal", low: 41, high: 49, dryRun: true });
  assert.match(dryPrice.summary, /^Would update/);
  assert.equal((await call("cost_comparison", {})).rows.find((r) => r.id === "cmp_brightlocal").low, 39, "a dry run changed nothing");
  const price = await call("set_comparison_price", { id: "cmp_brightlocal", low: 41, high: 49, source: "brightlocal.com/pricing", checkedOn: "2026-10-12" });
  assert.equal(price.row.low, 41);
  assert.equal(price.row.checkedOn, "2026-10-12");
  assert.equal(price.changes[0].before.low, 39, "what it was is kept");
  const newRow = await call("set_comparison_price", { tool: "CloudPush: Medium", kind: "cloudpush", per: "flat", low: 25, matches: ["vendor:CloudPush: Medium"], replaces: "A paid publishing service" });
  assert.match(newRow.summary, /^Added/);
  assert.equal(newRow.row.high, 25);
  assert.match(await call("set_comparison_price", { low: 5 }, true), /tool is required/);
  const after = await call("cost_comparison", { month: THIS });
  assert.equal(after.rows.length, 6);
  assert.ok(after.savings.spentOn.some((s) => s.vendor === "CloudPush: Medium"), "the platform's own cost stands against its row");
  ok("cost_comparison and set_comparison_price: the table and its saving as a range; an edit keeps the old price; a CloudPush row can be added");
  console.log("costs_mcp_check: all passed");
} catch (e) {
  console.error(e);
  console.error(srv.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await srv.stop();
}
process.exit(process.exitCode ?? 0);
