// Which competitor referring domains are spam (src/lib/spam/engine.ts), on the shapes seen in SFSC's real
// competitor data (2026-10-05): a template network, SEO-sales anchors, throwaway domains — and the real sites kept.
// Run: node test/competitor_spam_check.mjs
import assert from "node:assert/strict";
import { anchorTemplate, buildSpamContext, competitorSpamReason, looksSeoSales, looksThrowaway } from "../src/lib/spam/engine.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const tpl = (site) => `Before finding SEOExpress.org, running ${site} felt like shooting arrows in the dark without guidance. Their technical SEO audit illuminated problems`;
const d = (domain, comp, anchor, extra = {}) => ({ domain, competitors: [{ domain: comp, anchors: [{ anchor }] }], ...extra });
const domains = [
  d("xpel.com", "rival-a.com", "Visit Website"),
  d("citylifestyle.com", "rival-a.com", "Visit the Website"),
  d("finance.yahoo.com", "rival-a.com", "https://rival-a.com"),
  d("theshopmag.com", "rival-a.com", "Rival A"),
  d("seo-high-ranking.shop", "rival-a.com", tpl("rival-a.com")),
  d("123webshop.shop", "rival-b.com", tpl("rival-b.com")),
  d("seoexpress.website", "rival-a.com", tpl("www.rival-a.com")),
  d("buybacklinks.agency", "rival-a.com", "Google authority for rival-a.com: high-DR guest blogging + backlinks; DR/DA/TF gain — multilingual."),
  d("linkrankpro.shop", "rival-a.com", "Expert agency link building for rival-a.com making every published page rank faster permanently"),
  d("backlinkshop.site", "rival-a.com", "Website"),
  d("prospeo.io", "rival-a.com", "rival-a.com", { spam: 80 }),
  d("flagged.example", "rival-a.com", "Rival A"),
  d("toxic.example", "rival-a.com", "Rival A"),
  d("ahrefs-said.example", "rival-a.com", "Rival A"),
];
const ctx = buildSpamContext(domains, { flags: new Map([["flagged.example", "spam"], ["seoexpress.website", "clean"]]), toxic: ["toxic.example"], ahrefsSpam: ["ahrefs-said.example"] });
const r = Object.fromEntries(domains.map((x) => [x.domain, competitorSpamReason(x, ctx)]));
assert.deepEqual(
  [r["xpel.com"], r["citylifestyle.com"], r["finance.yahoo.com"], r["theshopmag.com"]],
  [null, null, null, null],
  "real sites with ordinary anchors are kept",
);
assert.equal(r["seo-high-ranking.shop"], "network");
assert.equal(r["123webshop.shop"], "network", "the same template with a different competitor's domain is one network");
assert.equal(r["seoexpress.website"], null, "the operator's 'not spam' beats every signal");
assert.equal(r["buybacklinks.agency"], "seo-spam");
assert.equal(r["linkrankpro.shop"], "seo-spam");
assert.equal(r["backlinkshop.site"], "seo-spam", "a throwaway SEO domain");
assert.equal(r["prospeo.io"], "source", "the export / API said spam");
assert.equal(r["flagged.example"], "override");
assert.equal(r["toxic.example"], "verdict");
assert.equal(r["ahrefs-said.example"], "ahrefs");
ok("override > verdict > Ahrefs on the client's links > the data's own flag > template network > SEO-sales; real sites kept");

assert.equal(anchorTemplate("Running www.rival-a.com felt", "rival-a.com"), "running {site} felt");
assert.equal(anchorTemplate("best ppf in town", "ppf.com"), "best ppf in town", "a short brand label is never replaced inside words");
assert.equal(looksSeoSales("Detailers of Naples"), false);
assert.equal(looksSeoSales("Get backlinks"), false, "too short to be a sales pitch");
assert.equal(looksThrowaway("mystore.store"), false, "a .store domain needs SEO words too");
assert.equal(looksThrowaway("advanced-keyword-group-seoexpress.store"), true);
const fewer = buildSpamContext(domains.slice(0, 6));
assert.equal(competitorSpamReason(domains[4], fewer), "seo-spam", "two sites sharing a template are not a network (3 are); this one is still caught by its throwaway name");
const checkers = ["pachecker.shop", "padacheckerbulk.shop", "sepchecker.site", "sitepositionchecker.shop", "theseobiz.link", "websiteworth.example", "whoisrecord.example"];
const ctx2 = buildSpamContext([]);
for (const c of checkers) assert.equal(competitorSpamReason(d(c, "rival-a.com", ""), ctx2), "seo-spam", c);
assert.equal(competitorSpamReason({ ...d("parked-name.xyz", "rival-a.com", ""), rank: 0 }, ctx2), "seo-spam", "rank 0 on a throwaway TLD");
for (const real of ["tintlaws.net", "naplesnews.com", "chamberofnaples.org", "bimmerlife.com", "seoulcarclub.com"]) assert.equal(competitorSpamReason({ ...d(real, "rival-a.com", "Rival A"), rank: 0 }, ctx2), null, `${real} is kept`);
ok("templates, sales pitches, throwaway names, site-checker / SEO-tool domains; real sites with no rank kept");
console.log("competitor spam checks passed");
