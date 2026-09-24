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
/**
 * Words that name a spam vertical.
 *
 * A SEED, not a fence. It catches the families actually being injected into
 * small-business WordPress today — Indonesian-language gambling above all,
 * which is what hit this client — and it will not catch whatever the next one
 * is. The foreign-cluster rule is what catches that; this list is what makes
 * the first hit unmistakable rather than merely suspicious.
 *
 * TWO MATCHING RULES, because one was wrong. Spam concatenates —
 * "arwahtoto", "slotgacor", "situstogel" — so the distinctive words have to
 * match at the EDGES of a token. But English, and automotive English in
 * particular, hides several of these inside perfectly ordinary words, and
 * edge-matching them produced a full red compromise alarm on real queries:
 * "slotted rotors" (slot), "ford escort" and "escort radar detector"
 * (escort), "replica wheels" (replica), "nexus wheels" (nexus), "poker run"
 * (a charity drive shops sponsor). Those words are now EXACT-token only, and
 * the ones with no automotive life at all are gone from the list entirely.
 *
 * Dropped on purpose: escort, nexus, replica, poker, pragmatic, mahjong,
 * parlay, jackpot, bandar, ambien ("ambient lighting"), and the whole
 * counterfeit family. Each was a real false-alarm risk on these sites and
 * none of them is load-bearing — an injected gambling page that contains
 * "poker" contains "gacor" or "togel" or "slot" too.
 *
 * And a hit here still has to be FOREIGN to the business. On its own this
 * list would flag the tint shop across the road from a casino.
 */
interface SpamFamily {
  name: string;
  /** Matched at the start or end of a token: spam joins words together. */
  edge: string[];
  /** Matched as a whole token only: these are live English. */
  exact: string[];
}

const SPAM_FAMILIES: SpamFamily[] = [
  {
    name: "gambling",
    // "toto" edge-matches "arwahtoto"; it cannot match "photo", where the
    // string sits in the middle. "gacor", "togel" and "maxwin" have no
    // English life at all.
    edge: ["togel", "toto", "gacor", "maxwin", "sbobet", "taruhan"],
    // Each of these is a word a real page might use. "judi" is exact because
    // "Judith" and "judicial" both start with it.
    exact: ["slot", "slots", "casino", "judi", "baccarat", "roulette", "situs"],
  },
  {
    name: "pharma",
    edge: ["viagra", "cialis", "kamagra", "tramadol", "phentermine", "xanax"],
    exact: [],
  },
  {
    name: "adult",
    edge: ["bokep", "xnxx", "xvideos", "hentai", "porno"],
    exact: [],
  },
];

/**
 * Real words the edge rule would otherwise misread. Totowa is a town in New
 * Jersey, and "totowa nj" edge-matched "toto" and read as Indonesian gambling
 * for any shop near it that had not written the town down. Listed one by one on
 * purpose: loosening the edge rule itself would give back "arwahtoto".
 */
const NOT_SPAM = new Set(["totowa"]);

function edgeFamilyOf(token: string): string | undefined {
  if (NOT_SPAM.has(token)) return undefined;
  for (const f of SPAM_FAMILIES) {
    for (const t of f.edge) {
      if (token.length >= t.length && (token.startsWith(t) || token.endsWith(t))) return f.name;
    }
  }
  return undefined;
}

/** The family a token names, if any. See SPAM_FAMILIES for why two rules. */
export function familyOf(token: string): string | undefined {
  if (NOT_SPAM.has(token)) return undefined;
  for (const f of SPAM_FAMILIES) {
    if (f.exact.includes(token)) return f.name;
    for (const t of f.edge) {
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
    "car cars auto autos automotive vehicle vehicles truck trucks suv van motorcycle boat rv " +
    // Makes and models. Without these a query like "ford escort" or "tacoma
    // tint" has no recognised token and reads as foreign to the business —
    // which is how an exact-match spam word on an ordinary query became a
    // compromise alarm.
    "tesla ford chevy chevrolet gmc dodge ram jeep toyota honda nissan subaru mazda kia hyundai " +
    "bmw mercedes benz audi volkswagen vw porsche lexus acura infiniti volvo cadillac buick " +
    "mustang camaro corvette silverado f150 f250 tacoma tundra 4runner wrangler bronco civic " +
    "accord camry rav4 cx5 model3 modely models modelx " +
    // Parts and jobs a shop is asked about, which are not services it sells.
    "wheel wheels rim rims tire tires brake brakes rotor rotors suspension exhaust bumper hood " +
    "roof glass windshield window windows door doors headlight headlights taillight mirror " +
    "paint clear coat gloss matte satin chrome black white film tint shade vlt ceramic " +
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
 *
 * Except that a GENERIC word is not a known word, and for the distinctive spam
 * words it must not vouch for the query. "cheap viagra", "viagra price" and
 * "buy viagra online cheap" are the pharma hack itself, and requiring every
 * token to be unknown let one "cheap" or "price" wave all of them through. So
 * an edge-list word is judged on the query's other real words only. The
 * exact-list words keep the strict rule, because they are live English:
 * "slot car track" is a hobby and "best casino" may be the shop's neighbour.
 */
export function classifyQuery(query: string, vocab: Set<string>): { foreign: boolean; family?: string } {
  const ts = tokens(query);
  if (ts.length === 0) return { foreign: false };
  const content = ts.filter((t) => !GENERIC.has(t));
  if (content.length > 0 && !content.some((t) => vocab.has(t))) {
    for (const t of content) {
      const family = edgeFamilyOf(t);
      if (family) return { foreign: true, family };
    }
  }
  const foreign = ts.every((t) => !vocab.has(t) && !GENERIC.has(t));
  if (!foreign) return { foreign: false };
  for (const t of ts) {
    const family = familyOf(t);
    if (family) return { foreign: true, family };
  }
  return { foreign: true };
}
