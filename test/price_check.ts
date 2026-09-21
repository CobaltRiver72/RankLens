// Standalone check of the price reader (no Dexie, no DOM).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/price_check.ts
//
// The case that forced this file open: a client answered the coating-price
// question with "3 year from 1400, 5 year from 1900, matte from 900". The parser took the first number in the string — a
// warranty term — and published an AggregateOffer with a lowPrice of three
// dollars. A wrong price on a client's site is worse than no price.
import { parsePrice, offerFields, describePrice, priceProblem } from "@/lib/schema/price";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

console.log("the sentence that published three dollars");
{
  const p = parsePrice("3 year from 1400, 5 year from 1900, matte from 900");
  assert(!p.ok, "several unmarked numbers do not resolve to a price");
  assert(p.ambiguous === true, "and it is reported as ambiguous, not as 'no number here'");
  assert(p.amount === undefined, "no amount is invented");
  assert(offerFields(p) === null, "so no Offer is published");
  assert(p.raw.startsWith("3 year"), "the raw text survives regardless");
  assert(priceProblem(p).includes("several numbers"), "and the operator is told which problem it is");
}
{
  const p = parsePrice("Preferred - $600 and Premium - $900");
  assert(!p.ok && p.ambiguous === true, "two prices in one box is ambiguous, not a range");
  assert(offerFields(p) === null, "and publishes nothing");
}

console.log("ordinary prices still read");
{
  const p = parsePrice("$800");
  assert(p.ok && p.amount === 800 && p.currency === "USD", "a plain price");
  assert(offerFields(p)?.["@type"] === "Offer", "becomes an Offer");
}
{
  const p = parsePrice("800");
  assert(p.ok && p.amount === 800, "a bare number is still a price");
}
{
  const p = parsePrice("$1,200");
  assert(p.ok && p.amount === 1200, "a thousands comma is not a range separator");
}
{
  const p = parsePrice("$800–$1,500");
  assert(p.ok && p.min === 800 && p.max === 1500, "a real range");
  const f = offerFields(p);
  assert(f?.["@type"] === "AggregateOffer" && f.lowPrice === "800" && f.highPrice === "1500", "becomes an AggregateOffer");
}
{
  const p = parsePrice("from $800");
  assert(p.ok && p.from === true && p.amount === 800, "a floor is read as a floor");
  const f = offerFields(p);
  assert(f?.["@type"] === "AggregateOffer" && f.lowPrice === "800" && f.highPrice === undefined, "with no ceiling");
}
{
  const p = parsePrice("1.2k");
  assert(p.ok && p.amount === 1200, "k multiplies");
}
{
  const p = parsePrice("$150 per panel");
  assert(p.ok && p.amount === 150 && p.unit === "panel", "a unit is kept");
}

console.log("a marked number beats an unmarked one");
{
  const p = parsePrice("$1,200 for 2 doors");
  assert(p.ok && p.amount === 1200, "the dollar sign says which number is the money");
}
{
  const p = parsePrice("$1,200 for 2 doors, $600 for the rear");
  assert(!p.ok && p.ambiguous === true, "two marked numbers with no range separator stay ambiguous");
}

console.log("things that are not prices");
{
  const p = parsePrice("Call for pricing");
  assert(!p.ok && !p.ambiguous, "prose with no number is kept, not ambiguous");
  assert(priceProblem(p) === "kept, not a number", "and says so in those words");
}
{
  const p = parsePrice("");
  assert(!p.ok && priceProblem(p) === "", "an empty field is not a problem to report");
}
{
  const p = parsePrice("0");
  assert(p.ok && p.amount === 0, "zero is a real price and must not read as 'could not tell'");
}

console.log("describePrice never speaks for something it did not understand");
assert(describePrice(parsePrice("3 year from 1400, 5 year from 1900")) === "", "silent on ambiguous");
assert(describePrice(parsePrice("Call for pricing")) === "", "silent on prose");
assert(describePrice(parsePrice("$800")) !== "", "but speaks when it did understand");

console.log(failures === 0 ? "\nAll price checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
