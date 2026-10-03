// ---------------------------------------------------------------------------
// When a client's keywords are checked on Google (DataForSEO), and what that
// costs a month (docs/COMPETITOR-PLAN.md, Phase 1).
//
// A client's schedule is OFF until someone switches it on: nothing spends on
// its own. Switched on, the default is daily, top 20 (the user's choice,
// 2026-10-03). A keyword can override its client's cadence (a money keyword
// daily on a weekly client, a long-tail one monthly, or "off").
//
// The server's scheduler (server/rankScheduler.mjs), the app's schedule editor
// and the MCP's set_rank_schedule all read these same rules.
//
// Pure: the server and the MCP load it directly.
// ---------------------------------------------------------------------------

import { normalizeSerpDepth, serpCheckCost } from "../serp/depth.ts";
import { toSerpLocation } from "../serp/location.ts";

export type RankCadence = "off" | "daily" | "weekly" | "monthly" | "custom";

export interface RankSchedule {
  cadence: RankCadence;
  /** For "custom": every this many days (1–90). */
  everyDays?: number;
  /** Results read per check, 10–100 in tens (serp/depth.ts). */
  depth?: number;
  /** Used when a keyword has no device of its own. */
  device?: "desktop" | "mobile";
}

/** A keyword's own override: only the cadence (depth and device stay the client's / the keyword's). */
export interface KeywordSchedule {
  cadence: RankCadence;
  everyDays?: number;
}

export const DEFAULT_RANK_SCHEDULE: RankSchedule = { cadence: "daily", depth: 20 };

export const CADENCE_LABEL: Record<RankCadence, string> = {
  off: "Off",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  custom: "Custom",
};

/** Days between checks, or null when off. */
export function cadenceDays(s: { cadence: RankCadence; everyDays?: number } | null | undefined): number | null {
  if (!s) return null;
  switch (s.cadence) {
    case "daily":
      return 1;
    case "weekly":
      return 7;
    case "monthly":
      return 30;
    case "custom": {
      const n = Math.round(Number(s.everyDays));
      return Number.isFinite(n) && n >= 1 ? Math.min(90, n) : null;
    }
    default:
      return null;
  }
}

/** What one keyword actually gets: its client's schedule with the keyword's cadence over it. Null = not checked on a schedule. */
export function effectiveSchedule(
  client: { rankSchedule?: RankSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: "desktop" | "mobile"; status?: string },
): { everyDays: number; depth: number; device: "desktop" | "mobile" } | null {
  const c = client.rankSchedule;
  if (!c || c.cadence === "off") return null;
  if (kw.status && kw.status !== "active") return null;
  const days = cadenceDays(kw.schedule ?? c);
  if (days === null) return null;
  return { everyDays: days, depth: normalizeSerpDepth(c.depth ?? DEFAULT_RANK_SCHEDULE.depth), device: kw.device ?? c.device ?? "desktop" };
}

/**
 * Due when the last check is at least `everyDays` old, less two hours of slack:
 * a daily check that ran at 06:10 yesterday is due at 04:10 today, so it never
 * drifts later day by day.
 */
export const DUE_SLACK_MS = 2 * 3_600_000;
export function isDue(lastCheckedAt: number | null | undefined, everyDays: number, now: number): boolean {
  if (!lastCheckedAt) return true;
  return now - lastCheckedAt >= everyDays * 86_400_000 - DUE_SLACK_MS;
}

/** Why a keyword can't be checked on a schedule, or null when it can. */
export function unschedulable(kw: { location?: string }): string | null {
  if (!kw.location) return "no location set (a city, a state, or \"City, ST\")";
  if (!toSerpLocation(kw.location)) return `the location "${kw.location}" can't be read`;
  return null;
}

/**
 * The cost of a schedule over 30 days, in dollars, for the given keywords:
 * what the editor shows before anything is saved.
 */
export function monthlyCost(
  client: { rankSchedule?: RankSchedule | null },
  keywords: readonly { schedule?: KeywordSchedule | null; device?: "desktop" | "mobile"; status?: string; location?: string }[],
): { usd: number; checks: number; keywords: number; skipped: number } {
  let usd = 0;
  let checks = 0;
  let counted = 0;
  let skipped = 0;
  for (const k of keywords) {
    const e = effectiveSchedule(client, k);
    if (!e) continue;
    if (unschedulable(k)) {
      skipped++;
      continue;
    }
    const n = 30 / e.everyDays;
    checks += n;
    usd += n * serpCheckCost(e.depth);
    counted++;
  }
  return { usd: +usd.toFixed(2), checks: Math.round(checks), keywords: counted, skipped };
}

/** A schedule as typed by a person or Claude, made safe: unknown cadences are refused. */
export function normalizeSchedule(s: Partial<RankSchedule> | null | undefined): RankSchedule {
  const cadence = (["off", "daily", "weekly", "monthly", "custom"] as const).find((c) => c === s?.cadence);
  if (!cadence) throw new Error('cadence must be "off", "daily", "weekly", "monthly" or "custom"');
  const out: RankSchedule = { cadence, depth: normalizeSerpDepth(s?.depth ?? DEFAULT_RANK_SCHEDULE.depth) };
  if (cadence === "custom") {
    const n = Math.round(Number(s?.everyDays));
    if (!Number.isFinite(n) || n < 1 || n > 90) throw new Error("a custom schedule needs everyDays between 1 and 90");
    out.everyDays = n;
  }
  if (s?.device === "desktop" || s?.device === "mobile") out.device = s.device;
  return out;
}
