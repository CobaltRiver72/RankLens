// Round 7 Session B: the pre-order checks and the kit builders (pure).
// Run: node test/placement_checks_check.mjs
import assert from "node:assert/strict";
import { SIMILAR_AT, bylineMatches, htmlToText, jaccard, runPlacementChecks, shingles, similarity } from "../src/lib/placement/checks.ts";
import { authorBlock, authorProfileId, buildAuthorProfile, buildKit, checkKit, copyFields, kitId, locateLink, patchKit, planPressure, readiness } from "../src/lib/placement/kit.ts";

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
  const r = run(k, { anchors: { referringDomains: 40, exactDomains: 2, plannedTotal: 0, plannedExact: 0, exactThisMonth: 0 }, others: [], knownPages: ["/window-tint/"] });
  assert.deepEqual(r.blocks, []);
  assert.deepEqual(r.warnings, [], JSON.stringify(r.warnings));
  assert.equal(r.canOrder, true);
  assert.ok(r.passed.includes("anchor-mix") && r.passed.includes("footprint") && r.passed.includes("target-page"));
  assert.deepEqual(r.notChecked, []);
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
  let r = run(exact, { planItem: planExact, anchors: { referringDomains: 10, exactDomains: 2, plannedTotal: 0, plannedExact: 0, exactThisMonth: 0 } });
  let w = r.warnings.find((f) => f.check === "anchor-mix");
  assert.ok(w, "over 20% warns");
  assert.equal(w.detail.rule, "share");
  assert.equal(w.detail.exactAfter, 3);
  assert.equal(w.detail.domainsAfter, 11);
  assert.equal(w.detail.exactPctAfter, 27.3);
  assert.match(w.message, /27\.3%/);
  assert.equal(r.canOrder, true, "a warning never blocks");
  // Exactly 20% does not pass it: 19 domains, 3 exact -> 4/20 = 20%.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 19, exactDomains: 3, plannedTotal: 0, plannedExact: 0, exactThisMonth: 0 } });
  assert.ok(!r.warnings.some((f) => f.check === "anchor-mix"));
  // Planned links count on both sides.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 19, exactDomains: 3, plannedTotal: 1, plannedExact: 1, exactThisMonth: 0 } });
  assert.ok(r.warnings.some((f) => f.check === "anchor-mix"), "5/21 > 20%");
  // Under 5 referring domains: per month.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 4, exactDomains: 0, plannedTotal: 0, plannedExact: 0, exactThisMonth: 0 } });
  assert.ok(!r.warnings.some((f) => f.check === "anchor-mix"), "first exact of the month is fine");
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 4, exactDomains: 0, plannedTotal: 1, plannedExact: 1, exactThisMonth: 1 } });
  w = r.warnings.find((f) => f.check === "anchor-mix");
  assert.ok(w && w.detail.rule === "per-month" && w.detail.exactThisMonth === 2, "a second exact in the month warns");
  // The 5-domain boundary uses the share rule.
  r = run(exact, { planItem: planExact, anchors: { referringDomains: 5, exactDomains: 0, plannedTotal: 0, plannedExact: 0, exactThisMonth: 3 } });
  assert.ok(!r.warnings.some((f) => f.check === "anchor-mix"), "1/6 = 16.7% passes at 5 domains; per-month no longer applies");
  // Not exact: never warns. Missing counts: says so, never "passed".
  assert.ok(!run(mk(), { anchors: { referringDomains: 4, exactDomains: 4, plannedTotal: 0, plannedExact: 0, exactThisMonth: 9 } }).warnings.some((f) => f.check === "anchor-mix"));
  r = run(exact, { planItem: planExact });
  assert.ok(r.notChecked.some((n) => n.check === "anchor-mix") && !r.passed.includes("anchor-mix"));
  // A kit anchor that drifted from the plan.
  r = run(mk({ anchorText: "tint", copyHtml: html.replace(">window tint<", ">tint<") }), { anchors: { referringDomains: 40, exactDomains: 0, plannedTotal: 0, plannedExact: 0, exactThisMonth: 0 } });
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
  assert.deepEqual(ws(`<p>Acme Tint is a ${link} shop in Naples with 16 years of experience.</p>`), []);
  assert.ok(ws(`<p>Acme Tint is a ${link} shop in Naples since 2010.</p>`, { ...client, business: { ...client.business, foundingDate: undefined } }).some((m) => /no founding date/.test(m)));
  assert.ok(ws(`<p>Acme Tint is the best ${link} shop in Naples.</p>`).some((m) => /best/.test(m)));
  assert.ok(ws(`<p>Tinting matters. ${link} helps. Acme Tint exists. Naples is warm.</p>`).some((m) => /who the business is/.test(m)));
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
  // Plan pressure.
  const items = [
    { id: "lp1", projectId: PROJECT, month: "2026-10", targetPage: "https://acmetint.com/window-tint/", anchorType: "exact", status: "planned" },
    { id: "lp2", projectId: PROJECT, month: "2026-10", targetPage: "https://www.acmetint.com/window-tint", anchorType: "exact", status: "ordered" },
    { id: "lp3", projectId: PROJECT, month: "2026-09", targetPage: "https://acmetint.com/window-tint/", anchorType: "exact", status: "live", liveUrl: "https://blog.example/a" },
    { id: "lp4", projectId: PROJECT, month: "2026-10", targetPage: "https://acmetint.com/window-tint/", anchorType: "exact", status: "cancelled" },
    { id: "lp5", projectId: "p2", month: "2026-10", targetPage: "https://acmetint.com/window-tint/", anchorType: "exact", status: "planned" },
    { id: "lp6", projectId: PROJECT, month: "2026-10", targetPage: "https://acmetint.com/ppf/", anchorType: "exact", status: "planned" },
  ];
  assert.deepEqual(planPressure(items, items[0], new Set()), { plannedTotal: 2, plannedExact: 2, exactThisMonth: 1 });
  assert.deepEqual(planPressure(items, items[0], new Set(["blog.example/a"])), { plannedTotal: 1, plannedExact: 1, exactThisMonth: 1 }, "a link already in the backlinks is not counted twice");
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
