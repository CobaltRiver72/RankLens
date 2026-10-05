// Links that point at pages the client's site doesn't have (src/lib/backlinks/injected.ts), on SFSC's real shapes.
// Run: node test/injected_links_check.mjs
import assert from "node:assert/strict";
import { injectedDomains, looksRandomAnchor } from "../src/lib/backlinks/injected.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const S = "sofreshsocleandetailers.com";
const known = [`https://www.${S}/`, `https://www.${S}/ceramic-coatings-naples-fl/`, `https://www.${S}/paint-protection-film-naples-fl`, `${S}/window-tinting-naples-fl`];
const L = (src, path, anchor) => ({ sourceDomainKey: src, targetUrlKey: `${S}${path}`, anchor });
const links = [
  // a hack/negative-SEO network: many made-up pages, random anchors
  ...["/dedication-speech/beru-bellion", "/yfrokkbm/nordvpn-linux-install", "/urc4j2es/casino-dealer-tips", "/c1i1cg/cheat-engine", "/blown-away/sleep-deprivation", "/yfrokkbm/airflow-dag"].map((p, i) => L("junk-a.example", p, ["Ruwpe", "aJo", "cBDIdq", "tAMP", "uGZL", "NfsVw"][i])),
  // fewer pages but random anchors
  ...Array.from({ length: 6 }, (_, i) => L("junk-b.example", "/urc4j2es/lehigh-valley-foot", ["SxQua", "qfjxM", "lgU", "eona", "JEzqY", "xqdvsk"][i])),
  // a real site linking to real pages
  L("naplesnews.example", "/ceramic-coatings-naples-fl", "ceramic coating"),
  L("naplesnews.example", "/", "So Fresh & So Clean Detailers"),
  // a real blog with one typo'd link and real ones
  L("blog.example", "/ceramic-coatings-naples-f", "ceramic"),
  L("blog.example", "/window-tinting-naples-fl/", "window tint"),
  L("blog.example", "/paint-protection-film-naples-fl", "ppf"),
  // one site, two links to a new page Search Console hasn't seen yet: never flagged
  L("new-article.example", "/blog/new-post", "read more"),
  L("new-article.example", "/blog/new-post-2", "Learn More"),
];
const found = injectedDomains(links, known, { clientDomain: S });
assert.deepEqual(found.map((d) => d.domain), ["junk-a.example", "junk-b.example"]);
assert.equal(found[0].missingPages, 6);
assert.equal(found[1].randomAnchors, 5, "random anchors count ('eona' reads as a word, so 5 of 6)");
assert.ok(found[0].examples[0].startsWith(S));
ok("networks sending links to made-up pages are found; real sites, a typo'd link and a new page are not");

assert.equal(looksRandomAnchor("aJo"), true);
assert.equal(looksRandomAnchor("xqdvsk"), true);
assert.equal(looksRandomAnchor("Ruwpe"), false, "reads like a word: only the made-up pages flag its domain");
assert.equal(looksRandomAnchor("Learn More"), false);
assert.equal(looksRandomAnchor("PPF"), false, "an all-caps word is not random");
ok("random-anchor test");
console.log("injected links checks passed");
