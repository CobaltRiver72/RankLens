// ---------------------------------------------------------------------------
// A tracked keyword's saved location, as the place DataForSEO checks it from.
//
// People (and Claude) save a location the way they would write it — "Naples,
// FL", "Naples FL", "Naples, Florida" — while DataForSEO wants its own
// location_name, "Naples,Florida,United States". This turns the first into
// the second so a tracked keyword can be checked where it was meant to be
// tracked, from the SERP Explorer or the MCP alike. A string already in
// DataForSEO's form is passed through; anything unreadable returns null
// rather than a guess, because a wrong location is a paid check of the wrong
// results page.
//
// Pure: the MCP server loads it directly.
// ---------------------------------------------------------------------------

import { US_STATES } from "./usStates.ts";

const ABBR: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

function stateName(raw: string): string | null {
  const t = raw.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return ABBR[t.toUpperCase()] ?? null;
  const hit = US_STATES.find((s) => s.name.toLowerCase() === t.toLowerCase());
  return hit ? hit.name : null;
}

export interface SerpLocation {
  /** "local" for a city, "state" for a whole state, "national" for the whole country (chosen, never a default). */
  scope: "local" | "state" | "national";
  /** DataForSEO location_name, e.g. "Naples,Florida,United States". */
  locationName: string;
  /** Set for a state, whose location code is pinned in usStates.ts, and for the whole country (2840). */
  locationCode?: number;
}

/** The whole United States: DataForSEO's location 2840. */
export const NATIONWIDE: SerpLocation = { scope: "national", locationName: "United States", locationCode: 2840 };
const NATIONWIDE_RE = /^(?:the )?(?:united states(?: of america)?|usa|u\.s\.a?\.?|us|nationwide|the whole country)$/i;

/** "Naples, FL" → { scope: "local", locationName: "Naples,Florida,United States" }; null when it cannot tell. */
export function toSerpLocation(raw: string | undefined | null): SerpLocation | null {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return null;
  // The whole country: only when it is asked for.
  if (NATIONWIDE_RE.test(s)) return { ...NATIONWIDE };
  // Already DataForSEO's own form.
  if (/,\s*United States$/i.test(s)) {
    const parts = s.split(",").map((p) => p.trim());
    const st = US_STATES.find((x) => x.locationName.toLowerCase() === parts.join(",").toLowerCase());
    return st ? { scope: "state", locationName: st.locationName, locationCode: st.code } : { scope: "local", locationName: parts.join(",") };
  }
  // A state on its own.
  const whole = stateName(s);
  if (whole) {
    const st = US_STATES.find((x) => x.name === whole);
    if (st) return { scope: "state", locationName: st.locationName, locationCode: st.code };
  }
  // "City, ST" / "City, State" / "City ST" / "City State".
  let city: string | undefined;
  let state: string | null = null;
  const comma = s.lastIndexOf(",");
  if (comma > 0) {
    city = s.slice(0, comma).trim();
    state = stateName(s.slice(comma + 1));
  } else {
    const words = s.split(" ");
    for (let n = Math.min(3, words.length - 1); n >= 1 && !state; n--) {
      const tail = words.slice(-n).join(" ");
      const st = stateName(tail);
      if (st) {
        state = st;
        city = words.slice(0, -n).join(" ");
      }
    }
  }
  if (!city || !state) return null;
  return { scope: "local", locationName: `${titleCase(city)},${state},United States` };
}

const ABBR_OF: Record<string, string> = Object.fromEntries(Object.entries(ABBR).map(([a, n]) => [n, a]));

/** A state's two letters ("North Carolina" → "NC"), or the name when it has none. */
export const stateAbbr = (name: string) => ABBR_OF[name] ?? name;

/** A state's full name from its name or two letters, or null. */
export const stateFullName = (raw: string | null | undefined): string | null => (raw ? stateName(String(raw)) : null);

/**
 * How a keyword's location reads on a row: "Wilmington, NC", "NC statewide", "Nationwide". Null when it can't be read (or there
 * is none).
 */
export function locationLabel(raw: string | null | undefined): string | null {
  const l = toSerpLocation(raw);
  if (!l) return null;
  if (l.scope === "national") return "Nationwide";
  const parts = l.locationName.split(",");
  if (l.scope === "state") return `${stateAbbr(parts[0])} statewide`;
  return `${parts[0]}, ${stateAbbr(parts[1] ?? "")}`;
}
