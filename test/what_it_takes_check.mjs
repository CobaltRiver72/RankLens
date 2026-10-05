// "What it takes" for one keyword (src/lib/market/whatItTakes.ts): the client's target page against the competitors
// that rank above it, the links that would close the gap, anchors within the Link Plan's exact-match rule, sites first.
// Run: node test/what_it_takes_check.mjs
import assert from "node:assert/strict";
import { measureSite, whatItTakes } from "../src/lib/market/whatItTakes.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const TODAY = "2026-10-06";
// a tiny classifier: the site's own name is branded, a URL naked, keyword phrases exact/partial
const cls = (brand) => (a) => {
  const t = (a ?? "").toLowerCase();
  if (!t) return "empty";
  if (/^https?:|\.com/.test(t)) return "naked";
  if (t.includes(brand)) return "branded";
  if (t === "ceramic coating naples") return "exact";
  if (t.includes("ceramic coating")) return "partial";
  if (t === "click here") return "generic";
  return "other";
};
const links = (site, page, n, o = {}) =>
  Array.from({ length: n }, (_, i) => ({
    sourceDomain: `${o.prefix ?? site}-src${i}.example`,
    targetUrl: page,
    anchor: o.anchors ? o.anchors[i % o.anchors.length] : site,
    nofollow: o.nofollowEvery ? i % o.nofollowEvery === 0 : false,
    firstSeen: i < (o.recent ?? 0) ? "2026-09-01" : "2025-01-01",
    dr: o.dr ?? 30,
  }));
const A = "https://a.example/ceramic/";
const B = "https://www.b.example/ceramic-coating";
const C = "https://c.example/";
const shared = [{ sourceDomain: "naplesnews.example", targetUrl: A, anchor: "ceramic coating in naples", dr: 70, firstSeen: "2026-09-10" }, { sourceDomain: "naplesnews.example", targetUrl: B, anchor: "b", dr: 70 }];
const input = {
  keyword: "ceramic coating naples",
  today: TODAY,
  client: { domain: "client.example", position: 9, page: "https://client.example/ceramic-coating/", hasLinkData: true, classify: cls("client"), links: [...links("client", "https://client.example/ceramic-coating/", 6), ...links("client", "https://client.example/", 30, { prefix: "home" })] },
  competitors: [
    { domain: "a.example", position: 1, page: A, hasLinkData: true, classify: cls("a.example"), links: [...links("a", A, 30, { anchors: ["a.example", "ceramic coating naples", "best ceramic coating", "https://a.example"], recent: 12, nofollowEvery: 5 }), shared[0]] },
    { domain: "b.example", position: 2, page: B, hasLinkData: true, classify: cls("b.example"), links: [...links("b", "https://b.example/ceramic-coating/", 20, { anchors: ["b.example", "ceramic coating service"], recent: 6 }), shared[1]] },
    { domain: "c.example", position: 4, page: C, hasLinkData: false, classify: cls("c"), links: [] },
    { domain: "d.example", position: 12, page: "https://d.example/", hasLinkData: true, classify: cls("d"), links: links("d", "https://d.example/", 99) },
  ],
};
const w = whatItTakes(input);
assert.deepEqual(w.basis, ["a.example", "b.example"], "chosen competitors ABOVE the client, with link data");
assert.ok(w.notes.some((n) => /c\.example \(#4\) ranks above you but has no link data/.test(n)), "says which competitor above has no data");
const a = w.competitors.find((c) => c.domain === "a.example");
assert.equal(a.pageDomains, 31, "links to the ranking page, by referring domain");
const b = w.competitors.find((c) => c.domain === "b.example");
assert.equal(b.pageDomains, 21, "the same page spelled with www. and a trailing slash still counts");
assert.equal(w.client.pageDomains, 6, "the client's target page only, not its home page");
assert.equal(w.client.siteDomains, 36);
assert.equal(w.target.pageDomains, 26, "median of 31 and 21");
assert.equal(w.need.pageDomains, 20);
assert.equal(w.need.perMonth, 3, "their median pace (4 and 2 a month → 3), between 2 and 8");
assert.equal(w.need.months, 7);
const planned = Object.values(w.anchorPlan).reduce((x, y) => x + y, 0);
assert.equal(planned, 20, "the anchor plan covers every needed link");
assert.ok((w.anchorPlan.exact ?? 0) <= Math.floor(0.2 * 26), "exact-match stays within 20% of the page's referring domains");
assert.equal(w.plan.length, 20);
assert.deepEqual([...new Set(w.plan.map((p) => p.month))], ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"], "3 a month");
assert.ok(!w.plan.some((p, i) => p.anchorType === "exact" && w.plan[i + 1]?.anchorType === "exact"), "exact-match never two in a row");
assert.equal(w.sitesFirst[0].domain, "naplesnews.example", "a site linking to both competitors' ranking pages comes first");
assert.deepEqual(w.sitesFirst[0].linksTo, ["a.example", "b.example"]);
assert.equal(w.plan[0].vendorDomain, "naplesnews.example");
assert.ok(w.anchorIdeas.some((i) => i.anchor === "ceramic coating naples" && i.type === "exact"));
ok("basis = competitors above with data; page vs site domains; need, pace, months; anchors within the rule; sites first; plan");

const ahead = whatItTakes({ ...input, client: { ...input.client, links: links("client", "https://client.example/ceramic-coating/", 40) } });
assert.equal(ahead.need.pageDomains, 0);
assert.equal(ahead.plan.length, 0);
assert.ok(ahead.notes.some((n) => /links are not the gap/.test(n)), "says so when links aren't the gap");
const top = whatItTakes({ ...input, client: { ...input.client, position: 1 } });
assert.equal(top.target, null);
assert.ok(top.notes.some((n) => /no chosen competitor ranks above you/.test(n)));
const small = whatItTakes({ ...input, client: { ...input.client, links: [] }, competitors: [{ ...input.competitors[0], links: links("a", A, 4, { anchors: ["ceramic coating naples"] }) }] });
assert.ok((small.anchorPlan.exact ?? 0) <= small.need.months, "below 5 referring domains: at most one exact-match a month");
ok("already ahead, already #1, and the per-month exact-match rule for a page with few links");

const m = measureSite({ domain: "x.example", position: 1, page: null, hasLinkData: true, classify: cls("x"), links: links("x", "https://x.example/", 3) }, TODAY);
assert.equal(m.pageDomains, 0);
assert.equal(m.siteDomains, 3);
console.log("what it takes checks passed");
