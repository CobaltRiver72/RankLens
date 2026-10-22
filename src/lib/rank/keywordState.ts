// ---------------------------------------------------------------------------
// The three states of a roster keyword (2026-10-22, onboarding pipeline): the table has two statuses ("active" and "retired"), but
// a person sees three things, and one word each:
//
//   tracking  its checks run on the schedule (status active; a keyword paused on its own cadence "off" is still tracking, paused);
//   filed     on the client's list, never tracked: facts and settings saved, nothing checked or spent until it is switched on;
//   retired   tracked once and stopped: its checks and history are kept, nothing new is bought.
//
// "Filed" and "retired" are both status "retired" in the table, so the difference is read from a mark: `stoppedAt`, written whenever
// tracking stops (the app's untrack, the MCP's untrack_keywords). A keyword stopped before that mark existed has no stoppedAt, but it
// has a scheduled check stored (a one-off check bought to qualify a filed keyword is not a scheduled one), which says the same.
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

export type KeywordState = "filed" | "tracking" | "retired";

export const KEYWORD_STATES: readonly KeywordState[] = ["filed", "tracking", "retired"];

export const KEYWORD_STATE_LABEL: Record<KeywordState, string> = { filed: "Filed", tracking: "Tracking", retired: "Retired" };

/** One line each, for a tooltip or a note under a list. */
export const KEYWORD_STATE_HINT: Record<KeywordState, string> = {
  filed: "On the client's list, not tracked. Nothing is checked or spent until tracking is switched on.",
  tracking: "Checked on the schedule.",
  retired: "Tracking was stopped. Its history is kept; nothing new is checked.",
};

/** The id prefix of a keyword's latest scheduled check (server/rankScheduler.mjs scheduledRowId). */
export const SCHEDULED_CHECK_PREFIX = "sched|";

/**
 * A keyword's state. `hadScheduledCheck`: a scheduled check of it is stored (so it was tracked once), for a row stopped before
 * `stoppedAt` was written.
 */
export function keywordState(k: { status?: string | null; stoppedAt?: number | null }, hadScheduledCheck = false): KeywordState {
  if (k.status === "active") return "tracking";
  return k.stoppedAt || hadScheduledCheck ? "retired" : "filed";
}
