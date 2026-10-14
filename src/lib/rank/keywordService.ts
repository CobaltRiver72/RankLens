// ---------------------------------------------------------------------------
// Which of the client's services a tracked keyword belongs to, for SERP Tracker's grouping ("Ceramic coating", "PPF", "Window
// tinting" as headings, each with its main keyword first).
//
// 1. A service that lists the keyword (its `keywords` or `mainKeyword`) owns it.
// 2. Otherwise the keyword's service by Market's rules (synonyms, fillers, brands: "tint wilmington nc" is Window tinting), matched
//    to the client's service of that kind by the same rules ("Car Window Tinting" is Window tinting too).
// 3. Otherwise that service's own label, or "Other" when it has none.
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

import { DEFAULT_SERVICE_RULES, canonicalService, intentOf } from "../market/markets.ts";

const KNOWN = new Set(DEFAULT_SERVICE_RULES.synonyms.map((x) => x.label));

export interface ServiceLite {
  name: string;
  keywords?: string[];
  mainKeyword?: string;
  synonyms?: string[];
  core?: boolean;
}

export interface KeywordService {
  /** The heading: the client's own service name when it has one. */
  service: string;
  /** The keyword is that service's main keyword (Services → Main keyword) or carries the "main" tag. */
  main: boolean;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function keywordServiceOf(k: { query: string; location?: string; tags?: string[] }, services: readonly ServiceLite[]): KeywordService {
  const q = norm(k.query);
  const tagged = (k.tags ?? []).some((t) => norm(t) === "main");
  const listed = services.find((s) => (s.mainKeyword && norm(s.mainKeyword) === q) || (s.keywords ?? []).some((x) => norm(x) === q));
  if (listed) return { service: listed.name, main: tagged || (!!listed.mainKeyword && norm(listed.mainKeyword) === q) };
  // The service by Market's rules; when a city it doesn't know is left in the words, look for a known service anywhere in them.
  const byIntent = intentOf({ query: k.query, location: k.location }).service;
  const label = KNOWN.has(byIntent) ? byIntent : canonicalService(k.query, undefined, { contain: true });
  const byKind = services.find((s) => canonicalService(s.name, undefined, { contain: true }) === label || (s.synonyms ?? []).some((x) => canonicalService(x, undefined, { contain: true }) === label));
  if (byKind) return { service: byKind.name, main: tagged || (!!byKind.mainKeyword && norm(byKind.mainKeyword) === q) };
  return { service: KNOWN.has(label) ? label : "Other", main: tagged };
}

/** The order of the headings: core services first, then the rest by name, "Other" last. */
export function serviceOrder(services: readonly ServiceLite[]): (name: string) => number {
  const sorted = [...services].sort((a, b) => Number(!!b.core) - Number(!!a.core) || a.name.localeCompare(b.name));
  const at = new Map(sorted.map((s, i) => [s.name, i]));
  return (name) => (name === "Other" ? 1e6 : at.get(name) ?? 1e5);
}
