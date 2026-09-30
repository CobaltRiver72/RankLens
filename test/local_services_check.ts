// Standalone check of the round-6 Local rebuild's service auto-derivation:
// src/lib/local/nichePacks.ts (pickNichePack), src/lib/local/deriveServices.ts
// (deriveServicesFromPages), src/lib/local/serviceName.ts (proposeServiceName,
// shared with the app's manual Services screen), and grid.ts's topOtherQueries.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_services_check.ts
//
// The spec this pins (round-6, Part 2): "Service pages from GSC page URLs...
// become services, named from the page... slug", enriched with "niche
// synonym packs, chosen from the client's pages and queries", with
// "modifiers... never customized per client" (round-6's product-brand
// addition), and ""Other" must not swallow everything" (point 5).
import assert from "node:assert/strict";
import { proposeServiceName } from "../src/lib/local/serviceName";
import { pickNichePack, NICHE_PACKS } from "../src/lib/local/nichePacks";
import { deriveServicesFromPages } from "../src/lib/local/deriveServices";
import { buildLocalGrid, type LocalGridInput } from "../src/lib/local/grid";
import type { GazetteerPlace } from "../src/lib/local/matchPlace";
import { LOCAL_MODIFIER_WORDS } from "../src/lib/local/modifiers";
import { matchPlace } from "../src/lib/local/matchPlace";
import { enrichLocal } from "../src/lib/local/enrichLocal";

let failures = 0;
function assertTrue(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

console.log("proposeServiceName strips a trailing town-state, same as the app's manual Services screen");
{
  assert.equal(proposeServiceName("https://sofreshsocleandetailers.com/ceramic-coating/"), "Ceramic Coating");
  assert.equal(proposeServiceName("https://sofreshsocleandetailers.com/area-we-serve/estero-fl/paint-protection-film/"), "Paint Protection Film");
  console.log("  ok: proposeServiceName unchanged after extraction into serviceName.ts");
}

console.log("pickNichePack picks Auto for SFSC-like site pages and queries, Tattoo for a tattoo studio, undefined otherwise");
{
  const autoPages = [
    { url: "https://sofreshsocleandetailers.com/ceramic-coating/" },
    { url: "https://sofreshsocleandetailers.com/paint-protection-film/" },
    { url: "https://sofreshsocleandetailers.com/window-tinting/" },
  ];
  const autoQueries = [
    { query: "ceramic coating naples fl", impressions: 100 },
    { query: "paint protection film naples fl", impressions: 50 },
  ];
  const auto = pickNichePack(autoPages, autoQueries);
  assertTrue(auto?.key === "auto", `SFSC-like data picks the Auto pack, got ${auto?.key}`);

  const tattooPages = [{ url: "https://monochrometattoostudio.com/fine-line/" }, { url: "https://monochrometattoostudio.com/black-and-gray/" }];
  const tattooQueries = [
    { query: "fine line tattoo fresno", impressions: 80 },
    { query: "black and gray tattoo fresno", impressions: 60 },
  ];
  const tattoo = pickNichePack(tattooPages, tattooQueries);
  assertTrue(tattoo?.key === "tattoo", `tattoo-studio data picks the Tattoo pack, got ${tattoo?.key}`);

  const none = pickNichePack([{ url: "https://example.com/about/" }], [{ query: "something unrelated entirely", impressions: 1 }]);
  assertTrue(none === undefined, `unrelated data picks no niche pack rather than guessing, got ${JSON.stringify(none)}`);
}

console.log("deriveServicesFromPages: a service page becomes a niche-enriched service, unmatched pages fall back to their bare slug");
{
  const autoPack = NICHE_PACKS.find((p) => p.key === "auto")!;
  const sitePages = [
    { url: "https://sofreshsocleandetailers.com/ceramic-coating/", kind: "service" },
    { url: "https://sofreshsocleandetailers.com/paint-protection-film/", kind: "service" },
    { url: "https://sofreshsocleandetailers.com/window-tinting/", kind: "service" },
    { url: "https://sofreshsocleandetailers.com/marine-detailing/", kind: "service" },
    { url: "https://sofreshsocleandetailers.com/aviation-detailing/", kind: "service" },
    { url: "https://sofreshsocleandetailers.com/some-custom-thing/", kind: "service" }, // no niche match
    { url: "https://sofreshsocleandetailers.com/about-us/", kind: "about" }, // not a service page — ignored
  ];
  const services = deriveServicesFromPages(sitePages, autoPack);
  const byName = new Map(services.map((s) => [s.name, s]));

  assertTrue(byName.get("Ceramic coating")?.synonyms.includes("coating") ?? false, "'/ceramic-coating/' enriched with the full Auto-pack synonym list, not just its own slug");
  assertTrue(byName.get("PPF")?.synonyms.includes("clear bra") ?? false, "'/paint-protection-film/' becomes PPF, with PPF's own synonyms");
  assertTrue(byName.get("Window tint")?.synonyms.includes("3m window film") ?? false, "'/window-tinting/' becomes Window tint");
  assertTrue(byName.get("Marine detailing")?.synonyms.includes("boat detailing") ?? false, "'/marine-detailing/' becomes Marine detailing");
  assertTrue(byName.get("Aviation detailing")?.synonyms.includes("corporate aircraft management") ?? false, "'/aviation-detailing/' becomes Aviation detailing");
  const custom = byName.get("Some Custom Thing");
  assertTrue(!!custom && custom.synonyms.length === 1 && custom.synonyms[0] === "some custom thing", `a page with no niche match falls back to its own slug, got ${JSON.stringify(custom)}`);
  assertTrue(!byName.has("About Us"), "a non-service page (kind 'about') never becomes a service");
}

console.log("product-brand words (round-6 point 3) are read as modifiers, never a place — '3m window tinting naples fl' still resolves to Naples");
{
  const gazetteer = new Map<string, GazetteerPlace[]>([["naples", [{ name: "Naples", state: "FL", population: 20114 }]]]);
  const services = [{ name: "Window tint", synonyms: ["tint", "tinting", "window tint", "window tinting", "3m window film"] }];
  const serviceSynonymWords = new Set(services.flatMap((s) => s.synonyms.flatMap((w) => w.split(" "))));
  const matches = matchPlace("3m window tinting naples fl", {
    curated: [],
    gazetteer,
    clientState: undefined,
    serviceSynonymWords,
    modifierWords: LOCAL_MODIFIER_WORDS,
  });
  assertTrue(matches.length === 1 && matches[0]?.name === "Naples", `'3m window tinting naples fl' -> only Naples, got ${JSON.stringify(matches)}`);
  assertTrue(LOCAL_MODIFIER_WORDS.has("3m") && LOCAL_MODIFIER_WORDS.has("xpel") && LOCAL_MODIFIER_WORDS.has("stek") && LOCAL_MODIFIER_WORDS.has("suntek") && LOCAL_MODIFIER_WORDS.has("fireball"), "every round-6 product-brand word is in the fixed modifier vocabulary");

  const e = enrichLocal("3m window tinting naples fl", {
    curatedPlaces: [],
    gazetteer,
    clientState: undefined,
    services,
    competitorMatcher: () => false,
    brandMatcher: () => false,
  });
  assertTrue(e.service === "Window tint", `'3m window tinting naples fl' resolves to the Window tint service, got ${e.service}`);
}

console.log("\"Other\" overflow (round-6 point 5): grid.ts surfaces the individual queries behind it, highest impressions first");
{
  const gazetteer = new Map<string, GazetteerPlace[]>([["naples", [{ name: "Naples", state: "FL", population: 20114 }]]]);
  const services = [{ name: "Ceramic coating", synonyms: ["ceramic coating"] }];
  const rows: LocalGridInput[] = [
    { query: "ceramic coating naples fl", clicks: 1, impressions: 50, position: 5 },
    { query: "detailing quote naples fl", clicks: 0, impressions: 80, position: 10 }, // no service synonym for this -> Other
    { query: "corporate aircraft management naples fl", clicks: 0, impressions: 30, position: 12 }, // Other too
  ];
  const report = buildLocalGrid(rows, [], [], [], {
    curatedPlaces: [],
    gazetteer,
    clientState: undefined,
    services,
    competitorMatcher: () => false,
    brandMatcher: () => false,
  });
  assertTrue(report.unmatchedServiceOther === 110, `Other totals 80 + 30 = 110, got ${report.unmatchedServiceOther}`);
  assertTrue(report.topOtherQueries[0]?.query === "detailing quote naples fl" && report.topOtherQueries[0]?.impressions === 80, `top Other query is the 80-impression one, got ${JSON.stringify(report.topOtherQueries[0])}`);
  assertTrue(report.topOtherQueries.length === 2, `only the two Other queries are listed, got ${report.topOtherQueries.length}`);
}

if (failures) {
  console.error(`\n${failures} failure(s).`);
  process.exit(1);
} else {
  console.log("\nall good.");
}
