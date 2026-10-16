// ---------------------------------------------------------------------------
// Which keywords name a city other than the client's own (2026-10-16, Kalraj): a service page (/ceramic-coating/) is also the page for
// the shop's home city, so "ceramic coating alpharetta" belongs on it; "ceramic coating buford" names another city and belongs on that
// city's location page, never on the main service page. Used to warn when such a keyword is filed on a service (MCP upsert_service).
//
// Pure: the MCP and the tests load it. The place matching is matchPlace's (the client's own cities, then the US Census gazetteer).
// ---------------------------------------------------------------------------

import { matchPlace, type MatchPlaceOptions } from "./matchPlace.ts";

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ");

/** The keywords that name a place other than the home city, with that place: "ceramic coating buford ga" → Buford. */
export function otherCityKeywords(keywords: readonly string[], homeCity: string | null | undefined, opts: MatchPlaceOptions): { keyword: string; place: string }[] {
  const home = homeCity ? norm(homeCity) : "";
  const out: { keyword: string; place: string }[] = [];
  for (const k of keywords) {
    const other = matchPlace(k, opts).find((m) => norm(m.name) !== home);
    if (other) out.push({ keyword: k, place: other.name });
  }
  return out;
}
