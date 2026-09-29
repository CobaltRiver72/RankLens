// Standalone check of src/lib/local/matchPlace.ts (no Dexie, no DOM, no real
// gazetteer — hand-built fixture data standing in for a Census gazetteer
// slice and a client's curated place list).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_match_check.ts
//
// This pins the round-5 spec's disambiguation guardrail: real place names
// that are also ordinary words in this industry ("Mobile" AL vs. "mobile
// detailing", "Marine" MN/IL vs. a marine-detailing service, "Naples" FL vs.
// NY) must never be mis-tagged for a client who obviously doesn't mean them,
// while a genuinely different, explicitly-stated place ("naples ny") still
// resolves correctly — the fix is per-query evidence, not a blocklist.
import { matchPlace, type GazetteerPlace, type CuratedPlace, type MatchPlaceOptions } from "../src/lib/local/matchPlace";
import { LOCAL_MODIFIER_WORDS } from "../src/lib/local/modifiers";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

// A fixture standing in for the Census gazetteer slice fetched for a Florida
// client (see the plan's §B2 /api/places/for-client) — deliberately including
// the real-world collisions the spec calls out.
const GAZETTEER = new Map<string, GazetteerPlace[]>([
  ["naples", [{ name: "Naples", state: "FL" }, { name: "Naples", state: "NY" }]],
  ["mobile", [{ name: "Mobile", state: "AL" }]],
  ["marine", [{ name: "Marine", state: "MN" }, { name: "Marine", state: "IL" }]],
  ["fort myers", [{ name: "Fort Myers", state: "FL" }]],
  ["west palm beach", [{ name: "West Palm Beach", state: "FL" }]],
  ["clearwater", [{ name: "Clearwater", state: "FL" }]],
]);

// SFSC's own curated place list (Step 1) — a subset of its real service-area
// cities; always wins over the gazetteer, no state needed.
const CURATED: CuratedPlace[] = [
  { name: "Estero", region: "FL" },
  { name: "Bonita Springs", region: "FL" },
  { name: "Fort Myers", region: "FL" },
];

// SFSC's service synonym groups (Step 3), flattened to words — part of the guard.
const SERVICE_WORDS = new Set([
  "ppf", "clear", "bra", "paint", "protection", "film",
  "tint", "tinting", "window", "auto", "3m",
  "ceramic", "coating", "coatings",
  "detailing", "detail", "car", "interior", "exterior",
]);

const opts: MatchPlaceOptions = {
  curated: CURATED,
  gazetteer: GAZETTEER,
  clientState: "FL",
  serviceSynonymWords: SERVICE_WORDS,
  modifierWords: LOCAL_MODIFIER_WORDS,
};

const first = (q: string) => matchPlace(q, opts)[0];
const names = (q: string) => matchPlace(q, opts).map((m) => `${m.name}, ${m.region ?? "?"}`);

console.log("the literal acceptance test: 'mobile' is a modifier, never Mobile AL");
{
  const m = matchPlace("mobile detailing naples fl", opts);
  assert(m.length === 1, `exactly one place found in 'mobile detailing naples fl', got ${m.length}`);
  assert(m[0]?.name === "Naples" && m[0]?.region === "FL", `place is Naples, FL, got ${JSON.stringify(m[0])}`);
}

console.log("an explicit state still rescues a guarded word — a client who really means Mobile, AL");
{
  const m = matchPlace("mobile detailing mobile al", opts);
  assert(m.length === 1, `exactly one place found, got ${m.length}: ${JSON.stringify(m)}`);
  assert(m[0]?.name === "Mobile" && m[0]?.region === "AL", `place is Mobile, AL, got ${JSON.stringify(m[0])}`);
}

console.log("a bare modifier/service word with no state attached is never a place");
assert(matchPlace("mobile detailing", opts).length === 0, "'mobile detailing' alone finds no place");

console.log("Marine (MN/IL) is never offered to a Florida client with no MN/IL adjacency");
assert(matchPlace("marine detailing service", opts).length === 0, "'marine' does not resolve for an FL client");

console.log("Naples (FL) is preferred for the client's own state, with no state word needed");
assert(first("naples ceramic coating")?.name === "Naples", "'naples ceramic coating'");
assert(first("naples ceramic coating")?.region === "FL", "resolves to FL, the client's own state");

console.log("an explicitly different state is still honored — the searcher said so");
{
  const m = first("naples ny");
  assert(m?.name === "Naples" && m?.region === "NY", `'naples ny' -> Naples, NY, got ${JSON.stringify(m)}`);
}

console.log("'in <city>' and a bare city resolve identically (stopword, not a state)");
assert(first("ceramic coating in naples")?.region === "FL", "'in naples' still finds Naples, FL");
assert(
  JSON.stringify(names("ceramic coating in naples")) === JSON.stringify(names("ceramic coating naples")),
  "'in naples' and 'naples' produce the same match",
);

console.log("the acceptance-criteria query strings");
assert(first("estero ceramic coating")?.name === "Estero", "'estero ceramic coating'");
assert(first("window tinting estero")?.name === "Estero", "'window tinting estero' — place not at the end");
assert(first("naples ceramic coating")?.name === "Naples", "'naples ceramic coating'");
assert(first("auto detailing naples")?.name === "Naples", "'auto detailing naples'");
{
  const m = first("ceramic coating naples florida");
  assert(m?.name === "Naples" && m?.region === "FL", `'ceramic coating naples florida' -> Naples, FL, got ${JSON.stringify(m)}`);
}

console.log("the curated list wins outright, anywhere in the query, with no state");
assert(first("bonita springs ceramic coating")?.name === "Bonita Springs", "'bonita springs ceramic coating'");
assert(matchPlace("bonita springs ceramic coating", opts)[0]?.matchedVia === "curated", "matched via curated, not the gazetteer");

console.log("a multi-word gazetteer place, with an explicit trailing state, is taken whole");
{
  const m = first("plumber west palm beach fl");
  assert(m?.name === "West Palm Beach" && m?.region === "FL", `got ${JSON.stringify(m)}`);
}

console.log("two places in one query are both found, and don't overlap each other's words");
{
  const m = matchPlace("estero ceramic coating and naples ceramic coating", opts);
  assert(m.length === 2, `expected 2 places, got ${m.length}: ${JSON.stringify(m)}`);
  assert(m[0]?.name === "Estero" && m[1]?.name === "Naples", `expected [Estero, Naples] in order, got ${JSON.stringify(m.map((x) => x.name))}`);
}

console.log("zero manual setup: no curated list, no known client state (round-5 report: the common case, not the exception)");
{
  // "Estero" only ever appeared via the curated list above — add it to the
  // gazetteer directly (nationally unambiguous: FL only), the way the real
  // Census data actually has it, so this exercises the gazetteer path.
  const nationalGazetteer = new Map(GAZETTEER);
  nationalGazetteer.set("estero", [{ name: "Estero", state: "FL" }]);
  const zeroSetup: MatchPlaceOptions = { ...opts, curated: [], gazetteer: nationalGazetteer, clientState: undefined };
  // A name that exists in exactly one state nationwide still resolves — no
  // ambiguity to have a client-state opinion about.
  const estero = matchPlace("estero ceramic coating", zeroSetup)[0];
  assert(estero?.name === "Estero" && estero?.region === "FL", `'estero ceramic coating' with zero setup -> Estero, FL, got ${JSON.stringify(estero)}`);
  // An explicit state in the query needs no client state either.
  const naples = matchPlace("ceramic coating naples, fl", zeroSetup)[0];
  assert(naples?.name === "Naples" && naples?.region === "FL", `'ceramic coating naples, fl' with zero setup -> Naples, FL, got ${JSON.stringify(naples)}`);
  // A name that exists in several states, with no state given and no known
  // client state, stays unmatched — under-detect, not a guess.
  assert(matchPlace("marine detailing", zeroSetup).length === 0, "'marine' (MN/IL) with zero setup still finds no place — nothing to disambiguate with");
}

if (failures) {
  console.error(`\n${failures} failure(s).`);
  process.exit(1);
} else {
  console.log("\nall good.");
}
