import type { QueryRow, PageRow } from "@/lib/db";
import { expectedCtr, targetPosition } from "./ctrCurve";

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
}

export function computeOpp(m: Metric): OppFields {
  const exp = expectedCtr(m.position);
  const ctrGap = exp - m.ctr;
  const target = targetPosition(m.position);
  const upliftCtr = Math.max(0, expectedCtr(target) - m.ctr);
  // Extra clicks if we reach the target position, capped at the ceiling for that position.
  const ceiling = m.impressions * expectedCtr(target);
  const opportunityScore = Math.min(ceiling, m.impressions * upliftCtr);
  const striking = m.position >= 3.5 && m.position <= 15 && m.impressions >= 50;
  return { expectedCtr: exp, ctrGap, targetPos: target, opportunityScore, striking };
}

export function scoreQueries(rows: QueryRow[]): ScoredQuery[] {
  return rows.map((r) => ({ ...r, ...computeOpp(r) }));
}
export function scorePages(rows: PageRow[]): ScoredPage[] {
  return rows.map((r) => ({ ...r, ...computeOpp(r) }));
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
      deltaPosition: r.position - p.position,
    };
  });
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
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    const w = r.impressions > 0 ? r.impressions : 1;
    posWeighted += r.position * w;
    weight += w;
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: weight > 0 ? posWeighted / weight : 0,
  };
}
