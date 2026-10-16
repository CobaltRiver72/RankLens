// A service page is the home city's page: another city's keyword is flagged (src/lib/local/keywordPlace.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/keyword_place_check.ts
import assert from "node:assert/strict";
import { otherCityKeywords } from "../src/lib/local/keywordPlace";
import { LOCAL_MODIFIER_WORDS } from "../src/lib/local/modifiers";

const gazetteer = new Map([
  ["atlanta", [{ name: "Atlanta", state: "GA", population: 500000 }]],
  ["buford", [{ name: "Buford", state: "GA", population: 17000 }]],
]);
const opts = {
  curated: ["Alpharetta", "Buford", "Suwanee"].map((name) => ({ name, region: "GA" })),
  gazetteer,
  clientState: "GA",
  serviceSynonymWords: new Set(["ceramic", "coating", "ppf", "tint", "window", "tinting"]),
  modifierWords: LOCAL_MODIFIER_WORDS,
};
const got = otherCityKeywords(
  ["ceramic coating alpharetta", "ceramic coating alpharetta ga", "ceramic coating buford", "ceramic coating buford ga", "car ceramic coating suwanee ga", "car ceramic coating atlanta", "ceramic coating near me", "ceramic coating 30004", "ceramic coating"],
  "Alpharetta",
  opts as never,
);
assert.deepEqual(got.map((g) => [g.keyword, g.place]), [
  ["ceramic coating buford", "Buford"],
  ["ceramic coating buford ga", "Buford"],
  ["car ceramic coating suwanee ga", "Suwanee"],
  ["car ceramic coating atlanta", "Atlanta"],
]);
console.log("  ✓ the home city (Alpharetta), near me, the plain service and the home ZIP stay; Buford, Suwanee and Atlanta are another city's\nkeyword place checks passed");
