// ---------------------------------------------------------------------------
// The client's own Google listing, as the daily Google Maps checks already read it (free: no new call). Each business in a Maps
// check carries its Google category and its opening hours, so the Client page can fill both from it instead of typing them.
//
// The client's own row is found the way every Maps read finds it (rank/mapsPosition.ts: the confirmed listing id, the website, or
// the Business Profile name). The categories every business in those checks shows are offered as suggestions.
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

import { mapsPositionOf } from "../market/competitorsView.ts";
import { WEEKDAYS, type DayHours, type Weekday } from "./types.ts";

/** One business in a Maps check, as stored (only what this reads). */
export interface ListingItem {
  type: string;
  rankGroup?: number;
  domain?: string;
  title?: string;
  cid?: string;
  category?: string | null;
  additionalCategories?: string[] | null;
  /** DataForSEO's hours: { mon: [[openMinute, closeMinute], …], … }; an empty day is closed. */
  workHours?: Record<string, number[][]> | null;
}

export interface OwnListing {
  title: string | null;
  /** The category Google shows most often for the listing (it changes with the search). */
  category: string | null;
  /** How many of the checks that showed a category showed this one: "8 of 10". */
  categoryShown: { times: number; of: number } | null;
  /** The listing's other categories (additional ones, and any other it was shown as). */
  additionalCategories: string[];
  hours: DayHours[] | null;
  /** When the check it came from ran. */
  checkedAt: number;
}

const DAY_KEYS: Record<Weekday, string> = { Monday: "mon", Tuesday: "tue", Wednesday: "wed", Thursday: "thu", Friday: "fri", Saturday: "sat", Sunday: "sun" };
const hhmm = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** DataForSEO's work hours as the Client page's rows: one per day (its first shift), a day with none is Closed. Null when unreadable. */
export function hoursFromListing(w: ListingItem["workHours"]): DayHours[] | null {
  if (!w || typeof w !== "object") return null;
  const known = Object.keys(DAY_KEYS).some((d) => Array.isArray(w[DAY_KEYS[d as Weekday]]));
  if (!known) return null;
  return WEEKDAYS.map((day) => {
    const shifts = Array.isArray(w[DAY_KEYS[day]]) ? w[DAY_KEYS[day]] : [];
    const first = shifts.find((s) => Array.isArray(s) && s.length >= 2 && Number.isFinite(s[0]) && Number.isFinite(s[1]));
    return first ? { day, opens: hhmm(first[0]), closes: hhmm(first[1]) } : { day, closed: true };
  });
}

/**
 * The client's own listing across the Maps checks, or null when it is in none of them. The title and hours come from the newest
 * check it is in. The category does NOT: Google shows the category that fits the search (NVS, 2026-10-15: "Window tinting service"
 * on 8 tint searches, "Car detailing service" on 2 PPF ones), so the primary category is the one shown most often, with how often
 * (`categoryShown`); the others it showed go with the additional categories.
 * `identity`: the client's domain, its names and its confirmed listing id (rank/mapsPosition.ts mapsIdentity).
 */
export function ownListingOf(
  checks: readonly { checkedAt: number; items: readonly ListingItem[] }[],
  identity: { domain: string; names: readonly string[]; cid: string | null },
): OwnListing | null {
  const found: { checkedAt: number; it: ListingItem }[] = [];
  for (const c of [...checks].sort((a, b) => b.checkedAt - a.checkedAt)) {
    const pos = mapsPositionOf(c.items as never, identity.domain, identity.names, "maps", identity.cid);
    if (pos == null) continue;
    const it = c.items.find((x) => x.type === "maps" && x.rankGroup === pos);
    if (it) found.push({ checkedAt: c.checkedAt, it });
  }
  if (!found.length) return null;
  const newest = found[0];
  // Most often shown first; a tie goes to the newer one (found is newest first).
  const shown = new Map<string, number>();
  for (const f of found) if (f.it.category) shown.set(f.it.category, (shown.get(f.it.category) ?? 0) + 1);
  const ranked = [...shown.entries()].sort((a, b) => b[1] - a[1]);
  const category = ranked[0]?.[0] ?? null;
  const withCategory = found.filter((f) => f.it.category).length;
  const extra: string[] = [];
  for (const f of found)
    for (const x of [f.it.category, ...(Array.isArray(f.it.additionalCategories) ? f.it.additionalCategories : [])])
      if (typeof x === "string" && x && x !== category && !extra.includes(x)) extra.push(x);
  const hoursFrom = found.find((f) => hoursFromListing(f.it.workHours));
  return {
    title: newest.it.title ?? null,
    category,
    categoryShown: category ? { times: shown.get(category)!, of: withCategory } : null,
    additionalCategories: extra,
    hours: hoursFrom ? hoursFromListing(hoursFrom.it.workHours) : null,
    checkedAt: newest.checkedAt,
  };
}

/** Every Google category the businesses in these checks show, most common first: suggestions for the client's own. */
export function categoriesSeen(checks: readonly { items: readonly ListingItem[] }[]): string[] {
  const n = new Map<string, number>();
  for (const c of checks) for (const it of c.items) if (it.type === "maps" && it.category) n.set(it.category, (n.get(it.category) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
}

/** One day of the saved hours against Google's: "9:00–17:00", "Closed", or "—" (nothing saved / Google shows nothing). */
export interface HoursDay {
  day: Weekday;
  saved: string;
  google: string;
  same: boolean;
}

const dayText = (rows: readonly DayHours[] | null | undefined, day: Weekday): string => {
  const r = (rows ?? []).find((h) => h?.day === day);
  if (!r) return "—";
  if (r.closed) return "Closed";
  return r.opens || r.closes ? `${r.opens ?? "?"}–${r.closes ?? "?"}` : "—";
};

/**
 * The saved hours next to the hours Google shows, day by day. Filling from Google never replaces saved hours silently: when they
 * differ (`differs`), the app and the MCP show this and wait for a yes. `empty`: nothing saved yet, so filling replaces nothing.
 */
export function compareHours(saved: readonly DayHours[] | null | undefined, google: readonly DayHours[] | null | undefined): { days: HoursDay[]; empty: boolean; differs: boolean; differentDays: Weekday[] } {
  const rows = Array.isArray(saved) ? saved : [];
  const days = WEEKDAYS.map((day) => {
    const s = dayText(rows, day);
    const g = dayText(google, day);
    return { day, saved: s, google: g, same: s === g };
  });
  const empty = days.every((d) => d.saved === "—");
  const differentDays = days.filter((d) => !d.same).map((d) => d.day);
  return { days, empty, differs: !empty && differentDays.length > 0, differentDays };
}
