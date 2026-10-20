// The report period the Keyword page follows (the period picker in the top bar: a stored snapshot, or a live Search Console range).
// Pure: the dates and a label for sentences ("in the last 28 days").

import { isRangeId, rangeId, resolveRange, previousPeriod } from "@/lib/gsc/live";

export interface Period {
  start: string;
  end: string;
  /** For a sentence: "in the last 28 days", "from 2026-09-01 to 2026-09-28". */
  label: string;
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

/** The period of the active selection, or null when it has no dates (an export with no range). `firstDay` is the first stored Search Console day (for "all"). */
export function periodOf(activeId: string | null, snapshots: readonly { id: string; rangeStart?: string; rangeEnd?: string; label: string }[], firstDay?: string | null): Period | null {
  if (!activeId) return null;
  if (isRangeId(activeId)) {
    const r = resolveRange(activeId, firstDay);
    if (!r) return null;
    const label = r.spec.kind === "last" ? `in the last ${r.spec.days} days` : r.spec.kind === "all" ? "over all stored history" : `from ${r.start} to ${r.end}`;
    return { start: r.start, end: r.end, label };
  }
  const s = snapshots.find((x) => x.id === activeId);
  if (!s?.rangeStart || !s.rangeEnd) return null;
  return { start: s.rangeStart, end: s.rangeEnd, label: `from ${s.rangeStart} to ${s.rangeEnd}` };
}

/** How many days back from today the period starts (for the stored checks' "days" parameter), at least `min`, at most the store's 3650. */
export function daysBack(p: Period | null, min = 90): number {
  if (!p) return min;
  const n = dayDiff(p.start, new Date().toISOString().slice(0, 10)) + 1;
  return Math.max(min, Math.min(n, 3650));
}

export { isRangeId, rangeId, previousPeriod };
