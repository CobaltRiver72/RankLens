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
// Known multi-word cities so "san antonio tx" isn't read as city "antonio".
const MULTIWORD_CITIES = new Set([
  "san antonio", "fort worth", "round rock", "cedar park", "san marcos", "el paso", "new york",
  "los angeles", "san diego", "san jose", "san francisco", "santa fe", "las vegas", "salt lake city",
  "kansas city", "oklahoma city", "fort lauderdale", "saint paul", "st paul", "st louis", "saint louis",
  "new orleans", "hope mills", "holly springs", "myrtle beach",
]);

const RE_COMMA = new RegExp(`\\b([a-z][a-z .'\\-]{1,28}?),\\s*(${STATE_ALT})\\b`, "i");
const RE_END = new RegExp(`\\b([a-z][a-z'\\-]+(?:\\s+[a-z][a-z'\\-]+){0,2})\\s+(${STATE_ALT})\\b`, "i");
const RE_ZIP = /\b(\d{5})\b/;

export interface Location {
  geo: string; // display, e.g. "keller, tx" or "near me" or "28314"
  city?: string;
  state?: string; // abbr, lowercase
}

/** Best-effort location parse: "near me", "city, ST", "<city> ST", or a 5-digit zip. */
export function parseLocation(query: string, extraCities: string[] = []): Location | undefined {
  const q = query.toLowerCase();
  if (NEAR_ME.test(q)) return { geo: "near me" };

  const pickCity = (raw: string): string => {
    const words = raw.trim().split(/\s+/);
    if (words.length >= 2 && MULTIWORD_CITIES.has(words.slice(-2).join(" "))) return words.slice(-2).join(" ");
    return words[words.length - 1];
  };

  const comma = q.match(RE_COMMA);
  if (comma) {
    const city = pickCity(comma[1]);
    return { geo: `${city}, ${comma[2].toLowerCase()}`, city, state: comma[2].toLowerCase() };
  }
  const end = q.match(RE_END);
  if (end) {
    const city = pickCity(end[1]);
    return { geo: `${city}, ${end[2].toLowerCase()}`, city, state: end[2].toLowerCase() };
  }
  // User-supplied cities (no state needed), then a zip fallback.
  for (const c of extraCities) {
    const cc = c.trim().toLowerCase();
    if (cc.length >= 3 && new RegExp(`\\b${cc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(q))
      return { geo: cc, city: cc };
  }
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

/** Build word-boundary brand matchers from a list of brand terms. */
export function makeBrandMatcher(brandTerms: string[]): (q: string) => boolean {
  const cleaned = brandTerms
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);
  if (cleaned.length === 0) return () => false;
  const escaped = cleaned.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "i");
  return (q: string) => re.test(q.toLowerCase());
}

export interface EnrichOptions {
  cities?: string[]; // extra user-defined city names
  services?: string[]; // user-defined services → bare service nouns become commercial
}

export function enrichQuery(query: string, isBranded: boolean, opts: EnrichOptions = {}): Enrichment {
  const q = query.toLowerCase();
  const loc = parseLocation(q, opts.cities);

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
    // remove "<city>", optionally followed by ", " and/or a state abbr
    s = s.replace(new RegExp(`\\b${ESC(loc.city)}\\b\\s*,?\\s*(?:${STATE_ALT})?`, "i"), " ");
  }
  if (loc && /^\d{5}$/.test(loc.geo)) s = s.replace(loc.geo, " ");
  s = s.replace(/\bnear\s?(?:me|by|my)\b|\bopen\s?now\b|\bclosest\b|\bin\s+my\s+area\b/g, " ");
  s = s.replace(/\b(best|top\s?rated|top|cheap|affordable|budget|emergency|24\s?hour|24\/7|same\s?day|cost|costs|price|prices|pricing|quote|estimate|reviews?|near|the)\b/g, " ");
  return s.replace(/\s+/g, " ").trim() || "(other)";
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
