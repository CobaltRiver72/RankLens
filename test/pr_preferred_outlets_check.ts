import assert from "node:assert/strict";
import { isPreferredPrPublicationUrl, PREFERRED_PR_OUTLETS } from "../src/lib/pr/preferredOutlets";
for (const host of PREFERRED_PR_OUTLETS) {
  assert.equal(isPreferredPrPublicationUrl(`https://${host}/article`), true, host);
  assert.equal(isPreferredPrPublicationUrl(`http://www.${host}/article`), true, host);
}
assert.equal(isPreferredPrPublicationUrl("https://markets.chroniclejournal.com/chroniclejournal/article/a"), true);
assert.equal(isPreferredPrPublicationUrl("https://index.businessinsurance.com/businessinsurance/article/a"), true);
assert.equal(isPreferredPrPublicationUrl("https://markets.financialcontent.com/streetinsider/article/a"), true);
assert.equal(isPreferredPrPublicationUrl("https://wkow.marketminute.com/article/a"), false);
assert.equal(isPreferredPrPublicationUrl("https://apnews.com.example.org/article"), false);
assert.equal(isPreferredPrPublicationUrl("https://example.org/apnews.com/article"), false);
assert.equal(isPreferredPrPublicationUrl("https://seacoastecho.com/article"), false);
assert.equal(isPreferredPrPublicationUrl("https://abnewswire.com/pressreleases/a.html"), false);
assert.equal(isPreferredPrPublicationUrl("javascript:alert(1)"), false);
assert.equal(isPreferredPrPublicationUrl("not a URL"), false);
console.log("Preferred PR outlet checks passed.");
