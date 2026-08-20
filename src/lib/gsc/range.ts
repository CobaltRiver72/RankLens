// ---------------------------------------------------------------------------
// GSC date-range slicing.
//
// Keyword/page rows are stored per SNAPSHOT (aggregated over its whole range),
// so viewing an arbitrary window means querying the Search Console API for that
// window. This turns a chosen range into a snapshot (reusing an existing one for
// the same range so re-selecting is instant), which the existing Pages/Keywords
// views + drill-in already render — and because the snapshot becomes "active"
// (persisted), clicking into a URL keeps the same range.
// ---------------------------------------------------------------------------

import { db, type Project } from "@/lib/db";
import { syncGsc } from "./sync";

export interface RangePreset {
  /** Show the resolved yyyy-mm-dd under the label. Worth the space on short
   *  windows, where "which days is this actually?" is not obvious; pure noise on
   *  "Last 12 months". Display only — it does not affect the range. */
  showDates?: boolean;
  key: string;
  label: string;
  days: number;
}

/** Trailing-window presets (GSC caps history at ~16 months / 480 days). */
export const RANGE_PRESETS: RangePreset[] = [
  // Every window ends TODAY, including the one-day one.
  //
  // Two wrong answers were tried first, so they are worth recording. Subtracting
  // Search Console's documented 2–3 day reporting lag looked prudent and was
  // not: measured across 18 live properties, 16 had impressions for the current
  // day, because syncGsc requests dataState "all" and that includes the day in
  // progress. A fixed lag just hid the two freshest days.
  //
  // Ending at the newest day already STORED was worse. ensureRangeSnapshot
  // fetches whatever range it is handed, so the stored data marks the last time
  // this client was synced, not the limit of what Google will serve. A client
  // last synced ten days ago would have shown a ten-day-old day labelled
  // "Last 24 hours".
  //
  // So: end today, and let a short window come back thin if Google really is
  // behind for that property. Thin-but-current beats confidently stale.
  { key: "24h", label: "Last 24 hours", days: 1, showDates: true },
  { key: "3d", label: "Last 3 days", days: 3, showDates: true },
  { key: "7d", label: "Last 7 days", days: 7, showDates: true },
  { key: "14d", label: "Last 14 days", days: 14, showDates: true },
  { key: "28d", label: "Last 28 days", days: 28 },
  { key: "3m", label: "Last 3 months", days: 90 },
  { key: "6m", label: "Last 6 months", days: 180 },
  { key: "12m", label: "Last 12 months", days: 365 },
  { key: "16m", label: "Last 16 months", days: 480 },
];

/**
 * yyyy-mm-dd from the date's LOCAL calendar fields, not its UTC ones.
 *
 * toISOString() would be shorter and wrong: it renders the UTC day, so local
 * midnight formats as the previous date at any positive offset, and an evening
 * "today" formats as tomorrow at any negative one. Search Console days are
 * calendar days, so the local fields are the ones that mean anything here.
 */
function iso(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Trailing window of `days` ending today, as yyyy-mm-dd.
 *
 * `days - 1` on the start, so a 1-day window is one day rather than two. The
 * previous form stepped back a full `days`: invisible at 480, wrong at 1.
 *
 * Tail days Google has not published yet are simply absent from the response,
 * not an error.
 */
export function rangeForDays(days: number): { startDate: string; endDate: string } {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - (days - 1));
  return { startDate: iso(start), endDate: iso(end) };
}

/** yyyy-mm-dd for today (used to bound the custom-range end input). */
export function todayIso(): string {
  return iso(new Date());
}

/**
 * Return the snapshot id for a GSC date range: reuse an existing API snapshot
 * with the exact same property+range, otherwise sync one from the API.
 * `coverage: "querypage"` is required so the page→keywords drill-in works for the
 * range. Never mutates selection — the caller activates the returned snapshot.
 */
export async function ensureRangeSnapshot(
  project: Project,
  siteUrl: string,
  startDate: string,
  endDate: string,
  onProgress?: (pct: number, msg: string) => void,
): Promise<string> {
  const existing = (await db.snapshot.where("projectId").equals(project.id).toArray()).find(
    (s) =>
      s.sourceType === "api" &&
      s.gscProperty === siteUrl &&
      s.rangeStart === startDate &&
      s.rangeEnd === endDate,
  );
  if (existing) return existing.id; // cache hit → instant

  const res = await syncGsc({
    project: { ...project, gscProperty: siteUrl },
    siteUrl,
    startDate,
    endDate,
    coverage: "querypage",
    onProgress,
  });
  return res.snapshotId;
}
