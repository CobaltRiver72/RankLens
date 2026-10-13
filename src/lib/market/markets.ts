// ---------------------------------------------------------------------------
// Markets: a market is ONE INTENT in ONE AREA ("PPF in Naples"), not a keyword (docs/MARKET-PLAN.md, rule 3).
//
//   - the variants collapse by the core service plus the city. `coreService` (with the client's own cities) strips the city and the
//     modifiers; then DEFAULT_SERVICE_RULES strips fillers ("shop", "installers", "best"...) and brand modifiers ("tesla", "3m", "xpel": a
//     variant of the service, not a market) and folds synonyms into one service ("ppf" = "paint protection film" = "clear bra" → "PPF").
//     The rules are data (`ServiceRules`), so a client's own override can be passed in later;
//   - the area is the city in the query, else the city the keyword is checked in, else "near me";
//   - demand is the MAX of the variants' monthly searches, never the sum (they are the same people asking differently);
//   - without volumes, markets weigh the same, and the page says so.
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { coreService, parseLocation } from "../engine/enrich.ts";
import { rosterKey } from "../rank/types.ts";
import { areaLabel, volumeFor, worthPerMonth } from "../volumes/volumes.ts";
import type { Demand, MarketTier } from "./types.ts";

export interface MarketKeyword {
  query: string;
  status?: "active" | "retired";
  tier?: "money" | "supporting";
  pageUrl?: string;
  /** Where the keyword is checked ("Naples, FL", "lat,long"...). */
  location?: string;
}

export interface StoredVolumeIn {
  keyword: string;
  place?: string;
  locationName: string;
  volume: number | null;
  cpc: number | null;
}

export interface Intent {
  id: string;
  service: string;
  area: string;
  tier: MarketTier;
  keywords: string[];
  targetPage: string | null;
  demand: Demand | null;
}

/** The words and phrases that make two searches the same service. Data, not code: pass your own `ServiceRules` to override. */
export interface ServiceRules {
  /** Dropped from a service: "ceramic coating shop" is "ceramic coating". */
  fillers: string[];
  /** Brand and make modifiers: "tesla ppf" is a variant of "ppf". */
  brands: string[];
  /** Phrases (any spelling, singular or plural) folded into one service label. */
  synonyms: { label: string; phrases: string[] }[];
  /** Dropped from a prompt's text (questions) before it is read as a service. */
  questionWords: string[];
}

export const DEFAULT_SERVICE_RULES: ServiceRules = {
  fillers: ["shop", "shops", "installer", "installers", "installation", "service", "services", "company", "companies", "best", "top", "cost", "costs", "price", "prices", "pricing", "cheap", "affordable", "professional", "local", "nearby", "specialist", "specialists", "expert", "experts", "store", "studio", "review", "reviews", "provider", "providers", "business", "businesses"],
  brands: ["tesla", "3m", "xpel", "stek", "suntek", "llumar", "gtechniq", "gyeon", "bmw", "porsche", "mercedes", "audi", "ford", "toyota", "honda", "lexus", "corvette", "mustang", "jeep"],
  synonyms: [
    { label: "PPF", phrases: ["ppf", "paint protection film", "clear bra", "paint protection", "clear paint protection film", "clear film"] },
    { label: "Window tinting", phrases: ["window tint", "window tinting", "auto window tinting", "auto window tint", "car window tinting", "car window tint", "car tint", "auto tint", "tinting", "tint"] },
    { label: "Ceramic coating", phrases: ["ceramic coating", "ceramic coatings", "car ceramic coating", "auto ceramic coating", "ceramic coat"] },
    { label: "Auto detailing", phrases: ["auto detailing", "car detailing", "auto detail", "car detail", "detailing"] },
    { label: "Boat detailing", phrases: ["boat detailing", "marine detailing", "yacht detailing", "boat detail"] },
  ],
  questionWords: ["who", "whos", "what", "whats", "which", "where", "how", "are", "is", "the", "a", "an", "in", "for", "of", "to", "can", "you", "i", "me", "my", "recommend", "recommended", "good", "great", "looking", "find", "need", "want", "should", "do", "does", "get", "trusted", "reliable", "some", "options", "please", "near", "around", "area", "tell", "about", "places", "place", "that", "and", "or", "with", "on"],
};

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (x: string) => x.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
/** Singular key of a phrase for comparing: "ceramic coatings" and "ceramic coating" are one. */
const keyOf = (x: string) => words(x).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)).join(" ");
const stripPhrases = (text: string, phrases: readonly string[]) => {
  let out = ` ${words(text).join(" ")} `;
  for (const ph of [...phrases].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`\\b${esc(ph.toLowerCase())}\\b`, "g"), " ");
  return out.replace(/\s+/g, " ").trim();
};

/**
 * The canonical service of a core service ("ceramic coating shop" → "Ceramic coating", "tesla ppf" → "PPF"). A service the table does not know
 * keeps its own words, fillers and brands removed. `contain`: look for a known service anywhere in the words (a prompt or a free text), not only
 * as the whole.
 */
export function canonicalService(core: string, rules: ServiceRules = DEFAULT_SERVICE_RULES, o: { contain?: boolean; extra?: readonly string[] } = {}): string {
  const cleaned = stripPhrases(core, [...rules.brands, ...rules.fillers]) || words(core).join(" ");
  const k = keyOf(cleaned);
  const table = rules.synonyms.flatMap((s) => s.phrases.map((ph) => ({ label: s.label, key: keyOf(ph) })));
  for (const x of o.extra ?? []) table.push({ label: x, key: keyOf(x) });
  const exact = table.find((t) => t.key === k);
  if (exact) return exact.label;
  if (o.contain) {
    let best: { label: string; at: number; len: number } | null = null;
    for (const t of table) {
      const at = ` ${k} `.indexOf(` ${t.key} `);
      if (at >= 0 && (!best || at < best.at || (at === best.at && t.key.length > best.len))) best = { label: t.label, at, len: t.key.length };
    }
    if (best) return best.label;
  }
  return cleaned || core;
}

const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** "Naples, FL" → "Naples"; a coordinate or nothing → null. */
const cityOfLocation = (location: string | undefined): string | null => {
  const first = String(location ?? "").split(",")[0].trim();
  return first && !/^-?\d/.test(first) ? title(first.toLowerCase()) : null;
};

/** The service and the area of one query. `cities` are the client's own cities (project.cities). */
export function intentOf(k: Pick<MarketKeyword, "query" | "location">, cities: string[] = [], rules: ServiceRules = DEFAULT_SERVICE_RULES): { service: string; area: string } {
  // The city the keyword is checked in is a city of the query too ("ceramic coating naples" with no state and a project that never listed Naples).
  const checkedIn = cityOfLocation(k.location);
  const known = checkedIn && !cities.some((c) => c.trim().toLowerCase() === checkedIn.toLowerCase()) ? [...cities, checkedIn.toLowerCase()] : cities;
  const loc = parseLocation(k.query, known);
  const fromQuery = loc?.city ? title(loc.city) : null;
  return { service: canonicalService(coreService(k.query, known), rules), area: fromQuery ?? checkedIn ?? "near me" };
}

const TIER_ORDER: Record<MarketTier, number> = { money: 0, supporting: 1, unsorted: 2 };

/** The tracked keywords collapsed into markets, money markets first, then the biggest demand. */
export function groupMarkets(keywords: readonly MarketKeyword[], opts: { cities?: string[]; volumes?: readonly StoredVolumeIn[]; rules?: ServiceRules } = {}): Intent[] {
  const by = new Map<string, { service: string; area: string; ks: MarketKeyword[] }>();
  for (const k of keywords) {
    if (!k || k.status === "retired" || !k.query) continue;
    const { service, area } = intentOf(k, opts.cities, opts.rules);
    const id = `${service.toLowerCase()}|${area.toLowerCase()}`;
    const e = by.get(id) ?? { service, area, ks: [] };
    e.ks.push(k);
    by.set(id, e);
  }
  const out: Intent[] = [...by.entries()].map(([id, e]) => {
    const tier: MarketTier = e.ks.some((k) => k.tier === "money") ? "money" : e.ks.some((k) => k.tier === "supporting") ? "supporting" : "unsorted";
    // The page meant to win it: a money keyword's first, else any.
    const page = e.ks.find((k) => k.tier === "money" && k.pageUrl)?.pageUrl ?? e.ks.find((k) => k.pageUrl)?.pageUrl ?? null;
    return { id, service: e.service, area: e.area, tier, keywords: e.ks.map((k) => k.query).sort(), targetPage: page, demand: demandOf(e.ks, opts.volumes ?? []) };
  });
  return out.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (b.demand?.searches ?? 0) - (a.demand?.searches ?? 0) || a.id.localeCompare(b.id));
}

/** The MAX monthly searches over the variants that have a number; its worth is the max too (never a sum). Null when no variant has one. */
export function demandOf(ks: readonly MarketKeyword[], volumes: readonly StoredVolumeIn[]): Demand | null {
  let best: { searches: number; area: string } | null = null;
  let worth: number | null = null;
  for (const k of ks) {
    const v = volumeFor(volumes, { query: k.query, location: k.location }, rosterKey);
    if (!v || v.volume == null) continue;
    if (!best || v.volume > best.searches) best = { searches: v.volume, area: areaLabel(v.locationName) };
    const w = worthPerMonth(v.volume, v.cpc);
    if (w != null && (worth == null || w > worth)) worth = w;
  }
  return best ? { searches: best.searches, worthUsd: worth, source: best.area } : null;
}

/** Which market a keyword belongs to. */
export function marketIdOf(query: string, cities: string[] = [], location?: string, rules: ServiceRules = DEFAULT_SERVICE_RULES): string {
  const { service, area } = intentOf({ query, location }, cities, rules);
  return `${service.toLowerCase()}|${area.toLowerCase()}`;
}

/**
 * The market a free text belongs to: an AI prompt ("Who are the best ceramic coating shops in Naples?") or an issue's keyword ("southwest florida
 * ceramic coatings"), with the same normalisation as the keywords. The area is the one of the client's markets named in the text; with none named,
 * the area most of the client's markets share (the home town). The service is a known service found anywhere in the words. Null when no market of
 * that service exists. A town the client has no market in is not recognised: such a text reads as the home town's.
 */
export function marketForText(text: string, markets: readonly Pick<Intent, "id" | "service" | "area">[], rules: ServiceRules = DEFAULT_SERVICE_RULES): string | null {
  if (!markets.length || !String(text ?? "").trim()) return null;
  const t = ` ${words(text).join(" ")} `;
  const areas = [...new Set(markets.map((m) => m.area).filter((a) => a !== "near me"))].sort((a, b) => b.length - a.length);
  const area = areas.find((a) => t.includes(` ${words(a).join(" ")} `)) ?? null;
  const stripped = stripPhrases(t, [...areas, ...rules.questionWords, "near me", "in my area", "open now", "closest"]);
  const service = canonicalService(stripped, rules, { contain: true, extra: markets.map((m) => m.service) });
  const cands = markets.filter((m) => m.service.toLowerCase() === service.toLowerCase());
  if (!cands.length) return null;
  if (area) return cands.find((m) => m.area === area)?.id ?? null;
  // No town named: the home town (the area most of the client's markets share), else the first market of the service.
  const count = new Map<string, number>();
  for (const m of markets) count.set(m.area, (count.get(m.area) ?? 0) + 1);
  const home = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return (cands.find((m) => m.area === home) ?? cands[0]).id;
}
