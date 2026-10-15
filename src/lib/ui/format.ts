// ---------------------------------------------------------------------------
// How money, dates and "how long ago" are written (docs/DESIGN-SYSTEM.md §10), so a price or a day reads the same on every page.
// Counts, percents and ranks are fmtInt / fmtPct / fmtPos in src/lib/utils.ts. Pure: test/ui_sizes_check.mjs loads this directly.
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Dollars: "$0.0042" under a cent (a single check is cheaper than that), "$0.03" to the cent under $10, whole dollars with
 * thousands separators from $10. null / NaN is "—". Negative amounts keep the sign: "-$4.20".
 */
export function fmtMoney(n: number | null | undefined, o: { cents?: boolean } = {}): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a === 0) return "$0.00";
  if (a < 0.01) return `${sign}$${a.toFixed(4)}`;
  // `cents`: the exact amount to the cent at any size ("$47.04", "$1,250.50"): a balance, a price someone paid.
  if (a < 10 || o.cents) return `${sign}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
}

/**
 * A day as "14 Oct 2026": from "2026-10-14" (that calendar day, wherever the browser is), or a Date / ms (the day it falls on in the owner's
 * time zone, below). Unreadable → "—". Use it where only a day is meant; where a moment is meant use fmtDateTime.
 */
export function fmtDate(d: string | number | Date | null | undefined): string {
  if (d == null || d === "") return "—";
  const day = typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d);
  if (day) {
    const date = new Date(`${(d as string).slice(0, 10)}T12:00:00Z`);
    if (Number.isNaN(date.getTime())) return "—";
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  }
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return "—";
  const p = zoneParts(date.getTime());
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

// --- The owner's time zone ---------------------------------------------------------------------------------------------------------
// The server runs in UTC and every moment is stored as UTC milliseconds. A person reads them in ONE zone, the owner's (default Pacific),
// set once in Settings (the server keeps it: GET/PUT /api/settings/owner) so the app, the MCP and the reports agree. `fmtDateTime` and
// its siblings give the date AND the time with the zone's label ("Thu 15 Oct, 2:29 PM PDT"); a day-only value stays fmtDate.

export const DEFAULT_ZONE = "America/Los_Angeles";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let ownerZone = DEFAULT_ZONE;

/** Is this an IANA zone name this runtime knows ("America/Los_Angeles")? */
export function isValidZone(z: unknown): z is string {
  if (typeof z !== "string" || !z.trim() || z.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return true;
  } catch {
    return false;
  }
}
/** The zone every time is shown in. */
export const getOwnerZone = (): string => ownerZone;
/** Set it (the app, once the server's setting is read). A name that is not a zone is ignored. */
export function setOwnerZone(z: unknown): string {
  if (isValidZone(z)) ownerZone = z;
  return ownerZone;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string, opts: Intl.DateTimeFormatOptions, key: string): Intl.DateTimeFormat {
  const k = `${tz}|${key}`;
  let f = dtfCache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts });
    dtfCache.set(k, f);
  }
  return f;
}

export interface ZoneParts {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
  /** 0-23 */
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday */
  weekday: number;
}
/** The wall-clock fields of a moment in a zone. */
export function zoneParts(ms: number, tz: string = ownerZone): ZoneParts {
  const parts = dtf(tz, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23", weekday: "short" }, "parts").formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const hour = Number(get("hour")) % 24;
  return { year: Number(get("year")), month: Number(get("month")), day: Number(get("day")), hour, minute: Number(get("minute")), second: Number(get("second")), weekday: Math.max(0, WEEKDAYS.indexOf(get("weekday"))) };
}

/** The zone's short label at that moment: "PDT" in summer, "PST" in winter (a zone with no letters gives its offset, "GMT+1"). */
export function zoneAbbr(ms: number = Date.now(), tz: string = ownerZone): string {
  return dtf(tz, { timeZoneName: "short" }, "short").formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? tz;
}
/** The zone's name in words: "Pacific time". */
export function zoneName(ms: number = Date.now(), tz: string = ownerZone): string {
  const v = dtf(tz, { timeZoneName: "longGeneric" }, "long").formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value;
  return v ? v.replace(/ Time$/, " time") : tz;
}
/** Minutes the zone is ahead of UTC at that moment (-420 for PDT). */
export function zoneOffsetMinutes(ms: number, tz: string = ownerZone): number {
  const p = zoneParts(ms, tz);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60_000);
}

const two = (n: number) => String(n).padStart(2, "0");
const clock12 = (p: ZoneParts) => `${p.hour % 12 || 12}:${two(p.minute)} ${p.hour < 12 ? "AM" : "PM"}`;

/**
 * A moment as the owner reads it: "Thu 15 Oct, 2:29 PM PDT" (the year is added when it is not this year in that zone: "Thu 15 Oct 2025,
 * 2:29 PM PST"). `now` is for the tests. Unreadable → "—".
 */
export function fmtDateTime(ms: number | string | Date | null | undefined, o: { tz?: string; now?: number; label?: boolean } = {}): string {
  // A day with no time ("2026-10-14") is a day, not midnight UTC: it keeps its own date.
  if (typeof ms === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ms)) return fmtDate(ms);
  const t = ms instanceof Date ? ms.getTime() : typeof ms === "string" ? Date.parse(ms) : ms;
  if (t == null || !Number.isFinite(t)) return "—";
  const tz = o.tz ?? ownerZone;
  const p = zoneParts(t, tz);
  const thisYear = zoneParts(o.now ?? Date.now(), tz).year;
  const date = `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}${p.year === thisYear ? "" : ` ${p.year}`}`;
  return `${date}, ${clock12(p)}${o.label === false ? "" : ` ${zoneAbbr(t, tz)}`}`;
}
/**
 * A moment in two lines for a table cell: the date and the time with its zone label: ["Thu 15 Oct", "2:29 PM PDT"] (the year is added for another
 * year). A day with no time gives [date, null].
 */
export function fmtWhenLines(ms: number | string | Date | null | undefined, o: { tz?: string; now?: number } = {}): [string, string | null] {
  const full = fmtDateTime(ms, o);
  if (full === "—") return ["—", null];
  const i = full.indexOf(", ");
  return i < 0 ? [full, null] : [full.slice(0, i), full.slice(i + 2)];
}
/** Just the time of day with its label: "2:29 PM PDT". */
export function fmtTime(ms: number | string | Date | null | undefined, o: { tz?: string; label?: boolean } = {}): string {
  const t = ms instanceof Date ? ms.getTime() : typeof ms === "string" ? Date.parse(ms) : ms;
  if (t == null || !Number.isFinite(t)) return "—";
  const tz = o.tz ?? ownerZone;
  return `${clock12(zoneParts(t, tz))}${o.label === false ? "" : ` ${zoneAbbr(t, tz)}`}`;
}
/** The header clock's line: "Thu, Oct 15 · Pacific time · PDT". */
export function fmtClockLine(ms: number = Date.now(), tz: string = ownerZone): string {
  const p = zoneParts(ms, tz);
  return `${WEEKDAYS[p.weekday]}, ${MONTHS[p.month - 1]} ${p.day} · ${zoneName(ms, tz)} · ${zoneAbbr(ms, tz)}`;
}
/** The day a moment falls on in the zone, yyyy-mm-dd (the chart's day). */
export function dayInZone(ms: number, tz: string = ownerZone): string {
  const p = zoneParts(ms, tz);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
}
/** An ISO 8601 time with the zone's own offset: "2026-10-15T14:29:00-07:00" (what the MCP gives beside the UTC field). */
export function localIso(ms: number, tz: string = ownerZone): string {
  const p = zoneParts(ms, tz);
  const off = zoneOffsetMinutes(ms, tz);
  const a = Math.abs(off);
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}:${two(p.second)}${off < 0 ? "-" : "+"}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}

/** "just now", "5 min ago", "3 h ago", "4 days ago", then the date. `now` is for the tests. */
export function fmtAgo(ms: number | null | undefined, now: number = Date.now()): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const min = Math.round((now - ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  if (min < 30 * 1440) return `${Math.round(min / 1440)} days ago`;
  return fmtDate(ms);
}

/**
 * "Run" → "Yes, run": the label of a confirm button, from the action's own label. The first letter is lower-cased only when the word is
 * ordinary ("Run", "Scan for $0.12"); a name or an acronym keeps its capitals ("AI check" → "Yes, AI check", "SERP check" → "Yes, SERP check").
 */
export function confirmLabel(label: string): string {
  const t = label.trim();
  if (!t) return "Yes";
  const firstWord = t.split(/\s/)[0];
  const ordinary = /^[A-Z][a-z]*$/.test(firstWord) || /^[a-z]/.test(firstWord);
  return `Yes, ${ordinary ? t.charAt(0).toLowerCase() + t.slice(1) : t}`;
}

/** A range of days: "1 Sep – 28 Sep 2026" (the year once, when both ends share it), "28 Dec 2025 – 3 Jan 2026" across a year. */
export function fmtRange(start: string | null | undefined, end: string | null | undefined): string {
  if (!start && !end) return "—";
  if (!start || !end) return fmtDate(start ?? end);
  const a = fmtDate(start);
  const b = fmtDate(end);
  if (a === "—" || b === "—") return a === "—" ? b : a;
  const ya = a.slice(-4);
  return ya === b.slice(-4) ? `${a.slice(0, -5)} – ${b}` : `${a} – ${b}`;
}

/** The first moment of a day (yyyy-mm-dd) in the zone, in ms. Handles a zone whose clock jumps at midnight. */
export function startOfDayMs(day: string, tz: string = ownerZone): number {
  const [y, m, d] = day.split("-").map(Number);
  let t = Date.UTC(y, m - 1, d);
  // The zone is `offset` ahead of UTC at that wall time: the same wall clock in UTC minus the offset. Twice, because the offset at the guess can differ from the offset at the answer.
  for (let i = 0; i < 2; i++) t = Date.UTC(y, m - 1, d) - zoneOffsetMinutes(t, tz) * 60_000;
  return t;
}
