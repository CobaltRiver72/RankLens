// Plan a link from a Link Marketplace vendor: the pure rules (src/lib/linkplan/fromVendor.ts). Which price a vendor offers and its currency,
// the form's prefill, where a filled-in price came from, whether one more link goes over the month's budget, and the "Planned for" line.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/plan_from_vendor_check.ts
import assert from "node:assert/strict";
import { budgetCheck, defaultPriceOption, plannedForLine, planItemsByVendor, vendorCurrency, vendorPriceFill, vendorPriceOptions, vendorPrefill } from "../src/lib/linkplan/fromVendor";
import type { LinkPlanItem } from "../src/lib/linkplan/model";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const V = { id: "v1", domain: "Priced-Blog.example", minPrice: 120, avgPrice: 150, medianPrice: 140 };

// --- price options and the default ---------------------------------------------------------------------------------------------------
assert.deepEqual(vendorPriceOptions(V).map((o) => [o.key, o.amount, o.currency]), [["min", 120, "USD"], ["avg", 150, "USD"], ["median", 140, "USD"]]);
assert.deepEqual(vendorPriceOptions({ avgPrice: 90 }).map((o) => o.key), ["avg"]);
assert.deepEqual(vendorPriceOptions({ minPrice: 0, avgPrice: undefined }), [], "no price, or 0, is not an option");
assert.equal(defaultPriceOption(V)?.key, "min", "the lowest price is the default");
assert.equal(defaultPriceOption({ avgPrice: 90, medianPrice: 80 })?.key, "avg", "no lowest: the average, never the median (the rule that was always used)");
assert.equal(defaultPriceOption({ medianPrice: 80 }), undefined);
ok("a vendor's price options, and the default (lowest, else average)");

// --- currency -------------------------------------------------------------------------------------------------------------------------
assert.equal(vendorCurrency({}), "USD", "no currency on the vendor: dollars");
assert.equal(vendorCurrency({ priceCurrency: "eur" }), "EUR");
assert.equal(vendorCurrency({ priceCurrency: "euros" }), "USD", "not a 3-letter code: dollars");
assert.equal(vendorPriceOptions({ minPrice: 80, priceCurrency: "GBP" })[0].currency, "GBP");
ok("the vendor's currency, kept on every option");

// --- prefill ---------------------------------------------------------------------------------------------------------------------------
const p = vendorPrefill(V);
assert.equal(p.vendorDomain, "priced-blog.example", "the domain is lower-case");
assert.equal(p.price, 120);
assert.equal(p.currency, "USD");
assert.equal(p.priceKey, "min");
assert.match(p.priceSource ?? "", /lowest price in the Link Marketplace \(USD 120\)/);
assert.equal(p.options.length, 3);
const avg = vendorPrefill(V, "avg");
assert.deepEqual([avg.price, avg.priceKey], [150, "avg"], "a chosen price option wins");
assert.deepEqual([vendorPrefill({ domain: "x.example", minPrice: 80, priceCurrency: "EUR" }).price, vendorPrefill({ domain: "x.example", minPrice: 80, priceCurrency: "EUR" }).currency], [80, "EUR"], "a priced-in-euros vendor starts the form in EUR");
const none = vendorPrefill({ domain: "bare.example" });
assert.equal(none.price, undefined);
assert.equal(none.currency, undefined, "no price: no currency, so the form keeps the budget's");
assert.equal(none.priceSource, null);
assert.deepEqual(none.options, []);
assert.equal(vendorPrefill({ domain: "x.example", avgPrice: 60 }, "min").priceKey, "avg", "a choice the vendor doesn't have falls back to the default");
ok("the form's prefill: domain, chosen price, currency, where it came from");

// --- the price fill (the MCP and the app) ---------------------------------------------------------------------------------------------
const given = vendorPriceFill(V, { price: 75, currency: "eur" });
assert.deepEqual([given.price, given.currency, given.from, given.note], [75, "EUR", "given", null], "a price that was given is kept, in the currency given with it");
assert.equal(vendorPriceFill(V, { price: 0 }).price, 0, "0 is a price that was given");
assert.equal(vendorPriceFill(V, { price: 75 }).currency, "USD", "given price, no currency: dollars");
const filled = vendorPriceFill({ ...V, priceCurrency: "EUR" }, {});
assert.deepEqual([filled.price, filled.currency, filled.from], [120, "EUR", "marketplace"], "no price given: the vendor's lowest, in the vendor's currency");
assert.match(filled.note ?? "", /filled in from the Link Marketplace, Priced-Blog\.example's lowest price in the Link Marketplace \(EUR 120\)/);
assert.equal(vendorPriceFill({ domain: "a.example", avgPrice: 90 }, { currency: "GBP" }).price, 90, "average when there is no lowest");
assert.equal(vendorPriceFill({ domain: "a.example", avgPrice: 90 }, { currency: "GBP" }).currency, "USD", "the vendor's price is not relabelled with the currency typed beside no price");
const bare = vendorPriceFill({ domain: "bare.example" }, { currency: "EUR" });
assert.deepEqual([bare.price, bare.currency, bare.from], [undefined, "EUR", "none"]);
assert.match(bare.note ?? "", /no price in the Link Marketplace/);
const off = vendorPriceFill(null, {});
assert.deepEqual([off.price, off.currency, off.from, off.note], [undefined, "USD", "none", null], "not a Marketplace vendor: nothing to fill, nothing to say");
ok("the price fill: given, from the Marketplace in its currency, or none, with a sentence saying which");

// --- the month's budget with one more link ---------------------------------------------------------------------------------------------
const item = (over: Partial<LinkPlanItem>): LinkPlanItem => ({ id: Math.random().toString(36), projectId: "p1", month: "2026-10", targetPage: "https://c.example/", anchorType: "partial", status: "planned", createdBy: "operator", updatedBy: "operator", createdAt: 1, updatedAt: 1, ...over }) as LinkPlanItem;
const month = [item({ price: 300 }), item({ price: 100, fees: 20, status: "ordered" }), item({ price: 999, status: "cancelled" }), item({ price: 50, currency: "EUR" })];
const budget = { amount: 600, currency: "USD" };
const fits = budgetCheck(month, budget, 100, "USD");
assert.deepEqual([fits.state, fits.planned, fits.left, fits.leftAfter, fits.over], ["ok", 420, 180, 80, 0], "planned counts price plus fees, not cancelled, not another currency");
const exact = budgetCheck(month, budget, 180, "USD");
assert.deepEqual([exact.state, exact.leftAfter], ["ok", 0], "using the budget exactly is not over");
const over = budgetCheck(month, budget, 200, "USD");
assert.deepEqual([over.state, over.leftAfter, over.over], ["over", -20, 20], "over by how much it goes over");
const already = budgetCheck(month, { amount: 400, currency: "USD" }, 10, "USD");
assert.deepEqual([already.state, already.over], ["over", 30], "a month already over stays over by the new total");
assert.equal(budgetCheck(month, null, 100, "USD").state, "no-budget");
assert.equal(budgetCheck(month, null, 100, "USD").left, null);
const eur = budgetCheck(month, budget, 100, "EUR");
assert.deepEqual([eur.state, eur.leftAfter, eur.left], ["other-currency", null, 180], "a price in another currency is not added to the budget's");
assert.equal(budgetCheck(month, budget, undefined, "USD").state, "ok", "no price yet: nothing to add");
assert.equal(budgetCheck(month, { amount: 600 }, 100, "usd").state, "ok", "a budget with no currency is dollars; currency case is ignored");
ok("budget: left before and after, exactly on the budget is fine, over says by how much, no budget and other currencies are said, not guessed");

// --- "Planned for" on a vendor's row ---------------------------------------------------------------------------------------------------
const planned = [
  item({ projectId: "p1", month: "2026-10", vendorId: "v1", createdAt: 5 }),
  item({ projectId: "p2", month: "2026-11", vendorDomain: "PRICED-blog.example", createdAt: 9 }),
  item({ projectId: "p1", month: "2026-09", vendorId: "v1", status: "cancelled", createdAt: 11 }),
  item({ projectId: "p1", month: "2026-10", vendorId: "other", createdAt: 12 }),
];
const find = planItemsByVendor(planned);
const mine = find({ id: "v1", domain: "priced-blog.example" });
assert.equal(mine.length, 2, "by id, and by domain for a link planned before the vendor was added; never the cancelled one");
assert.deepEqual(mine.map((i) => i.createdAt), [9, 5], "newest first");
assert.deepEqual(find({ id: "zzz", domain: "nothing.example" }), []);
const name = (id: string) => (id === "p1" ? "SoFlo Suds" : "808 Shine");
const month3 = (m: string) => `M${m}`;
assert.equal(plannedForLine(mine, name, month3), "Planned for 808 Shine · M2026-11 + 1 more");
assert.equal(plannedForLine([mine[1]], name, month3), "Planned for SoFlo Suds · M2026-10");
assert.equal(plannedForLine([item({ status: "ordered" })], name, month3), "Ordered for SoFlo Suds · M2026-10");
assert.equal(plannedForLine([], name, month3), null);
ok("the Planned for line: newest link, + N more, status in the verb, nothing when nothing is planned");

console.log("\nPlan a link from a vendor checks passed.");
