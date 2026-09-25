// Regenerates canonical-vectors.json from RankLens's own canonicalUrlKey, so
// LinkMap's Python port is tested against the real thing, not a description.
// Run: npx tsx --tsconfig tsconfig.app.json docs/linkmap/make-vectors.ts
import { writeFileSync } from "node:fs";
import { canonicalUrlKey } from "../../src/lib/backlinks/canonical";

const inputs = [
  "https://www.example.com/",
  "http://example.com",
  "https://example.com/services/tint/",
  "https://example.com//a//b/",
  "https://example.com/?utm_source=GBP&utm_medium=x",
  "https://example.com/p?b=2&a=1",
  "https://EXAMPLE.com:443/Path%2fx/",
  "https://example.com:8080/x",
  "https://example.com/p?a=&b=1",
  "https://example.com/p?gclid=abc&x=1",
  "https://www.sofreshsocleandetailers.com/ceramic-coatings-naples-fl/",
  "https://sofreshsocleandetailers.com/?utm_source=GBP&utm_medium=Click&utm_campaign=organic",
  "https://example.com/index.html",
  "https://example.com/p#section",
];
const vectors = inputs.map((input) => ({ input, key: canonicalUrlKey(input) }));
writeFileSync(new URL("./canonical-vectors.json", import.meta.url), JSON.stringify({ source: "src/lib/backlinks/canonical.ts canonicalUrlKey", vectors }, null, 2) + "\n");
console.log(JSON.stringify(vectors, null, 1));
