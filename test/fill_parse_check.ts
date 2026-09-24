// Standalone check of the intake answer parsers (no Dexie, no DOM).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/fill_parse_check.ts
//
// This is the file that can publish something false on a client's site, so
// every case below is either a shape that must parse exactly or a shape that
// must be REFUSED. Refusing is the safe answer and there is no middle tier
// where it tries its best. The strings are invented but keep the real shapes.
import { parseNamedPrices, parseNamedWarranties, parseTierNames, parseProductLines, parseLabelledPackages, mergeTiers } from "@/lib/client/fillParse";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) { console.error("  FAIL:", msg); failures++; } else { console.log("  ok:", msg); }
}
const names = (t: { name: string }[] | undefined) => (t ?? []).map((x) => x.name).join("|");

console.log("named prices");
{
  const r = parseNamedPrices("Standard - $600 and Deluxe - $900");
  assert(names(r) === "Standard|Deluxe", `two tiers named (got ${names(r)})`);
  assert(r?.[0].price === "$600" && r?.[1].price === "$900", "with their prices");
}
{
  const r = parseNamedPrices("Bronze: $450, Silver: $700, Gold: $1,200");
  assert(names(r) === "Bronze|Silver|Gold", "colon-and-comma form");
  assert(r?.[2].price === "$1,200", "thousands separator kept as written");
}

console.log("…and the sentence that must NOT parse as prices");
for (const s of [
  "3 year from 1400, 5 year from 1900, matte from 900",
  "Call for pricing",
  "Depends on the vehicle",
  "More than one of these",
]) {
  assert(parseNamedPrices(s) === undefined, `'${s}' yields no tiers`);
}
assert(parseNamedPrices("Standard - 600 and Deluxe - 900") === undefined, "numbers nobody marked as money are not prices");

console.log("an add-on line keeps the whole name, brackets and all");
{
  const r = parseNamedPrices("Headlight Pair: $200 Rocker Panels: $600 Wear and Tear Package (Door edge guards, Door cups, Door sills): $290");
  assert(names(r) === "Headlight Pair|Rocker Panels|Wear and Tear Package (Door edge guards, Door cups, Door sills)",
    `three add-ons with their full names (got ${names(r)})`);
  assert(r?.[2].price === "$290", "and the last price");
}
{
  const r = parseNamedPrices("Two Front Windows — $120, Full Vehicle — $350");
  assert(names(r) === "Two Front Windows|Full Vehicle", "em-dash separator");
}

console.log("packages written out as prose");
{
  const r = parseLabelledPackages("Premium Package: This package includes a full front covering the hood, fenders and bumper. Preferred Package: This package offers a partial front only. Full Body Package: This package covers all painted surfaces.");
  assert(names(r) === "Premium Package|Preferred Package|Full Body Package", `three packages named (got ${names(r)})`);
  assert((r?.[0].notes ?? "").startsWith("This package includes"), "each keeps its own description");
  assert((r?.[2].notes ?? "").includes("all painted surfaces"), "including the last one");
}
assert(parseLabelledPackages("Premium Package: covers the hood.") === undefined, "one label is a sentence, not a list");
assert(parseLabelledPackages("We offer a few things: tint, ppf and coating.") === undefined, "an ordinary colon is not a package label");

console.log("named warranties");
{
  const r = parseNamedWarranties("4 Years on Standard and 8 year on Deluxe");
  assert(names(r) === "Standard|Deluxe", `tiers named (got ${names(r)})`);
  assert(r?.[0].warranty?.startsWith("4") && r?.[1].warranty?.startsWith("8"), "with their terms");
}
assert(parseNamedWarranties("Lifetime warranty") === undefined, "a flat warranty names no tier");
assert(parseNamedWarranties("10 Year Warranty") === undefined, "nor does a bare term");

console.log("tier names");
assert((parseTierNames("Both Standard and Deluxe") ?? []).join("|") === "Standard|Deluxe", "'Both X and Y'");
assert((parseTierNames("Full Vehicle,Two Doors, ") ?? []).join("|") === "Full Vehicle|Two Doors", "comma list with trailing junk");
assert((parseTierNames("Both 3-Year and 5-Year") ?? []).join("|") === "3-Year|5-Year", "names that are durations");
assert(parseTierNames("Premium Package: This package includes a full front covering the hood, fenders and bumper.") === undefined, "prose with commas is refused");
assert(parseTierNames("Standard") === undefined, "a single name is not a list");
assert(parseTierNames("n/a") === undefined, "noise is refused");
assert(parseTierNames("Both Standard and Standard") === undefined, "a repeated name means it was misread");

console.log("product lines");
{
  const r = parseProductLines("Incognito X (Limited Lifetime Warranty), Stärke (10-Year Warranty), Smōk (5-Year Warranty, tinted)");
  assert((r ?? []).join("|") === "Incognito X|Stärke|Smōk", `names kept, parentheticals dropped (got ${(r ?? []).join("|")})`);
}
{
  const r = parseProductLines("Autobahn i3+, Ceramic i3, Black Ceramic");
  assert((r ?? []).join("|") === "Autobahn i3+|Ceramic i3|Black Ceramic", "plain list");
}
assert(parseProductLines("More than one of these") === undefined, "a multiple-choice answer is not a product list");

console.log("merging what several answers say");
{
  const m = mergeTiers({
    prices: parseNamedPrices("Standard - $600 and Deluxe - $900"),
    names: parseTierNames("Both Standard and Deluxe"),
    warranties: parseNamedWarranties("4 Years on Standard and 8 year on Deluxe"),
  });
  assert(m.tiers.length === 2, "two tiers, not four — the same tier from two answers is one row");
  assert(m.tiers[0].price === "$600" && m.tiers[0].warranty?.startsWith("4"), "price and warranty land on the same tier");
  assert(m.unmatchedWarranties.length === 0, "nothing left over");
}
{
  // The real PPF shape: packages described in prose, one warranty for all.
  const m = mergeTiers({
    described: parseLabelledPackages("Premium Package: full front. Preferred Package: partial front. Full Body Package: everything."),
    flatWarranty: "10 Year Warranty",
  });
  assert(m.tiers.length === 3, "three packages became three tiers");
  assert(m.tiers.every((t) => t.warranty === "10 Year Warranty"), "and the single warranty covers each");
  assert((m.tiers[0].notes ?? "").length > 0, "descriptions survive the merge");
}
{
  const m = mergeTiers({ names: ["Full Vehicle", "Two Doors"], flatWarranty: "Lifetime warranty" });
  assert(m.tiers.every((t) => t.warranty === "Lifetime warranty"), "one warranty covers every tier when none has its own");
}
{
  const m = mergeTiers({
    prices: parseNamedPrices("Standard - $600"),
    warranties: parseNamedWarranties("8 year on Deluxe"),
  });
  assert(m.tiers.length === 1 && m.tiers[0].name === "Standard", "a warranty does not invent the tier it names");
  assert(m.unmatchedWarranties.length === 1, "it is handed back for the operator instead");
}
{
  const m = mergeTiers({
    prices: [{ name: "Standard", price: "$600" }],
    warranties: [{ name: "Standard", warranty: "4 years" }],
    flatWarranty: "Lifetime",
  });
  assert(m.tiers[0].warranty === "4 years", "a specific warranty is never overwritten by the general one");
}

console.log(failures === 0 ? "\nAll fill-parse checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
