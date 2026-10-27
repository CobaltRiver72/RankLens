// ---------------------------------------------------------------------------
// Adaptive depth (2026-10-27): a keyword's own depth follows the ranking, both ways.
//
// Google checks read N results deep (the client's rankSchedule.depth, or the keyword's own TrackedKeyword.depth). A keyword found at #67
// while its checks read 50 showed "not found" week after week. After every good Google check, `adaptDepth` says whether the keyword's own
// depth should change, by these rules (the steps are 20 / 50 / 100, never below the client's depth):
//
//   Found deeper than the depth has headroom for   → up to the smallest step that covers it with headroom (#45 at 50 → 100: it is on the edge).
//   Climbs back and holds for two SCHEDULED checks → down to the smallest step both places fit with headroom (#13 and #14 → the client's 20).
//   Loses its ranking (not found at the depth it was found within) → ONE step up to look for it; still not found at 100 → back to the
//                                                    client's depth, marked "not in Google's top 100". A keyword never found stays as it is.
//   A depth set by hand is never changed. A client with "Adjust depth automatically" off is not touched.
//
// "Headroom" = the place is at most HEADROOM (75%) of the step: #15 of 20, #37 of 50, #75 of 100. The same line decides up and down, and a
// step down also needs two scheduled checks in a row, so a keyword hovering on the line does not flip every day.
//
// Every change is written on the keyword as `depthAuto` ({ from, to, at, reason }): that is what the app shows, the Change Log lists and the
// MCP reports. `depth` itself is the keyword's depth (absent = the client's, which is also where a step down to the client's depth lands).
//
// Pure: the server, the app, the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { normalizeSerpDepth } from "../serp/depth.ts";
import { DEFAULT_RANK_SCHEDULE, effectiveSchedule, monthlyCost, type DeviceChoice, type KeywordSchedule, type RankSchedule } from "./schedule.ts";

/** The depths a keyword steps between. */
export const DEPTH_STEPS = [20, 50, 100] as const;
/** The deepest a Google check reads. */
export const MAX_DEPTH = 100;
/** A place counts as "inside a step with headroom" when it is at most this share of the step. */
export const HEADROOM = 0.75;

export type DepthAutoKind = "up" | "down" | "lost" | "gone";

/** The last automatic change of a keyword's depth (TrackedKeyword.depthAuto). */
export interface DepthAuto {
  /** The depth the keyword was read at before the change, and after it (the client's depth when it stepped back to it). */
  from: number;
  to: number;
  /** When it changed (ms). */
  at: number;
  /** Plain words: "found at #67", "held at #13 and #14 in two scheduled checks", "lost: not in the top 50", "not in Google's top 100". */
  reason: string;
  /** What kind of change: up (found deeper), down (climbed back), lost (stepped up to look), gone (not in the top 100, back to the client's depth). */
  kind?: DepthAutoKind;
}

export interface DepthKeyword {
  depth?: number | null;
  depthAuto?: DepthAuto | null;
}

/** One earlier good check of the keyword: the client's place in it (null = not found), and whether it was a scheduled one. */
export interface EarlierCheck {
  position: number | null;
  scheduled: boolean;
}

export interface AdaptInput {
  /** The client's depth (rankSchedule.depth). */
  clientDepth?: number | null;
  keyword: DepthKeyword;
  /** The client's "Adjust depth automatically" switch (on unless it is false). */
  autoOn?: boolean;
  /** The check just stored: the client's place (null = not found), how many results it read, when, and whether it was a scheduled one. */
  check: { position: number | null; read: number; at: number; scheduled: boolean };
  /** The good checks of this keyword (same place and device) before this one, newest first. */
  before?: readonly EarlierCheck[];
}

export interface DepthChange {
  /** The keyword's new own depth; null = the client's again (the field is removed). */
  depth: number | null;
  auto: DepthAuto;
}

/** Is this keyword's own depth one a person set? It is when it has a depth that no automatic change put there. */
export function isManualDepth(k: DepthKeyword): boolean {
  if (k.depth == null) return false;
  return !(k.depthAuto && normalizeSerpDepth(k.depthAuto.to) === normalizeSerpDepth(k.depth));
}

/** The steps a keyword can be at: the client's depth, then every step above it. */
export function stepsFor(clientDepth: number): number[] {
  const c = normalizeSerpDepth(clientDepth);
  return [c, ...DEPTH_STEPS.filter((s) => s > c)];
}

/** The smallest step the place fits in with headroom (the deepest when none does). */
export function fitStep(position: number, steps: readonly number[]): number {
  return steps.find((s) => position <= s * HEADROOM) ?? steps[steps.length - 1];
}

/** The depth one keyword's checks read now: its own over the client's. */
export function depthOf(k: DepthKeyword, clientDepth?: number | null): number {
  return normalizeSerpDepth(k.depth ?? clientDepth ?? DEFAULT_RANK_SCHEDULE.depth);
}

/** The client's switch: on unless it was switched off. */
export const autoDepthOn = (s: { autoDepth?: boolean } | null | undefined): boolean => s?.autoDepth !== false;

/** What to change after one good check, or null for nothing. */
export function adaptDepth({ clientDepth, keyword, autoOn = true, check, before = [] }: AdaptInput): DepthChange | null {
  if (!autoOn || isManualDepth(keyword)) return null;
  const client = normalizeSerpDepth(clientDepth ?? DEFAULT_RANK_SCHEDULE.depth);
  const steps = stepsFor(client);
  const eff = depthOf(keyword, client);
  const { position: p, read, at } = check;
  const change = (to: number, reason: string, kind: DepthAutoKind): DepthChange => ({ depth: to <= client ? null : to, auto: { from: eff, to: Math.max(to, client), at, reason, kind } });

  if (p != null) {
    const fit = fitStep(p, steps);
    if (fit > eff) return change(fit, `found at #${p}`, "up");
    if (fit < eff && check.scheduled) {
      const prev = before.find((b) => b.scheduled);
      if (prev && prev.position != null) {
        const both = fitStep(Math.max(p, prev.position), steps);
        if (both < eff) return change(both, `held at #${p} and #${prev.position} in two scheduled checks`, "down");
      }
    }
    return null;
  }

  // Not found. A check that read less than the keyword is set to read says nothing about it.
  if (read < eff) return null;
  if (eff >= MAX_DEPTH) return eff > client ? change(client, "not in Google's top 100", "gone") : null;
  // Only a keyword that WAS found is looked for deeper: one never found stays at the client's depth (reading deeper for nothing costs).
  // A search already under way (the last automatic change was a step up to look for it) goes on one step per check, up to 100.
  const searching = keyword.depthAuto?.kind === "lost" && normalizeSerpDepth(keyword.depthAuto.to) === eff;
  if (before[0]?.position != null || searching) {
    const next = steps.find((s) => s > eff) ?? MAX_DEPTH;
    return change(next, `lost: not in the top ${eff}`, "lost");
  }
  return null;
}

/** The keyword as it is after a change (the same row, a new depth and note). */
export function applyDepthChange<T extends DepthKeyword>(k: T, c: DepthChange, now: number = c.auto.at): T {
  const next = { ...k, depthAuto: c.auto, updatedAt: now } as T & { updatedAt: number };
  if (c.depth == null) delete (next as DepthKeyword).depth;
  else next.depth = c.depth;
  return next;
}

/** The small note on the Keyword page and the SERP Tracker row: "Depth 100 · auto, found at #67 on 27 Oct". `day` is the date, already formatted. */
export function depthAutoNote(a: DepthAuto | null | undefined, day: string): string | null {
  if (!a) return null;
  if (a.kind === "up" || a.kind === "lost") return `Depth ${a.to} · auto, ${a.reason} on ${day}`;
  return `Back to top ${a.to} · auto, ${a.reason} on ${day}`;
}

/** The Change Log line for one automatic change. */
export function depthAutoLogText(keyword: string, a: DepthAuto): string {
  return `${keyword}: read depth ${a.from} → ${a.to} (auto, ${a.reason})`;
}

type CostKeyword = { schedule?: KeywordSchedule | null; device?: DeviceChoice; status?: string; location?: string; depth?: number | null; depthAuto?: DepthAuto | null };

/**
 * What the automatic depths add to a client's month: the Google line as it is, minus the same line with every automatic depth taken back
 * to the client's depth (a keyword whose depth a person set is not counted). Dollars over 30 days, through the one cost function.
 * Negative when the automatic changes are all steps back down.
 */
export function autoDepthExtra(client: { rankSchedule?: RankSchedule | null }, keywords: readonly (CostKeyword & { query?: string })[]): { usd: number; keywords: number } {
  const auto = keywords.filter((k) => k.depth != null && !isManualDepth(k) && effectiveSchedule(client, k));
  if (!auto.length) return { usd: 0, keywords: 0 };
  // Only the automatic keywords are priced (each keyword's cost stands alone), so the other keywords' rounding cannot move the difference.
  const withAuto = monthlyCost(client, auto).usd;
  const without = monthlyCost(client, auto.map((k) => ({ ...k, depth: undefined }))).usd;
  return { usd: +(withAuto - without).toFixed(2), keywords: auto.length };
}
