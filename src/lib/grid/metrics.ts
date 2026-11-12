// ---------------------------------------------------------------------------
// What a map grid scan says (phase L2): four numbers per business, the same four for the client and for every competitor, so
// "who owns the map" is one comparison.
//
//   Average rank          over the points where it was found (1–20)
//   Average total rank    over ALL points, a point where it was not found counting as 21
//   Share of top 3        the percentage of points where it is 1, 2 or 3
//   Found at              the percentage of points where it is found at all
//
// A point whose check failed or looked wrong (`suspect`) is left out of every number: it says nothing.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { NOT_FOUND_RANK } from "./geometry.ts";
import { gridFamily } from "./import.ts";

/**
 * A point where Google Maps listed fewer businesses than this is a thin answer (2026-10-15, zoom 14: 1–3 businesses a point): the
 * client read #1 where it was alone and "not found" where it wasn't. It is kept, marked like a failed point, and left out of every number.
 */
export const THIN_ANSWER_MIN = 5;
export const thinReason = (n: number) => `only ${n} business${n === 1 ? "" : "es"} came back for this point (a thin answer: Google listed too few to rank)`;
/**
 * A thin point is asked again, once, a step wider (zoom − 1, then − 2), never wider than this: the answer that first lists enough
 * businesses is kept, marked with the zoom it used. Still thin at the widest: "few businesses here", left out as before.
 */
export const WIDEN_STEPS = 2;
export const WIDEST_ZOOM = 10;
/** The zooms a thin point is asked at again, in order, for a scan made at `zoom`. */
export const widenZooms = (zoom: number) => Array.from({ length: WIDEN_STEPS }, (_, i) => zoom - 1 - i).filter((z) => z >= WIDEST_ZOOM);
export const stillThinReason = (n: number, widest: number) => `only ${n} business${n === 1 ? "" : "es"} came back for this point, even asked wider at zoom ${widest} (a thin answer: few businesses here)`;
/**
 * Where a scan's widening stands, saved on the scan as it happens so the app and Claude both see it: `asking` (re-checking `points`
 * at `zoom` now), `done`, or `stopped` (the spend guard said no: `reason`). `filled`: points that got a full answer wider; `still`:
 * points still thin; `usd`: what the re-checks cost (in the scan's cost).
 */
export interface Widening {
  state: "asking" | "done" | "stopped";
  zoom: number;
  points: number;
  filled: number;
  still: number;
  zooms: number[];
  usd: number;
  reason?: string;
  /** A round of re-checks filled none of its points (Google lists the same few businesses at every zoom there), so the next, wider round was not paid for. */
  futile?: boolean;
}
/** The widening gives up after a round that filled none of at least this many points: that many answers still thin is the area, not a too-close zoom. */
export const FUTILE_ROUND_MIN_POINTS = 5;

const pts = (n: number) => `${n} point${n === 1 ? "" : "s"}`;
/** One plain sentence on the widening, for the scan's progress, its notes and the MCP. */
export function wideningText(w: Widening, scanZoom: number): string {
  if (w.state === "asking")
    return `Google listed fewer than ${THIN_ANSWER_MIN} businesses at ${pts(w.points)} at zoom ${scanZoom}: asking ${w.points === 1 ? "it" : "them"} again wider, at zoom ${w.zoom} ($${w.usd.toFixed(4)} so far).${w.filled ? ` ${pts(w.filled)} filled up already.` : ""}`;
  if (!w.zooms.length) return `${pts(w.still)} had fewer than ${THIN_ANSWER_MIN} businesses at zoom ${scanZoom}: not asked again wider (${w.reason || "the daily spend limit"}), left out.`;
  const head = `${pts(w.filled + w.still)} had fewer than ${THIN_ANSWER_MIN} businesses at zoom ${scanZoom} and ${w.filled + w.still === 1 ? "was" : "were"} asked again wider (zoom ${w.zooms.join(", then ")}) for $${w.usd.toFixed(4)}: ${w.filled} filled up and count`;
  if (w.state === "stopped") return `${head}; ${w.still} not asked again (${w.reason || "the daily spend limit"}), left out.`;
  const tail = w.futile ? " The wider re-check found no more businesses at any of them (Google lists the same few everywhere there), so a still wider one was not paid for." : "";
  return `${head}${w.still ? `; ${w.still} still thin, left out` : ""}.${tail}`;
}

/** How many businesses a point's answer listed (`top` keeps one key per rank, "" for an empty rank). */
export const businessesAt = (p: { top: readonly string[] }) => p.top.filter(Boolean).length;

export interface ScanPoint {
  /** Imported scans may read beyond the top 20; missing ranks use their own limit + 1. */
  notFoundRank?: number;
  row: number;
  col: number;
  lat: number;
  lng: number;
  /** The client's rank here (1-based), null when not found in the results read. */
  rank: number | null;
  /** Business keys at their Google rank: top[rank - 1] is the business at that rank ("" for a rank with no business). */
  top: string[];
  /** The check failed or looked wrong: no number counts it. */
  suspect?: boolean;
  /** Asked again wider because the scan's zoom gave a thin answer: the zoom this point's answer was read at. */
  widenedZoom?: number;
}

export interface GridMetrics {
  /** Points that count (checks that worked). */
  points: number;
  avgRank: number | null;
  avgTotalRank: number | null;
  /** 0–100. */
  shareTop3: number | null;
  /** 0–100. */
  foundAt: number | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The 1-based rank of a business in a point's list, or null. */
export const rankIn = (top: readonly string[], key: string): number | null => {
  const i = top.indexOf(key);
  return i < 0 ? null : i + 1;
};

/** The metrics of one business over the points; `rankAt` says its rank at each (null = not found). */
export function metricsOver(points: readonly ScanPoint[], rankAt: (p: ScanPoint) => number | null): GridMetrics {
  const used = points.filter((p) => !p.suspect);
  if (!used.length) return { points: 0, avgRank: null, avgTotalRank: null, shareTop3: null, foundAt: null };
  const ranks = used.map(rankAt);
  const found = ranks.filter((r): r is number => r != null);
  return {
    points: used.length,
    avgRank: found.length ? r1(found.reduce((a, b) => a + b, 0) / found.length) : null,
    avgTotalRank: r1(ranks.reduce<number>((a, r, i) => a + (r ?? used[i].notFoundRank ?? NOT_FOUND_RANK), 0) / used.length),
    shareTop3: Math.round((found.filter((r) => r <= 3).length / used.length) * 100),
    foundAt: Math.round((found.length / used.length) * 100),
  };
}

/** The client's metrics (its stored rank at each point). */
export const clientMetrics = (points: readonly ScanPoint[]) => metricsOver(points, (p) => p.rank);

export interface BusinessMetrics extends GridMetrics {
  key: string;
}

/** Every business that appears anywhere in the scan, with its four numbers, the best share of the top 3 first. */
export function allMetrics(points: readonly ScanPoint[]): BusinessMetrics[] {
  const keys = new Set<string>();
  for (const p of points) if (!p.suspect) for (const k of p.top) if (k) keys.add(k);
  return [...keys]
    .map((key) => ({ key, ...metricsOver(points, (p) => rankIn(p.top, key)) }))
    .sort((a, b) => (b.shareTop3 ?? 0) - (a.shareTop3 ?? 0) || (a.avgTotalRank ?? 99) - (b.avgTotalRank ?? 99) || a.key.localeCompare(b.key));
}

export type RankBand = "top3" | "top10" | "top20" | "none";
/** Green 1–3, yellow 4–10, orange 11–20, grey not found. */
export const rankBand = (rank: number | null | undefined): RankBand => (rank == null ? "none" : rank <= 3 ? "top3" : rank <= 10 ? "top10" : "top20");
export const BAND_COLOR: Record<RankBand, string> = { top3: "#16a34a", top10: "#eab308", top20: "#f97316", none: "#94a3b8" };

/** How a scan's grid was laid out. Only scans laid out alike can be compared point by point, or number by number. */
export interface GridShape {
  depth?: number;
  center: { lat: number; lng: number };
  size: number;
  spacingMiles: number;
  zoom?: number;
  device?: string;
  /** Who made the scan: RankLens's own ("manual", "schedule", "claude", or nothing) or an import tool ("brightlocal"). */
  source?: string;
}

/**
 * Same centre (to about 10 m), size, spacing, zoom, device and family of source (RankLens's own scans, or one import tool: a BrightLocal
 * scan never compares with a RankLens one, even over the same spot and size). Row 2, column 3 of a 5 × 5 grid at 1 mile is not the same place
 * as row 2, column 3 of a 7 × 7 at 2 miles, nor is a phone search the same as a desktop one: compared anyway, the arrows and the
 * "change since last scan" measured the grid change, not Google.
 */
export function sameGrid(a: GridShape, b: GridShape): boolean {
  return (
    gridFamily(a.source) === gridFamily(b.source) &&
    (a.depth ?? 20) === (b.depth ?? 20) &&
    a.size === b.size &&
    a.spacingMiles === b.spacingMiles &&
    (a.zoom ?? null) === (b.zoom ?? null) &&
    (a.device ?? "desktop") === (b.device ?? "desktop") &&
    Math.abs(a.center.lat - b.center.lat) < 1e-4 &&
    Math.abs(a.center.lng - b.center.lng) < 1e-4
  );
}

/** How each point changed between two scans of the same grid (see sameGrid): negative rank change = better. Points are matched by row and column. */
export function changeBetween(prev: readonly ScanPoint[], cur: readonly ScanPoint[]): { row: number; col: number; before: number | null; after: number | null; change: number | null; gone: boolean; arrived: boolean }[] {
  const at = new Map(prev.filter((p) => !p.suspect).map((p) => [`${p.row}:${p.col}`, p]));
  return cur
    .filter((p) => !p.suspect && at.has(`${p.row}:${p.col}`))
    .map((p) => {
      const b = at.get(`${p.row}:${p.col}`)!.rank;
      const a = p.rank;
      return { row: p.row, col: p.col, before: b, after: a, change: a != null && b != null ? a - b : null, gone: b != null && a == null, arrived: b == null && a != null };
    });
}

/** The change since the last scan, in the cards: share of top 3 in points, average total rank. Null when there is no earlier scan. */
export function deltaOf(prev: GridMetrics | null | undefined, cur: GridMetrics): { shareTop3: number | null; avgTotalRank: number | null; avgRank: number | null; foundAt: number | null } | null {
  if (!prev || !prev.points || !cur.points) return null;
  const d = (a: number | null, b: number | null) => (a != null && b != null ? r1(a - b) : null);
  return { shareTop3: d(cur.shareTop3, prev.shareTop3), avgTotalRank: d(cur.avgTotalRank, prev.avgTotalRank), avgRank: d(cur.avgRank, prev.avgRank), foundAt: d(cur.foundAt, prev.foundAt) };
}
