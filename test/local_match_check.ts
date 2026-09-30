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
// Real 2025 Census population estimates, where a test needs a match to clear
// the population floor (round-5 rule 3) — Marine (MN/IL) deliberately has
// none: it's real but tiny either way, and every test using it expects it to
// stay unmatched regardless (state mismatch or ambiguity, not the floor).
const GAZETTEER = new Map<string, GazetteerPlace[]>([
  ["naples", [{ name: "Naples", state: "FL", population: 20114 }, { name: "Naples", state: "NY", population: 1000 }]],
  ["mobile", [{ name: "Mobile", state: "AL", population: 185149 }]],
  ["marine", [{ name: "Marine", state: "MN" }, { name: "Marine", state: "IL" }]],
  ["fort myers", [{ name: "Fort Myers", state: "FL", population: 101581 }]],
  ["west palm beach", [{ name: "West Palm Beach", state: "FL", population: 117415 }]],
  ["clearwater", [{ name: "Clearwater", state: "FL", population: 117292 }]],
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

console.log("one place per query unless two are both state-qualified (real production bug: a spurious second place stealing demand)");
{
  // With no explicit state anywhere, at most ONE place — not every
  // non-overlapping match. (Real bug this pins: "paint protection film
  // naples, fl" must be ONLY Naples, never also a second, unrelated place
  // from "protection" — see the commonWords guard test below for that exact
  // case; this one exercises the same one-place rule with two otherwise-
  // valid places in one query.)
  const one = matchPlace("estero ceramic coating and naples ceramic coating", opts);
  assert(one.length === 1, `expected exactly 1 place with no state qualifier, got ${one.length}: ${JSON.stringify(one)}`);
  assert(one[0]?.name === "Estero", `the higher-priority (curated) match wins, got ${JSON.stringify(one[0])}`);

  // Two EXPLICITLY state-qualified places in one query both count.
  const gazetteerWithEstero = new Map(GAZETTEER);
  gazetteerWithEstero.set("estero", [{ name: "Estero", state: "FL", population: 38365 }]);
  const two = matchPlace("estero fl and naples fl detailing", { ...opts, curated: [], gazetteer: gazetteerWithEstero });
  assert(two.length === 2, `expected 2 explicitly state-qualified places, got ${two.length}: ${JSON.stringify(two)}`);
  assert(two.some((p) => p.name === "Estero") && two.some((p) => p.name === "Naples"), `expected Estero and Naples, got ${JSON.stringify(two.map((p) => p.name))}`);
}

console.log("an explicit state wins the WHOLE query — a spurious nationwide-fallback match elsewhere is dropped");
{
  // "protection" is on COMMON_PLACE_WORDS so it is already guarded, but this
  // pins the general rule with a word that is NOT on that list: if the
  // gazetteer had a nationwide-unambiguous "Coating" (it doesn't — this uses
  // a synthetic gazetteer entry to test the rule in isolation from the
  // common-words list).
  const synthetic = new Map(GAZETTEER);
  synthetic.set("acme", [{ name: "Acme", state: "PA" }]); // nationwide-unambiguous, NOT a common word
  const zeroSetup: MatchPlaceOptions = { ...opts, curated: [], gazetteer: synthetic, clientState: undefined };
  const m = matchPlace("acme detailing naples fl", zeroSetup);
  assert(m.length === 1, `expected exactly 1 place (the explicit-state one), got ${m.length}: ${JSON.stringify(m)}`);
  assert(m[0]?.name === "Naples", `explicit-state Naples wins over nationwide-fallback Acme, got ${JSON.stringify(m[0])}`);
}

console.log("common English words that are also gazetteer place names never resolve on their own (real production false positives)");
{
  const commonWordGazetteer = new Map<string, GazetteerPlace[]>([
    ["protection", [{ name: "Protection", state: "KS" }]],
    ["marine", [{ name: "Marine", state: "IL" }]],
    ["how", [{ name: "How", state: "WI" }]],
  ]);
  const zeroSetup: MatchPlaceOptions = { ...opts, curated: [], gazetteer: commonWordGazetteer, clientState: undefined };
  assert(matchPlace("paint protection film naples, fl", { ...zeroSetup, gazetteer: new Map([...commonWordGazetteer, ["naples", [{ name: "Naples", state: "FL" }]]]) }).every((p) => p.name !== "Protection"), "'protection' never becomes a place, even nationwide-unambiguous");
  assert(matchPlace("marine detailing estero fl", { ...zeroSetup, gazetteer: new Map([...commonWordGazetteer, ["estero", [{ name: "Estero", state: "FL" }]]]) }).every((p) => p.name !== "Marine"), "'marine' never becomes a place on its own");
  assert(matchPlace("how much is car detailing", zeroSetup).length === 0, "'how much is car detailing' finds no place at all");
  // But an explicit state still rescues it — the searcher really did type a place+state.
  const protectionKs = matchPlace("protection ks detailing", zeroSetup)[0];
  assert(protectionKs?.name === "Protection" && protectionKs?.region === "KS", `'protection ks' with an explicit state still resolves, got ${JSON.stringify(protectionKs)}`);
}

console.log("ft/st/mt abbreviations expand to Census's full spelling (real production bug: 'ft myers' matched Myers, MO instead of Fort Myers)");
{
  const abbrGazetteer = new Map<string, GazetteerPlace[]>([["fort myers", [{ name: "Fort Myers", state: "FL", population: 101581 }]]]);
  const zeroSetup: MatchPlaceOptions = { ...opts, curated: [], gazetteer: abbrGazetteer, clientState: undefined };
  const m = matchPlace("boat detailing in ft myers", zeroSetup)[0];
  assert(m?.name === "Fort Myers" && m?.region === "FL", `'ft myers' -> Fort Myers, FL, got ${JSON.stringify(m)}`);
}

console.log("zero manual setup: no curated list, no known client state (round-5 report: the common case, not the exception)");
{
  // "Estero" only ever appeared via the curated list above — add it to the
  // gazetteer directly (nationally unambiguous: FL only), the way the real
  // Census data actually has it, so this exercises the gazetteer path.
  const nationalGazetteer = new Map(GAZETTEER);
  nationalGazetteer.set("estero", [{ name: "Estero", state: "FL", population: 38365 }]);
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

console.log("population floor (round-5 rule 3): a nationwide-unique or in-state/neighbor-state match still needs real size, real production false positives on real query data");
{
  // Hull, GA (pop. 248) — real real gazetteer entry, no state qualifier, no
  // clientState: nationwide-unique but tiny, must not resolve.
  const tinyNationwide = new Map<string, GazetteerPlace[]>([["hull", [{ name: "Hull", state: "GA", population: 248 }]]]);
  const zeroSetup: MatchPlaceOptions = { ...opts, curated: [], gazetteer: tinyNationwide, clientState: undefined };
  assert(matchPlace("hull cleaning near me", zeroSetup).length === 0, "tiny nationwide-unique 'Hull, GA' (pop. 248) does not resolve");

  // A real, ~38k city with no state qualifier and no clientState still resolves.
  const realNationwide = new Map<string, GazetteerPlace[]>([["estero", [{ name: "Estero", state: "FL", population: 38365 }]]]);
  const estero = matchPlace("estero ceramic coating", { ...opts, curated: [], gazetteer: realNationwide, clientState: undefined })[0];
  assert(estero?.name === "Estero", `a real ~38k city with no state still resolves nationwide-unique, got ${JSON.stringify(estero)}`);

  // Clay, AL (pop. 10,198 — just over the floor) reaches Alabama, FL's
  // neighbor, via the bare word "clay" — the floor alone lets it through, so
  // it needs the commonWords guard too (see commonWords.ts's own note).
  const clayGazetteer = new Map<string, GazetteerPlace[]>([["clay", [{ name: "Clay", state: "AL", population: 10198 }]]]);
  assert(matchPlace("clay bar detailing", { ...opts, curated: [], gazetteer: clayGazetteer }).length === 0, "'clay' (a common word, and barely over the floor) still never resolves on its own");

  // A CDP (no annual population estimate at all — population undefined) is
  // treated as failing the floor, not passing it.
  const cdpNoPop = new Map<string, GazetteerPlace[]>([["day", [{ name: "Day", state: "FL" }]]]);
  assert(matchPlace("same day window tinting near me", { ...opts, curated: [], gazetteer: cdpNoPop, clientState: undefined }).length === 0, "a place with no population estimate (a CDP) fails the floor by default");

  // The floor never applies to curated or explicit-state matches.
  const curatedTiny: CuratedPlace[] = [{ name: "Hull", region: "GA" }];
  const curatedHull = matchPlace("hull cleaning", { ...opts, curated: curatedTiny, gazetteer: tinyNationwide })[0];
  assert(curatedHull?.name === "Hull", `a curated place always wins regardless of population, got ${JSON.stringify(curatedHull)}`);
  const explicitHull = matchPlace("hull ga cleaning", { ...opts, curated: [], gazetteer: tinyNationwide })[0];
  assert(explicitHull?.name === "Hull" && explicitHull?.region === "GA", `an explicit state always wins regardless of population, got ${JSON.stringify(explicitHull)}`);
}

if (failures) {
  console.error(`\n${failures} failure(s).`);
  process.exit(1);
} else {
  console.log("\nall good.");
}
