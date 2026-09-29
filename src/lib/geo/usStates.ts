// ---------------------------------------------------------------------------
// US state abbreviations and adjacency — for the Local place-matching engine
// (src/lib/local/matchPlace.ts) only.
//
// A deliberately NEW, standalone copy, not a refactor of the state tables
// already living in src/lib/engine/enrich.ts (US_STATES, 50 entries, no DC —
// used to build a regex alternation) or src/lib/schema/places.ts (STATE_ABBR,
// 51 entries incl. DC — used by splitPlace()). Those two are shaped for their
// own callers and enrich.ts's parseLocation() in particular has been hardened
// through several rounds of real-query bugs (see that file's own comments) —
// rewiring it to share this module risks exactly that kind of regression for
// no behavior this feature needs from it. Local's matching guardrail (rule a:
// "the client's own state or a neighboring state") needs adjacency, which
// neither existing table has, so a fourth small copy here is the safer trade.
// ---------------------------------------------------------------------------

/** Two-letter USPS abbreviation (lowercase) -> full name. Includes DC. */
export const STATE_ABBR: Record<string, string> = {
  al: "Alabama", ak: "Alaska", az: "Arizona", ar: "Arkansas", ca: "California",
  co: "Colorado", ct: "Connecticut", de: "Delaware", fl: "Florida", ga: "Georgia",
  hi: "Hawaii", id: "Idaho", il: "Illinois", in: "Indiana", ia: "Iowa",
  ks: "Kansas", ky: "Kentucky", la: "Louisiana", me: "Maine", md: "Maryland",
  ma: "Massachusetts", mi: "Michigan", mn: "Minnesota", ms: "Mississippi",
  mo: "Missouri", mt: "Montana", ne: "Nebraska", nv: "Nevada", nh: "New Hampshire",
  nj: "New Jersey", nm: "New Mexico", ny: "New York", nc: "North Carolina",
  nd: "North Dakota", oh: "Ohio", ok: "Oklahoma", or: "Oregon", pa: "Pennsylvania",
  ri: "Rhode Island", sc: "South Carolina", sd: "South Dakota", tn: "Tennessee",
  tx: "Texas", ut: "Utah", vt: "Vermont", va: "Virginia", wa: "Washington",
  wv: "West Virginia", wi: "Wisconsin", wy: "Wyoming", dc: "District of Columbia",
};

/** Full name (lowercase) -> two-letter abbreviation (uppercase). */
export const STATE_NAME_TO_ABBR: Record<string, string> = Object.fromEntries(
  Object.entries(STATE_ABBR).map(([abbr, name]) => [name.toLowerCase(), abbr.toUpperCase()]),
);

/**
 * Land-border adjacency among the states + DC, uppercase 2-letter codes.
 * Undirected — each edge listed once here and reflected onto both sides below.
 * AK and HI border no other state. A geographic fact, not derived data.
 */
const BORDERS: [string, string][] = [
  ["AL", "FL"], ["AL", "GA"], ["AL", "MS"], ["AL", "TN"],
  ["AZ", "CA"], ["AZ", "NV"], ["AZ", "NM"], ["AZ", "UT"],
  ["AR", "LA"], ["AR", "MS"], ["AR", "MO"], ["AR", "OK"], ["AR", "TN"], ["AR", "TX"],
  ["CA", "NV"], ["CA", "OR"],
  ["CO", "KS"], ["CO", "NE"], ["CO", "NM"], ["CO", "OK"], ["CO", "UT"], ["CO", "WY"],
  ["CT", "MA"], ["CT", "NY"], ["CT", "RI"],
  ["DE", "MD"], ["DE", "NJ"], ["DE", "PA"],
  ["DC", "MD"], ["DC", "VA"],
  ["FL", "GA"],
  ["GA", "NC"], ["GA", "SC"], ["GA", "TN"],
  ["ID", "MT"], ["ID", "NV"], ["ID", "OR"], ["ID", "UT"], ["ID", "WA"], ["ID", "WY"],
  ["IL", "IN"], ["IL", "IA"], ["IL", "KY"], ["IL", "MO"], ["IL", "WI"],
  ["IN", "KY"], ["IN", "MI"], ["IN", "OH"],
  ["IA", "MN"], ["IA", "MO"], ["IA", "NE"], ["IA", "SD"], ["IA", "WI"],
  ["KS", "MO"], ["KS", "NE"], ["KS", "OK"],
  ["KY", "MO"], ["KY", "OH"], ["KY", "TN"], ["KY", "VA"], ["KY", "WV"],
  ["LA", "MS"], ["LA", "TX"],
  ["MD", "PA"], ["MD", "VA"], ["MD", "WV"],
  ["MA", "NH"], ["MA", "NY"], ["MA", "RI"], ["MA", "VT"],
  ["MI", "OH"], ["MI", "WI"],
  ["MN", "ND"], ["MN", "SD"], ["MN", "WI"],
  ["MS", "TN"],
  ["MO", "NE"], ["MO", "OK"], ["MO", "TN"],
  ["MT", "ND"], ["MT", "SD"], ["MT", "WY"],
  ["NE", "SD"], ["NE", "WY"],
  ["NV", "OR"], ["NV", "UT"],
  ["NH", "VT"],
  ["NJ", "NY"], ["NJ", "PA"],
  ["NM", "OK"], ["NM", "TX"],
  ["NY", "PA"], ["NY", "VT"],
  ["NC", "SC"], ["NC", "TN"], ["NC", "VA"],
  ["ND", "SD"],
  ["OH", "PA"], ["OH", "WV"],
  ["OK", "TX"],
  ["OR", "WA"],
  ["PA", "WV"],
  ["SD", "WY"],
  ["TN", "VA"],
  ["UT", "WY"],
  ["VA", "WV"],
];

/** "Florida" / "florida" / "FL" / "fl" -> "FL". "" when nothing usable. */
export function stateAbbr(raw: string | undefined | null): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  return STATE_NAME_TO_ABBR[s.toLowerCase()] || "";
}

/** State code -> its land-bordering states' codes. AK/HI map to []. */
export const STATE_NEIGHBORS: Record<string, string[]> = (() => {
  const m: Record<string, string[]> = {};
  for (const abbr of Object.keys(STATE_ABBR)) m[abbr.toUpperCase()] = [];
  for (const [a, b] of BORDERS) {
    m[a].push(b);
    m[b].push(a);
  }
  return m;
})();
