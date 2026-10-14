// ---------------------------------------------------------------------------
// Turning stored daily facts into the two questions this page exists to answer:
// "where does this keyword sit now" and "did it actually move".
//
// On averaging positions: a day's `position` from Search Console is already an
// impression-weighted mean for that day, so averaging days must weight by
// impressions too. A plain mean of daily means lets a single day with three
// impressions count as much as a day with three hundred, which is how a
// keyword that genuinely improved can be made to look flat (or vice versa).
// Where impressions are all zero the weighting has nothing to work with and it
// falls back to an unweighted mean rather than reporting nothing.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { rosterKey, type RankFact } from "./types";

export interface Window {
  start: string;
  end: string;
}

/** Indexed read of one date window for one project. */
export async function factsInWindow(projectId: string, w: Window): Promise<RankFact[]> {
  return db.rankFact.where("[projectId+date]").between([projectId, w.start], [projectId, w.end], true, true).toArray();
}

interface Agg {
  posWeighted: number;
  imprSum: number;
  posPlain: number;
  clicks: number;
  impressions: number;
  days: number;
  best: number;
  byDate: Map<string, number>;
}

function emptyAgg(): Agg {
  return {
    posWeighted: 0,
    imprSum: 0,
    posPlain: 0,
    clicks: 0,
    impressions: 0,
    days: 0,
    best: Number.POSITIVE_INFINITY,
    byDate: new Map(),
  };
}

function fold(map: Map<string, Agg>, rows: RankFact[]): void {
  for (const r of rows) {
    let a = map.get(r.query);
    if (!a) {
      a = emptyAgg();
      map.set(r.query, a);
    }
    a.posWeighted += r.position * r.impressions;
    a.imprSum += r.impressions;
    a.posPlain += r.position;
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    a.days += 1;
    if (r.position < a.best) a.best = r.position;
    a.byDate.set(r.date, r.position);
  }
}

function meanPos(a: Agg | undefined): number | null {
  if (!a || a.days === 0) return null;
  return a.imprSum > 0 ? a.posWeighted / a.imprSum : a.posPlain / a.days;
}

export interface KeywordCompare {
  query: string;
  tracked: boolean;
  beforePos: number | null;
  afterPos: number | null;
  /** after − before. Negative means the position number fell, i.e. improved. */
  deltaPos: number | null;
  beforeClicks: number;
  afterClicks: number;
  deltaClicks: number;
  beforeImpr: number;
  afterImpr: number;
  /** Days with data in each window — so a thin window is visible, not implied. */
  beforeDays: number;
  afterDays: number;
  bestAfter: number | null;
  /** Positions across the after-window in date order, for the row sparkline. */
  series: number[];
  /** The day of each of those positions (yyyy-mm-dd), for the sparkline's tooltip. */
  seriesDays: string[];
}

// Note there is deliberately no per-row "mix-adjusted position". Mix adjustment
// means holding the weighting across KEYWORDS fixed, so it only has meaning for
// the portfolio total below; a single keyword has no cross-keyword mix to hold.
// A per-row field would have to return the unadjusted number under an adjusted
// name, which is worse than not offering it.

export interface ComparisonResult {
  rows: KeywordCompare[];
  before: Window;
  after: Window;
  /** Keywords present in both windows — the only ones a delta is honest about. */
  inBoth: number;
  onlyBefore: number;
  onlyAfter: number;
  /**
   * Portfolio position across all shared keywords, weighted by BEFORE-period
   * impressions in both halves.
   *
   * This is the direct answer to "they were already there — your average just
   * moved because the traffic mix changed". Holding the weights fixed at their
   * before-period values removes mix as an explanation: if the number still
   * improves, the improvement is in the rankings themselves.
   */
  mixAdjustedBefore: number | null;
  mixAdjustedAfter: number | null;
}

export function buildComparison(
  beforeRows: RankFact[],
  afterRows: RankFact[],
  /** rosterKey()s of the active roster. */
  tracked: Set<string>,
  before: Window,
  after: Window,
): ComparisonResult {
  const b = new Map<string, Agg>();
  const a = new Map<string, Agg>();
  fold(b, beforeRows);
  fold(a, afterRows);

  const queries = new Set<string>([...b.keys(), ...a.keys()]);
  const rows: KeywordCompare[] = [];
  let inBoth = 0;
  let onlyBefore = 0;
  let onlyAfter = 0;

  // Mix-adjusted totals: same weight (before-period impressions) on both sides.
  let mixW = 0;
  let mixB = 0;
  let mixA = 0;

  for (const q of queries) {
    const ab = b.get(q);
    const aa = a.get(q);
    const bp = meanPos(ab);
    const ap = meanPos(aa);

    if (ab && aa) inBoth += 1;
    else if (ab) onlyBefore += 1;
    else onlyAfter += 1;

    const byDay = aa ? [...aa.byDate.entries()].sort((x, y) => x[0].localeCompare(y[0])) : [];
    const series = byDay.map(([, v]) => v);
    const seriesDays = byDay.map(([d]) => d);

    if (ab && aa && bp !== null && ap !== null && ab.imprSum > 0) {
      mixW += ab.imprSum;
      mixB += bp * ab.imprSum;
      mixA += ap * ab.imprSum;
    }

    rows.push({
      query: q,
      tracked: tracked.has(rosterKey(q)),
      beforePos: bp,
      afterPos: ap,
      deltaPos: bp !== null && ap !== null ? ap - bp : null,
      beforeClicks: ab?.clicks ?? 0,
      afterClicks: aa?.clicks ?? 0,
      deltaClicks: (aa?.clicks ?? 0) - (ab?.clicks ?? 0),
      beforeImpr: ab?.impressions ?? 0,
      afterImpr: aa?.impressions ?? 0,
      beforeDays: ab?.days ?? 0,
      afterDays: aa?.days ?? 0,
      bestAfter: aa && Number.isFinite(aa.best) ? aa.best : null,
      series,
      seriesDays,
    });
  }

  return {
    rows,
    before,
    after,
    inBoth,
    onlyBefore,
    onlyAfter,
    mixAdjustedBefore: mixW > 0 ? mixB / mixW : null,
    mixAdjustedAfter: mixW > 0 ? mixA / mixW : null,
  };
}

/** Distribution of keywords across position bands, impression-weighted. */
export interface BandCounts {
  top3: number;
  four10: number;
  eleven20: number;
  beyond: number;
  total: number;
}

export function bandCounts(rows: RankFact[]): BandCounts {
  const byQuery = new Map<string, Agg>();
  fold(byQuery, rows);
  const out: BandCounts = { top3: 0, four10: 0, eleven20: 0, beyond: 0, total: 0 };
  for (const agg of byQuery.values()) {
    const p = meanPos(agg);
    if (p === null) continue;
    out.total += 1;
    if (p <= 3) out.top3 += 1;
    else if (p <= 10) out.four10 += 1;
    else if (p <= 20) out.eleven20 += 1;
    else out.beyond += 1;
  }
  return out;
}

/** Every stored day for one keyword, oldest first — the drill-in series. */
export async function seriesFor(projectId: string, query: string): Promise<RankFact[]> {
  const rows = await db.rankFact.where("[projectId+query]").equals([projectId, query]).toArray();
  return rows.sort((x, y) => x.date.localeCompare(y.date));
}

/** Trailing window of `days` ending at `end` (inclusive both ends). */
export function windowEndingAt(end: string, days: number): Window {
  const d = new Date(`${end}T00:00:00`);
  d.setDate(d.getDate() - (days - 1));
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return { start: `${d.getFullYear()}-${m}-${day}`, end };
}

/** Days in a window, both ends included; 0 when it runs backwards. */
export function windowDays(w: Window): number {
  const span = Math.round((Date.parse(`${w.end}T00:00:00`) - Date.parse(`${w.start}T00:00:00`)) / 86400000);
  return Number.isFinite(span) && span >= 0 ? span + 1 : 0;
}

/** The `days`-long window immediately BEFORE `pivot` (pivot itself excluded). */
export function windowBefore(pivot: string, days: number): Window {
  const endD = new Date(`${pivot}T00:00:00`);
  endD.setDate(endD.getDate() - 1);
  const m = `${endD.getMonth() + 1}`.padStart(2, "0");
  const day = `${endD.getDate()}`.padStart(2, "0");
  return windowEndingAt(`${endD.getFullYear()}-${m}-${day}`, days);
}
