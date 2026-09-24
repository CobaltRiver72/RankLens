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

import { db, type Project, type Snapshot } from "@/lib/db";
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
 * Today's yyyy-mm-dd as Search Console counts days: in Pacific time.
 *
 * toISOString() renders the UTC day, which is tomorrow every US evening. The
 * browser's own calendar, which this used next, is no better east of
 * California: GSC's day starts at midnight PT for everyone, so at 1am in New
 * York the local "today" was a day Google had not begun, and "Last 24 hours"
 * came back empty for the first three hours of every day.
 */
export function gscToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Calendar arithmetic on a yyyy-mm-dd, done in UTC so no DST change can skip or repeat a day. */
function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** GSC's today minus `n` days. */
export function gscDaysAgo(n: number): string {
  return addDays(gscToday(), -n);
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
  const endDate = gscToday();
  return { startDate: addDays(endDate, -(days - 1)), endDate };
}

/** yyyy-mm-dd for today (used to bound the custom-range end input). */
export function todayIso(): string {
  return gscToday();
}

/**
 * The stored API snapshot for exactly this property+range, if there is one.
 *
 * Only one carrying the keyword×page join counts (unless the range has no
 * keywords to join). A "keywords only" sync of the same range used to satisfy
 * this, and the page→keywords drill-in for that range then had nothing real
 * to show.
 */
export async function findRangeSnapshot(
  projectId: string,
  siteUrl: string,
  startDate: string,
  endDate: string,
): Promise<Snapshot | undefined> {
  return (await db.snapshot.where("projectId").equals(projectId).toArray()).find(
    (s) =>
      s.sourceType === "api" &&
      s.gscProperty === siteUrl &&
      s.rangeStart === startDate &&
      s.rangeEnd === endDate &&
      (s.tables.queryPages > 0 || s.tables.queries === 0),
  );
}

/**
 * One sync per project+property+range at a time.
 *
 * Several callers ask for the same window at nearly the same moment — the open
 * project's silent refresh at load, the all-clients sweep eight seconds later,
 * a Sync click, a second tab — and each used to see "not cached yet", run its
 * own multi-minute pull, and write its own copy. Callers in this tab now share
 * the one in flight; a Web Lock makes another tab wait for it and then find the
 * finished snapshot on its re-check instead of pulling again.
 */
const inFlight = new Map<string, Promise<string>>();

function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  // request() resolves with whatever the callback returns, and a promise
  // returned there is flattened like any other — the DOM typing just says so
  // one level too literally.
  return locks ? (locks.request(name, fn) as unknown as Promise<T>) : fn();
}

/**
 * Return the snapshot id for a GSC date range: reuse an existing API snapshot
 * with the exact same property+range, otherwise sync one from the API.
 * `coverage: "querypage"` is required so the page→keywords drill-in works for the
 * range. Never mutates selection — the caller activates the returned snapshot.
 */
export function ensureRangeSnapshot(
  project: Project,
  siteUrl: string,
  startDate: string,
  endDate: string,
  onProgress?: (pct: number, msg: string) => void,
): Promise<string> {
  const key = [project.id, siteUrl, startDate, endDate].join("|");
  const running = inFlight.get(key);
  if (running) return running;

  const run = withLock(`ranklens:gsc-range:${key}`, async () => {
    const existing = await findRangeSnapshot(project.id, siteUrl, startDate, endDate);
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
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

/** Longest window the Sync button re-pulls at the same length rather than leaving alone. */
const FOLLOW_MAX_DAYS = 90;

/**
 * What the Sync button should pull for the snapshot on screen.
 *
 * A window of up to FOLLOW_MAX_DAYS is re-pulled at the SAME length, ending
 * today, and selected: the view the user is looking at becomes current, and a
 * 16-month picture never jumps to a 28-day one. A longer window is not
 * re-pulled at all — Google only revises recent days, so refetching sixteen
 * months of keyword×page every day spent minutes (and a whole new snapshot) to
 * change the last few. For those the trailing window is refreshed and the
 * selection left alone; `spanDays` lets the caller say why.
 */
export function syncRefreshPlan(
  active: Pick<Snapshot, "rangeStart" | "rangeEnd"> | undefined,
  trailingDays: number,
): { startDate: string; endDate: string; select: boolean; spanDays?: number } {
  const trailing = rangeForDays(trailingDays);
  if (!active?.rangeStart || !active.rangeEnd) return { ...trailing, select: true };
  const span = Math.round((Date.parse(`${active.rangeEnd}T00:00:00Z`) - Date.parse(`${active.rangeStart}T00:00:00Z`)) / 86_400_000) + 1;
  if (!(span >= 1)) return { ...trailing, select: true };
  if (span <= FOLLOW_MAX_DAYS) return { ...rangeForDays(span), select: true };
  return { ...trailing, select: false, spanDays: span };
}
