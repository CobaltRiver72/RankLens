// The pieces of a Map grid scan that the Map grid tab and the Keyword page both draw: one of the four numbers, and the dots on the map.
// Lifted out of MapGrid.tsx so a keyword's latest scan looks the same on both screens and reads the same numbers.

import { NO_BUSINESSES_REASON, NO_BUSINESSES_TEXT } from "@/lib/grid/noResults";
import { StatCard } from "@/components/ui/stat-card";
import type { PinMarker } from "@/components/PinMap";
import type { GridScanDetail } from "@/lib/grid/client";
import { BAND_COLOR, rankBand, rankIn, sameGrid, type ScanPoint } from "@/lib/grid/metrics";
import { pointMoves, type MoveKind, type PointMove } from "@/lib/grid/compare";
import { whereFromShop } from "@/lib/grid/where";

/** A dot's width on the map: a 15 × 15 grid fits a phone only with small dots, a 3 × 3 has room for big ones. */
export const dotSize = (size: number) => (size <= 5 ? 36 : size <= 7 ? 34 : size <= 9 ? 30 : size <= 11 ? 26 : size <= 13 ? 22 : 20);

/** The dots that are not a rank band, from the meaning tokens (the rank bands themselves are BAND_COLOR, one place for the dots and the key). */
export const DOT = { good: "hsl(var(--good))", bad: "hsl(var(--bad))", muted: "hsl(var(--muted-foreground))", unknown: "hsl(var(--muted-foreground) / 0.4)" };

/** The text and colour of a point's move between two scans (the change map, and the map's "Compare with"). */
export const MOVE_TEXT: Record<MoveKind, (m: PointMove) => string> = {
  up: (m) => `▲${m.places}`,
  down: (m) => `▼${Math.abs(m.places ?? 0)}`,
  same: (m) => (m.before == null ? "–" : "="),
  new: () => "new",
  lost: () => "lost",
  none: () => "!",
};
export const MOVE_COLOR: Record<MoveKind, string> = { up: DOT.good, down: DOT.bad, same: DOT.muted, new: DOT.good, lost: DOT.bad, none: DOT.unknown };

/** What a change since the scan before says, in words ("lower" is the good direction for ranks); null when there is none to say. */
export function deltaText(v: number | null | undefined, unit = "", since = "the scan before"): string | null {
  if (v == null) return null;
  if (v === 0) return `no change since ${since}`;
  return `${v > 0 ? "+" : "−"}${Math.abs(v)}${unit} since ${since}`;
}
export function deltaTone(v: number | null | undefined, good: "lower" | "higher"): "good" | "bad" | "neutral" {
  if (v == null || v === 0) return "neutral";
  return (good === "lower" ? v < 0 : v > 0) ? "good" : "bad";
}

/** One of the four numbers: a StatCard whose number takes a colour only when it moved (and the words say how much). */
export function Metric({ label, value, hint, delta, good, unit, since }: { label: string; value: string; hint: string; delta?: number | null; good: "lower" | "higher"; unit?: string; since?: string }) {
  return <StatCard label={label} value={value} meta={deltaText(delta, unit, since) ?? hint} tone={deltaTone(delta, good)} title={hint} />;
}

/**
 * The dots of one scan. `key` is a competitor's business key ("show where they rank"), null for the client; `cmpDetail` an older scan of the
 * same grid to show the change against; `fallback` the grid to draw with while the scan has none (today's setting).
 */
export function gridMarkers(detail: GridScanDetail | null, cmpDetail: GridScanDetail | null, key: string | null, fallback: { size: number; spacingMiles: number }): PinMarker[] {
  const pts = detail?.points ?? [];
  const size = detail?.scan.size ?? fallback.size;
  const mid0 = (size - 1) / 2;
  const rk = (p: ScanPoint) => (key ? rankIn(p.top, key) : p.rank);
  // Against an earlier scan of the SAME grid (a business's moves too, when one is picked): every point's move; otherwise the ranks themselves.
  const ch = cmpDetail && detail && sameGrid(cmpDetail.scan, detail.scan) ? new Map(pointMoves(cmpDetail.points, pts, { a: rk, b: rk }).map((c) => [`${c.row}:${c.col}`, c])) : null;
  return pts.map((p) => {
    const r = rk(p);
    const c = ch?.get(`${p.row}:${p.col}`);
    const empty = String(p.suspect ?? "") === NO_BUSINESSES_REASON; // Maps lists no businesses here: an answer, shown as a dash (not the "!" of a failed check)
    let text = empty ? "–" : p.suspect ? "!" : r == null ? "–" : String(r);
    let color = p.suspect ? DOT.muted : BAND_COLOR[rankBand(r)];
    if (ch) {
      if (!c) (text = "?"), (color = DOT.unknown);
      else (text = MOVE_TEXT[c.kind](c)), (color = MOVE_COLOR[c.kind]);
    }
    // The rank there, where it is from the shop and who holds #1 there (the dot's tooltip; a click lists the point's top 10).
    const where = whereFromShop(p.row, p.col, size, detail?.scan.spacingMiles ?? fallback.spacingMiles);
    const first = p.top[0] ? detail?.businesses[p.top[0]]?.title ?? null : null;
    const label = empty
      ? `${NO_BUSINESSES_TEXT} · left out of the numbers (nothing to rank against) · ${where}`
      : p.suspect
      ? `Left out of the numbers: ${p.suspect} · ${where}`
      : `${r == null ? `Not in the top ${detail?.scan.depth ?? 20} from here` : `#${r} from here`}${c && ch ? ` (${c.label})` : ""} · ${where}${first ? ` · #1 here: ${p.rank === 1 && !key ? "you" : first}` : ""}${p.widenedZoom != null ? ` · widened to zoom ${p.widenedZoom} (too few businesses closer in)` : ""}`;
    // Ringed: the shop's own point; or, looking at a business, the points where it beats you (its winning points).
    const beats = !!key && !p.suspect && r != null && (p.rank == null || r < p.rank);
    return { id: `${p.row}:${p.col}`, lat: p.lat, lng: p.lng, kind: "dot" as const, text, color, size: dotSize(size), ring: key ? beats : p.row === mid0 && p.col === mid0, label };
  });
}
