import type { QueryRow, PageRow } from "@/lib/db";
import { expectedCtr, hasPosition, targetPosition } from "./ctrCurve.ts";

export interface Metric {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface OppFields {
  expectedCtr: number; // expected CTR at the current position
  ctrGap: number; // expectedCtr(current) - ctr  (positive = underperforming)
  targetPos: number;
  /** Estimated extra clicks/month if moved to the target position. */
  opportunityScore: number;
  striking: boolean; // striking distance: position ~4-15 with real demand
}

export type ScoredQuery = QueryRow & OppFields & MomentumFields;
export type ScoredPage = PageRow & OppFields & MomentumFields;

export interface MomentumFields {
  prevClicks?: number;
  prevPosition?: number;
  deltaClicks?: number; // current - previous
  deltaPosition?: number; // current - previous (negative = improved)
  /** All-snapshots mode: how many snapshots this value appears in. */
  seenIn?: number;
  /** In the compare snapshot and gone from this one entirely — see lostSince(). */
  lost?: boolean;
}

/** What a row with no usable position scores: nothing to model, so no upside. */
const NO_POSITION: OppFields = { expectedCtr: 0, ctrGap: 0, targetPos: 3, opportunityScore: 0, striking: false };

/**
 * @param perMonth  scales the snapshot's totals to one month (see monthlyFactor
 *                  in useData). The score is labelled "clicks/mo" everywhere it
 *                  is shown, but impressions are whatever range the snapshot
 *                  covers — a default three-month GSC export read three times
 *                  too high, a sixteen-month pull sixteen times.
 */
export function computeOpp(m: Metric, perMonth = 1): OppFields {
  if (!hasPosition(m.position)) return NO_POSITION;
  const exp = expectedCtr(m.position);
  const ctrGap = exp - m.ctr;
  const target = targetPosition(m.position);
  const upliftCtr = Math.max(0, expectedCtr(target) - m.ctr);
  // Extra clicks if we reach the target position, capped at the ceiling for that position.
  const ceiling = m.impressions * expectedCtr(target);
  // Within half a position of the target there is no move left to make. A
  // keyword sitting at 1.0 used to read "+425 clicks/mo if moved to position
  // 1": a CTR shortfall, reported as a ranking upside. Half a position is also
  // where striking distance starts (3.5), so the two agree about the 3–10 band.
  const reachable = m.position - target >= 0.5;
  const opportunityScore = reachable ? Math.min(ceiling, m.impressions * upliftCtr) * perMonth : 0;
  const striking = m.position >= 3.5 && m.position <= 15 && m.impressions >= 50;
  return { expectedCtr: exp, ctrGap, targetPos: target, opportunityScore, striking };
}

export function scoreQueries(rows: QueryRow[], perMonth = 1): ScoredQuery[] {
  return rows.map((r) => ({ ...r, ...computeOpp(r, perMonth) }));
}
export function scorePages(rows: PageRow[], perMonth = 1): ScoredPage[] {
  return rows.map((r) => ({ ...r, ...computeOpp(r, perMonth) }));
}

/** Attach momentum (deltas vs a previous snapshot) keyed by query/page value. */
export function attachMomentum<T extends Metric & MomentumFields, P extends Metric>(
  rows: T[],
  keyOf: (r: T) => string,
  prev: P[],
  prevKeyOf: (r: P) => string,
): T[] {
  const prevMap = new Map<string, Metric>();
  for (const p of prev) prevMap.set(prevKeyOf(p), p);
  return rows.map((r) => {
    const p = prevMap.get(keyOf(r));
    if (!p) return r;
    return {
      ...r,
      prevClicks: p.clicks,
      prevPosition: p.position,
      deltaClicks: r.clicks - p.clicks,
      // A missing position on either side is not a move of N places.
      deltaPosition: hasPosition(r.position) && hasPosition(p.position) ? r.position - p.position : undefined,
    };
  });
}

/**
 * Rows the compare snapshot had clicks for and the active one has no row for
 * at all — the heaviest decay there is, and the one attachMomentum() cannot
 * see, because it only annotates rows that still exist. A keyword that went
 * from 500 clicks to nothing simply vanished from "Decaying".
 *
 * Only meaningful when the active snapshot is COMPLETE: a GSC manual export
 * stops at 1,000 rows, so a keyword missing from it may merely have slipped
 * below the cut. The caller decides that; this just builds the rows.
 */
export function lostSince<P extends Metric>(
  currentKeys: ReadonlySet<string>,
  prev: P[],
  prevKeyOf: (p: P) => string,
): (P & OppFields & MomentumFields)[] {
  const out: (P & OppFields & MomentumFields)[] = [];
  for (const p of prev) {
    if (p.clicks <= 0 || currentKeys.has(prevKeyOf(p))) continue;
    out.push({
      ...p,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
      ...NO_POSITION,
      prevClicks: p.clicks,
      prevPosition: p.position,
      deltaClicks: -p.clicks,
      lost: true,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export interface Preset {
  key: string;
  label: string;
  hint: string;
  predicate: (r: ScoredQuery | ScoredPage) => boolean;
  /** Default sort applied when this preset is active. */
  sortBy: (r: ScoredQuery | ScoredPage) => number;
}

export const PRESETS: Record<string, Preset> = {
  quickwins: {
    key: "quickwins",
    label: "Quick wins",
    hint: "Striking distance (pos ~4–15) with the most upside",
    predicate: (r) => r.striking && r.opportunityScore >= 5,
    sortBy: (r) => -r.opportunityScore,
  },
  lowctr: {
    key: "lowctr",
    label: "Low CTR",
    hint: "Page-1 rankings clicking below their expected rate",
    predicate: (r) => r.position <= 10 && r.impressions >= 100 && r.ctr < r.expectedCtr * 0.6,
    sortBy: (r) => -(r.ctrGap * r.impressions),
  },
  zeroclick: {
    key: "zeroclick",
    label: "Zero-click",
    hint: "High impressions, (almost) no clicks — untapped demand",
    predicate: (r) => r.impressions >= 100 && (r.clicks === 0 || r.ctr < 0.003),
    sortBy: (r) => -r.impressions,
  },
  branded: {
    key: "branded",
    label: "Branded",
    hint: "Queries containing your brand",
    predicate: (r) => "branded" in r && (r as ScoredQuery).branded,
    sortBy: (r) => -r.clicks,
  },
  nearme: {
    key: "nearme",
    label: "Near-me / local",
    hint: "Local-intent and geo-modified queries",
    predicate: (r) => "intent" in r && ((r as ScoredQuery).intent === "local" || !!(r as ScoredQuery).geo),
    sortBy: (r) => -r.opportunityScore,
  },
  decaying: {
    key: "decaying",
    label: "Decaying",
    hint: "Lost clicks vs the previous snapshot",
    predicate: (r) => (r.deltaClicks ?? 0) < 0,
    sortBy: (r) => r.deltaClicks ?? 0,
  },
};

export const KEYWORD_PRESET_KEYS = ["quickwins", "lowctr", "zeroclick", "branded", "nearme", "decaying"];
export const PAGE_PRESET_KEYS = ["quickwins", "lowctr", "zeroclick", "decaying"];

// ---------------------------------------------------------------------------
// Snapshot totals (for KPI cards)
// ---------------------------------------------------------------------------

export interface Totals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number; // impression-weighted average
}

export function totalsFrom(rows: Metric[]): Totals {
  let clicks = 0;
  let impressions = 0;
  let posWeighted = 0;
  let weight = 0;
  // A day or query with no impressions has no position worth averaging — it
  // used to be counted at weight 1 with position 0, which dragged the average
  // toward "better". The plain mean survives only as the fallback for a file
  // that carries positions but no impressions at all.
  let plainSum = 0;
  let plainCount = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    if (!hasPosition(r.position)) continue;
    plainSum += r.position;
    plainCount += 1;
    if (r.impressions > 0) {
      posWeighted += r.position * r.impressions;
      weight += r.impressions;
    }
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: weight > 0 ? posWeighted / weight : plainCount > 0 ? plainSum / plainCount : 0,
  };
}
