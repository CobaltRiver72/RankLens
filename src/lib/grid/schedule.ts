// ---------------------------------------------------------------------------
// Which keywords the map grid scans on its own, and how often (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 1).
//
// `project.mapGrid.weekly` was the list of keywords scanned weekly. Each keyword now carries its own cadence in
// `project.mapGrid.scheduled` ({ keyword, cadence }: weekly, every 2 weeks or monthly). An old `weekly` list is still read: a
// keyword in it and not in `scheduled` is weekly. A write keeps `weekly` to the weekly ones, so a server that only reads `weekly`
// scans those weekly and never scans a fortnightly or monthly keyword more often than asked.
//
// Nothing here spends: the scanner (server/gridScanner.mjs) starts a scheduled scan, each one through the spend guard first.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { rosterKey } from "../rank/types.ts";
import { normalizeGrid, savedGrid, scanCost, type GridConfig } from "./geometry.ts";

export type GridCadence = "weekly" | "biweekly" | "monthly";
export const GRID_CADENCES: readonly GridCadence[] = ["weekly", "biweekly", "monthly"];
export const GRID_CADENCE_LABEL: Record<GridCadence, string> = { weekly: "Weekly", biweekly: "Every 2 weeks", monthly: "Monthly" };
export const GRID_CADENCE_DAYS: Record<GridCadence, number> = { weekly: 7, biweekly: 14, monthly: 30 };
export const isGridCadence = (c: unknown): c is GridCadence => (GRID_CADENCES as readonly unknown[]).includes(c);

export interface GridScheduled {
  keyword: string;
  cadence: GridCadence;
}

/** project.mapGrid: the grid's size, spacing and zoom, and the keywords scanned on their own. */
export interface MapGridSetting extends Partial<GridConfig> {
  /**
   * Keywords whose scheduled scans use their OWN grid over the client's (by roster key): what "map grid size from results" settles per service
   * (src/lib/grid/sizePlan.ts). Any field left out is the client's. A column of its own so the screens that rewrite the schedule keep it.
   */
  keywordGrid?: Record<string, Partial<GridConfig>>;
  /** The old list: keywords scanned weekly. Still read; kept to the weekly ones on a write. */
  weekly?: string[];
  /** Every keyword scanned on its own, with its cadence. */
  scheduled?: GridScheduled[];
}

/** Every keyword the grid scans on its own, once each (by its roster spelling): `scheduled` first, then the old `weekly` list as weekly. */
export function gridSchedule(g: MapGridSetting | null | undefined): GridScheduled[] {
  const out: GridScheduled[] = [];
  const seen = new Set<string>();
  for (const s of g?.scheduled ?? []) {
    const kw = String(s?.keyword ?? "").trim();
    const cad = s?.cadence;
    if (!kw || seen.has(rosterKey(kw)) || !isGridCadence(cad)) continue;
    seen.add(rosterKey(kw));
    out.push({ keyword: kw, cadence: cad });
  }
  for (const w of g?.weekly ?? []) {
    const kw = String(w ?? "").trim();
    if (!kw || seen.has(rosterKey(kw))) continue;
    seen.add(rosterKey(kw));
    out.push({ keyword: kw, cadence: "weekly" });
  }
  return out;
}

/** One keyword's cadence, or null when it is only scanned by hand. */
export function gridCadenceOf(g: MapGridSetting | null | undefined, keyword: string): GridCadence | null {
  return gridSchedule(g).find((s) => rosterKey(s.keyword) === rosterKey(keyword))?.cadence ?? null;
}

/** The setting with this list as its schedule: `scheduled` holds every keyword, `weekly` the weekly ones (for older readers). */
export function withGridSchedule(g: MapGridSetting | null | undefined, list: readonly GridScheduled[]): MapGridSetting {
  const clean = gridSchedule({ scheduled: [...list] });
  return { ...(g ?? {}), scheduled: clean, weekly: clean.filter((s) => s.cadence === "weekly").map((s) => s.keyword) };
}

const DAY = 86_400_000;
/** An hour of slack, so a weekly scan that started at 06:10 last week is due at 05:10 today and never drifts later. */
const SLACK_MS = 60 * 60_000;
/** After a failed scan: wait a day; after this many failures in a row stop (a person looks, then scans by hand). */
export const GRID_FAIL_WAIT_MS = DAY;
export const GRID_MAX_FAILS_IN_A_ROW = 2;

/**
 * Is a keyword's scheduled scan due, every `everyDays` days? Reads its newest scans (newest first): nothing while one is running; not
 * within `everyDays` of the last one that worked; after a failure, not for a day; and not at all after two failures in a row (it would
 * be buying the same broken scan again).
 */
export function gridScanDue(
  scans: readonly { status: string; startedAt: number }[],
  now: number,
  everyDays = 7,
): { due: boolean; why?: "running" | "failed" | "backoff" | "fresh"; stopped?: true } {
  if (scans.some((s) => s.status === "running")) return { due: false, why: "running" };
  const ok = scans.find((s) => s.status === "done" || s.status === "partial");
  const failsSince = scans.filter((s) => s.status === "failed" && (!ok || s.startedAt > ok.startedAt));
  if (failsSince.length >= GRID_MAX_FAILS_IN_A_ROW) return { due: false, why: "failed", stopped: true };
  if (failsSince.length && now - failsSince[0].startedAt < GRID_FAIL_WAIT_MS) return { due: false, why: "backoff" };
  if (ok && now - ok.startedAt < everyDays * DAY - SLACK_MS) return { due: false, why: "fresh" };
  return { due: true };
}

/** What the scheduled scans cost over 30 days at this grid: one scan per keyword every 7, 14 or 30 days. */
export function gridMonthlyCost(
  cfg: Partial<GridConfig> | null | undefined,
  list: readonly GridScheduled[],
  /** Keywords with a grid of their own (default: `cfg.keywordGrid`, when `cfg` is the whole project.mapGrid). */
  own: MapGridSetting["keywordGrid"] = (cfg as MapGridSetting | null | undefined)?.keywordGrid,
): { usd: number; scans: number; keywords: number; perScanUsd: number; points: number } {
  const c = scanCost(normalizeGrid(cfg), 1);
  let scans = 0;
  let usd = 0;
  for (const s of list) {
    if (!isGridCadence(s.cadence)) continue;
    const n = 30 / GRID_CADENCE_DAYS[s.cadence];
    scans += n;
    usd += n * scanCost(normalizeGrid({ ...cfg, ...(own?.[rosterKey(s.keyword)] ?? {}) }), 1).perKeywordUsd;
  }
  return { usd: +usd.toFixed(4), scans: +scans.toFixed(2), keywords: list.length, perScanUsd: c.perKeywordUsd, points: c.points };
}

/** The grid a keyword's scheduled scans use: the client's, with the keyword's own size, spacing or zoom over it. */
export function keywordGridOf(g: MapGridSetting | null | undefined, keyword: string): GridConfig {
  return normalizeGrid({ ...savedGrid(g), ...(g?.keywordGrid?.[rosterKey(keyword)] ?? {}) });
}

/** The grid setting as the API returns it: size, spacing and zoom, every scheduled keyword with its cadence, and the weekly ones (the old field). */
export function gridConfigOut(g: MapGridSetting | null | undefined): GridConfig & { weekly: string[]; scheduled: GridScheduled[] } {
  const list = gridSchedule(g);
  return { ...savedGrid(g), weekly: list.filter((s) => s.cadence === "weekly").map((s) => s.keyword), scheduled: list };
}
