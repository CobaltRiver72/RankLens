// Costs, the parts that need no server (docs/COSTS-PLAN.md): the month arithmetic, a line's amount in a month, the report (shares, reconciliation, against last
// month, the trend), the savings range, the card / bank guard, the CEO section, and the ledger store (dedupe, dry run, corrections, stop, void, history, the daily
// log, the comparison prices and their edits, the backup copy).
// Run: node test/costs_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addMonths, monthsEndingAt, lineMonthAmount, overrideMap, formatMoney, activeClientsIn, prevMonth } from "../src/lib/costs/model.ts";
import { buildCostReport, costsSection } from "../src/lib/costs/report.ts";
import { computeSavings, SEED_COMPARISON, itemMatches } from "../src/lib/costs/savings.ts";
import { paymentDetailsIn } from "../src/lib/costs/guard.ts";
import { buildPortfolio, renderPortfolioHtml } from "../src/lib/report/portfolio.ts";
import { openCostStore } from "../server/costStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ""} ${a} vs ${b}`);
const L = (o = {}) => ({ id: "a", vendor: "Ahrefs", category: "seo-tools", amount: 120, currency: "USD", recurrence: "monthly", month: "2026-01", endMonth: null, client: null, note: "", invoiceRef: null, invoiceFile: null, evidence: null, createdAt: 1, createdBy: "owner", voidedAt: null, voidReason: null, ...o });
const none = new Map();

// --- months ---
assert.equal(addMonths("2026-01", -1), "2025-12");
assert.equal(addMonths("2026-12", 1), "2027-01");
assert.deepEqual(monthsEndingAt("2026-03", 3), ["2026-01", "2026-02", "2026-03"]);
assert.equal(prevMonth("2026-01"), "2025-12");
ok("month arithmetic");

// --- a line's amount in a month ---
assert.equal(lineMonthAmount(L(), "2025-12", none), null, "before its first month");
assert.equal(lineMonthAmount(L(), "2026-05", none), 120);
assert.equal(lineMonthAmount(L({ recurrence: "yearly", amount: 1200 }), "2026-07", none), 100, "a yearly cost is 1/12 a month");
assert.equal(lineMonthAmount(L({ endMonth: "2026-03" }), "2026-04", none), null, "stopped");
assert.equal(lineMonthAmount(L({ endMonth: "2026-03" }), "2026-03", none), 120, "the last month is charged");
assert.equal(lineMonthAmount(L({ recurrence: "once", month: "2026-02" }), "2026-02", none), 120);
assert.equal(lineMonthAmount(L({ recurrence: "once", month: "2026-02" }), "2026-03", none), null);
const ov = overrideMap([{ lineId: "a", month: "2026-05", amount: 99, note: null, at: 1 }]);
assert.equal(lineMonthAmount(L(), "2026-05", ov), 99, "a corrected month");
assert.equal(lineMonthAmount(L(), "2026-06", ov), 120, "the other months are untouched");
assert.equal(lineMonthAmount(L({ voidedAt: 5, voidReason: "duplicate" }), "2026-05", none), null, "a voided line costs nothing");
ok("a line's amount in a month: once, monthly, yearly as 1/12, stopped, corrected, voided");

// --- formatting keeps fractions of a cent ---
assert.equal(formatMoney({ USD: 0.0072 }), "$0.0072");
assert.equal(formatMoney({ USD: 0.58 }), "$0.58");
assert.equal(formatMoney({ USD: 1234.5, CAD: 10 }), "$1,234.50 + CAD 10");
assert.equal(formatMoney({}), "—");
ok("money is shown per currency, with fractions of a cent where there are only fractions of a cent");

// --- the guard ---
assert.ok(paymentDetailsIn("pay with 4242 4242 4242 4242"));
assert.ok(paymentDetailsIn("DE89 3704 0044 0532 0130 00"));
assert.ok(paymentDetailsIn("routing number 021000021"));
assert.equal(paymentDetailsIn("INV-2026-0042"), null);
assert.equal(paymentDetailsIn("Ahrefs Standard, 2 seats"), null);
// An order number shaped like an IBAN is not one: a Legiit order (2026-10-14 false alarm) goes on record; a real IBAN still never does.
assert.equal(paymentDetailsIn("Legiit order LE1791928667553670"), null);
assert.equal(paymentDetailsIn("LE1791928668553579"), null);
assert.equal(paymentDetailsIn("Order LE4242424242424242"), null, "card-like digits inside an order code are not a card");
assert.ok(paymentDetailsIn("card 4242424242424242 exp 12/30"), "a card number on its own still is");
assert.ok(paymentDetailsIn("GB82 WEST 1234 5698 7654 32"), "a real IBAN with spaces");
assert.ok(paymentDetailsIn("GB82WEST12345698765432"), "a real IBAN without spaces");
assert.equal(paymentDetailsIn("GB82WEST12345698765433"), null, "a wrong checksum is not an IBAN");
ok("a card number, an IBAN or an account number is found; an invoice number is not");

// --- the report ---
const MONTH = "2026-10";
const lines = [
  L({ id: "ahrefs" }),
  L({ id: "host", vendor: "Hostinger", category: "hosting", recurrence: "yearly", amount: 240, month: "2026-03" }),
  L({ id: "mang", vendor: "Mangools", recurrence: "once", amount: 30, month: MONTH, client: "c1" }),
  L({ id: "void", vendor: "Duplicate", amount: 500, voidedAt: 9, voidReason: "entered twice" }),
  L({ id: "cf", vendor: "Cloudflare", category: "hosting", amount: 10, currency: "CAD", month: MONTH }),
];
const m = (month, feature, client, amount, extra = {}) => ({ month, vendor: "DataForSEO", category: "data-apis", feature, client, amount, currency: "USD", how: "counted", ...extra });
const measured = [m(MONTH, "rankings", "c1", 0.5), m(MONTH, "rankings", "c2", 0.25), m(MONTH, "links", "c2", 80, { vendor: "linkvendor.invalid", category: "links" }), m("2026-09", "rankings", "c1", 0.4)];
const daily = [
  { day: "2026-10-03", dataforseoUsd: 2.0, aiUsd: 0.5, ahrefsUnits: 100, semrushUnits: 0 },
  { day: "2026-10-04", dataforseoUsd: 0.7, aiUsd: 0, ahrefsUnits: 50, semrushUnits: 20 },
];
const clients = [
  { id: "c1", name: "One" },
  { id: "c2", name: "Two" },
  { id: "c3", name: "Three", excluded: true },
  { id: "c4", name: "Four", startedMonth: "2026-11" },
];
assert.deepEqual(activeClientsIn(clients, MONTH).map((c) => c.id), ["c1", "c2"], "a sample project and a client not started yet carry no share");
const comparison = SEED_COMPARISON.map((r) => ({ ...r, updatedAt: 1 }));
const rep = buildCostReport({ month: MONTH, generatedOn: "2026-10-09", lines, overrides: [], measured, daily, clients, comparison });
near(rep.totals.USD, 252.7, "total USD");
assert.equal(rep.totals.CAD, 10, "a second currency stays on its own");
near(rep.measured.USD, 82.7);
near(rep.entered.USD, 170);
assert.equal(rep.partial, true, "the month in progress says so");
// DataForSEO: the daily log's total, the features, and what no feature accounts for
near(rep.dataforseo.total, 2.7);
near(rep.dataforseo.itemised, 0.75);
near(rep.dataforseo.notItemised, 1.95);
assert.equal(rep.dataforseo.logDays, 2);
assert.equal(rep.daily.ahrefsUnits, 150);
assert.equal(rep.daily.firstDay, "2026-10-03");
// shared costs are split across the active clients; a client's cost is its own plus its share
const c1 = rep.perClient.find((c) => c.client.id === "c1");
const c2 = rep.perClient.find((c) => c.client.id === "c2");
assert.equal(rep.perClient.length, 2, "an excluded client and one not started, with no costs of their own, are not listed");
near(c1.own.USD, 30.5);
near(c1.share.USD, 70.975);
near(c1.total.USD, 101.475);
near(c2.total.USD, 151.225);
assert.equal(c2.share.CAD, 5);
for (const cur of ["USD", "CAD"]) near(rep.perClient.reduce((n, c) => n + (c.total[cur] ?? 0), 0) + (rep.sharedUnsplit[cur] ?? 0), rep.totals[cur], `the clients add up to the total (${cur})`);
assert.deepEqual(rep.sharedUnsplit, {});
ok("totals, measured against entered, DataForSEO's log against its features, and an even split of the shared costs that adds up");
// against last month, and the trend
near(rep.previous.totals.USD, 140.4);
near(rep.previous.change.USD.amount, 112.3);
assert.equal(rep.previous.change.USD.pct, 79.99);
assert.equal(rep.previous.change.CAD.pct, null);
assert.equal(rep.trend.length, 12);
assert.equal(rep.trend[11].month, MONTH);
assert.equal(rep.trend[0].month, "2025-11");
near(rep.trend[11].total.USD, 252.7);
assert.deepEqual(rep.byCategory.map((c) => c.category), ["seo-tools", "links", "hosting", "data-apis"]);
near(rep.byFeature.find((f) => f.feature === "rankings").total.USD, 0.75);
assert.ok(rep.byFeature.some((f) => f.feature === "other-dataforseo"));
assert.ok(rep.byVendor.some((v) => v.vendor === "Ahrefs"));
assert.ok(!rep.items.some((i) => i.vendor === "Duplicate"), "a voided line is not in the month");
ok("against last month, the 12-month trend, by category / vendor / feature");
// no active client: the shared costs are not split and say so
const empty = buildCostReport({ month: MONTH, generatedOn: "2026-10-09", lines, overrides: [], measured: [], daily: [], clients: [{ id: "x", name: "X", excluded: true }], comparison: [] });
near(empty.sharedUnsplit.USD, 140);
assert.ok(empty.notes.some((n) => /No client is active/.test(n)));
ok("with no active client the shared costs are left unsplit, and the report says so");

// --- the savings: a range, never one figure ---
// read once the month is over: the tools' whole monthly prices
const whole = buildCostReport({ month: MONTH, generatedOn: "2026-11-02", lines, overrides: [], measured, daily, clients, comparison });
near(whole.savings.saved.USD.low, 635.24);
near(whole.savings.saved.USD.high, 760.24);
assert.equal(whole.savings.text, "about $640–$760");
assert.equal(whole.savings.rows.find((r) => r.id === "cmp_agencyanalytics").quantity, 2, "a price per client counts the active clients");
near(whole.savings.spent.USD, 0.75);
// #58: on the 9th the month is running: the other tools are priced for 9 of 31 days, like the spending so far
assert.ok(rep.savings.wouldCost.USD.low < whole.savings.wouldCost.USD.low / 3, "a running month isn't set against a whole month's prices");
assert.match(rep.savings.note, /first 9 of 31 days/);
const spentMore = computeSavings({ month: MONTH, rows: [{ ...comparison[0], id: "p", per: "flat", low: 10, high: 10, matches: ["feature:links"] }], items: rep.items, clientCount: 2 });
assert.match(spentMore.text, /^none: about \$\d+ more than the other tools$/, "spending more than the tools isn't shown as a saving");
const kw = computeSavings({ month: MONTH, rows: [{ ...comparison[0], id: "k", per: "keyword", quantity: null, matches: [] }], items: [], clientCount: 3, keywordCount: null });
assert.equal(kw.rows[0].wouldCost, null);
assert.match(kw.rows[0].left, /keyword count/);
assert.deepEqual(kw.saved, {}, "a row that cannot be counted is left out, not guessed");
const twice = computeSavings({ month: MONTH, rows: [{ ...comparison[0], id: "p", per: "flat", low: 100, high: 100, matches: ["feature:links"] }, { ...comparison[0], id: "q", per: "flat", low: 50, high: 50, matches: ["feature:links", "vendor:linkvendor.invalid"] }], items: rep.items, clientCount: 2 });
near(twice.spent.USD, 80, "a cost standing against two rows is counted once");
assert.equal(twice.saved.USD.low, 70);
assert.ok(itemMatches({ feature: null, vendor: "Ahrefs", category: "seo-tools" }, ["vendor:ahrefs"]));
assert.ok(itemMatches({ feature: null, vendor: "X", category: "publishing" }, ["category:publishing"]));
const off = computeSavings({ month: MONTH, rows: [{ ...comparison[0], active: false }], items: [], clientCount: 2 });
assert.equal(off.text, "nothing to compare yet");
ok("the savings are a range per currency, a row that cannot be counted is left out, and each cost counts once");

// --- the CEO report's section ---
const section = costsSection(rep);
assert.equal(section.perClient.length, 2);
const html = renderPortfolioHtml(buildPortfolio({ generatedOn: "2026-10-09", rows: [], costs: section }));
assert.match(html, /Costs and savings/);
// #58: the section reads a running month (the 9th), so the other tools are priced for 9 of 31 days.
assert.match(html, /about \$180–\$220/);
assert.match(html, /One/);
assert.match(html, /Internal \u00b7 not for clients/);
assert.ok(!/Costs and savings/.test(renderPortfolioHtml(buildPortfolio({ generatedOn: "2026-10-09", rows: [] }))), "no costs store, no section");
ok("the CEO report's Costs and savings section is internal and absent without the store");

// --- the store ---
let t = Date.UTC(2026, 9, 9);
const opened = await openCostStore(":memory:", { now: () => t });
assert.equal(opened.ok, true, opened.reason);
const store = opened.store;
assert.equal(store.comparison().length, 5, "the comparison starts from the five researched prices");
assert.equal(store.seedComparison(), false, "the prices are seeded once, ever");
const bl = store.comparison().find((r) => r.id === "cmp_brightlocal");
assert.match(bl.source, /Review-site pricing/);
assert.equal(bl.checkedOn, "2026-10-09");
t += 1000;
const edit = store.upsertComparison({ id: "cmp_brightlocal", low: 41, high: 49, checkedOn: "2026-10-12", source: "brightlocal.com/pricing" }, { by: "claude" });
assert.equal(edit.created, false);
assert.equal(edit.row.low, 41);
assert.equal(edit.before.low, 39);
assert.equal(store.comparisonEdits("cmp_brightlocal").length, 1, "an edit keeps the row as it was");
assert.equal(store.comparisonEdits("cmp_brightlocal")[0].before.low, 39);
const added = store.upsertComparison({ tool: "CloudPush: Medium", per: "flat", low: 25, matches: ["vendor:CloudPush: Medium"] });
assert.equal(added.created, true);
assert.equal(added.row.high, 25, "one price is a range of one");
assert.equal(added.row.kind, "cloudpush");
assert.throws(() => store.upsertComparison({ tool: "x", low: 5, high: 1 }), /high cannot be below low/);
assert.throws(() => store.upsertComparison({ tool: "y", low: 5, per: "sometimes" }), /per must be/);
const dryCmp = store.upsertComparison({ id: "cmp_otterly", low: 1, high: 1 }, { dryRun: true });
assert.equal(dryCmp.row.low, 1);
assert.equal(store.getComparison("cmp_otterly").low, 189, "a dry run changes nothing");
ok("the comparison: seeded once, every edit kept, a row can be added, a dry run writes nothing");

const a = store.addLine({ vendor: " Ahrefs ", category: "seo-tools", amount: 129, recurrence: "monthly", month: "2026-06", dedupeKey: "ahrefs-plan", note: "Standard" }, { by: "claude" });
assert.equal(a.deduped, false);
assert.match(a.line.id, /^cl_/);
assert.equal(a.line.vendor, "Ahrefs");
assert.equal(a.line.createdBy, "claude");
assert.equal(a.line.currency, "USD");
assert.equal(store.addLine({ vendor: "Ahrefs", category: "seo-tools", amount: 1, dedupeKey: "ahrefs-plan" }).deduped, true);
assert.equal(store.lines().length, 1, "the same dedupeKey adds nothing");
const dry = store.addLine({ vendor: "Semrush", category: "seo-tools", amount: 100 }, { dryRun: true });
assert.match(dry.line.id, /^cl_/);
assert.equal(store.lines().length, 1, "a dry run writes nothing");
assert.throws(() => store.addLine({ vendor: "X", category: "nope", amount: 1 }), /category must be one of/);
assert.throws(() => store.addLine({ vendor: "", category: "other", amount: 1 }), /vendor is required/);
assert.throws(() => store.addLine({ vendor: "X", category: "other", amount: -1 }), /amount must be/);
assert.throws(() => store.addLine({ vendor: "X", category: "other", amount: 1, month: "2026-13" }), /month must be/);
assert.throws(() => store.addLine({ vendor: "X", category: "other", amount: 1, recurrence: "once", endMonth: "2026-12" }), /endMonth is for a recurring/);
for (const bad of [{ invoiceRef: "4242 4242 4242 4242" }, { note: "card 4111111111111111" }, { evidence: "routing number 021000021" }]) {
  assert.throws(() => store.addLine({ vendor: "X", category: "other", amount: 1, ...bad }), (e) => e.code === "payment-details", JSON.stringify(bad));
}
assert.equal(store.lines().length, 1);
ok("a line is added once per dedupeKey; a dry run, bad input and a card or bank number write nothing");

t += 1000;
const fix = store.updateLine(a.line.id, { correctMonth: { month: "2026-08", amount: 99, note: "discount" } }, { by: "owner" });
assert.equal(fix.override.amount, 99);
assert.deepEqual(store.overrides().map((o) => [o.month, o.amount]), [["2026-08", 99]]);
assert.equal(store.getLine(a.line.id).amount, 129, "the line's own amount is untouched");
assert.throws(() => store.updateLine(a.line.id, { correctMonth: { month: "2026-02", amount: 1 } }), (e) => e.code === "not-in-month");
store.updateLine(a.line.id, { correctMonth: { month: "2026-08", amount: 95 } });
assert.equal(store.overrides()[0].amount, 95);
assert.equal(store.events(a.line.id).filter((e) => e.kind === "corrected").length, 2, "both corrections are on record");
assert.equal(store.events(a.line.id).filter((e) => e.kind === "corrected")[1].before.amount, 99, "and the second says what it replaced");
const stop = store.updateLine(a.line.id, { stopAfter: "2026-09" });
assert.equal(stop.line.endMonth, "2026-09");
assert.throws(() => store.updateLine(a.line.id, { stopAfter: "2026-01" }), /stopAfter must be/);
assert.equal(store.updateLine(a.line.id, { stopAfter: null }).line.endMonth, null, "a line can be set to run on again");
const once = store.addLine({ vendor: "Setup fee", category: "other", amount: 50, month: "2026-10" }).line;
assert.throws(() => store.updateLine(once.id, { stopAfter: "2026-10" }), /Only a recurring line/);
assert.throws(() => store.updateLine(a.line.id, { correctMonth: { month: "2026-08", amount: 1 }, stopAfter: "2026-09" }), /exactly one/);
const edited = store.updateLine(a.line.id, { edit: { note: "Standard, 2 seats", client: "c1", invoiceRef: "INV-77" } });
assert.equal(edited.line.note, "Standard, 2 seats");
assert.equal(edited.before.note, "Standard");
assert.equal(edited.line.amount, 129, "edit never changes an amount");
assert.throws(() => store.updateLine(a.line.id, { edit: { invoiceRef: "4242424242424242" } }), (e) => e.code === "payment-details");
assert.throws(() => store.updateLine(a.line.id, { void: { reason: "x" } }), /reason is required/);
store.updateLine(a.line.id, { void: { reason: "entered twice" } });
assert.equal(store.getLine(a.line.id).voidReason, "entered twice");
assert.equal(store.lines().length, 2, "a voided line is kept");
assert.equal(store.lines({ includeVoided: false }).length, 1);
assert.throws(() => store.updateLine(a.line.id, { edit: { note: "again" } }), (e) => e.code === "voided" && e.status === 409);
assert.deepEqual(store.events(a.line.id).map((e) => e.kind), ["created", "corrected", "corrected", "stopped", "stopped", "edited", "voided"]);
const rolled = store.updateLine(once.id, { void: { reason: "just a test" } }, { dryRun: true });
assert.equal(rolled.line.voidedAt != null, true);
assert.equal(store.getLine(once.id).voidedAt, null, "a dry run changes nothing");
ok("corrections, stop, edit and void keep everything: the line, its history, and what each change replaced");

store.recordDay("2026-10-03", { dataforseoUsd: 2, aiUsd: 0.5, ahrefsUnits: 100, semrushUnits: 0 });
store.recordDay("2026-10-03", { dataforseoUsd: 1, aiUsd: 0.1, ahrefsUnits: 40, semrushUnits: 5, mangoolsRows: 1500 });
store.recordDay("2026-10-03", { dataforseoUsd: 1, aiUsd: 0.1, ahrefsUnits: 40, semrushUnits: 5, mangoolsRows: 500 });
assert.deepEqual(store.daily("2026-10-01", "2026-10-31"), [{ day: "2026-10-03", dataforseoUsd: 2, aiUsd: 0.5, ahrefsUnits: 100, semrushUnits: 5, mangoolsRows: 1500 }], "a day's totals only grow (Mangools backlink rows included)");
store.recordDay("2026-10-03", { dataforseoUsd: 3 });
store.recordDay("not-a-day", { dataforseoUsd: 9 });
assert.equal(store.daily()[0].dataforseoUsd, 3);
assert.equal(store.daily().length, 1);
ok("the daily spend log keeps each day, and a lower number never replaces a higher one");

store.setSetting("excludedClients", ["c9"]);
assert.deepEqual(store.setting("excludedClients", []), ["c9"]);
assert.deepEqual(store.setting("nothing", []), []);

const dest = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "costs-backup-")), "costs-copy.sqlite");
store.backupTo(dest);
const { DatabaseSync } = await import("node:sqlite");
const copy = new DatabaseSync(dest, { readOnly: true });
assert.equal(copy.prepare("SELECT count(*) AS n FROM cost_line").get().n, 2);
assert.equal(copy.prepare("SELECT count(*) AS n FROM daily_spend").get().n, 1);
copy.close();
fs.rmSync(path.dirname(dest), { recursive: true, force: true });
ok("a verified copy of the whole store can be made while it is live");

console.log("costs_check: all passed");
