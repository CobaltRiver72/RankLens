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
    if (!companion.available || companion.tokenValid === false) return;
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
