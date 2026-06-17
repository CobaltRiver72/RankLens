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
const NEAR_ME = /\bnear\s?me\b/i;
const CITY_LIST = [
  "austin", "round rock", "cedar park", "pflugerville", "georgetown", "san marcos", "leander",
  "houston", "dallas", "san antonio", "fort worth", "el paso", "denver", "phoenix", "seattle",
  "portland", "chicago", "atlanta", "miami", "boston", "nyc", "new york", "los angeles", "la",
];
const CITY_REGEX = new RegExp(`\\b(${CITY_LIST.join("|")})\\b`, "i");
const STATE_CITY = /\bin\s+([a-z][a-z\s]+?)(?:\s+(?:tx|texas|ca|ny|fl|co|wa|or|az))?\b/i;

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

export function enrichQuery(query: string, isBranded: boolean): Enrichment {
  const q = query.toLowerCase();

  let intent: Intent = "unknown";
  if (isBranded && NAVIGATIONAL_PATTERN.test(q)) {
    intent = "navigational";
  } else {
    for (const rule of INTENT_RULES) {
      if (rule.pattern.test(q)) {
        intent = rule.intent;
        break;
      }
    }
    if (intent === "unknown" && isBranded) intent = "navigational";
  }

  // geo
  let geo: string | undefined;
  if (NEAR_ME.test(q)) geo = "near me";
  else {
    const city = q.match(CITY_REGEX);
    if (city) geo = city[1].toLowerCase();
    else {
      const m = q.match(STATE_CITY);
      if (m && m[1].length <= 20) geo = m[1].trim();
    }
  }

  // modifier (first match)
  let modifier: string | undefined;
  for (const mod of MODIFIERS) {
    if (mod.pattern.test(q)) {
      modifier = mod.key;
      break;
    }
  }

  return { branded: isBranded, intent, geo, modifier };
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
