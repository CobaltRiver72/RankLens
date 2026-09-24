// ---------------------------------------------------------------------------
// The arithmetic behind the Business and Owner form, kept out of the view.
//
// Split out so it can be checked without a DOM, because every function here
// decides what a keystroke or a Save WRITES. Each one replaces a way the form
// used to store something nobody typed: a whole record saved over edits that
// landed while it was open, a pasted coordinate pair stored as NaN and
// published as null, "25-30" miles stored as 2,530, and a split shift deleted
// by an edit to a different day.
// ---------------------------------------------------------------------------

import { WEEKDAYS, type DayHours, type Weekday } from "@/lib/client/types";

/** The keys whose value differs between two versions of one record. */
export function changedKeys<T extends object>(base: T, next: T): string[] {
  const keys = new Set([...Object.keys(base), ...Object.keys(next)]);
  const a = base as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/**
 * The operator's edits, laid onto the record as it is NOW.
 *
 * Only the fields they changed. Saving the draft whole replaced the business
 * and owner objects with the copy the draft had been started from, so a fill
 * from intake — or anything else — that landed while the form was open was
 * quietly undone by Save, and its answers still said where they had gone.
 */
export function mergeChanges<T extends object>(fresh: T, base: T, draft: T): T {
  const out = { ...fresh } as Record<string, unknown>;
  const d = draft as Record<string, unknown>;
  for (const k of changedKeys(base, draft)) {
    if (d[k] === undefined) delete out[k];
    else out[k] = d[k];
  }
  return out as T;
}

/** What one coordinate box holds, read. */
export type CoordinateInput =
  | { kind: "empty" }
  | { kind: "one"; value: number }
  | { kind: "pair"; latitude: number; longitude: number }
  | { kind: "unreadable" };

const DEGREES = /^[-+]?\d+(?:\.\d+)?$/;

/**
 * A latitude or longitude as typed — or the pair, which is what gets pasted.
 *
 * Google Maps copies "32.9346, -97.2519", and Number() of that is NaN: it was
 * stored, and published as `"latitude": null`. A pair fills both boxes. Any
 * other shape, and any number past the limit, is unreadable rather than
 * stored — a location that is wrong is worse than one that is missing.
 */
export function readCoordinate(raw: string, limit: 90 | 180): CoordinateInput {
  const t = raw.trim();
  if (!t) return { kind: "empty" };
  const pair = /^([-+]?\d+(?:\.\d+)?)\s*[,\s]\s*([-+]?\d+(?:\.\d+)?)$/.exec(t);
  if (pair) {
    const latitude = Number(pair[1]);
    const longitude = Number(pair[2]);
    return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { kind: "pair", latitude, longitude } : { kind: "unreadable" };
  }
  if (!DEGREES.test(t)) return { kind: "unreadable" };
  const n = Number(t);
  return Math.abs(n) <= limit ? { kind: "one", value: n } : { kind: "unreadable" };
}

/**
 * A service radius typed in miles, as metres.
 *
 * One number, optionally followed by "mi" or "miles". Stripping every
 * non-digit turned "25-30" into 2,530 miles, published as a circle four
 * thousand kilometres wide. A range is two radii, and there is no honest
 * single one to pick from it.
 */
export function readMiles(raw: string): { kind: "empty" } | { kind: "metres"; value: number } | { kind: "unreadable" } {
  const t = raw.trim();
  if (!t) return { kind: "empty" };
  const m = /^(\d+(?:\.\d+)?)\s*(?:mi|miles?)?$/i.exec(t);
  const miles = m ? Number(m[1]) : NaN;
  return Number.isFinite(miles) && miles > 0 ? { kind: "metres", value: Math.round(miles * 1609.344) } : { kind: "unreadable" };
}

/**
 * Change one day's hours and no other row.
 *
 * The hours are a LIST in which a day may repeat: a split shift is two rows
 * for one day, which is what lets generate.ts publish it. The editor keyed
 * them by day, which showed only the last row for each day and then rebuilt
 * the whole week from that map on every edit — so changing Tuesday deleted
 * Monday's morning shift. Now the FIRST row for the day is the one edited and
 * every other row is kept as it was. Marking a day closed is the one edit that
 * replaces all of its rows, because closed means closed.
 */
export function setDayHours(
  hours: readonly DayHours[] | undefined,
  day: Weekday,
  patch: Partial<Omit<DayHours, "day">>,
): DayHours[] {
  const rows = Array.isArray(hours) ? hours : [];
  const found = rows.findIndex((h) => h?.day === day);
  const at = found === -1 ? rows.length : found;
  let next = found === -1 ? [...rows, { day, ...patch }] : rows.map((h, i) => (i === at ? { ...h, ...patch } : h));
  if (patch.closed) next = next.filter((h, i) => h.day !== day || i === at);
  return next
    .filter((h) => h.closed || h.opens || h.closes)
    .sort((a, b) => WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day));
}
