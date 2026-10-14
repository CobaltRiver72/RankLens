// ---------------------------------------------------------------------------
// The pure part of every interactive chart in RankLens (docs/PROMPT-INTERACTIVE-CHARTS.md): the words a tooltip uses, the point
// nearest the pointer, the step the arrow keys take, the range buttons of a long time chart, and the segment of a stacked bar under
// the pointer. The components in src/components/charts draw with these, so every chart answers the same way.
//
// Pure: the tests load it directly.
// ---------------------------------------------------------------------------

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A date in words: "Wed 14 Oct 2026". A day ("2026-10-14") is that calendar day wherever the browser is; a moment (ms) is read in
 * the browser's own time zone, or in UTC with `utc` (the tests).
 */
export function dateWords(t: number | string, o: { utc?: boolean; time?: boolean } = {}): string {
  const day = typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t);
  const d = new Date(day ? `${t}T12:00:00Z` : t);
  if (Number.isNaN(d.getTime())) return String(t);
  const utc = day || !!o.utc;
  const wd = utc ? d.getUTCDay() : d.getDay();
  const dd = utc ? d.getUTCDate() : d.getDate();
  const mm = utc ? d.getUTCMonth() : d.getMonth();
  const yy = utc ? d.getUTCFullYear() : d.getFullYear();
  const base = `${DAYS[wd]} ${dd} ${MONTHS[mm]} ${yy}`;
  if (!o.time || day) return base;
  const h = utc ? d.getUTCHours() : d.getHours();
  const m = utc ? d.getUTCMinutes() : d.getMinutes();
  return `${base}, ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** A month in words: "2026-10" → "Oct 2026". */
export function monthWords(ym: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(ym);
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : ym;
}

/** "1,234". */
export const numText = (n: number | null | undefined): string => (n == null || !Number.isFinite(n) ? "—" : Math.round(n).toLocaleString("en-US"));

/** A Google position: "#3.2" for an average, "#7" for one search; null is "not ranking". */
export function posText(n: number | null | undefined, decimals = 1): string {
  if (n == null || !Number.isFinite(n)) return "not ranking";
  const r = Number.isInteger(n) ? String(n) : n.toFixed(decimals);
  return `#${r}`;
}

/** "32%" (of a total; "0%" when there is nothing to divide by). Under 1% but above 0 reads "<1%". */
export function pctText(part: number, total: number): string {
  if (!total || !Number.isFinite(part)) return "0%";
  const p = (part / total) * 100;
  if (p > 0 && p < 1) return "<1%";
  return `${Math.round(p)}%`;
}

/** "1 link", "38 links": the unit is written singular and gains an s. */
export const plural = (n: number, unit: string) => `${numText(n)} ${n === 1 ? unit : unit.endsWith("s") ? unit : `${unit}s`}`;

/** "38 of 120 links · 32%": a part and the whole it is a share of. */
export function shareText(part: number, total: number, unit = ""): string {
  const u = unit ? ` ${total === 1 ? unit : unit.endsWith("s") ? unit : `${unit}s`}` : "";
  return `${numText(part)} of ${numText(total)}${u} · ${pctText(part, total)}`;
}

/** The index of the value nearest to `x` (the earlier one on a tie), or -1 when there are none. Works on unsorted values too. */
export function nearestIndex(xs: readonly number[], x: number): number {
  let best = -1;
  let gap = Infinity;
  for (let i = 0; i < xs.length; i++) {
    const g = Math.abs(xs[i] - x);
    if (g < gap) {
      gap = g;
      best = i;
    }
  }
  return best;
}

/** A pointer's position in the chart's own coordinates: `clientX` over a box `left`…`left + width` drawn from a viewBox `viewWidth` wide. */
export function toViewX(clientX: number, left: number, width: number, viewWidth: number): number {
  if (!width) return 0;
  return ((clientX - left) / width) * viewWidth;
}

/** Where the arrow keys move: the next or previous point, clamped; Home and End go to the ends; nothing active starts at the newest. */
export function stepIndex(current: number | null, key: string, count: number): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (current == null) return key === "ArrowLeft" || key === "ArrowRight" ? count - 1 : null;
  if (key === "ArrowLeft" || key === "ArrowDown") return Math.max(0, current - 1);
  if (key === "ArrowRight" || key === "ArrowUp") return Math.min(count - 1, current + 1);
  return current;
}

// --- ranges on long time charts -------------------------------------------------------------------------------------------------

export type RangeId = "30d" | "90d" | "6m" | "1y" | "all";
export const RANGE_IDS: readonly RangeId[] = ["30d", "90d", "6m", "1y", "all"];
export const RANGE_LABEL: Record<RangeId, string> = { "30d": "30 d", "90d": "90 d", "6m": "6 m", "1y": "1 y", all: "All" };
export const RANGE_DAYS: Record<RangeId, number | null> = { "30d": 30, "90d": 90, "6m": 182, "1y": 365, all: null };
/** A time chart spanning more than this many days offers the range buttons. */
export const LONG_SPAN_DAYS = 60;
const DAY = 86_400_000;

/** Days from the oldest time to the newest. */
export function spanDays(times: readonly number[]): number {
  const t = times.filter((x) => Number.isFinite(x));
  if (t.length < 2) return 0;
  return (Math.max(...t) - Math.min(...t)) / DAY;
}

/** The ranges worth offering for a chart this long: none up to 60 days; otherwise each range shorter than the span, and All. */
export function rangeOptions(span: number): RangeId[] {
  if (span <= LONG_SPAN_DAYS) return [];
  return RANGE_IDS.filter((r) => r === "all" || (RANGE_DAYS[r] as number) < span);
}

/** The first time a range keeps: `days` back from the NEWEST point (not from today), so an older history never shows empty. */
export function rangeStart(range: RangeId, newest: number): number | null {
  const d = RANGE_DAYS[range];
  return d == null ? null : newest - d * DAY;
}

/** The items inside a range, measured back from the newest item. "all", or a range the data doesn't fill, keeps everything. */
export function filterByRange<T>(items: readonly T[], range: RangeId, timeOf: (it: T) => number): T[] {
  if (range === "all" || !items.length) return [...items];
  const newest = Math.max(...items.map(timeOf));
  const start = rangeStart(range, newest);
  return start == null ? [...items] : items.filter((it) => timeOf(it) >= start);
}

// --- stacked bars ---------------------------------------------------------------------------------------------------------------

/** The segment under a point `fraction` (0–1) of the way along a stacked bar, from the segments' values; -1 when there are none. */
export function segmentAt(values: readonly number[], fraction: number): number {
  const total = values.reduce((n, v) => n + Math.max(0, v), 0);
  if (!total) return -1;
  const at = Math.min(Math.max(fraction, 0), 1) * total;
  let run = 0;
  let last = -1;
  for (let i = 0; i < values.length; i++) {
    if (values[i] <= 0) continue;
    last = i;
    run += values[i];
    if (at < run) return i;
  }
  return last;
}

// --- legend toggles ---------------------------------------------------------------------------------------------------------------

/** The series hidden after a click on `key` in the legend: shown ↔ hidden, but never the last one shown (a chart of nothing says nothing). */
export function toggleSeries(hidden: readonly string[], key: string, all: readonly string[]): string[] {
  if (hidden.includes(key)) return hidden.filter((k) => k !== key);
  const next = [...hidden, key];
  return all.every((k) => next.includes(k)) ? [...hidden] : next;
}

// --- column charts --------------------------------------------------------------------------------------------------------------

/** The column under a point `fraction` (0–1) of the way across `count` equal columns, or -1 when there are none. */
export function columnAt(count: number, fraction: number): number {
  if (count <= 0) return -1;
  return Math.min(count - 1, Math.max(0, Math.floor(Math.min(Math.max(fraction, 0), 0.999999) * count)));
}
