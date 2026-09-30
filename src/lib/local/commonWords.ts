// ---------------------------------------------------------------------------
// English words that also happen to be a US place name in the Census
// gazetteer — real production testing on SFSC found the nationwide-
// unambiguous fallback in matchPlace.ts turning these into false "cities":
// "paint protection film naples, fl" losing 627 impressions to Protection,
// KS; "marine detailing estero fl" losing 503 to Marine, IL; "how much is
// car detailing" becoming a city called How, WI; plus Jet OK, Standard IL,
// Range OH, Drain OR, Between GA, Marks MS, Commercial NJ, Sun LA, House NM,
// Springs NY, Will IL, Winter WI, Spray OR, Dash ND, Shade PA, Island KY,
// Armour SD.
//
// A word here is NEVER a place on its own (the nationwide-unambiguous
// fallback in matchPlace.ts's rule (a) refuses it) — it only counts with an
// explicit state right after it ("protection ks" still resolves, if that is
// really what was typed) or if it is on the client's own curated place list.
//
// Deliberately scoped to exactly the words real query data has produced false
// positives from, not a general dictionary: several of these ("springs",
// "winter", "island") are also the second half of real, well-known city names
// ("Winter Springs, FL"). The guard this list feeds only rejects a SPAN whose
// EVERY word is a common word, so a two-word name is only at risk when BOTH
// halves are on this list — a real risk this narrow list accepts, per the
// report's own instruction, rather than growing the list speculatively and
// risking new collateral damage the report never asked for. The curated
// place list (rule c, unconditional) is the escape hatch for any real city
// this guard is too strict for.
//
// A second real-data pass (after adding the population floor, rule 3) found
// one more: "clay bar detailing"/"clay bar" losing impressions to Clay, AL —
// a real town, but at 10,198 people it clears the 10,000 floor by so little
// that it isn't worth raising the floor over. Everything else that pass found
// (Hull, GA at 248; Manor and Day, both unincorporated CDPs with no Census
// population estimate at all) is already excluded by the floor itself.
// ---------------------------------------------------------------------------

export const COMMON_PLACE_WORDS: Set<string> = new Set([
  "protection", "marine", "how", "jet", "standard", "range", "drain", "between",
  "marks", "commercial", "sun", "house", "springs", "will", "winter", "spray",
  "dash", "shade", "island", "armour", "clay",
]);
