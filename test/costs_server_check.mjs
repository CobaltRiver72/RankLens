// Costs on a real throwaway server with seeded stores (docs/COSTS-PLAN.md): the ledger routes, what RankLens measures by itself (rank checks, the Link Plan, the
// spend guard's earlier days), the shares per client, corrections / stop / void, the comparison prices, the settings, the CEO report's section, and sign-in.
// Run: node test/costs_server_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { dayAt, project, seedStores, vault } from "./lib/baselineSeed.mjs";
import { addMonths } from "../src/lib/costs/model.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, msg, tol = 1e-3) => assert.ok(Math.abs(a - b) < tol, `${msg ?? ""} ${a} vs ${b}`);
const THIS = new Date().toISOString().slice(0, 7);
const PREV = addMonths(THIS, -1);

const srv = await startThrowawayServer({
  beforeStart: async (dir) => {
    await seedStores(dir);
    // The spend guard keeps one file a day; the cost log brings the earlier days in.
    const spend = path.join(dir, "spend");
    fs.mkdirSync(spend, { recursive: true });
    fs.writeFileSync(path.join(spend, `${dayAt(-3)}.json`), JSON.stringify({ dataforseoUsd: 1.5, aiUsd: 0.2, ahrefsUnits: 100, semrushUnits: 10 }));
    fs.writeFileSync(path.join(spend, `${dayAt(-2)}.json`), JSON.stringify({ dataforseoUsd: 2.5, aiUsd: 0, ahrefsUnits: 40, semrushUnits: 0 }));
  },
});
try {
  const get = (p) => srv.app("GET", p).then((r) => r.body);
  const post = (p, b) => srv.app("POST", p, b);

  // up, and signed in only
  let h;
  for (let i = 0; i < 150; i++) {
    h = await (await fetch(`${srv.base}/healthz`)).json();
    if (h.up?.costs && h.market === "on") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(h.up.costs, true, "the cost ledger came up");
  assert.ok(fs.existsSync(path.join(srv.stateDir, "costs", "costs.sqlite")), "its own SQLite file, outside the vault");
  for (const p of ["/api/costs/report", "/api/costs/lines", "/api/costs/comparison"]) {
    const r = await fetch(`${srv.base}${p}`);
    assert.equal(r.status, 401, `${p} needs a session`);
  }
  assert.equal((await fetch(`${srv.base}/api/costs/lines`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ vendor: "X", category: "other", amount: 1 }) })).status, 401);
  ok("the cost ledger is on, in its own file, and every route needs a signed-in session");

  // the clients, and the Link Plan
  const base = vault(project());
  const data = {
    ...base,
    project: [project(), { id: "c2", name: "Second Shop", createdAt: 1, updatedAt: 1 }, { id: "c3", name: "My First Project", createdAt: 1, updatedAt: 1 }, { id: "c4", name: "Acme Plumbing (Sample)", createdAt: 1, updatedAt: 1 }],
    linkPlanItem: [
      ...base.linkPlanItem,
      { id: "l3", projectId: "c1", month: THIS, targetPage: "https://demo-shop.invalid/", anchorType: "brand", status: "ordered", price: 100, fees: 10, currency: "USD", vendorDomain: "linkseller.invalid", createdAt: 1, updatedAt: 1 },
      { id: "l4", projectId: "c1", month: THIS, targetPage: "https://demo-shop.invalid/", anchorType: "brand", status: "planned", price: 500, currency: "USD", vendorDomain: "linkseller.invalid", createdAt: 1, updatedAt: 1 },
      { id: "l5", projectId: "c2", month: THIS, targetPage: "https://second.invalid/", anchorType: "brand", status: "live", price: 50, currency: "CAD", createdAt: 1, updatedAt: 1 },
    ],
  };
  assert.equal((await srv.putVault(data)).status, 200);

  // --- measured, with nothing typed ---
  const r0 = await get(`/api/costs/report?month=${THIS}`);
  assert.equal(r0.ok, true, JSON.stringify(r0));
  const links = r0.report.byFeature.find((f) => f.feature === "links" && f.vendor === "linkseller.invalid");
  assert.equal(links.total.USD, 110, "price plus fees on a link ordered; the planned one is not spend");
  assert.equal(r0.report.byFeature.find((f) => f.feature === "links" && f.vendor === "(no vendor)").total.CAD, 50, "another currency stays on its own");
  assert.equal(r0.report.entered.USD, undefined, "nothing was typed, so nothing is entered");
  assert.equal(r0.report.activeClients, 2, "the sample project is left out");
  assert.equal(r0.clients.find((c) => c.id === "c3").excluded, true);
  assert.equal(r0.clients.find((c) => c.id === "c4").excluded, true, "\"Sample\" anywhere in the name: the app's sample client is not a client");
  assert.equal(r0.clients.find((c) => c.id === "c1").excluded, false);
  const c1 = r0.report.perClient.find((c) => c.client.id === "c1");
  assert.ok(c1.own.USD >= 110);
  assert.equal(r0.report.perClient.find((c) => c.client.id === "c2").own.CAD, 50);
  ok("measured costs fill in by themselves: the Link Plan's links, per client and per currency; a sample project is left out");

  const from = addMonths(THIS, -2);
  const ranks = await get(`/api/costs/items?from=${from}&to=${THIS}&source=measured`);
  const sum = (feature) => ranks.items.filter((i) => i.feature === feature).reduce((n, i) => n + i.amount, 0);
  near(sum("rankings"), 5 * 0.0012, "five organic checks at depth 20", 1e-5);
  near(sum("rankings-maps"), 2 * 0.0006, "two map checks", 1e-5);
  assert.ok(ranks.items.filter((i) => i.feature === "rankings").every((i) => i.client === "c1" && i.vendor === "DataForSEO" && /list price/.test(i.how)));
  assert.equal(ranks.items.filter((i) => i.source !== "measured").length, 0);
  const byClient = await get(`/api/costs/items?from=${from}&to=${THIS}&groupBy=client`);
  assert.ok(byClient.groups.some((g) => g.key === "c1" && g.label === "Demo Shop"));
  ok("rank checks and map checks are counted per client at the list price, and say how");

  const days = (await get(`/api/costs/daily?from=${dayAt(-3)}&to=${dayAt(-2)}`)).days;
  assert.deepEqual(days.map((d) => [d.day, d.dataforseoUsd, d.aiUsd, d.ahrefsUnits, d.semrushUnits]), [[dayAt(-3), 1.5, 0.2, 100, 10], [dayAt(-2), 2.5, 0, 40, 0]]);
  ok("the spend guard's earlier days were brought into the daily log, kept for good");

  // --- typed costs ---
  const before = (await get("/api/costs/lines")).lines.length;
  const dry = await post("/api/costs/lines", { vendor: "Ahrefs", category: "seo-tools", amount: 99, recurrence: "monthly", month: PREV, dryRun: true });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.dryRun, true);
  assert.equal((await get("/api/costs/lines")).lines.length, before, "a dry run writes nothing");
  const add = await post("/api/costs/lines", { vendor: "Ahrefs", category: "seo-tools", amount: 99, recurrence: "monthly", month: PREV, dedupeKey: "t-ahrefs", note: "Standard" });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.deduped, false);
  assert.equal(add.body.line.createdBy, "owner");
  const ahrefs = add.body.line.id;
  assert.equal((await post("/api/costs/lines", { vendor: "Ahrefs", category: "seo-tools", amount: 99, dedupeKey: "t-ahrefs" })).body.deduped, true, "the same dedupeKey adds nothing");
  const claude = await post("/api/costs/lines", { vendor: "Mangools", category: "seo-tools", amount: 30, recurrence: "once", month: THIS, client: "Second Shop", createdBy: "claude", evidence: "invoice email 2026-10-02" });
  assert.equal(claude.body.line.client, "c2", "a client can be given by its name");
  assert.equal(claude.body.line.createdBy, "claude");
  assert.equal((await post("/api/costs/lines", { vendor: "X", category: "other", amount: 1, client: "Nobody" })).body.code, "unknown-client");
  assert.equal((await post("/api/costs/lines", { vendor: "X", category: "other", amount: 1, invoiceRef: "4242 4242 4242 4242" })).body.code, "payment-details");
  assert.equal((await post("/api/costs/lines", { vendor: "X", category: "nope", amount: 1 })).status, 400);
  ok("a cost can be added (dry run, once per dedupeKey, by Claude with its evidence); an unknown client, a card number and a bad category are refused");

  const rep = (await get(`/api/costs/report?month=${THIS}`)).report;
  assert.equal(rep.entered.USD, 129, "99 shared + 30 for one client");
  const two = rep.perClient.find((c) => c.client.id === "c2");
  near(two.own.USD, 30 + (rep.items.filter((i) => i.client === "c2" && i.currency === "USD" && i.source === "measured").reduce((n, i) => n + i.amount, 0)));
  near(two.share.USD, rep.sharedTotal.USD / 2);
  assert.ok(rep.sharedTotal.USD >= 99);
  for (const cur of Object.keys(rep.totals)) near(rep.perClient.reduce((n, c) => n + (c.total[cur] ?? 0), 0) + (rep.sharedUnsplit[cur] ?? 0), rep.totals[cur], `the clients add up (${cur})`);
  const lastMonth = (await get(`/api/costs/report?month=${PREV}`)).report;
  assert.equal(lastMonth.entered.USD, 99, "last month has the recurring line too");
  assert.equal(rep.previous.month, PREV);
  assert.equal(rep.trend.length, 12);
  ok("a shared cost is split across the active clients, a client's cost is its own plus its share, and they add up to the total");

  // --- correct a month, stop, void ---
  const fix = await post(`/api/costs/lines/update?id=${ahrefs}`, { correctMonth: { month: THIS, amount: 80, note: "discount" } });
  assert.equal(fix.status, 200, JSON.stringify(fix.body));
  const item = async (month, vendor) => (await get(`/api/costs/items?month=${month}&vendor=${vendor}`)).items;
  assert.equal((await item(THIS, "Ahrefs"))[0].amount, 80, "the corrected month");
  assert.equal((await item(PREV, "Ahrefs"))[0].amount, 99, "the other months keep the line's amount");
  assert.equal((await post(`/api/costs/lines/update?id=${ahrefs}`, {})).status, 400);
  const host = (await post("/api/costs/lines", { vendor: "Hostinger", category: "hosting", amount: 240, recurrence: "yearly", month: addMonths(THIS, -3) })).body.line.id;
  assert.equal((await item(THIS, "Hostinger"))[0].amount, 20, "a yearly cost is 1/12 a month");
  assert.equal((await post(`/api/costs/lines/update?id=${host}`, { stopAfter: PREV })).status, 200);
  assert.equal((await item(THIS, "Hostinger")).length, 0, "stopped: this month has none");
  assert.equal((await item(PREV, "Hostinger"))[0].amount, 20, "and earlier months keep it");
  const mang = claude.body.line.id;
  assert.equal((await post(`/api/costs/lines/update?id=${mang}`, { void: { reason: "entered twice" } })).status, 200);
  assert.equal((await item(THIS, "Mangools")).length, 0, "a voided line counts nowhere");
  const again = await post(`/api/costs/lines/update?id=${mang}`, { edit: { note: "again" } });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "voided");
  const all = (await get("/api/costs/lines")).lines;
  assert.equal(all.find((l) => l.id === mang).voidReason, "entered twice", "a voided line is kept, with its reason");
  const hist = await get(`/api/costs/lines?id=${ahrefs}`);
  assert.deepEqual(hist.history.map((e) => e.kind), ["created", "corrected"]);
  assert.equal(hist.overrides[0].amount, 80);
  assert.equal((await get("/api/costs/lines?id=cl_missing")).code, "not-found");
  ok("correcting one month, stopping a recurring line and voiding a line keep the history and touch nothing else");

  // --- the comparison ---
  const cmp = await get("/api/costs/comparison");
  assert.equal(cmp.rows.length, 5);
  assert.ok(cmp.rows.every((r) => /Review-site pricing/.test(r.source) && r.checkedOn === "2026-10-09"));
  const upd = await post("/api/costs/comparison", { id: "cmp_brightlocal", low: 41, high: 49, source: "brightlocal.com/pricing", checkedOn: dayAt(0), createdBy: "claude" });
  assert.equal(upd.body.row.low, 41);
  assert.equal((await get("/api/costs/comparison?id=cmp_brightlocal")).history.length, 1);
  const cp = await post("/api/costs/comparison", { tool: "CloudPush: Medium", per: "flat", low: 25, matches: ["vendor:CloudPush: Medium"], replaces: "A paid publishing service" });
  assert.equal(cp.body.created, true);
  assert.equal((await post("/api/costs/comparison", { tool: "bad", low: 5, high: 1 })).status, 400);
  await post("/api/costs/lines", { vendor: "CloudPush: Medium", category: "publishing", amount: 6, recurrence: "monthly", month: PREV, dedupeKey: "cloudpush|medium|2026-10" });
  const saving = (await get(`/api/costs/report?month=${THIS}`)).report.savings;
  assert.equal(saving.rows.length, 6);
  assert.ok(saving.spentOn.some((s) => s.vendor === "CloudPush: Medium" && s.amount === 6), "what we pay a platform stands against its row");
  assert.ok(saving.saved.USD.high > saving.saved.USD.low, "the saving is a range");
  assert.match(saving.text, /^about \$/);
  ok("the comparison prices are editable, every edit is kept, a CloudPush row can be added, and the saving is a range");

  // --- the settings ---
  const set = await post("/api/costs/settings", { excludedClients: ["c2"] });
  assert.deepEqual(set.body.excludedClients, ["c2"]);
  const left = (await get(`/api/costs/report?month=${THIS}`));
  assert.equal(left.report.activeClients, 1, "a client the owner leaves out carries no share");
  assert.equal(left.clients.find((c) => c.id === "c2").excluded, true);
  assert.equal((await post("/api/costs/settings", { excludedClients: "c2" })).status, 400);
  await post("/api/costs/settings", { excludedClients: [] });
  ok("the owner can leave a client out of the shares");

  // --- the CEO report ---
  const pf = await get("/api/reports/portfolio");
  assert.equal(pf.ok, true);
  assert.match(pf.html, /Costs and savings/);
  assert.match(pf.html, /Demo Shop/);
  assert.match(pf.html, /Internal \u00b7 not for clients/);
  assert.equal(pf.report.costs.month, THIS);
  assert.equal(pf.report.costs.previousMonth, PREV);
  ok("the CEO portfolio has a Costs and savings section, this month against last");
  console.log("costs_server_check: all passed");
} catch (e) {
  console.error(e);
  console.error(srv.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await srv.stop();
}
process.exit(process.exitCode ?? 0);
