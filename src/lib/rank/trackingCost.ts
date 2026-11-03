// ---------------------------------------------------------------------------
// What a client's automatic tracking costs a month, line by line (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 2): the SERP Tracker's
// "Tracking setup" footer shows the total before → after a change, and a save that raises any line asks a second click.
//
// No price is written here: every line comes from the function its own switch uses (monthlyCost, mapsMonthlyCost,
// finderMonthlyCost, gridMonthlyCost over scanCost, monthlyVolumesCost, monthlyShotsCost), for this client's keywords. Each is
// the cost over 30 days (the volumes and the screenshots are one round every 28 days).
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import { monthlyCost, type DeviceChoice, type KeywordSchedule, type RankSchedule } from "./schedule.ts";
import { mapsMonthlyCost, type MapsSchedule } from "./mapsSchedule.ts";
import { finderMonthlyCost, type FinderSchedule } from "./finderSchedule.ts";
import { gridMonthlyCost, gridSchedule, type MapGridSetting } from "../grid/schedule.ts";
import type { DepthAuto } from "./adaptiveDepth.ts";
import { monthlyVolumesCost } from "../volumes/volumes.ts";
import { monthlyShotsCost, type ReportShots } from "../shots/shots.ts";

export interface TrackingSetup {
  rankSchedule?: RankSchedule | null;
  mapsSchedule?: MapsSchedule | null;
  finderSchedule?: FinderSchedule | null;
  mapGrid?: MapGridSetting | null;
  keywordVolumes?: { on?: boolean; once?: boolean } | null;
  reportShots?: Partial<ReportShots> | null;
}

export interface TrackingKeyword {
  query: string;
  status?: string;
  location?: string;
  device?: DeviceChoice;
  schedule?: KeywordSchedule | null;
  /** The keyword's own depth over the client's (monthlyCost reads it). */
  depth?: number | null;
  /** The note of the keyword's last automatic depth change: it says whether `depth` was set by the app or by hand (lib/rank/adaptiveDepth.ts). */
  depthAuto?: DepthAuto | null;
}

export type TrackingLine = "google" | "maps" | "finder" | "grid" | "volumes" | "shots";
export const TRACKING_LINES: readonly TrackingLine[] = ["google", "maps", "finder", "grid", "volumes", "shots"];
export const TRACKING_LINE_LABEL: Record<TrackingLine, string> = {
  google: "Google rankings",
  maps: "Google Maps rank",
  finder: "More businesses rank",
  grid: "Map grid",
  volumes: "Keyword volumes",
  shots: "Report screenshots",
};

/** What a read-once volumes switch spends, once, to read these tracking keywords (0 when the switch is off or is the monthly kind). */
export function volumesOneTimeCost(setup: TrackingSetup, keywords: readonly TrackingKeyword[]): number {
  if (!setup.keywordVolumes?.on || !setup.keywordVolumes.once) return 0;
  return monthlyVolumesCost(keywords.filter((k) => !k.status || k.status === "active")).usd;
}

/**
 * What the cost reads beyond the setup and the keywords: `aiBox`, the keywords whose computer checks also ask for the Google AI Overview
 * (aiBoxKeywords in lib/rank/aiBox.ts), priced into the Google line. Absent = no extra, as before.
 */
export interface TrackingCostOpts {
  aiBox?: ReadonlySet<string> | null;
}

/** Each line's dollars over 30 days for this setup and these keywords (retired ones never count), and the total. */
export function trackingMonthlyCost(setup: TrackingSetup, keywords: readonly TrackingKeyword[], opts: TrackingCostOpts = {}): { lines: Record<TrackingLine, number>; usd: number } {
  const active = keywords.filter((k) => !k.status || k.status === "active");
  const lines: Record<TrackingLine, number> = {
    google: monthlyCost(setup, active, { aiBox: opts.aiBox }).usd,
    maps: mapsMonthlyCost(setup, active).usd,
    finder: finderMonthlyCost(setup, active).usd,
    grid: gridMonthlyCost(setup.mapGrid, gridSchedule(setup.mapGrid)).usd,
    // A volumes switch that reads ONCE has no monthly cost (its one-time cost is volumesOneTimeCost).
    volumes: setup.keywordVolumes?.on && !setup.keywordVolumes.once ? monthlyVolumesCost(active).usd : 0,
    shots: setup.reportShots?.on ? monthlyShotsCost(setup.reportShots, active.length).usd : 0,
  };
  const usd = TRACKING_LINES.reduce((n, l) => n + lines[l], 0);
  return { lines, usd: +usd.toFixed(4) };
}

/**
 * Before → after for a change: the totals, the change, and the lines that cost more (a line switched on counts). A save with any
 * raised line asks a second click, even when another line falls by more: a paid thing never starts without it.
 */
export function trackingCostChange(
  before: TrackingSetup,
  after: TrackingSetup,
  keywords: readonly TrackingKeyword[],
  /** The keywords as the change leaves them (some paused or started), when that differs from `keywords`. */
  keywordsAfter: readonly TrackingKeyword[] = keywords,
  opts: TrackingCostOpts = {},
): { before: number; after: number; delta: number; raised: { line: TrackingLine; before: number; after: number }[] } {
  const b = trackingMonthlyCost(before, keywords, opts);
  const a = trackingMonthlyCost(after, keywordsAfter, opts);
  const raised = TRACKING_LINES.filter((l) => a.lines[l] > b.lines[l] + 1e-9).map((line) => ({ line, before: b.lines[line], after: a.lines[line] }));
  return { before: b.usd, after: a.usd, delta: +(a.usd - b.usd).toFixed(4), raised };
}
