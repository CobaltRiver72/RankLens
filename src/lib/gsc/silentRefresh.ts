// ---------------------------------------------------------------------------
// Silent daily GSC refresh — no popup, no reconnect prompt. Called once per
// active-project load (see App.tsx): if the companion + GSC connection are
// already up and this project has synced at least once before, quietly pull
// the trailing window again. ensureRangeSnapshot() already no-ops (cache hit)
// once today's exact range has been synced today, so calling this on every
// project switch costs nothing after the first real sync of the day.
//
// Deliberately does NOT bootstrap a project's FIRST-ever sync — that stays an
// explicit, visible action in GscConnect (a cold property can be large;
// kicking that off invisibly would just look like nothing is happening).
// ---------------------------------------------------------------------------

import { db, type Project } from "@/lib/db";
import { checkGscCompanion, getGscStatus } from "./auth";
import { ensureRangeSnapshot, rangeForDays } from "./range";

const SILENT_WINDOW_DAYS = 28;

/** Has this project already synced its gscProperty from the API at least once? */
async function hasPriorApiSnapshot(projectId: string, siteUrl: string): Promise<boolean> {
  const rows = await db.snapshot.where("projectId").equals(projectId).toArray();
  return rows.some((s) => s.sourceType === "api" && s.gscProperty === siteUrl);
}

/**
 * Best-effort, silent, fire-and-forget. Never throws, never shows UI — a
 * failure here just means the existing cached data keeps showing, exactly as
 * if this hadn't run at all.
 */
export async function silentlyRefreshGsc(project: Project | undefined | null): Promise<void> {
  try {
    if (!project?.gscProperty) return;
    const companion = await checkGscCompanion();
    // hasToken as well: with no token at all tokenValid is simply absent, so the
    // old test passed and the status call below was a guaranteed 401.
    if (!companion.available || !companion.hasToken || companion.tokenValid === false) return;
    const status = await getGscStatus();
    if (!status.connected) return;
    if (!(await hasPriorApiSnapshot(project.id, project.gscProperty))) return;

    const { startDate, endDate } = rangeForDays(SILENT_WINDOW_DAYS);
    await ensureRangeSnapshot(project, project.gscProperty, startDate, endDate);
  } catch (e) {
    // Opportunistic — log for diagnosability, never surface to the user.
    console.warn("[gsc] silent refresh skipped:", e instanceof Error ? e.message : e);
  }
}

// ---------------------------------------------------------------------------
// Daily sweep across EVERY client.
//
// silentlyRefreshGsc() above only touches the project you happen to open, so
// with thirteen clients you would have to visit all thirteen to get all
// thirteen up to date. This runs once per calendar day and walks the lot.
//
// Bounded on purpose:
//   · one client at a time, never in parallel — thirteen concurrent syncs would
//     each paginate through queryPage rows and collectively stall the UI far
//     worse than they'd save in wall-clock time
//   · connection checked ONCE up front, not per client
//   · a client already holding today's exact window is a cache hit inside
//     ensureRangeSnapshot() and costs nothing
//   · a failure on one client never stops the rest — a broken property should
//     not hold up the other twelve
//
// It still requires the app to be OPEN at some point in the day. Making it run
// with no browser at all means syncing server-side, which is a different job:
// the sync writes to Dexie in the browser today, so the server would have to
// own that write path.
// ---------------------------------------------------------------------------

const SWEEP_KEY = "ranklens:gsc-sweep-day";

function todayKey(): string {
  // Local date, not UTC: "once a day" should mean the user's day.
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Progress for an optional UI; the sweep is silent by default. */
export interface SweepResult {
  attempted: number;
  refreshed: number;
  skipped: number;
  failed: number;
}

export async function sweepAllProjectsOncePerDay(force = false): Promise<SweepResult | null> {
  const out: SweepResult = { attempted: 0, refreshed: 0, skipped: 0, failed: 0 };
  try {
    if (!force) {
      try {
        if (localStorage.getItem(SWEEP_KEY) === todayKey()) return null; // already done today
      } catch {
        /* private mode — fall through and sweep */
      }
    }

    // One connection check for the whole sweep rather than per client.
    const companion = await checkGscCompanion();
    if (!companion.available || !companion.hasToken || companion.tokenValid === false) return null;
    const status = await getGscStatus();
    if (!status.connected) return null;

    const projects = await db.project.toArray();
    const { startDate, endDate } = rangeForDays(SILENT_WINDOW_DAYS);

    for (const project of projects) {
      if (!project.gscProperty) {
        out.skipped++;
        continue;
      }
      // Never bootstrap a first-ever sync silently — a cold property can be
      // huge, and doing that invisibly looks like the app has frozen.
      if (!(await hasPriorApiSnapshot(project.id, project.gscProperty))) {
        out.skipped++;
        continue;
      }
      out.attempted++;
      try {
        await ensureRangeSnapshot(project, project.gscProperty, startDate, endDate);
        out.refreshed++;
      } catch (e) {
        out.failed++;
        console.warn(`[gsc] sweep: ${project.name} failed —`, e instanceof Error ? e.message : e);
      }
      // Breathe between clients so the UI stays responsive.
      await new Promise((r) => setTimeout(r, 250));
    }

    // Marked only after the walk, so an interrupted sweep retries next load
    // rather than being written off for the day.
    try {
      localStorage.setItem(SWEEP_KEY, todayKey());
    } catch {
      /* ignore */
    }
    console.info(
      `[gsc] daily sweep: ${out.refreshed} refreshed, ${out.skipped} skipped, ${out.failed} failed of ${projects.length} clients`,
    );
    return out;
  } catch (e) {
    console.warn("[gsc] daily sweep aborted:", e instanceof Error ? e.message : e);
    return out;
  }
}
