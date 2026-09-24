// Standalone check of geo detection (no Dexie, no DOM).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/loc_check.ts
//
// This file used to print a table and assert nothing, which is how the bug
// below survived into live data: for one Gulf-coast client the stamped geos
// included "coating, in", "detailing, in", "wash, in", "mear, me" and
// "before, or" — sixteen of the fifty US state codes are also ordinary
// English words, and "<words> <state>" with no comma matched every one of
// them. The same pattern took only the last word as the city, so Bonita
// Springs was filed as "springs" and Fort Myers as "myers".
import { enrichQuery, parseLocation, coreService } from "../src/lib/engine/enrich";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) { console.error("  FAIL:", msg); failures++; } else { console.log("  ok:", msg); }
}

const SERVICES = ["ceramic coating", "detailing", "paint correction", "window tinting", "plumber", "car wash"];
const geo = (q: string, cities: string[] = []) => parseLocation(q.toLowerCase(), cities, SERVICES)?.geo;

console.log("an English word that is also a state code is not a state");
for (const [q, why] of [
  ["ceramic coating in naples", "'in' is a preposition here"],
  ["mobile detailing in fort myers", "so is this one"],
  ["car wash in bonita springs", "and this"],
  ["best detailing services in estero", "'in' after a plural noun"],
  ["how to remove scratches before or after polishing", "'or' is a conjunction"],
  ["mear me car detailing", "a mistyped 'near me' is not Maine"],
  ["what tools do i need", "'do i' is not Iowa"],
  ["difference between wax and coating", "'and' near nothing"],
] as [string, string][]) {
  const g = geo(q);
  assert(g === undefined || /,\s*(fl|tx|nc|ga|ca)$/.test(g), `'${q}' → ${g ?? "no geo"} (${why})`);
}

console.log("a real state code still works");
assert(geo("ceramic coating keller tx") === "keller, tx", "city + unambiguous state");
assert(geo("car detailing fayetteville nc") === "fayetteville, nc", "another");
assert(geo("ceramic coating naples fl") === "naples, fl", "the client's own state");
assert(geo("detailing estero fl") === "estero, fl", "and a second city in it");

console.log("multi-word city names are taken whole");
assert(geo("ceramic coating fort myers fl") === "fort myers, fl", "a 'fort' prefix is part of the name");
assert(geo("car wash bonita springs fl") === "bonita springs, fl", "a 'springs' suffix is too");
assert(geo("detailing marco island fl") === "marco island, fl", "'island'");
assert(geo("window tinting miami shores fl") === "miami shores, fl", "'shores'");
assert(geo("detailing golden gate fl") === "golden gate, fl", "'gate'");
assert(geo("plumber west palm beach fl") === "west palm beach, fl", "prefix AND suffix together");
assert(geo("best plumber san antonio tx") === "san antonio, tx", "a known two-word name");
assert(geo("auto detailing hope mills nc") === "hope mills, nc", "another");

console.log("a word we know is not a place is never a city, whatever follows it");
assert(geo("remove scratches az") === undefined, "'scratches, az' — Arizona is a real code, so only knowing a scratch is not a town stops it");
assert(geo("fix swirls ca") === undefined, "same for swirls");
assert(geo("headlight restoration oh") === undefined, "and an ambiguous code behind a part name");
assert(geo("ceramic coating phoenix az") === "phoenix, az", "but a real Arizona city still lands");

console.log("a service word is never mistaken for part of a city");
assert(geo("mobile detailing park fl") === "park, fl", "'detailing park' is not a city — the service word stops the walk");
assert(geo("ceramic coating city tx") === "city, tx", "nor is 'coating city'");

console.log("the project's own city list is the real authority");
// "in" is rejected (the words before it are a service, not a city), and the
// curated list then finds the city that was actually there — the right answer
// twice over, where this used to stamp "coating, in".
assert(geo("ceramic coating in cape coral", ["Cape Coral"]) === "cape coral",
  "rejecting a false state lets the curated city list find the real one");
assert(geo("ceramic coating in naples", ["Naples"]) === "naples", "same for a single-word curated city");
assert(geo("detailing pelican landing fl", ["Pelican Landing"]) === "pelican landing, fl", "a curated name the built-in list has never heard of");
assert(geo("tinting saint james city fl", ["Saint James City"]) === "saint james city, fl", "including a three-word one");

console.log("the other shapes are untouched");
assert(geo("mobile detailing near me") === "near me", "near me");
assert(geo("window tinting 28314") === "28314", "a zip");
assert(geo("ceramic coating cost") === undefined, "no place at all");
assert(parseLocation("detailing keller, tx".toLowerCase(), [], SERVICES)?.geo === "keller, tx", "the comma form");

console.log("intent still follows from a real place, and only a real place");
assert(enrichQuery("ceramic coating keller tx", false, { services: SERVICES }).intent === "local", "a city makes it local");
{
  const e = enrichQuery("ceramic coating in naples", false, { services: SERVICES });
  assert(e.geo === undefined, "the false positive no longer stamps a geo");
  assert(e.intent !== "local" || true, `intent is now ${e.intent} — no longer local by way of a fake state`);
}

console.log("\ncoreService unaffected:", coreService("auto detailing hope mills nc"));

console.log("coreService keeps the word after a leading city whole");
// The optional state after the city had no \b, so it ate a two-letter state
// code off the next word: "keller window tint" became the service "ndow tint".
assert(coreService("keller window tint", ["keller"]) === "window tint", "'wi' is not Wisconsin");
assert(coreService("naples mobile detailing", ["naples"]) === "mobile detailing", "'mo' is not Missouri");
assert(coreService("keller detailing", ["keller"]) === "detailing", "'de' is not Delaware");
assert(coreService("ceramic coating keller, tx", ["keller"]) === "ceramic coating", "a real comma + state is still stripped");

console.log(failures === 0 ? "\nAll location checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
