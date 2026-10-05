import type { Intent } from "@/lib/db";

export interface Enrichment {
  branded: boolean;
  intent: Intent;
  geo?: string;
  modifier?: string;
}

// Editable rule sets. Order matters — first match wins for intent.
export interface IntentRule {
  intent: Intent;
  pattern: RegExp;
}

export const INTENT_RULES: IntentRule[] = [
  { intent: "local", pattern: /\b(near\s?me|nearby|near\s?my|open\s?now|closest|in\s+my\s+area)\b/i },
  { intent: "transactional", pattern: /\b(buy|price|prices|pricing|cost|costs|cheap|affordable|quote|hire|book|order|install|installation|replace|replacement|repair|service|for\s+sale|deal|coupon|same\s?day|estimate)\b/i },
  { intent: "commercial", pattern: /\b(best|top|top\s?rated|review|reviews|vs|versus|compare|comparison|alternative|company|companies|licensed|recommended|near)\b/i },
  { intent: "informational", pattern: /\b(how|what|why|when|where|who|guide|tutorial|diy|tips|ideas|causes|meaning|definition|do\s+i|should\s+i|can\s+i)\b/i },
];

export const NAVIGATIONAL_PATTERN = /\b(login|log\s?in|sign\s?in|contact|phone\s?number|hours|address|directions|customer\s?service)\b/i;

// Geo / modifier extraction.
const NEAR_ME = /\bnear\s?(?:me|by|my)\b|\bopen\s?now\b|\bclosest\b|\bin\s+my\s+area\b/i;

// US state abbreviations (the anchor for "<city> <st>" detection).
const US_STATES: Record<string, string> = {
  al: "AL", ak: "AK", az: "AZ", ar: "AR", ca: "CA", co: "CO", ct: "CT", de: "DE", fl: "FL", ga: "GA",
  hi: "HI", id: "ID", il: "IL", in: "IN", ia: "IA", ks: "KS", ky: "KY", la: "LA", me: "ME", md: "MD",
  ma: "MA", mi: "MI", mn: "MN", ms: "MS", mo: "MO", mt: "MT", ne: "NE", nv: "NV", nh: "NH", nj: "NJ",
  nm: "NM", ny: "NY", nc: "NC", nd: "ND", oh: "OH", ok: "OK", or: "OR", pa: "PA", ri: "RI", sc: "SC",
  sd: "SD", tn: "TN", tx: "TX", ut: "UT", vt: "VT", va: "VA", wa: "WA", wv: "WV", wi: "WI", wy: "WY",
};
const STATE_ALT = Object.keys(US_STATES).join("|");

/**
 * State codes that are also ordinary English words.
 *
 * This is the whole reason the geo stamp was wrong. "<something> <state>" with
 * no comma is a real shape — "ceramic coating keller tx" — but sixteen of the
 * fifty codes are words people write in queries, so the same pattern read
 * "ceramic coating in naples" as the city "coating" in the state of Indiana,
 * "detailing near me" (mistyped "mear me") as Maine, and "... before or
 * after ..." as Oregon. One Florida client had eleven such geos, all junk.
 *
 * An ambiguous code is only a state when something else vouches for it: the
 * words before it have to form a city this project actually knows. An
 * unambiguous code — fl, tx, nc — needs no such help.
 */
const AMBIGUOUS_STATES = new Set([
  "in", "me", "or", "oh", "ok", "hi", "la", "pa", "co", "de", "al", "ma", "mi", "mo", "ne", "id",
]);

/**
 * Words that commonly END a US city name.
 *
 * Without these the detector took only the last word and produced "springs,
 * fl" for Bonita Springs, "island, fl" for Marco Island and "shores, fl" — a
 * city name that is a real place only when you keep the word in front of it.
 */
const CITY_SUFFIXES = new Set([
  "springs", "shores", "island", "beach", "park", "city", "gate", "gates", "hills", "heights",
  "harbor", "harbour", "bay", "grove", "point", "pointe", "ridge", "valley", "falls", "creek",
  "lake", "lakes", "mills", "meadows", "estates", "gardens", "haven", "village", "junction",
]);

/** …and words that commonly START one: "fort myers", "cape coral", "north port". */
const CITY_PREFIXES = new Set([
  "fort", "ft", "saint", "st", "san", "santa", "new", "north", "south", "east", "west", "port",
  "lake", "mount", "mt", "cape", "palm", "big", "little", "old", "upper", "lower",
]);

/**
 * Words that are definitely NOT part of a city name.
 *
 * The expansion rules above walk backwards from the state code, and without a
 * stop they would happily read "mobile detailing park fl" as a city called
 * "detailing park". A project's own service terms are added to this at parse
 * time, because they are the words most likely to sit directly in front of a
 * place name in this industry.
 */
const NOT_CITY_WORDS = new Set([
  "auto", "car", "cars", "truck", "trucks", "mobile", "ceramic", "coating", "coatings", "detail",
  "detailing", "tint", "tinting", "window", "windows", "paint", "painting", "correction", "wash",
  "washing", "wrap", "wraps", "ppf", "film", "repair", "repairs", "service", "services", "shop",
  "shops", "best", "cheap", "top", "near", "cost", "price", "pricing", "quote", "company",
  "reviews", "in", "at", "the", "a", "of", "for", "and", "or", "me", "my", "how", "what", "why",
  // The things these shops fix. One live geo read "scratches, az" — Arizona is
  // a real state code with no English meaning, so the only thing that could
  // have stopped it is knowing that a scratch is not a town.
  "scratch", "scratches", "swirl", "swirls", "stain", "stains", "odor", "odour", "wax", "polish",
  "sealant", "clay", "buffing", "headlight", "headlights", "bumper", "hood", "glass", "windshield",
  "interior", "exterior", "leather", "seats", "carpet", "engine", "wheels", "rims", "tires",
  // Informational questions: "is 20 tint legal in ga", "tint laws tx". The
  // word in front of the state is the question, not a town.
  "legal", "illegal", "legally", "law", "laws", "allowed", "rules", "requirements", "limit", "limits",
  "is", "are", "can", "do", "does", "much", "many", "average", "dark", "percent",
]);

/**
 * Multi-word city names the detector would otherwise cut in half.
 *
 * A convenience, not the authority: the project's own city list is what makes
 * this right for a given client, and is merged in at parse time. This covers
 * the ones that turn up everywhere plus the Gulf-coast names that were being
 * reported as "myers, fl" and "springs, fl".
 */
const MULTIWORD_CITIES = new Set([
  "san antonio", "fort worth", "round rock", "cedar park", "san marcos", "el paso", "new york",
  "los angeles", "san diego", "san jose", "san francisco", "santa fe", "las vegas", "salt lake city",
  "kansas city", "oklahoma city", "fort lauderdale", "saint paul", "st paul", "st louis", "saint louis",
  "new orleans", "hope mills", "holly springs", "myrtle beach",
  // Florida, where the partial-name reports came from.
  "fort myers", "north fort myers", "fort myers beach", "bonita springs", "marco island",
  "cape coral", "punta gorda", "port charlotte", "north port", "pelican bay", "bonita shores",
  "west palm beach", "palm beach", "boca raton", "delray beach", "pompano beach", "coral springs",
  "miami beach", "miami shores", "key west", "st petersburg", "saint petersburg", "winter park",
  "altamonte springs", "tarpon springs", "palm harbor", "safety harbor", "new port richey",
  "pinellas park", "temple terrace", "sanibel island", "captiva island", "golden gate",
  "lehigh acres", "port st lucie", "vero beach", "daytona beach", "panama city",
]);

const RE_COMMA = new RegExp(`\\b([a-z][a-z .'\\-]{1,28}?),\\s*(${STATE_ALT})\\b`, "i");
// Global: a rejected ambiguous match must not stop a real one later in the
// string from being found.
const RE_END_G = new RegExp(`\\b([a-z][a-z'\\-]+(?:\\s+[a-z][a-z'\\-]+){0,3})\\s+(${STATE_ALT})\\b`, "gi");
const RE_ZIP = /\b(\d{5})\b/;

export interface Location {
  geo: string; // display, e.g. "keller, tx" or "near me" or "28314"
  city?: string;
  state?: string; // abbr, lowercase
}

/**
 * Take the whole city name out of the words before a state code.
 *
 * Longest known name first, then the generic shapes: a trailing suffix word
 * ("bonita springs"), a leading prefix word ("fort myers"), or both ("west
 * palm beach"). Expansion stops at any word known not to be part of a place —
 * otherwise "mobile detailing park fl" becomes a city called "detailing park".
 */
function pickCity(raw: string, known: Set<string>, notCity: Set<string>): string {
  const words = raw.trim().split(/\s+/);
  const last = words[words.length - 1];

  // A name this project (or the built-in list) already knows beats any rule.
  for (const n of [4, 3, 2]) {
    if (words.length >= n) {
      const cand = words.slice(-n).join(" ");
      if (known.has(cand)) return cand;
    }
  }

  const take = (n: number): string | undefined => {
    if (words.length < n) return undefined;
    const slice = words.slice(-n);
    if (slice.some((w) => notCity.has(w))) return undefined;
    return slice.join(" ");
  };

  const prev = words[words.length - 2];
  const prev2 = words[words.length - 3];
  if (prev && CITY_SUFFIXES.has(last)) {
    // "<prefix> <word> <suffix>" — west palm beach.
    if (prev2 && CITY_PREFIXES.has(prev2)) return take(3) ?? take(2) ?? last;
    return take(2) ?? last;
  }
  if (prev && CITY_PREFIXES.has(prev)) return take(2) ?? last;
  return last;
}

interface PlaceRules {
  known: Set<string>;
  notCity: Set<string>;
  /** The project's own cities, for the no-state fallback, in the order given. */
  curated: { city: string; re: RegExp }[];
}

const NO_WORDS: string[] = [];
let lastRules: { cities: string[]; services: string[]; rules: PlaceRules } | null = null;

/**
 * The sets and patterns one project's rules produce, built once per rule set.
 *
 * They used to be rebuilt inside every parseLocation() call — two Sets and one
 * RegExp per curated city, per query. Re-tagging 200,000 keywords against 40
 * cities took 1.9 s of main thread for that alone (0.3 s without cities). The
 * callers that loop (re-tag, sync, the Local matrix) pass the SAME arrays for
 * every query, so a one-entry cache keyed on identity is all it takes.
 */
function placeRules(cities: string[], services: string[]): PlaceRules {
  if (lastRules && lastRules.cities === cities && lastRules.services === services) return lastRules.rules;
  const known = new Set<string>(MULTIWORD_CITIES);
  const curated: PlaceRules["curated"] = [];
  for (const c of cities) {
    const cc = c.trim().toLowerCase();
    if (cc) known.add(cc);
    if (cc.length >= 3) curated.push({ city: cc, re: new RegExp(`\\b${cc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`) });
  }
  const notCity = new Set<string>(NOT_CITY_WORDS);
  for (const sv of services) for (const w of sv.toLowerCase().split(/\s+/)) if (w) notCity.add(w);
  const rules = { known, notCity, curated };
  lastRules = { cities, services, rules };
  return rules;
}

/** Best-effort location parse: "near me", "city, ST", "<city> ST", or a 5-digit zip. */
export function parseLocation(
  query: string,
  extraCities: string[] = NO_WORDS,
  services: string[] = NO_WORDS,
): Location | undefined {
  const q = query.toLowerCase();
  if (NEAR_ME.test(q)) return { geo: "near me" };

  const { known, notCity, curated } = placeRules(extraCities, services);

  // "<city>, <state>" gets the same two checks as the comma-less shape below.
  // Without them "is tint legal, in georgia" was filed as the city "legal" in
  // Indiana: a comma is punctuation people type anywhere, not proof of a place.
  const comma = q.match(RE_COMMA);
  if (comma) {
    const state = comma[2].toLowerCase();
    const city = pickCity(comma[1], known, notCity);
    const notAPlace = !known.has(city) && city.split(" ").some((w) => notCity.has(w));
    if (!notAPlace && !(AMBIGUOUS_STATES.has(state) && !known.has(city))) return { geo: `${city}, ${state}`, city, state };
  }

  // Every "<words> <state>" in the string, taking the first ACCEPTABLE one. An
  // ambiguous code needs the words in front of it to be a city this project
  // knows; otherwise the match is skipped and the search carries on.
  RE_END_G.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RE_END_G.exec(q))) {
    const state = m[2].toLowerCase();
    const city = pickCity(m[1], known, notCity);
    // A word we know is not a place cannot be the city, whatever follows it.
    // This is the only thing that catches an UNAMBIGUOUS code sitting behind a
    // service noun — "remove scratches az" was being filed under Arizona.
    if (!known.has(city) && city.split(" ").some((w) => notCity.has(w))) continue;
    if (AMBIGUOUS_STATES.has(state) && !known.has(city)) continue;
    return { geo: `${city}, ${state}`, city, state };
  }
  // User-supplied cities (no state needed), then a zip fallback.
  for (const { city, re } of curated) if (re.test(q)) return { geo: city, city };
  const zip = q.match(RE_ZIP);
  if (zip) return { geo: zip[1] };
  return undefined;
}

const MODIFIERS: { key: string; pattern: RegExp }[] = [
  { key: "near me", pattern: NEAR_ME },
  { key: "emergency", pattern: /\b(emergency|24\s?hour|24\/7|24-7)\b/i },
  { key: "same day", pattern: /\bsame\s?day\b/i },
  { key: "best", pattern: /\bbest\b/i },
  { key: "top rated", pattern: /\btop\s?rated\b/i },
  { key: "cost", pattern: /\b(cost|price|pricing|quote|estimate)\b/i },
  { key: "cheap", pattern: /\b(cheap|affordable|budget)\b/i },
  { key: "reviews", pattern: /\b(reviews?|rated)\b/i },
  { key: "licensed", pattern: /\b(licensed|certified|insured)\b/i },
  { key: "free", pattern: /\bfree\b/i },
];

/**
 * Build brand matchers from a list of brand terms.
 *
 * A brand has to START a word. The pattern used to be a bare substring, so the
 * derived term "ace" (Ace Plumbing) branded "water heater replacement",
 * "fireplace repair" and "crawl space leak" — the last two even as navigational
 * intent. Only the left edge is anchored, on purpose: "acme" must still find
 * "acmeplumbing", which is how people type a brand they half-remember. Letters
 * and digits are Unicode-aware (the u flag), so "café" is a word boundary too.
 */
export function makeBrandMatcher(brandTerms: string[]): (q: string) => boolean {
  const cleaned = brandTerms
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);
  if (cleaned.length === 0) return () => false;
  const escaped = cleaned.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${escaped.join("|")})`, "iu");
  return (q: string) => re.test(q.toLowerCase());
}

export interface EnrichOptions {
  cities?: string[]; // extra user-defined city names
  services?: string[]; // user-defined services → bare service nouns become commercial
}

export function enrichQuery(query: string, isBranded: boolean, opts: EnrichOptions = {}): Enrichment {
  const q = query.toLowerCase();
  // Service terms are passed so the city walker knows which words in front
  // of a state code are a service rather than part of a place name.
  const loc = parseLocation(q, opts.cities, opts.services);

  let intent: Intent = "unknown";
  if (isBranded && NAVIGATIONAL_PATTERN.test(q)) {
    intent = "navigational";
  } else if (loc) {
    // A query carrying a place (city/zip/near me) is local intent.
    intent = "local";
  } else {
    for (const rule of INTENT_RULES) {
      if (rule.pattern.test(q)) {
        intent = rule.intent;
        break;
      }
    }
    if (intent === "unknown" && isBranded) intent = "navigational";
    // A bare service term (matches the project's service list) → commercial.
    if (intent === "unknown" && opts.services?.some((s) => s.length >= 3 && q.includes(s.toLowerCase()))) {
      intent = "commercial";
    }
  }

  let modifier: string | undefined;
  for (const mod of MODIFIERS) {
    if (mod.pattern.test(q)) {
      modifier = mod.key;
      break;
    }
  }

  return { branded: isBranded, intent, geo: loc?.geo, modifier };
}

const ESC = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The "service" core of a query: strip the detected place, near-me, and common modifiers. */
export function coreService(query: string, extraCities: string[] = []): string {
  const loc = parseLocation(query, extraCities);
  let s = ` ${query.toLowerCase()} `;
  if (loc?.city) {
    // remove "<city>", optionally followed by ", " and/or a state abbr. The
    // state has to be a whole word: without the \b, "keller window tint" lost
    // "wi" (Wisconsin) and came out as the service "ndow tint", and "naples
    // mobile detailing" as "bile detailing".
    s = s.replace(new RegExp(`\\b${ESC(loc.city)}\\b(?:\\s*,?\\s*(?:${STATE_ALT})\\b)?`, "i"), " ");
  }
  if (loc && /^\d{5}$/.test(loc.geo)) s = s.replace(loc.geo, " ");
  s = s.replace(/\bnear\s?(?:me|by|my)\b|\bopen\s?now\b|\bclosest\b|\bin\s+my\s+area\b/g, " ");
  s = s.replace(/\b(best|top\s?rated|top|cheap|affordable|budget|emergency|24\s?hour|24\/7|same\s?day|cost|costs|price|prices|pricing|quote|estimate|reviews?|near|the)\b/g, " ");
  return s.replace(/\s+/g, " ").trim() || "(other)";
}

/**
 * A keyword's pattern across clients: the detected city (and its state) becomes "{city}", a ZIP "{zip}";
 * everything else, "near me" included, stays. "ceramic coating naples fl" and "ceramic coating keller tx"
 * are both "ceramic coating {city}"; "window tint near me" stays itself.
 */
export function keywordPattern(query: string, extraCities: string[] = []): string {
  const loc = parseLocation(query, extraCities);
  let s = ` ${query.toLowerCase()} `;
  if (loc?.city) s = s.replace(new RegExp(`\\b${ESC(loc.city)}\\b(?:\\s*,?\\s*(?:${STATE_ALT})\\b)?`, "i"), " {city} ");
  if (loc && /^\d{5}$/.test(loc.geo)) s = s.replace(loc.geo, " {zip} ");
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Derive default brand terms for a project from its name + client domain.
 * e.g. client "acmeplumbing.com" -> ["acmeplumbing"], name "Acme Plumbing" -> ["acme"].
 * Generic business words are dropped so we don't over-flag.
 */
const GENERIC_WORDS = new Set([
  "the", "and", "for", "inc", "llc", "co", "company", "group", "services", "service",
  "plumbing", "plumber", "hvac", "roofing", "dental", "law", "clinic", "seo", "marketing",
  "agency", "project", "client", "my", "first", "test", "demo",
  // Descriptors that open a lot of shop names but are what people SEARCH for,
  // not who they search for: "Best Auto Detailing" derived the brand "best",
  // which branded every "best … near me" query in the account. The domain root
  // still carries the real name ("bestautodetailing"), so nothing is lost.
  "best", "top", "pro", "pros", "professional", "premier", "premium", "elite", "quality", "custom",
  "precision", "express", "mobile", "auto", "autos", "car", "cars", "truck", "trucks", "detail",
  "detailing", "detailers", "tint", "tinting", "window", "windows", "ceramic", "coating",
  "coatings", "paint", "wash", "shop", "garage", "works", "solutions", "studio", "center",
  "local", "city", "new",
]);

export function deriveBrandTerms(name?: string, client?: string): string[] {
  const terms = new Set<string>();
  if (client) {
    const root = client
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .split(".")[0];
    if (root && root.length >= 3) terms.add(root.toLowerCase());
  }
  if (name) {
    const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    // Keep the first non-generic word as a likely brand token.
    const brandWord = words.find((w) => w.length >= 3 && !GENERIC_WORDS.has(w));
    if (brandWord) terms.add(brandWord);
  }
  return [...terms];
}
