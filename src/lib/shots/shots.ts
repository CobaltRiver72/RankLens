// ---------------------------------------------------------------------------
// Screenshots of Google's results page (docs/LOCAL-AND-AI-PLAN.md, phase R, PAID $0.004 each, per client switch "Report
// screenshots", OFF). A picture of what a keyword's results looked like on the day, for the client report.
//
// Two ways to get one:
//   - on demand, from a check's detail ("Save a picture of this search", a second click after the cost);
//   - the monthly "report set": once every 28 days, the few most important tracked keywords' latest scheduled checks.
//
// DataForSEO keeps a task for 30 days and the picture link for ONE day, so a picture is asked for only within 29 days of its
// check and is copied into the file store (R2) at once. Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { SCREENSHOT, usd } from "../dataforseo/prices.ts";

export interface ReportShots {
  on: boolean;
  /** Keywords photographed per monthly set (default 6, at most 20). */
  max?: number;
  since?: number;
}

export const DEFAULT_MAX_SHOTS = 6;
export const MAX_SHOTS = 20;
/** A set is taken every 28 days. */
export const SET_EVERY_DAYS = 28;
/** DataForSEO keeps a task's SERP for 30 days; a day's margin. */
export const TASK_KEPT_DAYS = 29;

export const normalizeReportShots = (s: Partial<ReportShots> | null | undefined): ReportShots => {
  const m = Math.round(Number(s?.max ?? DEFAULT_MAX_SHOTS));
  return { on: !!s?.on, max: Math.min(MAX_SHOTS, Math.max(1, Number.isFinite(m) ? m : DEFAULT_MAX_SHOTS)), ...(s?.since ? { since: s.since } : {}) };
};

/** Dollars for `n` pictures. */
export const shotsCost = (n: number) => usd(Math.max(0, Math.floor(n)) * SCREENSHOT);

/** A monthly set's cost for a client with this many tracked keywords. */
export function monthlyShotsCost(cfg: Partial<ReportShots> | null | undefined, keywords: number): { usd: number; pictures: number; perPicture: number } {
  const c = normalizeReportShots(cfg);
  const pictures = Math.min(c.max ?? DEFAULT_MAX_SHOTS, Math.max(0, Math.floor(keywords)));
  return { usd: shotsCost(pictures), pictures, perPicture: SCREENSHOT };
}

/** Why a check cannot be photographed, or null. `now` in ms. */
export function cannotShoot(check: { kind?: string; taskId?: string | null; checkedAt: number; error?: string | null; suspect?: string | null } | null | undefined, now: number): string | null {
  if (!check) return "that check is not in the server's store yet (it is copied in within an hour)";
  if (check.kind && check.kind !== "organic") return "only a Google results page can be photographed, not a map or the More businesses list";
  if (check.error) return "that check failed, so there is no page to photograph";
  if (!check.taskId) return "that check has no DataForSEO task id (checks made before 8 Oct 2026 did not keep it), so a picture cannot be asked for";
  if (now - check.checkedAt > TASK_KEPT_DAYS * 86_400_000) return `DataForSEO keeps a search for 30 days, and that one is older`;
  return null;
}

export interface ShotCandidate {
  keyword: string;
  checkId: string;
  checkedAt: number;
  tier?: string;
  /** Worth a month at #1 (phase D), when known. */
  worth?: number | null;
  /** This very check already has a picture. */
  hasShot: boolean;
}

/** Which checks make the monthly set: the money keywords first, then the most valuable, then A to Z; never one that already has a picture. */
export function pickForSet(cands: readonly ShotCandidate[], max: number): ShotCandidate[] {
  return cands
    .filter((c) => !c.hasShot)
    .sort((a, b) => Number(b.tier === "money") - Number(a.tier === "money") || (b.worth ?? -1) - (a.worth ?? -1) || a.keyword.localeCompare(b.keyword))
    .slice(0, Math.max(0, max));
}

/** First pictures one pass takes at most for one client (a burst of new keywords waits for the next pass). */
export const FIRST_PICTURES_PER_PASS = 20;

/**
 * The keywords that still need their FIRST picture (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 6): the "before" picture for the
 * report. Only keywords added while Report screenshots was on (`addedAt` at or after `since`; no `since`, none), still active, with
 * no picture of any of their checks yet, and not given up on (a picture that was bought and failed is not bought again on its own).
 */
export function needsFirstPicture<K extends { query: string; status?: string; addedAt?: number }>(
  keywords: readonly K[],
  o: { since?: number | null; pictured: ReadonlySet<string>; gaveUp?: ReadonlySet<string>; keyOf: (q: string) => string },
): K[] {
  if (!o.since) return [];
  return keywords.filter((k) => (!k.status || k.status === "active") && (k.addedAt ?? 0) >= (o.since as number) && !o.pictured.has(o.keyOf(k.query)) && !o.gaveUp?.has(o.keyOf(k.query)));
}

/** The check a first picture is taken of: the keyword's earliest check since it was added that can still be photographed. */
export function firstShootable<C extends { checkedAt: number; kind?: string; taskId?: string | null; error?: string | null; suspect?: string | null; asideAt?: number | null }>(checks: readonly C[], addedAt: number, now: number): C | null {
  return [...checks].filter((c) => c.checkedAt >= addedAt && !c.suspect && c.asideAt == null && !cannotShoot(c, now)).sort((a, b) => a.checkedAt - b.checkedAt)[0] ?? null;
}
