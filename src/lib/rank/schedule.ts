// ---------------------------------------------------------------------------
// When a client's keywords are checked on Google (DataForSEO), and what that
// costs a month (docs/COMPETITOR-PLAN.md, Phase 1).
//
// A client's schedule is OFF until someone switches it on: nothing spends on
// its own. Switched on, the default is daily, top 20 (the user's choice,
// 2026-10-03). A keyword can override its client's cadence (a money keyword
// daily on a weekly client, a long-tail one monthly, or "off").
//
// The map pack and Local Finder checks follow these rules too, unless they have
// a cadence of their own (followSchedule below).
//
// Devices (2026-10-20): a client or a keyword is checked on a computer, a phone,
// or both (DeviceChoice). Both is two checks a due day, each kept and keyed on its
// own device, and costs twice: monthlyCost, mapsMonthlyCost and finderMonthlyCost
// count every device.
//
// The server's scheduler (server/rankScheduler.mjs), the app's schedule editor
// and the MCP's set_rank_schedule all read these same rules.
//
// Pure: the server and the MCP load it directly.
// ---------------------------------------------------------------------------

import { normalizeSerpDepth, serpCheckCost } from "../serp/depth.ts";
import { toSerpLocation } from "../serp/location.ts";
import { AI_OVERVIEW_EXTRA } from "../dataforseo/prices.ts";
import { rosterKey } from "./types.ts";

export type RankCadence = "off" | "daily" | "weekly" | "biweekly" | "monthly" | "custom";

export interface RankSchedule {
  cadence: RankCadence;
  /** For "custom": every this many days (1–90). */
  everyDays?: number;
  /** Results read per check, 10–100 in tens (serp/depth.ts). */
  depth?: number;
  /** Used when a keyword has no device of its own. "both" = a computer check AND a phone check (twice the checks). */
  device?: DeviceChoice;
  /** "Adjust depth automatically" (lib/rank/adaptiveDepth.ts): a keyword's own depth follows its ranking. On unless false. */
  autoDepth?: boolean;
}

/** One device a check runs on (DataForSEO's `device`). */
export type CheckDevice = "desktop" | "mobile";
/**
 * What a client or a keyword is checked on: a computer, a phone, or both (2026-10-20: "the Desktop and Mobile rankings"). "both" is stored
 * as is on RankSchedule.device and TrackedKeyword.device; every check is still made, stored and keyed on ONE device, so a keyword on
 * both has two checks per due day, each with its own last-checked key (`keyword|place|desktop`, `keyword|place|mobile`).
 */
export type DeviceChoice = CheckDevice | "both";
export const DEVICE_CHOICES: readonly DeviceChoice[] = ["desktop", "mobile", "both"];
export const isDeviceChoice = (d: unknown): d is DeviceChoice => (DEVICE_CHOICES as readonly unknown[]).includes(d);
/** The words the app shows for a device choice. */
export const DEVICE_LABEL: Record<DeviceChoice, string> = { desktop: "Computer", mobile: "Phone", both: "Computer and phone" };
/** The devices a choice checks on, computer first. Absent or unknown = a computer. */
export function devicesOf(choice: DeviceChoice | string | null | undefined): CheckDevice[] {
  return choice === "both" ? ["desktop", "mobile"] : choice === "mobile" ? ["mobile"] : ["desktop"];
}
/** The device choice a keyword gets: its own over its client's, else a computer. */
export function deviceChoiceOf(client: { rankSchedule?: RankSchedule | null } | null | undefined, kw: { device?: DeviceChoice | null } | null | undefined): DeviceChoice {
  const own = kw?.device;
  if (isDeviceChoice(own)) return own;
  const c = client?.rankSchedule?.device;
  return isDeviceChoice(c) ? c : "desktop";
}
/** The devices one keyword is checked on (its own choice over its client's). */
export const keywordDevices = (client: { rankSchedule?: RankSchedule | null } | null | undefined, kw: { device?: DeviceChoice | null } | null | undefined): CheckDevice[] => devicesOf(deviceChoiceOf(client, kw));

/** A keyword's own cadence over the client's (its own depth and device are fields of the keyword: TrackedKeyword.depth, .device). */
export interface KeywordSchedule {
  cadence: RankCadence;
  everyDays?: number;
}

export const DEFAULT_RANK_SCHEDULE: RankSchedule = { cadence: "daily", depth: 20 };

export const CADENCE_LABEL: Record<RankCadence, string> = {
  off: "Off",
  daily: "Daily",
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  custom: "Custom",
};

/** "Daily", "Every 2 weeks", "Every 3 days", "Off": a schedule's frequency in words. */
export function scheduleText(s: { cadence: RankCadence; everyDays?: number } | null | undefined): string {
  if (!s || s.cadence === "off") return "Off";
  return s.cadence === "custom" ? `Every ${cadenceDays(s) ?? "?"} days` : CADENCE_LABEL[s.cadence];
}

/** Days between checks, or null when off. */
export function cadenceDays(s: { cadence: RankCadence; everyDays?: number } | null | undefined): number | null {
  if (!s) return null;
  switch (s.cadence) {
    case "daily":
      return 1;
    case "weekly":
      return 7;
    case "biweekly":
      return 14;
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

/**
 * What one keyword actually gets: its client's schedule with the keyword's cadence over it. Null = not checked on a schedule.
 * `devices` is every device it is checked on (two for "both"); `device` is the first of them (a computer for "both"), kept for the
 * callers that read one.
 */
export function effectiveSchedule(
  client: { rankSchedule?: RankSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string; depth?: number | null },
): { everyDays: number; depth: number; device: CheckDevice; devices: CheckDevice[] } | null {
  const c = client.rankSchedule;
  if (!c || c.cadence === "off") return null;
  if (kw.status && kw.status !== "active") return null;
  const days = cadenceDays(kw.schedule ?? c);
  if (days === null) return null;
  // The keyword's own depth over the client's.
  const devices = keywordDevices(client, kw);
  return { everyDays: days, depth: normalizeSerpDepth(kw.depth ?? c.depth ?? DEFAULT_RANK_SCHEDULE.depth), device: devices[0], devices };
}

/** The cadences a map pack or Local Finder check can have of its own. Absent = the same as the SERP checks. */
export type OwnCadence = "daily" | "weekly" | "biweekly" | "monthly";
export const OWN_CADENCES: readonly OwnCadence[] = ["daily", "weekly", "biweekly", "monthly"];
export const isOwnCadence = (c: unknown): c is OwnCadence => (OWN_CADENCES as readonly unknown[]).includes(c);

/**
 * When one keyword's map pack or Local Finder check runs. Without a cadence of its own it follows the keyword's SERP check
 * exactly (its own cadence over the client's; nothing when the SERP checks are off), as it always did. With one, it runs that
 * often whether the SERP checks are on or not; a keyword switched off on its own ("off") or retired stays off. Either way a
 * keyword without a readable location is skipped by the caller (unschedulable).
 */
export function followSchedule(
  client: { rankSchedule?: RankSchedule | null },
  kw: { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string },
  own: OwnCadence | null | undefined,
): { everyDays: number; device: CheckDevice; devices: CheckDevice[] } | null {
  if (!isOwnCadence(own)) {
    const e = effectiveSchedule(client, kw);
    return e ? { everyDays: e.everyDays, device: e.device, devices: e.devices } : null;
  }
  if (kw.status && kw.status !== "active") return null;
  if (kw.schedule?.cadence === "off") return null;
  const devices = keywordDevices(client, kw);
  return { everyDays: cadenceDays({ cadence: own }) as number, device: devices[0], devices };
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
 * The key one keyword carries in the set of keywords whose computer checks ask for the Google AI Overview (src/lib/rank/aiBox.ts):
 * the keyword as the roster keys it and the place its checks run in, lower case (the same pair the store keys a check by).
 */
export function aiBoxKey(kw: { query?: string; location?: string }): string {
  const place = toSerpLocation(kw.location)?.locationName ?? String(kw.location ?? "");
  return `${rosterKey(String(kw.query ?? ""))}|${place.toLowerCase()}`;
}

/**
 * The cost of a schedule over 30 days, in dollars, for the given keywords:
 * what the editor shows before anything is saved. A keyword on both devices counts twice (two checks a due day).
 *
 * `aiBox` (optional) is the set of keywords whose computer checks also ask for the Google AI Overview (aiBoxKey; built by aiBoxKeywords in
 * lib/rank/aiBox.ts from what is stored): each of those computer checks costs AI_OVERVIEW_EXTRA more. Absent = priced as before, no extra.
 */
export function monthlyCost(
  client: { rankSchedule?: RankSchedule | null },
  keywords: readonly { query?: string; schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string; location?: string; depth?: number | null }[],
  opts: { aiBox?: ReadonlySet<string> | null } = {},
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
    const n = (30 / e.everyDays) * e.devices.length;
    checks += n;
    usd += n * serpCheckCost(e.depth);
    // Only the computer check carries the AI Overview flag (a phone check never does).
    if (opts.aiBox?.has(aiBoxKey(k)) && e.devices.includes("desktop")) usd += (30 / e.everyDays) * AI_OVERVIEW_EXTRA;
    counted++;
  }
  return { usd: +usd.toFixed(2), checks: Math.round(checks), keywords: counted, skipped };
}

/** A schedule as typed by a person or Claude, made safe: unknown cadences are refused. */
export function normalizeSchedule(s: Partial<RankSchedule> | null | undefined): RankSchedule {
  const cadence = (["off", "daily", "weekly", "biweekly", "monthly", "custom"] as const).find((c) => c === s?.cadence);
  if (!cadence) throw new Error('cadence must be "off", "daily", "weekly", "biweekly" (every 2 weeks), "monthly" or "custom"');
  const out: RankSchedule = { cadence, depth: normalizeSerpDepth(s?.depth ?? DEFAULT_RANK_SCHEDULE.depth) };
  if (cadence === "custom") {
    const n = Math.round(Number(s?.everyDays));
    if (!Number.isFinite(n) || n < 1 || n > 90) throw new Error("a custom schedule needs everyDays between 1 and 90");
    out.everyDays = n;
  }
  const dev = s?.device;
  if (isDeviceChoice(dev)) out.device = dev;
  if (s?.autoDepth === false) out.autoDepth = false;
  return out;
}
