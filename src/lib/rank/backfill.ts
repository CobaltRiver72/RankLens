// ---------------------------------------------------------------------------
// Pulling per-day keyword history out of Search Console.
//
// The whole feature rests on one request shape the app had never sent:
//
//     dimensions: ["date", "query"]
//
// which returns one row per keyword per DAY instead of one row per keyword per
// snapshot-range. Google serves it retroactively to a per-property floor, so
// this recovers history that was never recorded at the time.
//
// Three deliberate choices, each of which cost something to get wrong:
//
//   • OLDEST WINDOW FIRST. The retained window is rolling: the oldest day
//     available today is gone tomorrow. Recent days are not scarce — they will
//     still be there next week. So a run that is interrupted half way should
//     have banked the part that expires, not the part that doesn't.
//
//   • DETERMINISTIC IDS. Re-running over an overlapping range must correct
//     rows, not duplicate them. rankFactId() + bulkPut gives that, which also
//     means the last day or two (still incomplete at Google's end) self-correct
//     on any later run.
//
//   • NO VAULT TRAFFIC. rankFact is in UNSYNCED_TABLES, so these writes arm no
//     snapshot save. suspendSync is still taken for the run: a long import
//     holds the poll() gate closed, so a second browser's hydrate cannot land
//     mid-write and race the same rows.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { rankFactId, type RankFact } from "./types";
import { queryAll, searchAnalytics } from "@/lib/gsc/api";
import { suspendSync } from "@/lib/vault";

/** Days per request window. Small enough to show progress and to keep any one
 *  response well inside the 25k row page size even on a busy property. */
const WINDOW_DAYS = 30;
const WRITE_CHUNK = 4000;
/** A backfill of 16 months across a busy property is minutes, not seconds. */
const SUSPEND_MAX_MS = 30 * 60 * 1000;

export type ProgressFn = (pct: number, message: string) => void;

function iso(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00`) - Date.parse(`${a}T00:00:00`)) / 86400000);
}

/**
 * The earliest day Search Console will still serve for this property.
 *
 * PROBED, never computed. Search Console's retention is documented as "16
 * months", but the API clamps an over-wide startDate silently (HTTP 200, no
 * error) and the real floor measured across 28 live properties ranged from 124
 * to 500 days — the oldest being 500, which is not 16 of anything. Asking is
 * one free request; assuming produces a number that is wrong per-property and
 * would be indefensible in a client-facing exhibit.
 */
export async function probeRetentionFloor(siteUrl: string): Promise<string | null> {
  const rows = await searchAnalytics(siteUrl, {
    // Deliberately far earlier than any possible floor — Google clamps to what
    // it has rather than rejecting the range.
    startDate: "2020-01-01",
    endDate: iso(new Date()),
    dimensions: ["date"],
    rowLimit: 25000,
    dataState: "all",
  });
  let min: string | null = null;
  for (const r of rows) {
    const d = r.keys?.[0];
    if (d && (min === null || d < min)) min = d;
  }
  return min;
}

export interface CoverageSummary {
  days: number;
  firstDate: string | null;
  lastDate: string | null;
  rows: number;
  keywords: number;
}

/**
 * What history is already stored for this project.
 *
 * Reads through the [projectId+date] index rather than filtering the whole
 * table, so it stays cheap as the cache grows past six figures.
 *
 * Index KEYS only, never the rows. The page runs this as a live query, so it
 * re-ran after every 4,000-row chunk of a backfill; loading and decoding every
 * stored fact each time was seconds of work per chunk on a busy property. The
 * distinct dates and distinct queries are exactly what the two compound
 * indexes already hold.
 */
export async function coverageFor(projectId: string): Promise<CoverageSummary> {
  const [dateKeys, rows, queryKeys] = await Promise.all([
    db.rankFact.where("[projectId+date]").between([projectId, ""], [projectId, "￿"]).uniqueKeys(),
    db.rankFact.where("[projectId+date]").between([projectId, ""], [projectId, "￿"]).count(),
    db.rankFact.where("[projectId+query]").between([projectId, ""], [projectId, "￿"]).uniqueKeys(),
  ]);
  // uniqueKeys() comes back in index order, i.e. oldest date first.
  const dates = dateKeys.map((k) => String((k as unknown as [string, string])[1]));
  return {
    days: dates.length,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    rows,
    keywords: queryKeys.length,
  };
}

export interface BackfillInput {
  projectId: string;
  siteUrl: string;
  startDate: string;
  endDate: string;
  onProgress?: ProgressFn;
  /** Checked between windows so the operator can stop a long run. */
  shouldStop?: () => boolean;
}

export interface BackfillResult {
  windowsDone: number;
  windowsTotal: number;
  rowsWritten: number;
  daysCovered: number;
  stopped: boolean;
}

/**
 * Fetch and store `["date","query"]` rows across a date range.
 *
 * Returns partial progress rather than throwing when stopped, because a
 * half-finished backfill is genuinely useful: the rows it did write are real
 * and dated, and the next run resumes by simply overwriting the same ids.
 */
export async function backfillRange(input: BackfillInput): Promise<BackfillResult> {
  const { projectId, siteUrl, startDate, endDate, onProgress, shouldStop } = input;

  const spanDays = daysBetween(startDate, endDate) + 1;
  const windows: { from: string; to: string }[] = [];
  for (let offset = 0; offset < spanDays; offset += WINDOW_DAYS) {
    const from = addDays(startDate, offset);
    const to = addDays(startDate, Math.min(offset + WINDOW_DAYS - 1, spanDays - 1));
    windows.push({ from, to });
  }

  let rowsWritten = 0;
  const days = new Set<string>();
  let windowsDone = 0;
  let stopped = false;

  const release = suspendSync({ maxMs: SUSPEND_MAX_MS });
  try {
    for (const w of windows) {
      if (shouldStop?.()) {
        stopped = true;
        break;
      }
      const pct = Math.round((windowsDone / windows.length) * 100);
      onProgress?.(pct, `Fetching ${w.from} → ${w.to}…`);

      const rows = await queryAll(siteUrl, {
        startDate: w.from,
        endDate: w.to,
        dimensions: ["date", "query"],
        dataState: "all",
      });

      const facts: RankFact[] = [];
      for (const r of rows) {
        const date = r.keys?.[0];
        const query = r.keys?.[1];
        // A row missing either key cannot be addressed by a deterministic id,
        // so it is dropped rather than written under a guessed one.
        if (!date || !query) continue;
        days.add(date);
        facts.push({
          id: rankFactId(projectId, date, query),
          projectId,
          date,
          query,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        });
      }

      for (let i = 0; i < facts.length; i += WRITE_CHUNK) {
        await db.rankFact.bulkPut(facts.slice(i, i + WRITE_CHUNK));
        // Yield to the event loop so a long backfill cannot freeze the UI.
        await new Promise((res) => setTimeout(res, 0));
      }
      rowsWritten += facts.length;
      windowsDone += 1;
      onProgress?.(
        Math.round((windowsDone / windows.length) * 100),
        `${rowsWritten.toLocaleString()} rows · ${days.size} days`,
      );
    }
  } finally {
    release();
  }

  return { windowsDone, windowsTotal: windows.length, rowsWritten, daysCovered: days.size, stopped };
}
