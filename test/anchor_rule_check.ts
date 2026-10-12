// The one anchor rule RankLens and LinkMap share (contract §14.4): every example in docs/anchor-examples.json classifies as listed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeAnchorClassifier, foldPlural } from "../src/lib/backlinks/anchors.ts";
import { makeBrandMatcher } from "../src/lib/engine/enrich.ts";

const ex = JSON.parse(fs.readFileSync(new URL("../docs/anchor-examples.json", import.meta.url), "utf8"));
const c = ex.client;
const classify = makeAnchorClassifier({ isBranded: makeBrandMatcher(c.brandTerms), keywords: c.keywords, cities: c.cities });
const wrong = (ex.examples as [string, string][]).map(([a, want]) => [a, want, classify(a)]).filter(([, want, got]) => want !== got);
assert.deepEqual(wrong, [], `anchor → class mismatches: ${JSON.stringify(wrong)}`);
assert.deepEqual(["coatings", "services", "batteries", "brushes", "glass", "class"].map(foldPlural), ["coating", "service", "battery", "brush", "glass", "class"]);
console.log(`  ✓ the shared anchor rule: all ${ex.examples.length} examples of docs/anchor-examples.json; plurals folded`);
console.log("anchor rule checks passed");
