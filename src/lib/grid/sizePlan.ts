// ---------------------------------------------------------------------------
// Map grid size from results (Kalraj, 2026-10-23; docs/ONBOARDING-PLAN.md Part 2): the grid's size is chosen by how the client does, per Core service, not
// guessed.
//
//   "If PPF is showing all green on 7×7, move to 9×9; if still good on 9×9, change other settings (zoom out / grid size). If we have 10 PPF keywords and
//    checked just the top 3 and they show up in 9×9, set up 9×9 for all PPF keywords. If they're weak on Ceramic Coating and Window Tinting on 7×7, keep
//    7×7 and help them capture more grid area."
//
// The rule, per Core service:
//   1. Scan its top 3 keywords at the first step (7×7).
//   2. STRONG = the client is in the Maps top 3 at `strongPct` (default 80) of the grid's points or more; for a service, the AVERAGE of its probe keywords'
//      shares of top 3. A grid where the client is strong everywhere says little: it has room to look further.
//   3. Strong → the next step, one at a time: 9×9 at the same spacing, then wider spacing (2 mi → 3 mi), then zoom out one step. Not strong → stop.
//   4. The service settles on the FIRST step where it is not strong (the grid that still shows where it can win more), or on the widest step when it is
//      strong all the way. A service weak at 7×7 stays 7×7.
//   5. The size it settles on is used for ALL that service's keywords on the grid schedule.
// Every step is a paid scan: its price is shown first and nothing is scanned without a confirm. A scan already stored for a step is reused, never bought again.
//
// Pure: the server, the MCP and the app load it. Nothing here spends.
// ---------------------------------------------------------------------------

import { MAX_SPACING, normalizeGrid, scanCost, type GridConfig } from "./geometry.ts";
import { rosterKey } from "../rank/types.ts";
import { pageKey } from "../rank/trackedPositions.ts";

/** Strong = at least this share (percent) of grid points with the client in the top 3. Editable in the onboarding profile. */
export const DEFAULT_STRONG_PCT = 80;
/** Probe keywords scanned per service. */
export const DEFAULT_PROBES = 3;
/** The grid is never zoomed out wider than this (the widest the scanner re-asks a thin point at: lib/grid/metrics.ts WIDEST_ZOOM). */
export const WIDEST_STEP_ZOOM = 10;

export type GridStep = GridConfig;

const same = (a: GridStep, b: GridStep) => a.size === b.size && Math.abs(a.spacingMiles - b.spacingMiles) < 0.001 && a.zoom === b.zoom;
export const stepLabel = (s: GridStep) => `${s.size}×${s.size}, ${s.spacingMiles} mi apart, zoom ${s.zoom}`;

/**
 * The steps in order, from the profile's start: 7×7, then 9×9 at the same spacing, then one mile wider apart, then zoomed out one step (never past
 * zoom 10). Steps that would repeat or go past the limits are left out.
 */
export function sizeLadder(start: { spacingMiles: number; zoom: number }, first: 7 | 5 | 9 = 7): GridStep[] {
  const a: GridStep = normalizeGrid({ size: first, spacingMiles: start.spacingMiles, zoom: start.zoom });
  const raw: GridStep[] = [a, { ...a, size: 9 as const }, { ...a, size: 9 as const, spacingMiles: Math.min(MAX_SPACING, a.spacingMiles + 1) }];
  const last = raw[raw.length - 1];
  if (last.zoom - 1 >= WIDEST_STEP_ZOOM) raw.push({ ...last, zoom: last.zoom - 1 });
  return raw.filter((s, i) => raw.findIndex((x) => same(x, s)) === i);
}

/** A stored scan, as the server's /api/market/grid/scans lists it. */
export interface ProbeScan {
  id?: string;
  keyword: string;
  size: number;
  spacingMiles: number;
  zoom: number;
  status: string;
  startedAt: number;
  /** Imported from another tool (BrightLocal): a different grid, never counted. */
  imported?: boolean;
  metrics?: { shareTop3: number | null; points?: number } | null;
}

export interface StepResult {
  step: GridStep;
  /** Each probe keyword's scan at this step: its share of top 3 (percent), when it was scanned, and whether the scan is still running or missing. */
  probes: { keyword: string; state: "scanned" | "running" | "missing"; sharePct: number | null; scanId?: string; at?: number }[];
  /** The average share of top 3 over the probes (percent), once every probe has a result. */
  averagePct: number | null;
  strong: boolean | null;
}

export type SizingState = "no-keywords" | "scan-next" | "waiting" | "settled";

export interface ServiceSizing {
  service: string;
  keywords: string[];
  strongPct: number;
  steps: StepResult[];
  state: SizingState;
  /** The grid this service settles on (state "settled"). */
  settled?: GridStep;
  /** Why, in a sentence: shown on the Setup tab and in the pipeline's report. */
  reason: string;
  /** What to scan next, with the price (state "scan-next"). */
  next?: { step: GridStep; keywords: string[]; points: number; checks: number; usd: number };
}

const newest = (scans: readonly ProbeScan[], keyword: string, step: GridStep): ProbeScan | undefined =>
  scans
    .filter((s) => !s.imported && rosterKey(s.keyword) === rosterKey(keyword) && same(normalizeGrid({ size: s.size as GridConfig["size"], spacingMiles: s.spacingMiles, zoom: s.zoom }), step))
    .sort((a, b) => b.startedAt - a.startedAt)
    .find((s) => s.status === "done" || s.status === "partial" || s.status === "running" || s.status === "no_results"); // no_results: Maps lists nothing for it, a known answer (a probe with no share, counted 0), never bought again

/**
 * Where one service's sizing stands, from the scans stored for its probe keywords, and what to do next. Pure: it reads scans, it never scans.
 * A keyword with a running scan at a step counts as "running" (wait: never buy it twice).
 */
export function planServiceSize(o: { service: string; keywords: readonly string[]; scans: readonly ProbeScan[]; ladder: readonly GridStep[]; strongPct?: number }): ServiceSizing {
  const strongPct = o.strongPct ?? DEFAULT_STRONG_PCT;
  const keywords = [...new Set(o.keywords.map((k) => k.trim()).filter(Boolean))];
  const base = { service: o.service, keywords, strongPct, steps: [] as StepResult[] };
  if (!keywords.length) return { ...base, state: "no-keywords", reason: `${o.service} has no tracked keyword to scan: add and track its main keywords first.` };
  const steps: StepResult[] = [];
  for (const step of o.ladder) {
    const probes = keywords.map((keyword) => {
      const s = newest(o.scans, keyword, step);
      if (!s) return { keyword, state: "missing" as const, sharePct: null };
      if (s.status === "running") return { keyword, state: "running" as const, sharePct: null, scanId: s.id, at: s.startedAt };
      return { keyword, state: "scanned" as const, sharePct: s.metrics?.shareTop3 ?? null, scanId: s.id, at: s.startedAt };
    });
    const missing = probes.filter((p) => p.state === "missing").map((p) => p.keyword);
    const running = probes.some((p) => p.state === "running");
    if (missing.length || running) {
      steps.push({ step, probes, averagePct: null, strong: null });
      if (running && !missing.length) return { ...base, steps, state: "waiting", reason: `${o.service}: the scans at ${stepLabel(step)} are still running; read them again in a few minutes.` };
      const c = scanCost(normalizeGrid(step), missing.length);
      const what = steps.length === 1 ? "start at" : "the previous grid was strong, so the next step is";
      return {
        ...base,
        steps,
        state: "scan-next",
        reason: `${o.service}: ${what} ${stepLabel(step)}: scan ${missing.length === keywords.length ? "its top" : "the remaining"} ${missing.length} keyword${missing.length === 1 ? "" : "s"}.`,
        next: { step, keywords: missing, points: c.points, checks: c.checks, usd: c.usd },
      };
    }
    // Every probe has a finished scan at this step: a probe with no usable points counts as 0 (nothing is strong without data).
    const shares = probes.map((p) => p.sharePct ?? 0);
    const average = shares.reduce((n, v) => n + v, 0) / shares.length;
    const strong = average >= strongPct;
    steps.push({ step, probes, averagePct: +average.toFixed(1), strong });
    if (!strong) {
      const first = steps.length === 1;
      return {
        ...base,
        steps,
        state: "settled",
        settled: step,
        reason: first
          ? `${o.service} is weak at ${stepLabel(step)}: in the top 3 at ${average.toFixed(0)}% of points on average (strong is ${strongPct}% or more). It keeps ${step.size}×${step.size}: the work is to capture more of that grid.`
          : `${o.service} was strong at ${stepLabel(steps[steps.length - 2].step)} and is not at ${stepLabel(step)} (${average.toFixed(0)}% of points in the top 3, strong is ${strongPct}%): it settles on ${stepLabel(step)}, the grid that still shows where it can win more.`,
      };
    }
  }
  const last = steps[steps.length - 1];
  return { ...base, steps, state: "settled", settled: last.step, reason: `${o.service} is strong at every step up to ${stepLabel(last.step)} (${last.averagePct}% of points in the top 3): it settles on the widest grid, ${stepLabel(last.step)}.` };
}

export interface ProbeRow {
  query: string;
  status?: string;
  tier?: "money" | "supporting";
  priority?: "low" | "medium" | "high";
  tags?: string[];
  pageUrl?: string;
}

/**
 * A service's tracked keywords, best first: those tagged with the service's name or aimed at its page (or its main keyword), city keywords left out (a
 * city's keyword belongs to that city's page); the main keyword first, then money keywords, then higher priority, then A to Z.
 */
export function serviceKeywords(service: { name: string; url?: string; mainKeyword?: string }, rows: readonly ProbeRow[], isCity: (r: ProbeRow) => boolean): string[] {
  const name = service.name.trim().toLowerCase();
  const url = pageKey(service.url);
  const main = service.mainKeyword ? rosterKey(service.mainKeyword) : "";
  const mine = rows.filter((r) => r.status === "active" && !isCity(r) && ((r.tags ?? []).some((t) => String(t).trim().toLowerCase() === name) || (!!url && pageKey(r.pageUrl) === url) || (!!main && rosterKey(r.query) === main)));
  const weight = (r: ProbeRow) => (main && rosterKey(r.query) === main ? 0 : r.tier === "money" ? 1 : 2) * 10 + ({ high: 0, medium: 1, low: 2 }[r.priority ?? "medium"] ?? 1);
  return [...mine].sort((a, b) => weight(a) - weight(b) || a.query.localeCompare(b.query)).map((r) => r.query);
}

/** A service's top keywords to scan: the first `n` of its keywords. */
export const probeKeywords = (service: { name: string; url?: string; mainKeyword?: string }, rows: readonly ProbeRow[], isCity: (r: ProbeRow) => boolean, n = DEFAULT_PROBES): string[] => serviceKeywords(service, rows, isCity).slice(0, n);

/** The per-keyword grid to save for a settled service: just the fields that differ from the client's grid. */
export function ownGridFor(settled: GridStep, client: GridConfig): Partial<GridConfig> {
  const out: Partial<GridConfig> = {};
  if (settled.size !== client.size) out.size = settled.size;
  if (Math.abs(settled.spacingMiles - client.spacingMiles) > 0.001) out.spacingMiles = settled.spacingMiles;
  if (settled.zoom !== client.zoom) out.zoom = settled.zoom;
  return out;
}

/** What `grid_size_plan` stores for each service on the client (project.onboarding.gridSizing): the result and why, small enough to sync. */
export interface ServiceSizingRecord {
  service: string;
  state: SizingState;
  keywords: string[];
  settled?: GridStep;
  reason: string;
  /** Each step with its average share of top 3, so the page can say how it got there. */
  steps: { size: number; spacingMiles: number; zoom: number; averagePct: number | null; strong: boolean | null }[];
  /** The keywords on the grid schedule the size was applied to (empty until applied), and when. */
  appliedTo?: string[];
  appliedAt?: number;
  updatedAt: number;
}

export function recordOf(s: ServiceSizing, now: number, keep?: Pick<ServiceSizingRecord, "appliedTo" | "appliedAt">): ServiceSizingRecord {
  return {
    service: s.service,
    state: s.state,
    keywords: s.keywords,
    ...(s.settled ? { settled: s.settled } : {}),
    reason: s.reason,
    steps: s.steps.map((r) => ({ ...r.step, averagePct: r.averagePct, strong: r.strong })),
    ...(keep?.appliedTo ? { appliedTo: keep.appliedTo, appliedAt: keep.appliedAt } : {}),
    updatedAt: now,
  };
}
