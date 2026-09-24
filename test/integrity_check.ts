// Standalone check of the spam-query classifier (no Dexie, no network).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/integrity_check.ts
//
// The whole detector rests on two rules and both are easy to get wrong:
// a query must be FOREIGN to the business before a spam word means anything,
// and a spam word matches only at the EDGES of a token. Without the second,
// "photo" contains "toto" and every photo-gallery query on 35 sites reads as
// Indonesian gambling spam.
import { classifyQuery, familyOf, tokens } from "@/lib/integrity/classify";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

// An invented window-tint shop, with the shape knownVocabulary builds from a
// record and the site's own URL slugs. Invented on purpose: a test fixture is
// committed to git and no real client belongs there.
const VOCAB = new Set(
  tokens(
    "brightline auto styling window tinting ceramic coating paint protection film ppf " +
      "riverton lakeside county detailing wraps headlight",
  ),
);

console.log("the case this was written for");
{
  const r = classifyQuery("arwahtoto", VOCAB);
  assert(r.foreign && r.family === "gambling", "'arwahtoto' is foreign and names gambling");
}
{
  const r = classifyQuery("arwahtoto login link alternatif", VOCAB);
  assert(r.foreign && r.family === "gambling", "a multi-word spam query still lands");
}

console.log("ordinary automotive queries must never raise a compromise alarm");
// Every one of these was a real false positive found in review. A shop that
// sees a red "your site is serving gambling spam" banner over a query about
// brake rotors switches the feature off, and then it is not watching on the
// day it matters.
for (const q of [
  "slotted rotors",
  "drilled slotted rotors",
  "ford escort",
  "escort radar detector",
  "replica wheels",
  "nexus wheels",
  "poker run sponsorship",
  "ambient lighting install",
  "photo gallery of our work",
]) {
  const r = classifyQuery(q, VOCAB);
  assert(!r.family, `'${q}' names no spam vertical (got ${r.family ?? "none"})`);
}

console.log("a spam word inside an ordinary English word must not fire");
assert(familyOf("photo") === undefined, "'photo' does not name gambling (contains 'toto' mid-word)");
assert(familyOf("slotted") === undefined, "'slotted' is brake vocabulary, not gambling — 'slot' is exact-token only");
assert(familyOf("escort") === undefined, "'escort' is a Ford, and is not in the list at all any more");
assert(familyOf("replica") === undefined, "'replica' is an aftermarket wheel category");
assert(familyOf("nexus") === undefined, "'nexus' is a wheel brand and a travel card");
assert(familyOf("slot") === "gambling", "but the bare word still counts");
assert(familyOf("photos") === undefined, "'photos' does not either");
assert(familyOf("alphabet") === undefined, "'alphabet' does not name gambling (ends in 'bet')");
assert(familyOf("protocol") === undefined, "'protocol' is not a spam word");
{
  const r = classifyQuery("photo gallery", VOCAB);
  assert(r.foreign && !r.family, "an unknown-but-innocent query is foreign with no family — a warning at most");
}

console.log("edges are where spam actually joins words");
assert(familyOf("arwahtoto") === "gambling", "suffix match");
assert(familyOf("slotgacor") === "gambling", "prefix match");
assert(familyOf("situstogel") === "gambling", "prefix match on a second family term");
assert(familyOf("viagra") === "pharma", "an exact token still matches");

console.log("a real query about this business is never foreign, spam word or not");
for (const q of [
  "casino window tinting riverton",
  "ford escort window tint",
  "how much does ceramic coating cost",
  "xpel ppf near me",
  "best window tint shop open today",
  "tesla model 3 tint price",
]) {
  assert(!classifyQuery(q, VOCAB).foreign, `'${q}' is recognised as this business's own traffic`);
}

console.log("a query of nothing but generic words says nothing either way");
assert(!classifyQuery("near me", VOCAB).foreign, "'near me' is not evidence of anything");
assert(!classifyQuery("best price today", VOCAB).foreign, "'best price today' is not evidence of anything");

console.log("a generic word does not vouch for a distinctive spam word");
// The WordPress pharma hack ranks for exactly these, and every one of them
// used to pass because "cheap", "price" or "cost" is ordinary search English.
for (const q of ["cheap viagra", "viagra price", "buy viagra online cheap", "cialis cost", "best situstogel"]) {
  const r = classifyQuery(q, VOCAB);
  assert(r.foreign && !!r.family, `'${q}' is foreign and names a vertical (got ${JSON.stringify(r)})`);
}
{
  const r = classifyQuery("viagra riverton", VOCAB);
  assert(!r.foreign, "but a word this business really uses still clears the query");
}
{
  // The exact-list words keep the strict rule: they are live English.
  const r = classifyQuery("slot car track", VOCAB);
  assert(!r.family, `'slot car track' names no vertical (got ${r.family ?? "none"})`);
}

console.log("a real town the edge rule would misread");
assert(familyOf("totowa") === undefined, "'totowa' (NJ) is not gambling, though it starts with 'toto'");
assert(!classifyQuery("totowa nj", VOCAB).family, "'totowa nj' names no vertical");
assert(familyOf("totomacau") === "gambling", "while real 'toto' spam still edge-matches");

console.log("empty and junk input");
assert(!classifyQuery("", VOCAB).foreign, "an empty query is not foreign");
assert(!classifyQuery("   ", VOCAB).foreign, "whitespace is not foreign");

console.log(failures === 0 ? "\nAll integrity checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
