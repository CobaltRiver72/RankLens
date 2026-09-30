// Round 7 Session B: the pre-order checks and the kit builders (pure).
// Run: node test/placement_checks_check.mjs
import assert from "node:assert/strict";
import { SIMILAR_AT, htmlToText, jaccard, networkOf, normStreet, runPlacementChecks, shingles, similarity, storageBlocks } from "../src/lib/placement/checks.ts";
import { bylineMatches } from "../src/lib/placement/guards.ts";
import { authorBlock, authorProfileId, buildAuthorProfile, buildKit, checkKit, copyFields, kitId, locateLink, patchKit, planPressure, readiness, sentVersionFor } from "../src/lib/placement/kit.ts";

const T = 1_700_000_000_000;
const PROJECT = "p1";
const profile = { id: authorProfileId(PROJECT, "Jane Doe"), projectId: PROJECT, name: "Jane Doe", bio: "Jane owns Acme Tint in Naples.", socials: [], createdAt: T, updatedAt: T };
const other = { ...profile, id: "ap|p2|jane", projectId: "p2" };

const client = {
  domain: "acmetint.com",
  name: "Acme Tint",
  brandTerms: ["acme tint"],
  serviceTerms: ["window tint"],
  cities: ["Naples"],
  business: { legalName: "Acme Tint LLC", telephone: "+12395551234", streetAddress: "12 Main Street", addressLocality: "Naples", postalCode: "34102", foundingDate: "2010-04-01" },
};

const html = `<p>Acme Tint is a window tint shop in Naples.</p><p>For a quote on <a href="https://acmetint.com/window-tint/">window tint</a>, call (239) 555-1234.</p>`;
const plan = { id: "lp1", month: "2026-10", targetPage: "https://acmetint.com/window-tint/", anchorType: "partial", anchorText: "window tint", vendorId: "v1", vendorDomain: "blog.example" };
const mk = (over = {}) => ({
  ...buildKit({ projectId: PROJECT, linkPlanItemId: "lp1", title: "Tint guide", copyHtml: html, anchorText: "window tint", anchorType: "partial", targetUrl: "https://acmetint.com/window-tint/", authorProfileId: profile.id, ...over }, T, "claude"),
});
const run = (kit, extra = {}) => runPlacementChecks({ kit, profiles: [profile], planItem: plan, client, now: Date.UTC(2026, 9, 1), ...extra });
const names = (fs) => fs.map((f) => f.check);

// ---- text helpers ----
assert.equal(htmlToText("<p>A &amp; B</p><p>C<br>D</p>"), "A & B\n\nC\nD");
assert.equal(shingles("one two three four").size, 0);
assert.equal(shingles("one two three four five six").size, 2);
assert.equal(similarity("the quick brown fox jumps over the lazy dog today", "the quick brown fox jumps over the lazy dog today"), 1);
assert.equal(jaccard(new Set(["a"]), new Set()), 0);
assert.ok(bylineMatches("By Jane Doe", "Jane Doe") && bylineMatches("Jane Doe, Owner", "Jane Doe") && !bylineMatches("Jane Smith", "Jane Doe"));

// ---- a clean kit ----
{
  const k = mk();
  assert.equal(k.id, kitId("lp1"));
  assert.equal(k.link.paragraph, 2);
  assert.match(k.link.sentence, /For a quote on window tint/);
  assert.equal(k.status, "draft");
  const unrelated = { id: "kit|other", kind: "kit", projectId: "p2", text: "Something else entirely about paint protection film pricing, scheduling and aftercare for new owners in the area." };
  const r = run(k, { anchors: { referringDomains: 40, exactDomains: 2, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 0 }, others: [unrelated], knownPages: ["/window-tint/"] });
  assert.deepEqual(r.blocks, []);
  assert.deepEqual(r.warnings, [], JSON.stringify(r.warnings));
  assert.equal(r.canOrder, true);
  assert.ok(r.passed.includes("anchor-mix") && r.passed.includes("footprint") && r.passed.includes("target-page"));
  assert.deepEqual(r.notChecked, []);
  // Nothing to compare with is "not checked", never "passed".
  const alone = run(k, { others: [{ ...unrelated, id: k.id }] });
  assert.ok(!alone.passed.includes("footprint") && alone.notChecked.some((n) => n.check === "footprint"));
  assert.ok(run(k, { others: [] }).notChecked.some((n) => n.check === "footprint"));
}

// ---- acceptance 1: the agency name is a hard block anywhere ----
for (const [where, patch] of [
  ["byline", { byline: "Jane Doe, Shop Positioner" }],
  ["copy", { copyHtml: html + "<p>Built by shoppositioner.</p>" }],
  ["alt text", { images: [{ file: { key: "k", sha256: "a".repeat(64), contentType: "image/png", size: 1, createdAt: T }, alt: "Logo of SHOP.POSITIONER" }] }],
  ["caption", { images: [{ file: { key: "k", sha256: "a".repeat(64), contentType: "image/png", size: 1, createdAt: T }, alt: "ok", caption: "Shop Positioner crew" }] }],
  ["link url", { extraLinks: [{ url: "https://shoppositioner.com/", anchor: "us" }] }],
]) {
  const r = run(mk(patch));
  assert.ok(names(r.blocks).includes("agency-name"), `${where} must block`);
  assert.equal(r.canOrder, false, where);
}

// ---- hard blocks: disavow, author ----
assert.ok(names(run(mk({ copyHtml: html + "<p>Then disavow the links.</p>" })).blocks).includes("disavow"));
assert.ok(names(run(mk({ authorProfileId: undefined })).blocks).includes("author"), "no author");
assert.ok(names(run(mk({ authorProfileId: "ap|p1|nobody" })).blocks).includes("author"), "not a saved profile");
assert.ok(names(run(mk({ authorProfileId: other.id }), { profiles: [profile, other] }).blocks).includes("author"), "another client's profile");
assert.ok(names(run(mk({ byline: "Jane Smith" })).blocks).includes("author"), "byline is someone else");
assert.equal(run(mk({ byline: "By Jane Doe" })).canOrder, true);

// ---- acceptance 9: two kits, same client, same saved profile ----
{
  const a = mk();
  const b = buildKit({ projectId: PROJECT, linkPlanItemId: "lp2", title: "Second", copyHtml: "<p>Acme Tint tints windows in Naples, Florida.</p>", anchorText: "Acme Tint", targetUrl: "https://acmetint.com/", authorProfileId: profile.id }, T, "claude");
  const fa = copyFields(a, profile).find((f) => f.key === "authorBio").value;
  const fb = copyFields(b, profile).find((f) => f.key === "authorBio").value;
  assert.equal(fa, fb);
  assert.equal(authorBlock(profile), "Jane Doe\nJane owns Acme Tint in Naples.");
  assert.equal(copyFields(a, profile).find((f) => f.key === "authorName").value, "Jane Doe");
}

// ---- acceptance 2: the anchor rule, as a warning with the numbers ----
{
  const exact = mk({ anchorType: "exact" });
  const planExact = { ...plan, anchorType: "exact" };
  // 5+ referring domains: share rule. 10 domains, 2 exact -> (2+1)/(10+1) = 27% > 20%.
  let r = run(exact, { planItem: planExact, anchors: { referringDomains: 10, exactDomains: 2, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 0 } });
  let w = r.warnings.find((f) => f.check === "anchor-mix");
  assert.ok(w, "over 20% warns");
  assert.equal(w.detail.rule, "share");
  assert.equal(w.detail.exactAfter, 3);
  assert.equal(w.detail.domainsAfter, 11);
  assert.equal(w.detail.exactPctAfter, 27.3);
  assert.match(w.message, /27\.3%/);
  assert.equal(r.canOrder, true, "a warning never blocks");
  // Exactly 20% does not pass it: 19 domains, 3 exact -> 4/20 = 20%.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 19, exactDomains: 3, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 0 } });
  assert.ok(!r.warnings.some((f) => f.check === "anchor-mix"));
  // Planned links count on both sides.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 19, exactDomains: 3, plannedNewDomains: 1, plannedNewExact: 1, exactThisMonth: 0 } });
  assert.ok(r.warnings.some((f) => f.check === "anchor-mix"), "5/21 > 20%");
  // Under 5 referring domains: per month.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 4, exactDomains: 0, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 0 } });
  assert.ok(!r.warnings.some((f) => f.check === "anchor-mix"), "first exact of the month is fine");
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 4, exactDomains: 0, plannedNewDomains: 1, plannedNewExact: 1, exactThisMonth: 1 } });
  w = r.warnings.find((f) => f.check === "anchor-mix");
  assert.ok(w && w.detail.rule === "per-month" && w.detail.exactThisMonth === 2, "a second exact in the month warns");
  // The 5-domain boundary uses the share rule.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 5, exactDomains: 0, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 3 } });
  assert.ok(!r.warnings.some((f) => f.check === "anchor-mix"), "1/6 = 16.7% passes at 5 domains; per-month no longer applies");
  // Not exact: never warns. Missing counts: says so, never "passed".
  assert.ok(!run(mk(), { anchors: { referringDomains: 4, exactDomains: 4, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 9 } }).warnings.some((f) => f.check === "anchor-mix"));
  r = run(exact, { planItem: planExact });
  assert.ok(r.notChecked.some((n) => n.check === "anchor-mix") && !r.passed.includes("anchor-mix"));
  // A kit anchor that drifted from the plan.
  r = run(mk({ anchorText: "tint", copyHtml: html.replace(">window tint<", ">tint<") }), { anchors: { referringDomains: 40, exactDomains: 0, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 0 } });
  assert.ok(r.warnings.some((f) => f.check === "anchor-mix" && /planned anchor/.test(f.message)));
}

// ---- target page ----
{
  const ws = (k, extra) => run(k, extra).warnings.filter((f) => f.check === "target-page").map((f) => f.message);
  assert.ok(ws(mk({ targetUrl: "https://other.com/x/" })).some((m) => /not the client's site/.test(m)));
  assert.ok(ws(mk({ targetUrl: "https://acmetint.com/window-tint/?utm_source=x" })).some((m) => /tracking/.test(m)));
  assert.ok(ws(mk({ targetUrl: "https://acmetint.com/ppf/", copyHtml: html.replace("/window-tint/", "/ppf/") })).some((m) => /plan says/.test(m)));
  assert.ok(ws(mk({ targetUrl: "http://www.acmetint.com/window-tint/" })).some((m) => /not https/.test(m)));
  assert.ok(ws(mk(), { knownPages: ["/ppf/"] }).some((m) => /known pages/.test(m)));
  assert.ok(ws(mk({ copyHtml: "<p>No link here. Acme Tint, window tint, Naples.</p>" })).some((m) => /no link to the target/.test(m)));
  assert.ok(ws(mk({ copyHtml: html.replace(">window tint<", ">click here<") })).some((m) => /reads "click here"/.test(m)));
  assert.equal(ws(mk({ targetUrl: "https://www.acmetint.com/window-tint" })).length, 0, "www, trailing slash and scheme-equal is the same page");
}

// ---- business facts (NAP) ----
{
  const ws = (copy) => run(mk({ copyHtml: copy })).warnings.filter((f) => f.check === "business-facts").map((f) => f.message);
  const link = `<a href="https://acmetint.com/window-tint/">window tint</a>`;
  assert.deepEqual(ws(`<p>Acme Tint is a ${link} shop in Naples. Call 239-555-1234.</p>`), []);
  assert.ok(ws(`<p>Acme Tint ${link} Naples. Call 239-555-9999.</p>`).some((m) => /phone number/.test(m)));
  assert.ok(ws(`<p>Acme Tint ${link} Naples at 99 Oak Avenue.</p>`).some((m) => /address/.test(m)));
  assert.deepEqual(ws(`<p>Acme Tint ${link} Naples at 12 Main Street.</p>`), []);
  assert.ok(ws(`<p>Acme Tint ${link} Naples, FL 33999.</p>`).some((m) => /postcode/.test(m)));
  assert.ok(ws(`<p>ACME TINT ${link} Naples.</p>`).some((m) => /spelled/.test(m)));
  // brandTerms are lower-case keyword matchers, not spellings: they never make a spelling warning.
  assert.deepEqual(runPlacementChecks({ kit: mk({ copyHtml: `<p>Acme Tint is a ${link} shop in Naples.</p>` }), profiles: [profile], client: { ...client, name: undefined, brandTerms: ["acme tint"], business: { ...client.business, legalName: undefined } } }).warnings.filter((f) => f.check === "business-facts"), []);
  // Directions, street types and suites are the same address; a different number or street is not.
  assert.equal(normStreet("12 N. Main St., Suite 4"), normStreet("12 North Main Street"));
  assert.deepEqual(ws(`<p>Acme Tint ${link} Naples at 12 Main St, Suite 200.</p>`), []);
  assert.deepEqual(ws(`<p>Acme Tint ${link} Naples at 12 Main St.</p>`), []);
  assert.ok(ws(`<p>Acme Tint ${link} Naples at 14 Main Street.</p>`).some((m) => /address/.test(m)));
  const north = (copy) => runPlacementChecks({ kit: mk({ copyHtml: copy }), profiles: [profile], client: { ...client, business: { ...client.business, streetAddress: "12 North Main Street" } } }).warnings.filter((f) => f.check === "business-facts");
  assert.deepEqual(north(`<p>Acme Tint ${link} Naples at 12 N Main St.</p>`), []);
  // A postcode is found with or without a state in front of it.
  assert.ok(ws(`<p>Acme Tint ${link} Naples 33999.</p>`).some((m) => /postcode/.test(m)));
  assert.ok(ws(`<p>Acme Tint ${link} Naples, zip 33999.</p>`).some((m) => /postcode/.test(m)));
  assert.deepEqual(ws(`<p>Acme Tint ${link} Naples 34102. Over 10000 cars tinted. Today, 50000 drivers stopped by.</p>`), []);
  const none = runPlacementChecks({ kit: mk(), profiles: [profile], client: { domain: "acmetint.com" } });
  assert.ok(none.notChecked.some((n) => n.check === "business-facts"), "no facts on file is stated, not passed");
}

// ---- fact statements ----
{
  const link = `<a href="https://acmetint.com/window-tint/">window tint</a>`;
  const ws = (copy, c = client) => runPlacementChecks({ kit: mk({ copyHtml: copy }), profiles: [profile], client: c, now: Date.UTC(2026, 9, 1) }).warnings.filter((f) => f.check === "fact-statement").map((f) => f.message);
  assert.deepEqual(ws(`<p>Acme Tint is a ${link} shop in Naples, founded in 2010.</p>`), []);
  assert.ok(ws(`<p>Acme Tint is a ${link} shop in Naples, founded in 2005.</p>`).some((m) => /2005/.test(m) && /2010/.test(m)));
  assert.ok(ws(`<p>Acme Tint is a ${link} shop in Naples with 30 years in business.</p>`).some((m) => /30 years/.test(m)));
  assert.deepEqual(ws(`<p>Acme Tint is a ${link} shop in Naples with 16 years in business.</p>`), []);
  assert.ok(ws(`<p>Acme Tint is a ${link} shop in Naples, serving drivers for 30 years.</p>`).some((m) => /30 years/.test(m)));
  assert.ok(ws(`<p>Acme Tint is a ${link} shop in Naples, established in 2010.</p>`, { ...client, business: { ...client.business, foundingDate: undefined } }).some((m) => /no founding date/.test(m)));
  // Not claims about the business: a bare "since", "only", or a person's experience.
  assert.deepEqual(ws(`<p>Acme Tint is a ${link} shop in Naples. Prices rose since 2020. The job only takes an hour. Jane has 10 years of experience.</p>`), []);
  assert.ok(ws(`<p>Acme Tint is the best ${link} shop in Naples.</p>`).some((m) => /best/.test(m)));
  // With no service terms or city on record, it says what it could not check.
  assert.ok(runPlacementChecks({ kit: mk(), profiles: [profile], client: { ...client, serviceTerms: [], cities: [], business: { ...client.business, addressLocality: undefined } } }).notChecked.some((n) => n.check === "fact-statement"));
  assert.ok(ws(`<p>Tinting matters. ${link} helps. Acme Tint exists. Naples is warm.</p>`).some((m) => /who the business is/.test(m)));
  // The statement needs its name, what it does AND where, together.
  assert.ok(ws(`<p>Acme Tint is in Naples. Come by the ${link} page.</p>`).some((m) => /who the business is/.test(m)), "name + city, but no service");
  assert.ok(ws(`<p>Acme Tint does window tint. Naples is a city. See ${link}.</p>`).some((m) => /who the business is/.test(m)), "name + service, but no place");
  assert.deepEqual(ws(`<p>Acme Tint does window tint in Naples. See ${link}.</p>`), []);
  // A term matches from the start of a word: "window tint" is in "window tinting", "Naples" in "Naples's".
  assert.deepEqual(ws(`<p>Acme Tint offers window tinting across Naples. See ${link}.</p>`), []);
}

// ---- acceptance 3: reusing an article is flagged ----
{
  const article = "Window tint keeps your car cooler and protects the interior from UV damage. Acme Tint installs film in Naples every week and stands behind every job with a written warranty for the life of the car.";
  const otherKit = { id: "kit|lpX", kind: "kit", projectId: "p2", vendorId: "v9", label: "Other Co / blog.two", text: article };
  const mine = mk({ copyHtml: `<p>${article} <a href="https://acmetint.com/window-tint/">window tint</a></p>` });
  let r = run(mine, { others: [otherKit] });
  let w = r.warnings.find((f) => f.check === "footprint");
  assert.ok(w, "second client");
  assert.ok(w.detail.matches[0].similarity >= SIMILAR_AT && w.detail.matches[0].sameClient === false);
  assert.match(w.message, /another client's kit/);
  assert.equal(r.canOrder, true);
  // Same client, different vendor.
  r = run(mine, { others: [{ ...otherKit, projectId: PROJECT }] });
  assert.match(r.warnings.find((f) => f.check === "footprint").message, /another of this client's/);
  // A release counts too.
  r = run(mine, { others: [{ ...otherKit, kind: "release" }] });
  assert.match(r.warnings.find((f) => f.check === "footprint").message, /release/);
  // Different text is fine; itself is never compared with itself.
  assert.ok(!run(mine, { others: [{ ...otherKit, text: "Completely different words about paint protection film pricing, scheduling and aftercare for new owners in the area." }] }).warnings.some((f) => f.check === "footprint"));
  assert.ok(!run(mine, { others: [{ ...otherKit, id: mine.id }] }).warnings.some((f) => f.check === "footprint"));
  // Under the threshold (a lightly reworked paragraph) passes.
  const reworked = article.split(" ").map((w, i) => (i % 4 === 0 ? w + "x" : w)).join(" ");
  assert.ok(similarity(article, reworked) < SIMILAR_AT);
}

// ---- kit builders ----
{
  const k = mk();
  assert.equal(k.wordCount, 19);
  assert.equal(locateLink("<p>No links.</p>", "https://x.com/").found, false);
  // Editing the copy drops the stale findings and puts it back to draft.
  const checked = checkKit(k, { profiles: [profile], planItem: plan, client }, T + 1).kit;
  assert.ok(checked.findings && checked.checkedAt);
  const ready = { ...checked, status: "ready" };
  const edited = patchKit(ready, { copyHtml: html + "<p>More.</p>" }, T + 2, "claude");
  assert.equal(edited.status, "draft");
  assert.equal(edited.findings, undefined);
  assert.ok(edited.wordCount > k.wordCount);
  // Text in -> HTML out.
  assert.match(patchKit(k, { copyText: "One.\n\nTwo." }, T, "claude").copyHtml, /<p>One\.<\/p>\n<p>Two\.<\/p>/);
  // Changing the anchor re-locates the link; the author can be removed and the byline cleared.
  const noAuthor = patchKit(k, { authorProfileId: null, byline: null }, T, "claude");
  assert.equal(noAuthor.authorProfileId, undefined);
  // A sent kit is a record.
  assert.throws(() => patchKit({ ...k, status: "sent" }, { title: "x" }, T, "claude"), /has been sent/);
  assert.equal(patchKit({ ...k, status: "sent" }, { evidence: "note" }, T, "claude").evidence, "note");
  // Readiness.
  assert.equal(readiness(k, run(k)).ok, true);
  const blocked = mk({ byline: "Shop Positioner" });
  assert.equal(readiness(blocked, run(blocked)).ok, false);
  // A blocked kit can't keep "ready".
  assert.equal(checkKit({ ...blocked, status: "ready" }, { profiles: [profile] }, T).kit.status, "draft");
  // Plan pressure: a planned link adds a domain only if its vendor isn't linking yet; two from one vendor are one domain.
  const row = (id, over) => ({ id, projectId: PROJECT, month: "2026-10", targetPage: "https://acmetint.com/window-tint/", anchorType: "exact", status: "planned", ...over });
  const items = [
    row("lp1", { vendorDomain: "a.example" }),
    row("lp2", { vendorDomain: "b.example", status: "ordered", targetPage: "https://www.acmetint.com/window-tint" }),
    row("lp3", { vendorDomain: "b.example", month: "2026-09", status: "live", liveUrl: "https://b.example/post" }),
    row("lp4", { vendorDomain: "c.example", status: "cancelled" }),
    row("lp5", { vendorDomain: "d.example", projectId: "p2" }),
    row("lp6", { vendorDomain: "e.example", targetPage: "https://acmetint.com/ppf/" }),
    row("lp7", { vendorDomain: "f.example", anchorType: "partial" }),
  ];
  let pr = planPressure(items, items[0]);
  assert.deepEqual(pr, { plannedNewDomains: 2, plannedNewExact: 1, exactThisMonth: 1, thisDomain: "new" }, "b.example twice is one domain; f.example is planned but not exact");
  pr = planPressure(items, items[0], { referring: new Set(["b.example"]), referringExact: new Set() });
  assert.deepEqual([pr.plannedNewDomains, pr.plannedNewExact], [1, 0], "a vendor already linking adds no domain");
  const live = [row("lp1", { vendorDomain: "a.example" }), row("lp3", { vendorDomain: "b.example", status: "live", liveUrl: "https://b.example/post" })];
  assert.equal(planPressure(live, live[0]).plannedNewDomains, 1);
  assert.equal(planPressure(live, live[0], { imported: new Set(["b.example/post"]) }).plannedNewDomains, 0, "a link already in the backlinks is not counted again");
  assert.equal(planPressure(items, { ...items[0], vendorDomain: "g.example" }, { referring: new Set(["g.example"]) }).thisDomain, "existing");
  assert.equal(planPressure(items, { ...items[0], vendorDomain: "g.example" }, { referring: new Set(["g.example"]), referringExact: new Set(["g.example"]) }).thisDomain, "existing-exact");
  // Exact backlinks first seen this month that the plan doesn't hold count toward the month; ones the plan holds don't count twice.
  assert.equal(planPressure(items, items[0], { exactFirstSeenThisMonth: new Set(["x.example/a", "y.example/b"]) }).exactThisMonth, 3);
  // The item's own live link is in the backlinks too: not a second exact link.
  assert.equal(planPressure(items, { ...items[0], liveUrl: "https://x.example/a" }, { exactFirstSeenThisMonth: new Set(["x.example/a"]) }).exactThisMonth, 1);
  const withLive = [...items, row("lp8", { vendorDomain: "x.example", liveUrl: "https://x.example/a" })];
  assert.equal(planPressure(withLive, items[0], { exactFirstSeenThisMonth: new Set(["x.example/a"]) }).exactThisMonth, 2, "lp8 and the backlink are one link");
  // The anchor rule with those numbers: a vendor already linking adds no domain.
  {
    const exactKit = mk({ anchorType: "exact" });
    const p2 = { ...plan, anchorType: "exact" };
    const base = { referringDomains: 10, exactDomains: 2, plannedNewDomains: 0, plannedNewExact: 0, exactThisMonth: 0 };
    assert.ok(run(exactKit, { planItem: p2, anchors: { ...base, thisDomain: "new" } }).warnings.some((f) => f.check === "anchor-mix"), "3/11 = 27%");
    const existing = run(exactKit, { planItem: p2, anchors: { ...base, exactDomains: 1, thisDomain: "existing" } });
    assert.ok(!existing.warnings.some((f) => f.check === "anchor-mix"), "2/10 = 20% passes: the vendor was already a domain");
    assert.ok(!run(exactKit, { planItem: p2, anchors: { ...base, thisDomain: "existing-exact" } }).warnings.some((f) => f.check === "anchor-mix"), "no change when that domain is already exact (2/10)");
    // A drift warning is not also listed as passed.
    const drift = run(mk({ anchorText: "tint", copyHtml: html.replace(">window tint<", ">tint<") }), { anchors: { ...base } });
    assert.ok(drift.warnings.some((f) => f.check === "anchor-mix") && !drift.passed.includes("anchor-mix"));
  }
}

// ---- vendor networks: 3+ a month on one network ----
{
  assert.equal(networkOf({ vendorDomain: "www.Blog.example" }), "blog.example");
  assert.equal(networkOf({ vendorDomain: "blog.example", tags: ["PPF", "Seller:Acme Media"] }), "seller:acme media");
  assert.equal(networkOf({ vendorDomain: "blog.example", networkGroup: "Wave 1" }), "network:wave 1");
  assert.equal(networkOf({}), undefined);
  const peer = (id, over = {}) => ({ id, projectId: PROJECT, month: "2026-10", network: "seller:acme media", ...over });
  const net = { ...plan, network: "seller:acme media" };
  const warns = (peers) => run(mk(), { planItem: net, peers, others: [] }).warnings.filter((f) => f.check === "footprint");
  assert.equal(warns([peer("x1")]).length, 0, "two on a network is fine");
  const w = warns([peer("x1"), peer("x2")]);
  assert.equal(w.length, 1, "this one and two others: three");
  assert.equal(w[0].detail.count, 3);
  assert.equal(warns([peer("x1"), peer("x2", { month: "2026-11" }), peer("x3", { projectId: "p2" }), peer("x4", { network: "other.example" })]).length, 0, "another month, client or network doesn't count");
  assert.equal(warns([peer("lp1"), peer("x1")]).length, 0, "the item is not its own peer");
}

// ---- B1: the checks judge the HTML that goes out ----
{
  const k = { ...mk(), copyText: "Harmless text that is not what is in the HTML." };
  assert.match(runPlacementChecks({ kit: { ...k, copyHtml: html + "<p>Call 239-555-9999.</p>" }, profiles: [profile], planItem: plan, client }).warnings.find((f) => f.check === "business-facts")?.message ?? "", /phone number/, "a stale copyText can't hide what the HTML says");
  assert.equal(buildKit({ projectId: PROJECT, linkPlanItemId: "lpz", title: "t", copyHtml: "<p>From the html.</p>", copyText: "Supplied separately", anchorText: "a", targetUrl: "https://acmetint.com/" }, T, "claude").copyText, "From the html.");
  assert.equal(patchKit(mk(), { copyHtml: "<p>New.</p>", copyText: "Other" }, T, "claude").copyText, "New.");
  // storageBlocks: what the server refuses to store.
  const codes = (kit) => storageBlocks(run(kit)).map((b) => b.detail.code).sort();
  assert.deepEqual(codes(mk({ byline: "Jane Doe and John Roe" })), ["byline-mismatch"]);
  assert.deepEqual(codes(mk({ authorProfileId: undefined, byline: "Jane Doe" })), ["author-not-saved"], "a byline with no author behind it");
  assert.deepEqual(codes(mk({ authorProfileId: undefined })), [], "no author yet is a draft, not a refusal");
  // The Sent version keeps the author as they were.
  const sv = sentVersionFor(mk({ byline: "By Jane Doe" }), T, "claude", profile);
  assert.deepEqual(sv.author, { profileId: profile.id, name: "Jane Doe", bio: profile.bio, byline: "By Jane Doe" });
  assert.equal(sv.images.length, 0);
  // Image licence has its own copy button.
  const withLicense = mk({ images: [{ file: { key: "k", sha256: "a".repeat(64), contentType: "image/png", size: 1, createdAt: T }, alt: "x", license: "CC BY 4.0" }] });
  assert.equal(copyFields(withLicense, profile).find((f) => f.key === "image0License").value, "CC BY 4.0");
}

// ---- author profiles: never invented ----
{
  const p = buildAuthorProfile({ projectId: PROJECT, name: " Jane Doe ", bio: " Owner. " }, undefined, T, "claude");
  assert.equal(p.id, authorProfileId(PROJECT, "Jane Doe"));
  assert.equal(p.name, "Jane Doe");
  assert.deepEqual(p.socials, []);
  assert.throws(() => buildAuthorProfile({ projectId: PROJECT, name: "J", bio: "", socials: [{ url: "https://linkedin.com/in/jd", evidence: "" }] }, undefined, T, "claude"), /evidence/);
  assert.throws(() => buildAuthorProfile({ projectId: PROJECT, name: "J", bio: "", socials: [{ url: "javascript:alert(1)", evidence: "x" }] }, undefined, T, "claude"), /web address|not a URL/);
  const s = buildAuthorProfile({ projectId: PROJECT, name: "Jane Doe", bio: "New bio", socials: [{ url: "https://linkedin.com/in/jd", network: "linkedin", evidence: "Linked from acmetint.com/about" }] }, p, T + 5, "claude");
  assert.equal(s.id, p.id);
  assert.equal(s.createdAt, T);
  assert.equal(s.socials[0].confirmedAt, T + 5);
  // Archiving keeps the profile and drops it from the picker.
  assert.equal(buildAuthorProfile({ projectId: PROJECT, name: "Jane Doe", bio: "New bio", archived: true }, s, T, "claude").archived, true);
  // The agency name can't be in a profile (the server refuses it; the checks catch the kit's byline the same way).
}

console.log("placement_checks_check: ok");
