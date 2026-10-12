// Anchor classification and aggregation. Run: npx tsx --tsconfig tsconfig.app.json test/anchors_check.ts
import assert from "node:assert/strict";
import {
  makeAnchorClassifier,
  aggregateAnchors,
  aggregateTargets,
  anchorProfile,
  anchorKey,
  keywordsForAnchors,
  type AnchorLink,
} from "../src/lib/backlinks/anchors";
import { makeBrandMatcher, deriveBrandTerms } from "../src/lib/engine/enrich";

const isBranded = makeBrandMatcher(deriveBrandTerms("So Fresh So Clean Detailers", "sofreshsocleandetailers.com"));
const keywords = keywordsForAnchors(
  [
    { query: "ceramic coating naples fl", impressions: 900 },
    { query: "paint protection film naples", impressions: 400 },
    { query: "ppf", impressions: 300 },
    { query: "so fresh so clean detailers", impressions: 800 }, // branded: must not become a keyword
    { query: "rare query", impressions: 2 }, // below the floor
  ],
  isBranded,
  ["window tint"],
);
assert.ok(!keywords.includes("so fresh so clean detailers"), "branded queries are not keywords");
assert.ok(!keywords.includes("rare query"), "queries under the impression floor are dropped");
const classify = makeAnchorClassifier({ isBranded, keywords });

// Real anchors from the SFSC exports, and what each is.
const cases: [string, string][] = [
  ["So Fresh & So Clean Detailers", "branded"],
  ["so fresh & so clean detailers", "branded"],
  ["https://sofreshsocleandetailers.com/", "naked"],
  ["https://www.sofreshsocleandetailers.com/auto-detailing", "naked"],
  ["sofreshsocleandetailers.com", "naked"],
  ["www.example.org/page", "naked"],
  ["Ceramic Coating Naples FL", "exact"],
  ["ceramic coating naples, fl", "exact"],
  ["paint protection film naples", "exact"],
  ["best ceramic coating naples fl shop", "partial"],
  ["window tint prices", "partial"],
  ["ppf", "exact"],
  ["ppfs", "other"], // whole words only, and "ppf" is too short to match inside other anchors
  ["click here", "generic"],
  ["Icon - external link Visit Website", "generic"],
  ["view publisher site", "generic"],
  ["go to this website", "generic"],
  ["", "empty"],
  ["   ", "empty"],
  ["SXf", "other"],
  ["build powerful seo authority with premium backlinks", "other"],
  ["owner", "other"],
];
for (const [anchor, want] of cases) assert.equal(classify(anchor), want, `"${anchor}" should be ${want}`);
assert.equal(anchorKey('  "Click  Here" '), "click here");

// Aggregation: grouped case-insensitively, domains counted distinct, spellings resolved to the commonest.
const L = (anchor: string, domain: string, extra: Partial<AnchorLink> = {}): AnchorLink => ({
  anchor,
  sourceDomainKey: domain,
  targetDisplayUrl: "https://sofreshsocleandetailers.com/",
  ...extra,
});
const links: AnchorLink[] = [
  L("So Fresh & So Clean Detailers", "a.com", { domainRating: 40, inAhrefs: true }),
  L("so fresh & so clean detailers", "a.com", { nofollow: true, inSemrush: true }),
  L("So Fresh & So Clean Detailers", "b.com", { domainRating: 12, inSemrush: true, firstSeen: "2025-01-02", lastSeen: "2026-09-01" }),
  L("ceramic coating naples fl", "c.com", { targetDisplayUrl: "https://sofreshsocleandetailers.com/ceramic-coating/", inMangools: true, linkLive: "lost" }),
  L("ceramic coating naples fl", "d.com", { targetDisplayUrl: "https://sofreshsocleandetailers.com/ceramic-coating/", firstSeen: "2024-05-05" }),
  L("", "e.com", { inAhrefs: true }), // a crawler's link with no text: an image link
  L("", "f.com", { gsc: "url" }), // Search Console only: no anchor data at all, left out (#57)
];
const rows = aggregateAnchors(links, classify);
const brand = rows.find((r) => r.type === "branded")!;
assert.equal(brand.anchor, "So Fresh & So Clean Detailers");
assert.equal(brand.links, 3);
assert.equal(brand.domains, 2);
assert.equal(brand.dofollow, 2);
assert.equal(brand.nofollow, 1);
assert.equal(brand.bestDr, 40);
assert.deepEqual(brand.tools, { ahrefs: 1, semrush: 2, mangools: 0, dataforseo: 0 });
assert.equal(brand.firstSeen, "2025-01-02");
const exact = rows.find((r) => r.type === "exact")!;
assert.equal(exact.lost, 1);
assert.equal(exact.firstSeen, "2024-05-05");
assert.equal(exact.targets[0].url, "https://sofreshsocleandetailers.com/ceramic-coating/");

const profile = anchorProfile(links, classify);
assert.equal(profile.links, 6);
assert.equal(profile.domains, 5);
assert.equal(profile.anchors, 3);
assert.equal(profile.byType.branded.links, 3);
assert.equal(profile.byType.exact.domains, 2);
assert.equal(profile.byType.empty.links, 1, "only the crawler's empty anchor; the Search Console link has no anchor data");
assert.equal(profile.noAnchorData, 1);
assert.ok(!rows.some((r) => r.key === "" && r.domains > 1), "the no-data link isn't in the empty anchor's row");

const targets = aggregateTargets(links, classify);
const cc = targets.find((t) => t.url.endsWith("/ceramic-coating/"))!;
assert.equal(cc.exactShare, 1, "every link to the ceramic page is an exact keyword");
assert.equal(cc.topAnchors[0].type, "exact");

console.log(`anchors: ${cases.length} classifications, aggregation, profile and targets ok`);

// One page written three ways by three tools is ONE target row.
const variants: AnchorLink[] = [
  L("a", "x.com", { targetUrlKey: "sofreshsocleandetailers.com/", targetDisplayUrl: "https://sofreshsocleandetailers.com/" }),
  L("b", "y.com", { targetUrlKey: "sofreshsocleandetailers.com/", targetDisplayUrl: "https://www.sofreshsocleandetailers.com" }),
  L("c", "z.com", { targetUrlKey: "sofreshsocleandetailers.com/", targetDisplayUrl: "https://sofreshsocleandetailers.com/" }),
];
const vt = aggregateTargets(variants, classify);
assert.equal(vt.length, 1, "grouped by the canonical key");
assert.equal(vt[0].url, "https://sofreshsocleandetailers.com/", "shown as the commonest spelling");
assert.equal(vt[0].domains, 3);
const va = aggregateAnchors([L("same", "x.com", variants[0]), L("same", "y.com", { ...variants[1], anchor: "same" })], classify);
assert.equal(va[0].targets.length, 1, "an anchor's targets are grouped the same way");
console.log("anchors: target pages grouped by canonical key ok");
