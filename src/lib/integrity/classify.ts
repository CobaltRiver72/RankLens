// ---------------------------------------------------------------------------
// Deciding whether a search query has anything to do with a business.
//
// Split out from the check itself so it can be tested without a database: the
// whole detector rests on two rules that are easy to get subtly wrong, and
// both are pure string work.
//
// RULE ONE: a spam word means nothing until the query is FOREIGN. "casino
// window tinting" is a real query for a real shop near a real casino.
//
// RULE TWO: a spam word matches only at the EDGES of a token. Spam
// concatenates — "arwahtoto", "slotgacor", "situstogel" — while English hides
// the same strings in the middle of innocent words. Without this rule "photo"
// contains "toto" and every photo-gallery query on 35 sites reads as
// Indonesian gambling spam.
// ---------------------------------------------------------------------------

// --- what counts as a spam vertical -----------------------------------------

/**
 * Words that name a spam vertical.
 *
 * A SEED, not a fence. It catches the families that are actually being injected
 * into small-business WordPress today — Indonesian-language gambling above all,
 * which is what hit this client — and it will not catch whatever the next one
 * is. The cluster rule below is what catches that, and this list is what makes
 * the first hit unmistakable rather than merely suspicious.
 *
 * Matched against the EDGES of a token, never its middle, because spam
 * concatenates ("arwahtoto", "slotgacor", "situstogel") while English hides
 * these strings inside innocent words: "photo" contains "toto" in the middle,
 * "alphabet" ends in "bet". Edge-matching keeps the first and rejects the
 * second. "bet", "rtp" and "4d" are deliberately absent — too short to survive
 * even that test.
 *
 * And every hit here ALSO has to be foreign to the business. On its own this
 * list would flag the tint shop across the road from a casino.
 */
const SPAM_FAMILIES: { name: string; terms: string[] }[] = [
  {
    name: "gambling",
    terms: [
      "togel", "toto", "slot", "gacor", "maxwin", "judi", "sbobet", "bandar",
      "situs", "casino", "poker", "baccarat", "roulette", "taruhan", "jackpot",
      "pragmatic", "mahjong", "parlay", "nexus",
    ],
  },
  { name: "pharma", terms: ["viagra", "cialis", "kamagra", "tramadol", "xanax", "ambien", "phentermine"] },
  { name: "adult", terms: ["bokep", "porno", "xnxx", "xvideos", "hentai", "escort"] },
  { name: "counterfeit", terms: ["replica", "rolex", "yeezy", "louboutin"] },
];

/** The family a token names, if any. Edges only — see SPAM_FAMILIES. */
export function familyOf(token: string): string | undefined {
  for (const f of SPAM_FAMILIES) {
    for (const t of f.terms) {
      if (token.length >= t.length && (token.startsWith(t) || token.endsWith(t))) return f.name;
    }
  }
  return undefined;
}

/**
 * Ordinary search English.
 *
 * Not a dictionary — just enough that a real long-tail question does not read
 * as foreign. Anything here is treated as saying nothing either way: a query of
 * nothing but these words is not evidence of anything.
 */
const GENERIC = new Set(
  (
    "a an the and or of for to in on at by with without from near nearby me my your our their this that " +
    "is are was were do does did can could should would will how what when where which who why whose " +
    "best top good better cheap cheapest affordable budget price prices pricing cost costs quote quotes " +
    "estimate free deal deals discount coupon offer offers special near open hours today now same day " +
    "service services shop shops store stores company companies business businesses place places center " +
    "centre local area around town city county state street road ave avenue blvd suite unit " +
    "review reviews rated rating ratings star stars recommended recommend trusted certified licensed " +
    "professional pro expert experts specialist specialists installer installers installation install " +
    "repair repairs fix replace replacement removal remove maintenance care cleaning clean detail " +
    "phone number call contact email address directions map hours appointment booking book schedule " +
    "car cars auto autos automotive vehicle vehicles truck trucks suv van motorcycle boat rv tesla " +
    "front back rear side full half legal law laws percent darkest darkest light dark " +
    "before after diy vs versus difference between worth it long last lasts lasting take takes cheap " +
    "new used small large big"
  ).split(/\s+/),
);

/** Tokens of a string, lower-cased, punctuation dropped. */
export function tokens(s: string): string[] {
  return String(s ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}


/**
 * Is a query one this business has never heard of?
 *
 * Exported so the edge-matching rule can be tested without a database — the
 * whole detector turns on it not firing on "photo" or "alphabet".
 *
 * Foreign means the WHOLE query says nothing the record recognises. One known
 * word is enough to make it a real query: "cost to tint a tesla" is about
 * tinting even though the rest of it is not in any field.
 */
export function classifyQuery(query: string, vocab: Set<string>): { foreign: boolean; family?: string } {
  const ts = tokens(query);
  if (ts.length === 0) return { foreign: false };
  const foreign = ts.every((t) => !vocab.has(t) && !GENERIC.has(t));
  if (!foreign) return { foreign: false };
  for (const t of ts) {
    const family = familyOf(t);
    if (family) return { foreign: true, family };
  }
  return { foreign: true };
}
