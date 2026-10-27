// ---------------------------------------------------------------------------
// How a roster row is made or changed by the MCP's tracked-keyword tools: ONE copy for add_tracked_keyword, update_tracked_keyword
// and the bulk tools (add_tracked_keywords, update_tracked_keywords, untrack_keywords), so a keyword filed in a batch ends up exactly
// as one filed alone.
//
// A keyword's own cadence, device and depth are plain fields of the row, so they are saved on a FILED keyword too and wait there:
// nothing reads them until status is "active" (effectiveSchedule), and the cost is counted only from then.
//
// Pure: the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { trackedKeywordId, type TrackedKeyword } from "./types.ts";
import { normalizeSerpDepth } from "../serp/depth.ts";
import type { CheckFrom } from "../serp/point.ts";
import type { DeviceChoice, KeywordSchedule, RankCadence } from "./schedule.ts";

/** The cadences a keyword can be given of its own: "off" pauses it, "inherit" goes back to the client's. */
export const KEYWORD_CADENCES = ["off", "daily", "weekly", "biweekly", "monthly", "custom", "inherit"] as const;
export type KeywordCadenceInput = (typeof KEYWORD_CADENCES)[number];

/** What a tool call may set on a keyword. Undefined = leave alone. */
export interface RosterFields {
  tier?: "money" | "supporting";
  targetPage?: string;
  priority?: "low" | "medium" | "high";
  tags?: string[];
  location?: string;
  device?: DeviceChoice;
  cadence?: KeywordCadenceInput;
  everyDays?: number;
  /** 10–100 in tens; null = follow the client. */
  depth?: number | null;
  checkFrom?: CheckFrom | null;
  evidence?: string;
}

/** The row fields a set of tool arguments changes. `schedule`/`depth` set to undefined remove the keyword's own value. */
export function rosterPatch(a: RosterFields): Partial<TrackedKeyword> {
  const out: Record<string, unknown> = {};
  if (a.targetPage !== undefined) out.pageUrl = a.targetPage || undefined;
  for (const k of ["location", "device", "priority", "tags", "tier", "evidence"] as const) if (a[k] !== undefined) out[k] = a[k];
  if (a.cadence !== undefined) {
    if (a.cadence === "inherit") out.schedule = undefined;
    else {
      if (a.cadence === "custom") {
        const n = Math.round(Number(a.everyDays));
        if (!Number.isFinite(n) || n < 1 || n > 90) throw new Error('cadence "custom" needs everyDays between 1 and 90');
        out.schedule = { cadence: "custom", everyDays: n } satisfies KeywordSchedule;
      } else out.schedule = { cadence: a.cadence as RankCadence } satisfies KeywordSchedule;
    }
  } else if (a.everyDays !== undefined) throw new Error('everyDays goes with cadence "custom"');
  // A depth set by hand is the owner's: the note of an automatic change goes (lib/rank/adaptiveDepth.ts), so it is never changed automatically.
  if (a.depth !== undefined) {
    out.depth = a.depth === null ? undefined : normalizeSerpDepth(a.depth);
    out.depthAuto = undefined;
  }
  if (a.checkFrom !== undefined) out.checkFrom = a.checkFrom ?? undefined;
  return out as Partial<TrackedKeyword>;
}

/**
 * The row after add_tracked_keyword: a new one, or the old one with the passed facts merged on. `track: false` files it (an active
 * keyword stays active: a keyword the owner tracks stays tracked). `fallbackLocation` is the client's keyword location, given when
 * the keyword has none of its own and the old row had none (the app's trackKeyword does the same).
 */
export function addedRow(o: {
  prior: TrackedKeyword | null | undefined;
  projectId: string;
  key: string;
  patch: Partial<TrackedKeyword>;
  track: boolean;
  now: number;
  fallbackLocation?: string | null;
  by: string;
}): TrackedKeyword {
  const { prior, projectId, key, patch, track, now, by } = o;
  const status: TrackedKeyword["status"] = track ? "active" : prior?.status === "active" ? "active" : "retired";
  const fallback = patch.location || prior?.location ? null : o.fallbackLocation;
  const base = prior
    ? { ...prior, ...patch, ...(fallback ? { location: fallback } : {}), status, updatedAt: now, updatedBy: by }
    : { id: trackedKeywordId(projectId, key), projectId, query: key, addedAt: now, status, ...patch, ...(fallback ? { location: fallback } : {}), createdBy: by, updatedBy: by, updatedAt: now };
  return base as TrackedKeyword;
}

/** Tracking stops: status retired, the stop marked (so it reads "retired", not "filed"). Everything else, and all history, stays. */
export function stoppedRow(row: TrackedKeyword, now: number, by: string): TrackedKeyword {
  if (row.status !== "active") return row;
  return { ...row, status: "retired", stoppedAt: now, updatedAt: now, updatedBy: by };
}

/** A row's status changed by update_tracked_keyword: a stop is marked, a start clears nothing (the state reads from status). */
export function withStatus(row: TrackedKeyword, status: TrackedKeyword["status"] | undefined, now: number): TrackedKeyword {
  if (!status || status === row.status) return row;
  return status === "retired" ? { ...row, status, stoppedAt: now } : { ...row, status };
}
