// The pieces of a Map grid scan that the Map grid tab and the Keyword page both draw: one of the four numbers, and the dots on the map.
// Lifted out of MapGrid.tsx so a keyword's latest scan looks the same on both screens and reads the same numbers.

import { StatCard } from "@/components/ui/stat-card";
import type { PinMarker } from "@/components/PinMap";
import type { GridScanDetail } from "@/lib/grid/client";
import { BAND_COLOR, changeBetween, rankBand, rankIn, sameGrid, type ScanPoint } from "@/lib/grid/metrics";
import { whereFromShop } from "@/lib/grid/where";

/** A dot's width on the map: a 15 × 15 grid fits a phone only with small dots, a 3 × 3 has room for big ones. */
export const dotSize = (size: number) => (size <= 5 ? 36 : size <= 7 ? 34 : size <= 9 ? 30 : size <= 11 ? 26 : size <= 13 ? 22 : 20);

/** The dots that are not a rank band, from the meaning tokens (the rank bands themselves are BAND_COLOR, one place for the dots and the key). */
export const DOT = { good: "hsl(var(--good))", bad: "hsl(var(--bad))", muted: "hsl(var(--muted-foreground))", unknown: "hsl(var(--muted-foreground) / 0.4)" };

/** What a change since the scan before says, in words ("lower" is the good direction for ranks); null when there is none to say. */
export function deltaText(v: number | null | undefined, unit = ""): string | null {
  if (v == null) return null;
  if (v === 0) return "no change since the scan before";
  return `${v > 0 ? "+" : "−"}${Math.abs(v)}${unit} since the scan before`;
}
export function deltaTone(v: number | null | undefined, good: "lower" | "higher"): "good" | "bad" | "neutral" {
  if (v == null || v === 0) return "neutral";
  return (good === "lower" ? v < 0 : v > 0) ? "good" : "bad";
}

/** One of the four numbers: a StatCard whose number takes a colour only when it moved (and the words say how much). */
export function Metric({ label, value, hint, delta, good, unit }: { label: string; value: string; hint: string; delta?: number | null; good: "lower" | "higher"; unit?: string }) {
  return <StatCard label={label} value={value} meta={deltaText(delta, unit) ?? hint} tone={deltaTone(delta, good)} title={hint} />;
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
  const ch = cmpDetail && detail && !key && sameGrid(cmpDetail.scan, detail.scan) ? new Map(changeBetween(cmpDetail.points, pts).map((c) => [`${c.row}:${c.col}`, c])) : null;
  return pts.map((p) => {
    const r = rk(p);
    const c = ch?.get(`${p.row}:${p.col}`);
    let text = p.suspect ? "!" : r == null ? "–" : String(r);
    let color = p.suspect ? DOT.muted : BAND_COLOR[rankBand(r)];
    if (ch) {
      if (!c) (text = "?"), (color = DOT.unknown);
      else if (c.arrived) (text = "new"), (color = DOT.good);
      else if (c.gone) (text = "lost"), (color = DOT.bad);
      else if (c.change == null) (text = "–"), (color = DOT.muted);
      else (text = c.change === 0 ? "=" : `${c.change < 0 ? "▲" : "▼"}${Math.abs(c.change)}`), (color = c.change === 0 ? DOT.muted : c.change < 0 ? DOT.good : DOT.bad);
    }
    // The rank there, where it is from the shop and who holds #1 there (the dot's tooltip; a click lists the point's top 10).
    const where = whereFromShop(p.row, p.col, size, detail?.scan.spacingMiles ?? fallback.spacingMiles);
    const first = p.top[0] ? detail?.businesses[p.top[0]]?.title ?? null : null;
    const label = p.suspect
      ? `Left out of the numbers: ${p.suspect} · ${where}`
      : `${r == null ? "Not in the top 20 from here" : `#${r} from here`} · ${where}${first ? ` · #1 here: ${p.rank === 1 && !key ? "you" : first}` : ""}${p.widenedZoom != null ? ` · widened to zoom ${p.widenedZoom} (too few businesses closer in)` : ""}`;
    return { id: `${p.row}:${p.col}`, lat: p.lat, lng: p.lng, kind: "dot" as const, text, color, size: dotSize(size), ring: p.row === mid0 && p.col === mid0, label };
  });
}
