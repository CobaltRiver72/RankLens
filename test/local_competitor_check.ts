// Standalone check of branding and competitor tagging for the Local grid
// (round-5 acceptance criterion 5), plus the PPF synonym roll-up (criterion 3).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_competitor_check.ts
//
// The round-5 report found "fashion fresh naples fl" wrongly marked as SFSC's
// own brand because its brand term was configured as the single word "fresh".
// This pins the actual fix: makeBrandMatcher() already has a 3+ char guard,
// so a single common word like "fresh" is a bad brandTerms ENTRY, not an
// engine bug — the same matcher, given the real brand phrase, gets it right.
// It also pins that makeBrandMatcher() is directly reusable, unmodified, as
// enrichLocal()'s competitorMatcher for Project.competitorNames.
import { makeBrandMatcher } from "../src/lib/engine/enrich";
import { enrichLocal } from "../src/lib/local/enrichLocal";
import { LOCAL_MODIFIER_WORDS } from "../src/lib/local/modifiers";
import type { GazetteerPlace } from "../src/lib/local/matchPlace";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

console.log("the actual bug: a single common word as a brand term over-matches");
{
  const badBrand = makeBrandMatcher(["fresh"]);
  assert(badBrand("fashion fresh naples fl"), "with brandTerms=['fresh'], 'fashion fresh naples fl' IS (wrongly) branded — reproducing the reported bug");
}

console.log("the fix: the real, full brand phrase does not over-match");
{
  const realBrand = makeBrandMatcher(["so fresh so clean", "so fresh & so clean", "sfsc", "sofreshsocleandetailers.com"]);
  assert(!realBrand("fashion fresh naples fl"), "with the real SFSC brand phrases, 'fashion fresh naples fl' is NOT branded");
  assert(realBrand("so fresh so clean detailing naples"), "but a genuine brand search still is");
}

console.log("competitor business names are tagged and excluded from demand");
{
  const competitorMatcher = makeBrandMatcher([
    "oasis naples boat detailing",
    "detailers of naples",
    "naples auto armour",
    "dura coating naples",
    "ceramic pro naples",
    "eclipse tinting naples fl",
  ]);
  for (const q of [
    "oasis naples boat detailing reviews",
    "detailers of naples ceramic coating",
    "naples auto armour ppf",
    "dura coating naples fl",
    "ceramic pro naples",
    "eclipse tinting naples fl",
  ]) {
    assert(competitorMatcher(q), `'${q}' is tagged competitor`);
  }
  assert(!competitorMatcher("ceramic coating naples fl"), "a client's OWN generic query is not mistaken for a competitor");
}

console.log("PPF synonyms roll into one service cell (acceptance criterion 3)");
{
  const services = [{ name: "PPF", synonyms: ["ppf", "clear bra", "paint protection film", "paint protection"] }];
  const curated = [{ name: "Naples", region: "FL" }];
  const gazetteer = new Map<string, GazetteerPlace[]>([["naples", [{ name: "Naples", state: "FL", population: 20114 }]]]);
  const opts = {
    curatedPlaces: curated,
    gazetteer,
    clientState: "FL",
    services,
    competitorMatcher: () => false,
    brandMatcher: () => false,
  };
  for (const q of ["ppf naples fl", "clear bra naples fl", "paint protection film naples fl", "paint protection naples fl"]) {
    const e = enrichLocal(q, opts);
    assert(e.service === "PPF", `'${q}' -> service PPF, got ${e.service}`);
    assert(e.place?.name === "Naples", `'${q}' -> place Naples, got ${JSON.stringify(e.place)}`);
  }
}

console.log("modifiers are recognized as metadata, and never mistaken for a service");
{
  const services = [{ name: "Detailing", synonyms: ["detailing", "detail"] }];
  const curated = [{ name: "Naples", region: "FL" }];
  const gazetteer = new Map<string, GazetteerPlace[]>([["naples", [{ name: "Naples", state: "FL", population: 20114 }]]]);
  const e = enrichLocal("mobile detailing naples fl", {
    curatedPlaces: curated,
    gazetteer,
    clientState: "FL",
    services,
    competitorMatcher: () => false,
    brandMatcher: () => false,
  });
  assert(e.service === "Detailing", `service is Detailing, got ${e.service}`);
  assert(e.place?.name === "Naples" && e.place?.region === "FL", `place is Naples, FL, got ${JSON.stringify(e.place)}`);
  assert(e.modifiers.some((m) => m.key === "mobile"), "'mobile' is recorded as a modifier");
  assert(LOCAL_MODIFIER_WORDS.has("mobile"), "sanity: 'mobile' is in the modifier word set matchPlace()'s guard uses");
}

console.log("implicit local: 'near me' family is its own bucket, never a named place");
{
  const e = enrichLocal("ceramic coating near me", {
    curatedPlaces: [{ name: "Naples", region: "FL" }],
    gazetteer: new Map(),
    clientState: "FL",
    services: [{ name: "Ceramic coating", synonyms: ["ceramic coating"] }],
    competitorMatcher: () => false,
    brandMatcher: () => false,
  });
  assert(e.implicitLocal, "'ceramic coating near me' is implicit local");
  assert(!e.place, "and has no named place");
  const e2 = enrichLocal("ceramic coating close to me", {
    curatedPlaces: [],
    gazetteer: new Map(),
    clientState: "FL",
    services: [{ name: "Ceramic coating", synonyms: ["ceramic coating"] }],
    competitorMatcher: () => false,
    brandMatcher: () => false,
  });
  assert(e2.implicitLocal, "'close to me' is also implicit local (spec's closed set)");
}

if (failures) {
  console.error(`\n${failures} failure(s).`);
  process.exit(1);
} else {
  console.log("\nall good.");
}
