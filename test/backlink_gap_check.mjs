// The competitor backlink gap's pure rules (docs/COMP-GAP-PLAN.md Part B, contract §14.1): the link weight (External Authority v0), the
// measures of one site, the gap against the median and the gap sites; and the internal-link summary check (§14.2).
// Run: node test/backlink_gap_check.mjs
import assert from "node:assert/strict";
import { EA_V0, WEIGHT_VERSION, authority, linkFactor } from "../src/lib/market/linkWeight.ts";
import { backlinkGap, measureBacklinkSite } from "../src/lib/market/backlinkGap.ts";
import { InternalError, checkInternalPayload, internalSide } from "../src/lib/market/internalLinks.ts";
import { clientDomainSet } from "../src/lib/market/linkGap.ts";
import { makeAnchorClassifier } from "../src/lib/backlinks/anchors.ts";
import { competitorClassifier } from "../src/lib/market/competitorAnchors.ts";
import { rankingPageOf } from "../src/lib/market/whatItTakes.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} vs ${b}`);

// --- the weight: External Authority v0 ---------------------------------------------------------------------------------------------------
{
  assert.equal(WEIGHT_VERSION, "ea-v0");
  assert.deepEqual([EA_V0.rel.dofollow, EA_V0.rel.nofollow, EA_V0.rel.unknown, EA_V0.confirmation.comparison, EA_V0.redirectDecay], [1, 0.15, 1, 0.7, 1]);
  // A link: confirmation × rel × redirect decay (not judged: 1).
  near(linkFactor({ nofollow: false }).factor, 0.7, "dofollow");
  near(linkFactor({ nofollow: true }).factor, 0.7 * 0.15, "nofollow");
  near(linkFactor({}).factor, 0.7, "unknown rel counts as dofollow");
  assert.deepEqual(linkFactor({ nofollow: true }).inputs, { confirmation: 0.7, rel: "nofollow", relFactor: 0.15, redirectDecay: 1, redirect: "not judged" }, "the inputs are shown");
  assert.equal(linkFactor({ nofollow: false }, 1.0).factor, 1.0, "a method's own rule can use GSC's 1.0");

  const a = authority([
    { sourceDomain: "a.example", nofollow: false },
    { sourceDomain: "a.example", nofollow: true }, // the best link from a.example is the dofollow; two links: × (1 + log10 2)
    { sourceDomain: "b.example", nofollow: true },
    { sourceDomain: "c.example", nofollow: false, spam: true },
    { sourceDomain: "d.example", nofollow: false, lost: true },
  ]);
  assert.equal(a.weightVersion, "ea-v0");
  assert.deepEqual(a.excluded, { spam: 1, lost: 1 }, "spam and lost links count 0, counted apart");
  assert.equal(a.domains, 2);
  near(a.perDomain[0].weight, +(0.7 * (1 + Math.log10(2))).toFixed(3), "best link × (1 + log10(links))");
  assert.equal(a.perDomain[0].domain, "a.example", "heaviest first");
  assert.deepEqual([a.perDomain[0].links, a.perDomain[0].inputs.rel], [2, "dofollow"], "its inputs: how many links, which one was best");
  near(a.perDomain[1].weight, +(0.7 * 0.15).toFixed(3), "a nofollow domain");
  near(a.total, +(a.perDomain[0].weight + a.perDomain[1].weight).toFixed(3), "the total is the sum of the domains");
  assert.equal(authority([]).total, 0);
  ok("link weight: EA v0 (best link × (1 + log10 links) per domain; 0.7 × rel; redirects not judged), spam and lost = 0 and counted apart, inputs shown");
}

// --- one site measured -------------------------------------------------------------------------------------------------------------------
const PAGE = "https://rival.invalid/ceramic-coating/";
const cls = (brand) => makeAnchorClassifier({ isBranded: (t) => t.toLowerCase().includes(brand), keywords: ["ceramic coating naples"] });
const L = (d, o = {}) => ({ sourceDomain: d, targetUrl: PAGE, anchor: "Rival Detailing", nofollow: false, firstSeen: "2026-01-01", dr: 50, ...o });
const rival = {
  domain: "rival.invalid",
  position: 1,
  page: PAGE,
  hasLinkData: true,
  classify: competitorClassifier("rival.invalid", cls("client")),
  asOf: "2026-10-10",
  source: "dataforseo",
  links: [
    L("news-a.example", { dr: 60, pageRank: 400, placement: "article" }),
    L("news-a.example", { targetUrl: "https://rival.invalid/", anchor: "home", firstSeen: "2026-02-01" }), // a second link from the same site, to the home page
    L("blog-b.example", { anchor: "ceramic coating naples", nofollow: true, firstSeen: "2026-03-01", dr: 20 }),
    L("dir-c.example", { anchor: "click here", rank: 450, dr: null, targetUrl: "https://rival.invalid/blog/how-to-clean/", placement: null }),
    L("spam.example", { spam: true }),
    L("gone.example", { lost: true }),
    L("fresh.example", { targetUrl: "https://rival.invalid/locations/naples/", anchor: "https://rival.invalid", pageRank: null }),
  ],
};
{
  const m = measureBacklinkSite(rival);
  assert.deepEqual([m.linkLevel, m.linkingDomains, m.links], ["links", 4, 5], "spam and lost links are not counted: 4 domains, 5 live links");
  assert.deepEqual(m.excluded, { spam: 1, lost: 1 });
  assert.equal(m.pageLinkingDomains, 2, "news-a and blog-b link to the ranking page");
  assert.equal(m.strongDomains, 3, "news-a (DR 60), fresh (DR 50) and dir-c (DataForSEO rank 450); blog-b at DR 20 is not");
  // Dofollow share, by linking domain: news-a and dir-c and fresh are followed, blog-b is not.
  near(m.dofollowShare, 0.75, "site dofollow share");
  near(m.pageDofollowShare, 0.5, "the page's: news-a followed, blog-b not");
  // One anchor per linking domain: news-a's FIRST link by first seen (the ranking page's), not the later home-page one.
  const a = m.anchorMix;
  assert.deepEqual([a.branded, a.exact, a.partial], [0.5, 0.5, 0], "page mix: Rival Detailing is its own brand; 'ceramic coating naples' is exact");
  assert.deepEqual(m.mix, { branded: 0.5, partial: 0, generic: 0, exact: 0.5 }, "method 8.6's four classes");
  assert.deepEqual([m.siteAnchorMix.generic, m.siteAnchorMix.naked], [0.25, 0.25], "site mix: dir-c is generic, fresh.example's anchor is a naked URL");
  assert.deepEqual(m.siteMix, { branded: 0.5, partial: 0, generic: 0.25, exact: 0.25 }, "naked folded into branded");
  // Page spread: ranking page, the home page, a blog post, a city page.
  assert.deepEqual(m.pagesWithBacklinks, { count: 4, home: 1, service: 1, city: 1, blog: 1, other: 0 });
  assert.equal(m.topPages[0].url, PAGE);
  assert.deepEqual([m.topPages[0].linkingDomains, m.topPages[0].isRankingPage, m.topPages[0].share], [2, true, 0.5]);
  assert.ok(m.topPages.some((p) => p.isHome && p.linkingDomains === 1));
  // The weight: the page = news-a (0.7) + blog-b (0.7 × 0.15); the site counts news-a's two links once with the log factor.
  near(m.weight.page, +(0.7 + 0.105).toFixed(3), "page weight");
  near(m.weight.site, +(0.7 * (1 + Math.log10(2)) + 0.105 + 0.7 + 0.7).toFixed(3), "site weight");
  assert.equal(m.weight.weightVersion, "ea-v0");
  assert.ok(m.weightInputs.page.length === 2 && m.weightInputs.page[0].inputs.rel, "every number shows its inputs");
  // pageRank and placement sit BESIDE the weight: null is "not judged", never 0, and they change nothing in it.
  assert.deepEqual(m.alongside.page, { links: 2, withPageRank: 1, withPlacement: 1, placements: { article: 1 } });
  const noRank = measureBacklinkSite({ ...rival, links: rival.links.map((l) => ({ ...l, pageRank: null, placement: null })) });
  assert.equal(noRank.weight.page, m.weight.page, "page rank and placement are not in the weight");
  ok("one site: linking domains (spam and lost out), strong (DR 40+ or rank 400+), dofollow by domain, one anchor per domain in RankLens's classes and method 8.6's four, page spread by kind, EA v0 weight with inputs, page rank / placement beside it");
}

// --- domains-only and no data are not zero ------------------------------------------------------------------------------------------------
{
  const d = measureBacklinkSite({ ...rival, links: [{ sourceDomain: "x.example", domainOnly: true, dr: 70 }, { sourceDomain: "y.example", domainOnly: true, dr: 10 }] });
  assert.deepEqual([d.linkLevel, d.linkingDomains, d.pageLinkingDomains, d.anchorMix, d.pagesWithBacklinks, d.dofollowShare, d.weight.page], ["domains", 2, null, null, null, null, null], "a referring-domains export: domains yes, pages / anchors / rel unknown (null), never 0");
  const n = measureBacklinkSite({ ...rival, hasLinkData: false, links: [] });
  assert.deepEqual([n.linkLevel, n.linkingDomains], ["none", 0]);
  ok("a referring-domains export has domains and nothing else (null, not 0); no data is 'none'");
}

// --- the gap ------------------------------------------------------------------------------------------------------------------------------
{
  const CP = "https://client.invalid/ceramic-coating/";
  const client = {
    domain: "client.invalid",
    position: 5,
    page: CP,
    hasLinkData: true,
    classify: cls("client"),
    asOf: "2026-10-01",
    source: "vault",
    links: [
      { sourceDomain: "news-a.example", targetUrl: CP, anchor: "client detailing", nofollow: false, firstSeen: "2026-04-01", dr: 60 },
      { sourceDomain: "own-local.example", targetUrl: "https://client.invalid/", anchor: "Client", nofollow: false, firstSeen: "2026-05-01" },
      { sourceDomain: "spam-q.example", targetUrl: CP, spam: true },
    ],
  };
  const rival2 = { ...rival, domain: "rival2.invalid", position: 2, page: "https://rival2.invalid/ceramic/", classify: competitorClassifier("rival2.invalid", cls("client")), links: ["news-a.example", "blog-b.example", "shared.example", "spam.example"].map((d, i) => ({ sourceDomain: d, targetUrl: "https://rival2.invalid/ceramic/", anchor: i === 2 ? "ceramic coating naples" : "Rival2", nofollow: false, firstSeen: `2026-0${i + 1}-01`, dr: 40 + i, spam: d === "spam.example" })) };
  const noPage = { ...rival, domain: "nopage.invalid", page: null, position: null, links: [L("zzz.example", { dr: 30 })] };
  const g = backlinkGap({ keyword: "ceramic coating naples", client, competitors: [rival, rival2, noPage], ours: clientDomainSet([{ domainKey: "news-a.example" }, { domainKey: "own-local.example" }, { domainKey: "spam-q.example" }]) });
  assert.equal(g.weightVersion, "ea-v0");
  assert.deepEqual(g.median.basis, ["rival.invalid", "rival2.invalid"], "a competitor with no ranking page is not in the page median");
  // rival: 2 domains to the page; rival2: 3 (news-a, blog-b, shared; spam out). Median 2.5; the client has 1 (news-a; its spam one is 0).
  assert.equal(g.client.pageLinkingDomains, 1);
  assert.equal(g.median.pageLinkingDomains, 2.5);
  assert.equal(g.behind.pageLinkingDomains, 1.5, "1.5 linking domains behind");
  near(g.client.weight.page, 0.7, "the client's page weight at confirmation 0.7, like with like");
  near(g.median.weightPage, (0.805 + 2.1) / 2, "median page weight");
  assert.equal(g.behind.weightPct, Math.round((0.7 / ((0.805 + 2.1) / 2)) * 100));
  assert.ok(g.behind.mixPoints && typeof g.behind.dofollowPoints === "number");
  // Gap sites: linking to the competitors' ranking pages, not to the client (it has news-a, own-local and the quarantined one); spam out.
  assert.equal(g.gapSites.scope, "page");
  const names = g.gapSites.items.map((i) => i.domain);
  assert.ok(names.includes("blog-b.example") && names.includes("shared.example"));
  assert.ok(!names.includes("news-a.example") && !names.includes("spam-q.example") && !names.includes("spam.example") && !names.includes("gone.example"), "the client's own sites, spam and lost are never suggested");
  assert.deepEqual(names, ["blog-b.example", "shared.example"], "ranked by weight: blog-b links to two competitors (0.105 + 0.7), shared to one (0.7)");
  const blogB = g.gapSites.items.find((i) => i.domain === "blog-b.example");
  near(blogB.weight, 0.805, "the sum of its weight on each competitor's page");
  assert.deepEqual(blogB.linksTo.map((t) => t.competitor).sort(), ["rival.invalid", "rival2.invalid"], "which competitors it links to");
  near(g.gapSites.items.at(-1).cumulativeShare, 1, "the shares add up to all the missing weight");
  assert.ok(g.gapSites.missingWeight > 0 && g.gapSites.total === 2);
  assert.ok(g.notes.some((n) => /nopage\.invalid has no ranking page/.test(n)));
  ok("the gap: the median of the competitors with a page, the client's distance (linking domains, weight %, dofollow and anchor-mix points), gap sites ranked by weight with their share, the client's own domains / spam / lost never suggested");

  // No target page, no check: the site-level gap, and a note.
  const g2 = backlinkGap({ keyword: "k", client: { ...client, page: null }, competitors: [rival], ours: new Set() });
  assert.equal(g2.client.pageLinkingDomains, null);
  assert.deepEqual([g2.behind.pageLinkingDomains, g2.behind.weightPage, g2.behind.weightPct], [null, null, null], "no page to compare: the page numbers are null, not 0");
  assert.ok(g2.behind.weightSite != null, "the whole-site weight still compares");
  assert.equal(g2.gapSites.scope, "page", "the gap sites are the links to the competitors' ranking pages: the client's page isn't needed for them");
  assert.ok(g2.notes.some((n) => /no target page/.test(n)));
  const g3 = backlinkGap({ keyword: "k", client: { ...client, page: null }, competitors: [{ ...rival, page: null, position: null }], ours: new Set() });
  assert.equal(g3.gapSites.scope, "site", "no competitor has a ranking page: the gap is by site");
  assert.ok(g3.gapSites.items.length > 0 && g3.behind === null);
  ok("no target page: page numbers null, whole-site numbers and the gap by site, with a note");
}

// --- the ranking page of a competitor in a check ------------------------------------------------------------------------------------------
{
  const items = [
    { type: "organic", rankGroup: 3, domain: "www.rival.invalid", url: "https://www.rival.invalid/b/" },
    { type: "organic", rankGroup: 1, domain: "rival.invalid", url: "https://rival.invalid/a/" },
    { type: "maps", rankGroup: 1, domain: "other.invalid", url: "https://other.invalid/" },
  ];
  assert.equal(rankingPageOf(items, "rival.invalid"), "https://rival.invalid/a/", "its best organic result");
  assert.equal(rankingPageOf(items, "other.invalid"), null, "a map listing is not an organic page");
  ok("rankingPageOf: the best organic result (the one rule What it takes and the gap share)");
}

// --- §14.2: the internal-link summary ----------------------------------------------------------------------------------------------------
{
  const row = (domain, url, o = {}) => ({ domain, url, isClient: domain === "client.invalid", crawledAt: "2026-10-12T09:00:00Z", pagesCrawled: domain === "client.invalid" ? 120 : 300, inContent: 7, inMenuFooter: 2, linkingPages: 5, anchorMix: { exact: 0.4, partial: 0.1, branded: 0.2, generic: 0.1 }, clickDepth: 1, ...o });
  const body = {
    schemaVersion: 1,
    crawledAt: "2026-10-12T10:00:00Z",
    keywords: [
      { keyword: "Ceramic Coating Naples", pages: [row("client.invalid", "https://client.invalid/ceramic-coating/"), row("https://www.rival.invalid/", PAGE, { inContent: 25, inMenuFooter: 3, clickDepth: 2 })], topPages: { "client.invalid": [{ url: "https://client.invalid/", inContent: 30 }] } },
      { keyword: "ppf naples", pages: [row("client.invalid", "https://client.invalid/ppf/")], topPages: {} },
    ],
  };
  const s = checkInternalPayload(body);
  assert.deepEqual([s.keywords.length, s.crawledAt], [2, Date.parse("2026-10-12T10:00:00Z")]);
  assert.equal(s.keywords[0].pages[1].domain, "rival.invalid", "a domain is normalised");
  const post = { crawledAt: s.crawledAt, body: s };
  const mine = internalSide(post, "ceramic coating naples", { client: true }, "https://client.invalid/ceramic-coating");
  assert.deepEqual([mine.pagesCrawled, mine.rankingPage.inContent, mine.rankingPage.linkingPages, mine.topPages[0].inContent], [120, 7, 5, 30], "the keyword is found whatever its case; the ranking page's row is picked out by URL");
  const theirs = internalSide(post, "Ceramic Coating Naples", { domain: "rival.invalid" }, PAGE);
  assert.deepEqual([theirs.pagesCrawled, theirs.rankingPage.inMenuFooter, theirs.rankingPage.clickDepth, theirs.topPages], [300, 3, 2, []]);
  assert.equal(internalSide(post, "ceramic coating naples", { domain: "nobody.invalid" }), null);
  assert.equal(internalSide(post, "no such keyword", { client: true }), null);
  assert.equal(internalSide(null, "x", { client: true }), null);
  const bad = (m, re) => assert.throws(() => checkInternalPayload(m), (e) => e instanceof InternalError && re.test(e.message));
  bad({ ...body, schemaVersion: 2 }, /schemaVersion/);
  bad({ ...body, crawledAt: "soon" }, /crawledAt/);
  bad({ ...body, keywords: [] }, /keywords/);
  bad({ ...body, keywords: [body.keywords[0], { ...body.keywords[1], keyword: "ceramic  coating naples" }] }, /twice/);
  bad({ ...body, keywords: [{ ...body.keywords[0], pages: Array.from({ length: 301 }, (_, i) => row("client.invalid", `https://client.invalid/p${i}/`)) }] }, /300 pages/);
  bad({ ...body, keywords: [{ ...body.keywords[0], pages: [row("client.invalid", "x".repeat(2001))] }] }, /url/);
  bad({ ...body, keywords: [{ ...body.keywords[0], pages: [row("client.invalid", "https://client.invalid/a/", { anchorMix: { "cheap ceramic coating": 3 } })] }] }, /never anchor text/);
  bad({ ...body, keywords: [{ ...body.keywords[0], pages: [row("client.invalid", "https://client.invalid/a/"), row("other.invalid", "https://other.invalid/", { isClient: true })] }] }, /one site may be the client/);
  bad({ ...body, keywords: [{ ...body.keywords[0], pages: [row("client.invalid", "https://client.invalid/a/", { inContent: "many" })] }] }, /inContent/);
  ok("internal summary: checked on arrival (version, date, keywords, at most 300 pages a site, short urls, class shares only, one client), read back per keyword and side with the ranking page's row");
}

console.log("backlink gap: all checks passed");
