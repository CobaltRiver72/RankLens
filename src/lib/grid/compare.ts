// ---------------------------------------------------------------------------
// Comparing two map grid scans of one keyword, and the trend across all of them (Map grid → Compare two scans, How it has moved).
//
// Two scans are compared point by point ONLY when they are the same grid: the same centre, size, spacing, zoom and device, and the same
// family of source (RankLens's own scans, or one import tool). Row 2, column 3 of a 7×7 at 1 mile is not the same place as row 2, column 3
// of a 9×9 at 2 miles, so a different grid is refused with the reason ("different grid: compare the trend only"), never drawn.
//
//   compareGrids           can these two be compared point by point, and if not, why not
//   comparablePairs        the scans a given scan can be compared with, and the default pair (newest against the one before)
//   pointMoves             every point's move: up, down, same, new (found only in B), lost (found only in A), or left out
//   numberChanges          the four numbers for A and B and how they moved
//   competitorChanges      each business's share of the top 3 in A and in B (a RankLens scan); an imported scan only has the tool's table
//   trendSeries            one metric across every scan, RankLens's own and imported ones as separate series
//
// A scan SET ASIDE is never offered here: callers pass the scans the server listed (it leaves them out unless asked), and these functions
// drop any scan that still carries `setAside`. Pure; the app, the server and the tests load it.
// ---------------------------------------------------------------------------

import { gridFamily, importLabel, isImportedSource, sourceName } from "./import.ts";
import { clientMetrics, deltaOf, metricsOver, rankIn, sameGrid, type GridMetrics, type GridShape, type ScanPoint } from "./metrics.ts";

/** What these functions need to know about a scan (a GridScanRow has all of it). */
export interface CompareScan extends GridShape {
  id: string;
  startedAt: number;
  status?: string;
  setAside?: unknown;
  imported?: boolean;
}

const done = (s: CompareScan) => (s.status ?? "done") === "done" || s.status === "partial";
const km = 1e-4;

/** A short plain phrase for each way two scans' grids differ ("7×7 against 9×9"), empty when they are the same grid. */
export function gridDifferences(a: GridShape, b: GridShape): string[] {
  const out: string[] = [];
  if ((a.depth ?? 20) !== (b.depth ?? 20)) out.push(`top ${a.depth ?? 20} against top ${b.depth ?? 20} results`);
  if (gridFamily(a.source) !== gridFamily(b.source)) out.push(`one is ${isImportedSource(a.source) ? sourceName(String(a.source)) : "a RankLens scan"}, the other ${isImportedSource(b.source) ? sourceName(String(b.source)) : "a RankLens scan"}`);
  if (a.size !== b.size) out.push(`${a.size}×${a.size} against ${b.size}×${b.size} points`);
  if (a.spacingMiles !== b.spacingMiles) out.push(`${a.spacingMiles} mi against ${b.spacingMiles} mi apart`);
  // An imported grid records no zoom (stored as 0): only RankLens scans are told apart by zoom ("zoom 0 against zoom 12" said nothing).
  if (!isImportedSource(a.source) && !isImportedSource(b.source) && (a.zoom ?? null) !== (b.zoom ?? null)) out.push(`zoom ${a.zoom ?? "not recorded"} against zoom ${b.zoom ?? "not recorded"}`);
  if ((a.device ?? "desktop") !== (b.device ?? "desktop")) out.push(`${a.device ?? "desktop"} against ${b.device ?? "desktop"}`);
  if (Math.abs(a.center.lat - b.center.lat) >= km || Math.abs(a.center.lng - b.center.lng) >= km) out.push("the grid is centred on a different spot");
  return out;
}

export type GridCompareVerdict = { ok: true } | { ok: false; reason: string; differences: string[] };

/** Can A and B be compared point by point? Never when the grid differs: the answer names what differs and sends the reader to the trend. */
export function compareGrids(a: CompareScan, b: CompareScan): GridCompareVerdict {
  if (a.setAside || b.setAside) return { ok: false, differences: [], reason: "A scan that is set aside is not compared: bring it back first." };
  if (a.id === b.id) return { ok: false, differences: [], reason: "Pick two different scans." };
  if (sameGrid(a, b)) return { ok: true };
  const differences = gridDifferences(a, b);
  return { ok: false, differences, reason: `Different grid (${differences.join("; ") || "not laid out alike"}): the points are not the same places, so compare the trend only.` };
}

/** The scans a scan can be compared with: finished, not set aside, the same grid, newest first. */
export function comparableWith<T extends CompareScan>(scans: readonly T[], scan: CompareScan): T[] {
  return scans.filter((s) => s.id !== scan.id && done(s) && !s.setAside && sameGrid(s, scan)).sort((x, y) => y.startedAt - x.startedAt);
}

/**
 * The scans to open the comparison on: B is the newest finished scan, A the newest one before it laid out the same way. Null when there is
 * no such pair (one scan, or every earlier scan is a different grid). `scans` may be in any order.
 */
export function defaultPair<T extends CompareScan>(scans: readonly T[]): { a: T; b: T } | null {
  const live = scans.filter((s) => done(s) && !s.setAside).sort((x, y) => y.startedAt - x.startedAt);
  for (const b of live) {
    const a = live.find((s) => s.startedAt < b.startedAt && sameGrid(s, b));
    if (a) return { a, b };
  }
  return null;
}

/**
 * The "Compare with" picker for the scan on the map: the earlier scans of the SAME grid (what it can be compared with), and the earlier scans
 * that are a different grid (listed, but not offered: they say why). A scan set aside is in neither.
 */
export function comparePicker<T extends CompareScan>(scans: readonly T[], shown: CompareScan | null): { comparable: T[]; different: { scan: T; why: string }[] } {
  if (!shown) return { comparable: [], different: [] };
  const earlier = scans.filter((s) => s.id !== shown.id && done(s) && !s.setAside && s.startedAt < shown.startedAt).sort((x, y) => y.startedAt - x.startedAt);
  const comparable: T[] = [];
  const different: { scan: T; why: string }[] = [];
  for (const s of earlier) {
    if (sameGrid(s, shown)) comparable.push(s);
    else different.push({ scan: s, why: gridDifferences(s, shown).join("; ") });
  }
  return { comparable, different };
}

// --- point by point ----------------------------------------------------------------------------------------------------------------------

export type MoveKind = "up" | "down" | "same" | "new" | "lost" | "none";
export interface PointMove {
  row: number;
  col: number;
  lat: number;
  lng: number;
  before: number | null;
  after: number | null;
  kind: MoveKind;
  /** Places gained: positive is better (a rank 7 → 2 is 5). Null for new, lost, same-not-found and left-out points. */
  places: number | null;
  /** "#7 → #2", "not found → #3", "#5 → not found". */
  label: string;
  /** Why a point is left out (a failed or thin check in either scan). */
  why?: string;
}

const at = (n: number | null) => (n == null ? "not found" : `#${n}`);

/** The move of every point of the grid, matched by row and column (only call it for two scans compareGrids accepts). */
export function pointMoves(a: readonly ScanPoint[], b: readonly ScanPoint[], rankOf: { a: (p: ScanPoint) => number | null; b: (p: ScanPoint) => number | null } = { a: (p) => p.rank, b: (p) => p.rank }): PointMove[] {
  const inA = new Map(a.map((p) => [`${p.row}:${p.col}`, p]));
  const inB = new Map(b.map((p) => [`${p.row}:${p.col}`, p]));
  const keys = [...new Set([...inA.keys(), ...inB.keys()])];
  return keys
    .map((k): PointMove => {
      const pa = inA.get(k);
      const pb = inB.get(k);
      const base = pb ?? pa!;
      const pos = { row: base.row, col: base.col, lat: base.lat, lng: base.lng };
      if (!pa || !pb || pa.suspect || pb.suspect) {
        const why = !pa || !pb ? `there is no answer for this point in ${!pa ? "A" : "B"}` : pa.suspect ? `A: ${pa.suspect}` : `B: ${pb.suspect}`;
        return { ...pos, before: null, after: null, kind: "none", places: null, label: `Left out of the comparison: ${why}`, why };
      }
      const before = rankOf.a(pa);
      const after = rankOf.b(pb);
      const label = `${at(before)} → ${at(after)}`;
      if (before == null && after != null) return { ...pos, before, after, kind: "new", places: null, label };
      if (before != null && after == null) return { ...pos, before, after, kind: "lost", places: null, label };
      if (before == null || after == null) return { ...pos, before, after, kind: "same", places: null, label: "not found in either" };
      const places = before - after;
      return { ...pos, before, after, kind: places > 0 ? "up" : places < 0 ? "down" : "same", places, label };
    })
    .sort((x, y) => x.row - y.row || x.col - y.col);
}

/** How many points of each kind. */
export function moveCounts(moves: readonly PointMove[]): Record<MoveKind, number> {
  const out: Record<MoveKind, number> = { up: 0, down: 0, same: 0, new: 0, lost: 0, none: 0 };
  for (const m of moves) out[m.kind]++;
  return out;
}

// --- the numbers -------------------------------------------------------------------------------------------------------------------------

export interface NumberChanges {
  a: GridMetrics;
  b: GridMetrics;
  /** B minus A for each number (null when either is missing). For ranks, lower is better; for shares and found-at, higher. */
  delta: { avgRank: number | null; avgTotalRank: number | null; shareTop3: number | null; foundAt: number | null } | null;
}

/** The four numbers of A and B, and how they moved from A to B. */
export function numberChanges(a: readonly ScanPoint[], b: readonly ScanPoint[]): NumberChanges {
  const ma = clientMetrics(a);
  const mb = clientMetrics(b);
  return { a: ma, b: mb, delta: deltaOf(ma, mb) };
}

// --- who gained, who lost ------------------------------------------------------------------------------------------------------------------

export interface CompetitorChange {
  key: string;
  name: string;
  /** The value in A and in B: share of the top 3 (percent of points) for a RankLens scan, the tool's printed average rank for an import. */
  a: number | null;
  b: number | null;
  /** B minus A; null when it was absent from one of them. */
  delta: number | null;
  /** This row is the client itself. */
  you?: boolean;
}
export interface CompetitorChanges {
  /** "points": share of the top 3 over the points; "tool": the tool's own table (average rank only: it holds no per-point ranks). */
  mode: "points" | "tool";
  /** For "points" a bigger number is better; for "tool" (an average rank) a smaller one. */
  better: "higher" | "lower";
  unit: string;
  rows: CompetitorChange[];
}

export interface CompareSide {
  points: readonly ScanPoint[];
  businesses?: Record<string, { title: string | null }>;
  /** An imported scan's competitor table. */
  leaders?: readonly { key?: string; name: string; avgRank?: number | null }[];
  imported?: boolean;
}

/** The client's own business key in a scan: the business at its rank, where it has one. */
export function ownKeyOf(points: readonly ScanPoint[]): string | null {
  const p = points.find((x) => x.rank != null && !x.suspect && x.top[(x.rank as number) - 1]);
  return p ? p.top[(p.rank as number) - 1] : null;
}

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Every business's standing in A and in B, the biggest movers first. For a RankLens scan it is each business's share of the top 3 over the
 * points; the client is one row (`you`). An imported scan holds no businesses per point, so it compares the tool's printed average rank of
 * each competitor, matched by name.
 */
export function competitorChanges(a: CompareSide, b: CompareSide): CompetitorChanges {
  if (a.imported || b.imported) {
    const rowsOf = (s: CompareSide) => new Map((s.leaders ?? []).map((l) => [letters(l.name), l]));
    const la = rowsOf(a);
    const lb = rowsOf(b);
    const rows = [...new Set([...la.keys(), ...lb.keys()])].map((k): CompetitorChange => {
      const x = la.get(k);
      const y = lb.get(k);
      const va = x?.avgRank ?? null;
      const vb = y?.avgRank ?? null;
      return { key: k, name: (y ?? x)!.name, a: va, b: vb, delta: va != null && vb != null ? Math.round((vb - va) * 10) / 10 : null };
    });
    rows.sort((p, q) => Math.abs(q.delta ?? 0) - Math.abs(p.delta ?? 0) || p.name.localeCompare(q.name));
    return { mode: "tool", better: "lower", unit: "average rank", rows };
  }
  const keys = new Set<string>();
  for (const s of [a, b]) for (const p of s.points) if (!p.suspect) for (const k of p.top) if (k) keys.add(k);
  const ownA = ownKeyOf(a.points);
  const ownB = ownKeyOf(b.points);
  const name = (k: string) => b.businesses?.[k]?.title ?? a.businesses?.[k]?.title ?? k;
  const share = (pts: readonly ScanPoint[], k: string) => metricsOver(pts, (p) => rankIn(p.top, k));
  const rows: CompetitorChange[] = [];
  for (const k of keys) {
    if (k === ownA || k === ownB) continue;
    const ma = share(a.points, k);
    const mb = share(b.points, k);
    const va = ma.shareTop3;
    const vb = mb.shareTop3;
    rows.push({ key: k, name: name(k), a: va, b: vb, delta: va != null && vb != null ? vb - va : null });
  }
  const ca = clientMetrics(a.points).shareTop3;
  const cb = clientMetrics(b.points).shareTop3;
  rows.push({ key: ownB ?? ownA ?? "you", name: "You", a: ca, b: cb, delta: ca != null && cb != null ? cb - ca : null, you: true });
  rows.sort((p, q) => Math.abs(q.delta ?? 0) - Math.abs(p.delta ?? 0) || (q.b ?? 0) - (p.b ?? 0) || p.name.localeCompare(q.name));
  return { mode: "points", better: "higher", unit: "share of the top 3", rows };
}

/** The ones that gained and the ones that lost (the client stays in the list it belongs to), each biggest first; no change is in neither. */
export function gainedAndLost(c: CompetitorChanges): { gained: CompetitorChange[]; lost: CompetitorChange[] } {
  const good = (r: CompetitorChange) => (r.delta == null ? 0 : c.better === "higher" ? r.delta : -r.delta);
  const moved = c.rows.filter((r) => good(r) !== 0);
  return { gained: moved.filter((r) => good(r) > 0).sort((p, q) => good(q) - good(p)), lost: moved.filter((r) => good(r) < 0).sort((p, q) => good(p) - good(q)) };
}

// --- the trend ---------------------------------------------------------------------------------------------------------------------------

export type TrendMetric = "avgRank" | "shareTop3" | "foundAt";
export const TREND_METRICS: readonly { key: TrendMetric; label: string; unit: string; better: "higher" | "lower" }[] = [
  { key: "avgRank", label: "Average rank", unit: "", better: "lower" },
  { key: "shareTop3", label: "Share of top 3", unit: "%", better: "higher" },
  { key: "foundAt", label: "Found at", unit: "%", better: "higher" },
];

export interface TrendPoint {
  id: string;
  at: number;
  value: number;
  imported: boolean;
  /** "7×7 · 1 mi · zoom 12", so a change of grid along the line can be said. */
  grid: string;
  baseline?: boolean;
  /** Where the line changes grid: this point is laid out differently from the one before it in its series. */
  gridChanged: boolean;
}
export interface TrendScan extends CompareScan {
  baseline?: boolean;
  metrics?: GridMetrics | null;
  zoom?: number;
}

const gridText = (s: TrendScan) => `${s.size}×${s.size} · ${s.spacingMiles} mi${s.depth === 100 ? " · top 100" : ""}${s.imported || s.zoom == null ? "" : ` · zoom ${s.zoom}`}`;

/**
 * One metric across every scan, oldest first. RankLens's own scans and imports are two series: an import is another tool's grid, so
 * it is never one line with the scans. A scan with no usable points, a running or failed scan and a scan set aside are left out.
 */
export function trendSeries(scans: readonly TrendScan[], metric: TrendMetric): { own: TrendPoint[]; imported: TrendPoint[]; gridChanges: number } {
  const live = scans.filter((s) => done(s) && !s.setAside && s.metrics && s.metrics.points > 0 && s.metrics[metric] != null).sort((x, y) => x.startedAt - y.startedAt);
  const make = (imp: boolean): TrendPoint[] => {
    let prev: TrendScan | null = null;
    return live
      .filter((s) => !!s.imported === imp)
      .map((s) => {
        const changed = !!prev && !sameGrid(prev, s);
        prev = s;
        return { id: s.id, at: s.startedAt, value: s.metrics![metric] as number, imported: imp, grid: gridText(s), ...(s.baseline ? { baseline: true } : {}), gridChanged: changed };
      });
  };
  const own = make(false);
  const imported = make(true);
  return { own, imported, gridChanges: [...own, ...imported].filter((p) => p.gridChanged).length };
}

/** A scan's name in a picker: "BrightLocal · 9×9 · 2 mi" for an import, nothing extra for RankLens's own. */
export const importTag = (s: { source: string; size: number; spacingMiles: number; imported?: boolean }): string | null => (s.imported ? importLabel(s) : null);
