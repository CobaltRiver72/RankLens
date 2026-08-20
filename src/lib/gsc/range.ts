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
  /** Days to step the END back from today, for windows short enough that GSC's
   *  2–3 day reporting lag would otherwise dominate the result. */
  endLagDays?: number;
  key: string;
  label: string;
  days: number;
}

/** Trailing-window presets (GSC caps history at ~16 months / 480 days). */
export const RANGE_PRESETS: RangePreset[] = [
  // SHORT windows end at the freshest day Google is likely to have, not today.
  //
  // GSC runs 2–3 days behind. On a 16-month window two empty tail days are
  // noise; on a 3-day window they are two thirds of it, and a 1-day window
  // ending today reads zero and looks like the integration is broken. So these
  // four anchor their END 2 days back — the same allowance GscConnect's default
  // end date has always used.
  { key: "24h", label: "Last 24 hours", days: 1, endLagDays: 2 },
  { key: "3d", label: "Last 3 days", days: 3, endLagDays: 2 },
  { key: "7d", label: "Last 7 days", days: 7, endLagDays: 2 },
  { key: "14d", label: "Last 14 days", days: 14, endLagDays: 2 },
  { key: "28d", label: "Last 28 days", days: 28 },
  { key: "3m", label: "Last 3 months", days: 90 },
  { key: "6m", label: "Last 6 months", days: 180 },
  { key: "12m", label: "Last 12 months", days: 365 },
  { key: "16m", label: "Last 16 months", days: 480 },
];

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Start/end (yyyy-mm-dd) for a trailing window ending today. GSC returns data
 *  through its latest available date (~2–3 days ago); missing tail days are just
 *  absent, not an error. */
export function rangeForDays(days: number, endLagDays = 0): { startDate: string; endDate: string } {
  const end = new Date();
  end.setDate(end.getDate() - endLagDays);
  const start = new Date(end);
  // days - 1 so a 1-day window is a single day, not two. The old form was
  // off-by-one for every window; harmless at 480 days, wrong at 1.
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
