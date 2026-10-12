// Round 7 Session E, pure parts: costs (src/lib/placement/costs.ts) and
// results (src/lib/placement/results.ts).
// Run: node test/placement_results_check.mjs
import assert from "node:assert/strict";
import { budgetByMonth, formatMoney, itemCost, looksLikePaymentDetails, prSpend, spendBy, spendSummary } from "../src/lib/placement/costs.ts";
import { addDays, liveAtPatch, linkAnnotationId, linkLiveAnnotation, overlapsFor, resultLabel, totalsOf, windowResult } from "../src/lib/placement/results.ts";
import { allGoogleUpdates } from "../src/lib/placement/googleUpdates.ts";
import { pageKey } from "../src/lib/rank/trackedPositions.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const item = (over) => ({ id: "i", projectId: "p1", month: "2026-10", targetPage: "https://acme.example/ceramic/", anchorType: "partial", status: "planned", createdAt: 1, updatedAt: 1, ...over });

// 1. Costs.
{
  const items = [
    item({ id: "a", status: "verified", price: 200, fees: 20, paidAt: "2026-10-03", vendorDomain: "blog-a.example", lastCheck: { checkedAt: 1, statusCode: 200, found: true, outcome: "verified" } }),
    item({ id: "b", status: "lost", price: 150, vendorDomain: "blog-b.example" }),
    item({ id: "c", status: "ordered", price: 100, vendorDomain: "blog-a.example" }),
    item({ id: "d", status: "planned", price: 999 }), // not committed
    item({ id: "e", status: "cancelled", price: 500 }), // not committed
    item({ id: "f", status: "verified", price: 80, currency: "EUR", paidAt: "2026-10-05", vendorDomain: "euro.example" }),
  ];
  assert.equal(itemCost(items[0]), 220);
  const s = spendSummary(items);
  assert.deepEqual(s.committed, { USD: 470, EUR: 80 }, "planned and cancelled don't count; currencies never summed together");
  assert.deepEqual(s.paid, { USD: 220, EUR: 80 });
  assert.deepEqual(s.unpaid, { USD: 250 });
  assert.equal(s.verifiedLinks, 2);
  assert.equal(s.lostOrWrong, 1);
  assert.deepEqual(s.costPerVerifiedAllIn, { USD: 235, EUR: 40 }, "every committed dollar ÷ verified links");
  assert.deepEqual(s.costPerVerifiedOnly, { USD: 110, EUR: 40 }, "what the verified links cost ÷ their number");
  assert.equal(spendSummary([item({ status: "lost", price: 100 })]).costPerVerifiedAllIn, null, "no verified link: no cost per verified link");
  // A verified status whose last check says otherwise is not verified.
  assert.equal(spendSummary([item({ status: "verified", price: 1, lastCheck: { checkedAt: 1, statusCode: 200, found: false, outcome: "lost" } })]).verifiedLinks, 0);

  const byVendor = spendBy(items, "vendor");
  assert.equal(byVendor[0].key, "blog-a.example");
  assert.deepEqual(byVendor[0].committed, { USD: 320 });
  const months = budgetByMonth([...items, item({ id: "g", month: "2026-11", status: "ordered", price: 300 })], [{ id: "b1", projectId: "p1", month: "2026-10", amount: 400, currency: "USD", createdAt: 1, updatedAt: 1 }, { id: "b2", projectId: "p1", month: "2026-11", amount: 250, currency: "USD", createdAt: 1, updatedAt: 1 }]);
  assert.deepEqual(months.map((m) => [m.month, m.remaining, m.overBudget]), [["2026-10", -70, true], ["2026-11", -50, true]]);
  assert.deepEqual(prSpend([{ status: "sent", distribution: { service: "EIN", cost: 399, currency: "USD" } }, { status: "draft", distribution: { service: "EIN", cost: 399 } }]), { USD: 399 });
  // #59: two sent versions of one month's release are one distribution
  const v = (version, status) => ({ id: `r${version}`, projectId: "p1", month: "2026-10", version, status, distribution: { service: "EIN", cost: 300, currency: "USD" } });
  assert.deepEqual(prSpend([v(1, "sent"), v(2, "published")]), { USD: 300 }, "$300, not $600");
  assert.deepEqual(prSpend([v(1, "sent"), { ...v(1, "sent"), id: "x", projectId: "p2" }]), { USD: 600 }, "two clients' releases are two");
  assert.equal(formatMoney({ USD: 1234.5, EUR: 80 }), "$1,234.5 + EUR 80");
  // Never card or bank details.
  assert.equal(looksLikePaymentDetails("4111 1111 1111 1111"), true, "Luhn-valid card");
  assert.equal(looksLikePaymentDetails("GB82 WEST 1234 5698 7654 32"), true, "IBAN");
  assert.equal(looksLikePaymentDetails("INV-2026-0042"), false);
  assert.equal(looksLikePaymentDetails("1234567890123"), false, "13 digits failing Luhn is just a number");
  ok("costs: committed/paid/unpaid per currency, cost per verified link both ways, by vendor, budget vs committed, PR spend, no card or IBAN");
}

// 2. The live date and its annotation.
{
  assert.deepEqual(liveAtPatch({ status: "ordered" }, { status: "live" }, "2026-10-10"), { liveAt: "2026-10-10" });
  assert.deepEqual(liveAtPatch({ status: "live", liveAt: "2026-10-10" }, { status: "verified" }, "2026-10-17"), {}, "never moved");
  assert.deepEqual(liveAtPatch({ status: "planned" }, { status: "ordered" }, "2026-10-10"), {});
  const a = linkLiveAnnotation(item({ id: "x1", liveAt: "2026-10-10", liveUrl: "https://www.blog-a.example/post", anchorText: "ceramic coating" }), "claude", 5);
  assert.equal(a.id, linkAnnotationId("x1"));
  assert.equal(a.kind, "links");
  assert.equal(a.date, "2026-10-10");
  assert.match(a.label, /Link live: blog-a\.example → \/ceramic\/ \("ceramic coating"\)/);
  assert.equal(linkLiveAnnotation(item({ id: "x2" }), "claude", 5), null, "no live date, no annotation");
  ok("live date set once and never moved; annotation of kind links on it, with a fixed id");
}

// 3. Before/after, overlaps, label.
{
  const series = [];
  for (let d = 0; d < 200; d++) {
    const date = addDays("2026-03-01", d);
    const after = date > "2026-05-19";
    series.push({ date, clicks: after ? 30 : 10, impressions: after ? 300 : 200, position: after ? 6 : 12 });
  }
  const t = totalsOf(series, "2026-04-21", "2026-05-18");
  assert.equal(t.days, 28);
  assert.equal(t.clicks, 280);
  const w = windowResult(series, "2026-05-19", 28, "2026-09-30");
  assert.equal(w.ready, true);
  assert.deepEqual(w.change, { clicks: 200, impressions: 50, position: -6 }, "clicks +200%, impressions +50%, 6 places up");
  assert.equal(windowResult(series, "2026-09-10", 28, "2026-09-30").ready, false, "after side not settled: no result");

  const updates = allGoogleUpdates([]);
  const li = item({ id: "L", liveAt: "2026-05-19" });
  const ov = overlapsFor({
    item: li,
    start: addDays("2026-05-19", -90),
    end: addDays("2026-05-19", 90),
    googleUpdates: updates,
    annotations: [
      { id: linkAnnotationId("L"), projectId: "p1", date: "2026-05-19", kind: "links", label: "own" },
      { id: "n1", projectId: "p1", date: "2026-06-01", kind: "title", label: "Title rewrite" },
      { id: "n2", projectId: "p2", date: "2026-06-01", kind: "title", label: "another client's" },
    ],
    workItems: [
      { projectId: "p1", status: "done", doneOn: "2026-05-25", title: "Internal links to /ceramic/", kind: "internal-links", subjectKind: "page", subjectValue: "https://acme.example/ceramic" },
      { projectId: "p1", status: "done", doneOn: "2026-05-25", title: "Other page", kind: "content", subjectKind: "page", subjectValue: "https://acme.example/tint/" },
      { projectId: "p1", status: "planned", title: "Not done", kind: "content" },
    ],
    pageKey,
    today: "2026-09-30",
  });
  // Window 2026-02-18 … 2026-08-17: the August spam update starts on the 18th, so it is out.
  assert.deepEqual(ov.googleUpdates.map((u) => u.name), ["June 2026 spam update", "May 2026 core update", "March 2026 core update", "March 2026 spam update", "February 2026 Discover update"]);
  assert.ok(ov.googleUpdates.some((u) => u.name === "May 2026 core update"), "the core update rolling out right after going live");
  assert.deepEqual(ov.annotations.map((a) => a.label), ["Title rewrite"], "not its own annotation, not another client's");
  assert.deepEqual(ov.workDone.map((w) => w.title), ["Internal links to /ceramic/"], "work on the same page only");
  assert.equal(resultLabel([w], ov), "indicative-not-proof");
  assert.equal(resultLabel([w], { googleUpdates: [], annotations: [], workDone: [] }), "no-overlap-found");
  assert.equal(resultLabel([windowResult(series, "2026-09-20", 28, "2026-09-30")], ov), "not-ready");
  assert.equal(resultLabel(null, null), "not-live");
  ok("before/after at 28 days (ready only when settled), overlaps: Google updates, other annotations, same-page work; labelled indicative, not proof");
}

// #58: a link paid for and then cancelled stays spent; the Link Plan's totals are price + fees, one currency at a time.
{
  const { linkPlanTotals } = await import("../src/lib/linkplan/model.ts");
  const paidThenCancelled = item({ status: "cancelled", price: 300, paidAt: "2026-10-02" });
  assert.deepEqual(spendSummary([paidThenCancelled]).committed, { USD: 300 }, "cancelled after paying: still spent");
  assert.deepEqual(spendSummary([item({ status: "cancelled", price: 300 })]).committed, {}, "cancelled before paying: nothing spent");
  const t = linkPlanTotals([item({ status: "ordered", price: 100, fees: 10 }), item({ status: "ordered", price: 80, currency: "EUR" }), paidThenCancelled, item({ status: "planned", price: 50 })], "USD");
  assert.deepEqual([t.committed, t.planned, t.otherCurrencies], [410, 460, ["EUR"]], "USD only, fees in, the EUR link named and not added");
  ok("#58: paid-then-cancelled stays spent; Link Plan totals are price + fees in one currency");
}

console.log("placement_results_check: passed");
