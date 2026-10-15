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

/** A day as "14 Oct 2026": from "2026-10-14" (that calendar day, wherever the browser is), a Date, or ms. Unreadable → "—". */
export function fmtDate(d: string | number | Date | null | undefined): string {
  if (d == null || d === "") return "—";
  const day = typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d);
  const date = day ? new Date(`${(d as string).slice(0, 10)}T12:00:00Z`) : new Date(d);
  if (Number.isNaN(date.getTime())) return "—";
  const dd = day ? date.getUTCDate() : date.getDate();
  const mm = day ? date.getUTCMonth() : date.getMonth();
  const yy = day ? date.getUTCFullYear() : date.getFullYear();
  return `${dd} ${MONTHS[mm]} ${yy}`;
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
