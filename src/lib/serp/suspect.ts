// ---------------------------------------------------------------------------
// Is a scheduled SERP check broken? (docs/HANDOFF-2026-10-06-serp-changes-maps.md, item A.)
//
// On 2026-10-06 the 06:02 UTC daily run came back with results from other
// states for every SFSC keyword; the client and its competitors vanished from
// organic. A re-check minutes later was normal: a bad one-off, not Google. A
// bad check must not replace a good one as "latest", so each new scheduled check
// is read against the one before it:
//
//   1. far fewer organic results than the depth asked (under half);
//   2. the client AND most of its chosen competitors dropped out of organic at
//      once, on most of the client's keywords in the same run;
//   3. results that are not local: several of the top 10 name another state.
//
// A suspect check is KEPT (flagged, never deleted) and the previous good check
// stays the latest. It is re-tried once, an hour later. A check with no good
// check before it is never suspect (there is nothing to keep), and after two
// suspect checks in a row the third is accepted: a lasting change is real.
//
// Pure: the server, the app and the tests load it.
// ---------------------------------------------------------------------------

import { US_STATES } from "./usStates.ts";
import { domainOf, type RankedItem } from "../rank/competitors.ts";
import { normalizeDomain } from "../projectDomain.ts";

/** Suspect checks in a row after which the next one is accepted as real. */
export const ACCEPT_AFTER_SUSPECTS = 2;
/** A suspect check is re-tried no sooner than this (ms). */
export const RETRY_AFTER_MS = 60 * 60_000;

/** What a check says about where it was run (companion/providers/dataforseo.mjs `taskProof`). */
export interface CheckProof {
  /** What we sent: exactly one of a coordinate, a code or a name. */
  sent?: { locationCoordinate?: string; locationCode?: number; locationName?: string; zip?: string; placeFallback?: boolean };
  /** Where DataForSEO says it ran the check. */
  used?: { locationCode?: number };
}

/**
 * Rule 4: the check was not run where it was asked. Only a clear contradiction counts: we asked by numeric code and
 * DataForSEO answers with a different one. A coordinate or a name has no code to compare, so it is never flagged here
 * (a coordinate's echo is read against the real answer in the one-cent test, docs/LOCAL-AND-AI-PLAN.md L0).
 */
export function locationMismatch(p: CheckProof | null | undefined): string | null {
  // A ZIP check may be answered with the code of the city around it: that is the same place, not a contradiction.
  if (p?.sent?.zip) return null;
  const asked = p?.sent?.locationCode;
  const used = p?.used?.locationCode;
  if (typeof asked !== "number" || typeof used !== "number" || asked === used) return null;
  return `Google ran this check from another place than the one asked (asked location ${asked}, ran from ${used})`;
}

export interface AssessInput {
  id: string;
  /** Where the check says it was run (rule 4). */
  proof?: CheckProof | null;
  /** DataForSEO location_name, e.g. "Naples,Florida,United States". */
  locationName: string;
  depth: number;
  items: readonly RankedItem[];
  /** The client's own domain, if known. */
  clientDomain?: string | null;
  /** Competitors chosen for this keyword and the client's list (domains). */
  competitors?: readonly string[];
  /** The previous GOOD check's results (null: none, so nothing can be judged suspect). */
  previous: readonly RankedItem[] | null;
  /** Suspect checks in a row just before this one. */
  earlierSuspects?: number;
}

const organic = (items: readonly RankedItem[]) => items.filter((i) => i.type === "organic" && i.rankGroup != null);
const STATE_NAMES = US_STATES.map((s) => s.name);
export const ABBR_TO_NAME: Record<string, string> = {};
for (const [abbr, name] of Object.entries({
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
})) ABBR_TO_NAME[abbr] = name;

/** The US state a DataForSEO location name is in ("Naples,Florida,United States" → "Florida"), or null. */
export function locationState(locationName: string): string | null {
  const parts = String(locationName ?? "").split(",").map((p) => p.trim());
  if (parts.length < 2 || !/^united states$/i.test(parts[parts.length - 1])) return parts.length === 2 && STATE_NAMES.includes(parts[0]) ? parts[0] : null;
  const st = parts[parts.length - 2];
  return STATE_NAMES.find((n) => n.toLowerCase() === st.toLowerCase()) ?? null;
}

const lower = (s: string) => s.toLowerCase();
const wordRe = (name: string) => new RegExp(`(^|[^a-z])${name.toLowerCase().replace(/\s+/g, "[\\s-]+")}([^a-z]|$)`);
const STATE_RES = STATE_NAMES.map((n) => ({ name: n, re: wordRe(n) }));

/** The states a result's title and address name: full names, and ", ST" in the title. */
export function statesNamed(it: { title?: string; url?: string }): Set<string> {
  const out = new Set<string>();
  const title = String(it.title ?? "");
  const text = lower(`${title} ${decodeURIComponent(safe(it.url ?? "")).replace(/^https?:\/\/[^/]+/, " ")}`);
  for (const s of STATE_RES) if (s.re.test(text)) out.add(s.name);
  for (const m of title.matchAll(/,\s*([A-Z]{2})\b/g)) {
    const n = ABBR_TO_NAME[m[1]];
    if (n) out.add(n);
  }
  return out;
}
function safe(s: string) {
  try {
    decodeURIComponent(s);
    return s;
  } catch {
    return "";
  }
}

/** Rules 1 and 3: is this check broken on its own? Returns the reason, or null. */
export function ownReason(c: Pick<AssessInput, "locationName" | "depth" | "items"> & { previous?: readonly RankedItem[] | null }): string | null {
  const org = organic(c.items);
  const got = new Set(org.map((i) => i.rankGroup)).size;
  // A keyword whose results are always short (the previous good check was too) is not "broken" by being short again.
  const usuallyShort = !!c.previous && new Set(organic(c.previous).map((i) => i.rankGroup)).size < Math.max(1, c.depth / 2);
  if (!usuallyShort && got < Math.max(1, c.depth / 2)) return `only ${got} organic results came back, ${c.depth} were asked for`;
  const home = locationState(c.locationName);
  if (home) {
    const top = org.filter((i) => (i.rankGroup as number) <= 10);
    let other = 0;
    let own = 0;
    const seen = new Set<string>();
    for (const it of top) {
      const named = statesNamed(it);
      if (named.has(home)) own++;
      else if (named.size) {
        other++;
        for (const n of named) seen.add(n);
      }
    }
    if (other >= 3 && other > own) return `${other} of the top ${top.length} name another state (${[...seen].slice(0, 3).join(", ")}), not ${home}`;
  }
  return null;
}

const inResults = (items: readonly RankedItem[], domain: string) => {
  const want = normalizeDomain(domain);
  if (!want) return false;
  return organic(items).some((it) => {
    const d = domainOf(it);
    return !!d && (d === want || d.endsWith(`.${want}`));
  });
};

/**
 * Rule 2 for one keyword: "dropped" when the client was in the previous good check and is gone, and most of the
 * competitors that were there are gone too. `null` when it cannot say (the client wasn't there to drop out).
 */
export function droppedOut(c: Pick<AssessInput, "items" | "clientDomain" | "competitors" | "previous">): boolean | null {
  if (!c.previous || !c.clientDomain) return null;
  if (!inResults(c.previous, c.clientDomain)) return null;
  const was = [...new Set(c.competitors ?? [])].filter((d) => inResults(c.previous!, d));
  const gone = was.filter((d) => !inResults(c.items, d)).length;
  return !inResults(c.items, c.clientDomain) && (was.length === 0 || gone / was.length >= 0.6) && (was.length > 0 || false);
}

export interface RunVerdict {
  /** check id → why it is suspect. */
  suspect: Map<string, string>;
  /** check id → note: unusual but accepted (after repeated suspect checks). */
  accepted: Map<string, string>;
}

/**
 * Judge one client's checks from one run. A check is suspect when it breaks rule 1 or 3 by itself, or when it
 * dropped out (rule 2) and at least 60% of the run's judged keywords (three at least) did the same. Checks with no
 * good check before them are never suspect; after `ACCEPT_AFTER_SUSPECTS` suspect checks in a row, the next is
 * accepted with a note.
 */
export function assessRun(checks: readonly AssessInput[]): RunVerdict {
  const suspect = new Map<string, string>();
  const accepted = new Map<string, string>();
  const judged = checks.filter((c) => c.previous);
  const eligible = judged.map((c) => ({ c, dropped: droppedOut(c) })).filter((x) => x.dropped !== null);
  const dropped = eligible.filter((x) => x.dropped);
  const runWide = eligible.length >= 3 && dropped.length / eligible.length >= 0.6;
  const droppedIds = new Set(runWide ? dropped.map((x) => x.c.id) : []);
  // Rule 4 needs no earlier check to compare with: a check from the wrong place is never shown as truth.
  for (const c of checks.filter((x) => !x.previous)) {
    const wrong = locationMismatch(c.proof);
    if (!wrong) continue;
    if ((c.earlierSuspects ?? 0) >= ACCEPT_AFTER_SUSPECTS) accepted.set(c.id, `unusual (${wrong}) but it held after ${c.earlierSuspects} checks, so it is taken as real`);
    else suspect.set(c.id, wrong);
  }
  for (const c of judged) {
    let reason = locationMismatch(c.proof) ?? ownReason(c);
    if (!reason && droppedIds.has(c.id)) {
      reason = `the site and most of its competitors dropped out of the organic results at once, on ${dropped.length} of ${eligible.length} keywords in this run`;
    }
    if (!reason) continue;
    if ((c.earlierSuspects ?? 0) >= ACCEPT_AFTER_SUSPECTS) accepted.set(c.id, `unusual (${reason}) but it held after ${c.earlierSuspects} checks, so it is taken as real`);
    else suspect.set(c.id, reason);
  }
  return { suspect, accepted };
}

/**
 * A map check (Google Maps' businesses) is judged on its own, lightly: far fewer businesses than the good check before
 * it (under half, when that one had at least 5). With no good check before it, never suspect; after two in a row the
 * next is accepted, as for organic checks.
 */
export function assessMaps(c: { items: readonly RankedItem[]; previous: readonly RankedItem[] | null; earlierSuspects?: number; proof?: CheckProof | null; /** "finder" judges the Local Finder list the same way. */ kind?: "maps" | "finder" }): { suspect?: string; accepted?: string } {
  const wrong = locationMismatch(c.proof);
  if (wrong) return (c.earlierSuspects ?? 0) >= ACCEPT_AFTER_SUSPECTS ? { accepted: `unusual (${wrong}) but it held after ${c.earlierSuspects} checks, so it is taken as real` } : { suspect: wrong };
  if (!c.previous) return {};
  const type = c.kind ?? "maps";
  const count = (items: readonly RankedItem[]) => new Set(items.filter((i) => i.type === type && i.rankGroup != null).map((i) => i.rankGroup)).size;
  const got = count(c.items);
  const was = count(c.previous);
  if (was < 5 || got >= was / 2) return {};
  const reason = `only ${got} businesses came back from ${type === "finder" ? "the More businesses list" : "Google Maps"}, ${was} the time before`;
  return (c.earlierSuspects ?? 0) >= ACCEPT_AFTER_SUSPECTS ? { accepted: `unusual (${reason}) but it held after ${c.earlierSuspects} checks, so it is taken as real` } : { suspect: reason };
}

/**
 * The broken check of 28-31 Oct 2026 (FIX 21): Google reported 0 results for the search, and most of the results it did list are shops from other
 * states. Judged on the check ALONE: no good check before it is needed (a one-off run over stored history has to say so for every check in a
 * broken streak, and the "accept after two in a row" rule must not turn the third and fourth day into real answers).
 *
 *   `broken`  : resultsCount === 0 and at least two of the results that name a state name another one, more than name the check's own.
 *   `heldBack`: resultsCount === 0 but the results do not say they are from elsewhere (nothing names a state): not flagged, listed for a person to judge.
 * null for a check Google gave a normal answer for (resultsCount missing or above 0).
 */
export function zeroResultsVerdict(c: { resultsCount?: number | null; locationName: string; /** The state the check belongs to when its location name does not say (a ZIP, a pin): the client's usual state. */ homeState?: string | null; items: readonly RankedItem[] }): { broken: string } | { heldBack: string } | null {
  if (c.resultsCount !== 0) return null;
  const home = locationState(c.locationName) ?? c.homeState ?? null;
  const top = organic(c.items).filter((i) => (i.rankGroup as number) <= 10);
  let other = 0;
  let own = 0;
  const seen = new Set<string>();
  for (const it of top) {
    const named = statesNamed(it);
    if (home && named.has(home)) own++;
    else if (named.size) {
      other++;
      for (const n of named) seen.add(n);
    }
  }
  if (home && other >= 2 && other > own) return { broken: `Google reported 0 results for this search and ${other} of the top ${top.length} results name another state (${[...seen].slice(0, 3).join(", ")}), not ${home}` };
  return { heldBack: `Google reported 0 results for this search but the results do not clearly come from another state (${other} name another state, ${own} name ${home ?? "the check's own"})` };
}
