// Links to a page: which backlinks reach one page, and how.
// Run: node test/links_to_page_check.mjs
import assert from "node:assert/strict";
import { linkedPages, linksToPage, pageKeyFor } from "../src/lib/backlinks/linksToPage.ts";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";

// --- what was pasted -------------------------------------------------------
assert.equal(pageKeyFor("https://www.Client.example/Ceramic-Coating/?utm_source=gbp"), "client.example/Ceramic-Coating");
assert.equal(pageKeyFor("/ceramic-coating/", "client.example"), "client.example/ceramic-coating");
assert.equal(pageKeyFor("/ceramic-coating/", "https://www.client.example/"), "client.example/ceramic-coating", "a stored domain with scheme and slash still works");
assert.equal(pageKeyFor("/ceramic-coating/"), null, "a path needs the client's domain");
assert.equal(pageKeyFor("javascript:alert(1)"), null);
assert.equal(pageKeyFor("  "), null);
console.log("page keys ok");

// --- links -----------------------------------------------------------------
const PAGE = pageKeyFor("https://client.example/ceramic-coating/");
const link = (src, target, extra = {}) => ({
  sourceUrlKey: canonicalUrlKey(src),
  displayUrl: src,
  sourceDomainKey: new URL(src).hostname.replace(/^www\./, ""),
  targetUrlKey: target ? canonicalUrlKey(target) : undefined,
  targetDisplayUrl: target,
  nofollow: false,
  ugc: false,
  sponsored: false,
  gsc: "none",
  inAhrefs: true,
  inSemrush: false,
  inMangools: false,
  linkLive: "unknown",
  ...extra,
});
const links = [
  link("https://blog-a.example/post-1", "https://client.example/ceramic-coating/", { anchor: "ceramic coating", domainRating: 40, firstSeen: "2026-09-01" }),
  link("https://blog-a.example/post-2", "http://www.client.example/ceramic-coating", { anchor: "Client Co", domainRating: 40, nofollow: true, firstSeen: "2025-01-01" }),
  link("https://news-b.example/story", "https://client.example/Ceramic-Coating/", { anchor: "here", domainRating: 70, firstSeen: "2026-08-15" }), // another spelling
  link("https://dir-c.example/listing", "https://client.example/ceramic-coating/?ref=dir&page=2", { domainRating: 10, linkLive: "lost" }), // query: a variant
  link("https://old-d.example/old", "https://client.example/services/coating.html", { anchor: "coating", domainRating: 55, ahrefsLost: true }), // redirects here
  link("https://spam-e.example/x", "https://client.example/ceramic-coating/", { quarantined: true }),
  link("https://blog-a.example/post-3", "https://client.example/window-tint/", { anchor: "window tint" }), // another page
  link("https://f.example/only-domain", undefined), // GSC top linking sites: no target
];
const redirects = [
  { id: canonicalUrlKey("https://client.example/services/coating.html"), finalUrl: "https://client.example/ceramic-coating/", finalStatus: 200 },
  { id: canonicalUrlKey("https://client.example/window-tint/"), finalUrl: "https://client.example/ceramic-coating/", loop: true }, // a loop is not a redirect here
];
const planItems = [
  { id: "lp1", month: "2026-10", targetPage: "https://client.example/ceramic-coating", status: "ordered", vendorDomain: "goodblog.example" },
  { id: "lp2", month: "2026-09", targetPage: "https://client.example/ceramic-coating/", status: "verified" },
  { id: "lp3", month: "2026-10", targetPage: "https://client.example/window-tint/", status: "planned" },
];
const gscTargets = [
  { targetUrlKey: canonicalUrlKey("https://client.example/ceramic-coating/"), linkCount: 12 },
  { targetUrlKey: canonicalUrlKey("https://client.example/window-tint/"), linkCount: 3 },
];
const classify = (a) => (!a ? "empty" : /client co/i.test(a) ? "branded" : /ceramic coating/i.test(a) ? "exact" : "other");

const r = linksToPage({ pageKey: PAGE, links, redirects, planItems, gscTargets, classify, today: "2026-09-28" });
const by = (src) => r.links.find((l) => l.displayUrl === src);

assert.equal(r.summary.links, 5, "exact, variant and redirect links; not spam, not another page, not a domain-only row");
assert.equal(by("https://blog-a.example/post-1").match, "exact");
assert.equal(by("https://blog-a.example/post-2").match, "exact", "http, www and no trailing slash are the same URL");
assert.equal(by("https://news-b.example/story").match, "variant", "another letter case is another spelling of the page");
assert.equal(by("https://dir-c.example/listing").match, "variant", "so is a query string");
assert.equal(by("https://old-d.example/old").match, "redirect");
assert.equal(by("https://old-d.example/old").via, "https://client.example/services/coating.html");
assert.ok(!r.links.some((l) => l.displayUrl.includes("blog-a.example/post-3")), "a link to another page is not counted, even though that page loops");
assert.deepEqual(
  r.links.map((l) => l.match),
  ["exact", "exact", "variant", "variant", "redirect"],
  "exact first, then other spellings, then redirects",
);
assert.equal(r.links[0].displayUrl, "https://blog-a.example/post-1", "within exact: dofollow before nofollow");

const s = r.summary;
assert.equal(s.referringDomains, 4);
assert.equal(s.dofollowLinks, 4);
assert.equal(s.dofollowDomains, 4, "blog-a still has one dofollow link");
assert.deepEqual([s.exact, s.variant, s.viaRedirect], [2, 2, 1]);
assert.equal(s.lost, 1, "checked and gone");
assert.equal(s.reportedLost, 1, "a crawler's lost flag is counted apart");
assert.equal(s.newLast90Days, 2, "first seen since 2026-06-30");
assert.equal(s.bestDr, 70);
assert.equal(s.quarantinedHidden, 1);
assert.equal(s.gscIncomingLinks, 12, "Search Console's own count, for this page only");
assert.equal(s.byTool.ahrefs, 5);

assert.deepEqual(r.domains.map((d) => d.domain), ["news-b.example", "old-d.example", "blog-a.example", "dir-c.example"], "most dofollow, then DR");
const blogA = r.domains.find((d) => d.domain === "blog-a.example");
assert.equal(blogA.links, 2);
assert.equal(blogA.dofollow, 1);
assert.equal(blogA.firstSeen, "2025-01-01");
assert.equal(r.domains.find((d) => d.domain === "dir-c.example").allLost, true);

assert.equal(r.otherForms.length, 3);
assert.equal(r.otherForms.find((f) => f.match === "redirect").redirectStatus, 200);
assert.deepEqual(r.planned.map((p) => p.id), ["lp1", "lp2"], "this page's plan items, newest month first");
assert.equal(r.anchors.links, 5);
assert.equal(r.anchors.byType.exact.links, 1);
assert.equal(r.anchors.byType.branded.links, 1);

const withSpam = linksToPage({ pageKey: PAGE, links, excludeQuarantined: false });
assert.equal(withSpam.summary.links, 5, "the spam link counts; the redirected one needs a redirect check");
assert.equal(withSpam.summary.quarantinedHidden, 0);
assert.equal(withSpam.anchors, null, "no classifier, no anchor mix");
assert.equal(withSpam.summary.viaRedirect, 0, "no redirect checks, no redirect matches");

const none = linksToPage({ pageKey: pageKeyFor("https://client.example/nothing-here/"), links, gscTargets });
assert.equal(none.summary.links, 0);
assert.equal(none.summary.gscIncomingLinks, null);
assert.equal(r.redirectsTo, null, "the page itself does not redirect");
const old = linksToPage({ pageKey: canonicalUrlKey("https://client.example/services/coating.html"), links, redirects });
assert.equal(old.redirectsTo.key, PAGE, "an old URL says where it redirects now");
assert.equal(old.redirectsTo.status, 200);
assert.equal(old.summary.links, 1, "and still lists the links that name it");
console.log("links to a page ok");

// --- the picker's suggestions ----------------------------------------------
const pages = linkedPages(links);
assert.equal(pages[0].domains, 3, "ceramic-coating: its spellings are one page");
assert.equal(pages.length, 3, "ceramic-coating, window-tint, and the old coating.html (as named)");
assert.equal(pageKeyFor(pages[0].url), PAGE, "picking a suggestion finds its links");
const folded = linkedPages(links, true, redirects);
assert.equal(folded.length, 2, "the old coating.html is counted under the page it redirects to");
assert.equal(folded[0].pageKey, PAGE);
assert.equal(folded[0].domains, 4);
assert.equal(folded[0].viaRedirect, 1);
assert.equal(folded[0].url, "https://client.example/ceramic-coating/", "shown as a link names it, not as the redirect's end");
console.log("linked pages ok");
