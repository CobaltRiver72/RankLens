// ---------------------------------------------------------------------------
// The map grid as a picture: one cell per spot around the shop, coloured by where the shop showed there (dark green the top 3, light green 4 to 6, orange 7 to 10,
// yellow 11 or lower, grey not found), two scans side by side with "in the top 3 at X% of spots" under each. Used by the monthly report (the newest scan of the month
// next to the scan before it) and by "Since we started" (the first scan next to the newest). Pure; both brands (the cell colours are data, not brand).
// ---------------------------------------------------------------------------

import { sourceName } from "../grid/import.ts";
import { dayIn } from "./clientZone.ts";
import { esc } from "./brand/parts.ts";
import { TO_CONFIRM } from "./brand/plain.ts";

/** One scan as a picture reads it. `cells[row][col]` is the shop's place at that spot, null = not found. */
export interface PicScan {
  depth?: number;
  day: string;
  size: number;
  spacingMiles: number;
  /** The grid's centre (the shop's pin) and how it was read; a before and an after must match on these when both are known. */
  center?: { lat: number; lng: number };
  zoom?: number;
  device?: string;
  /** Only on a scan imported from another tool: its spots are laid out its own way, so it is labelled and never compared like for like. */
  source?: string;
  /** How many spots the share is out of (the scan's measured spots). */
  spots?: number;
  /** 0–100. */
  shareTop3: number | null;
  /** 0–100. */
  foundAt: number | null;
  cells: (number | null)[][];
}

/** One keyword's picture: the newest scan of the month, and the scan before it (null: this is the only scan so far). */
export interface ReportGridPicture {
  keyword: string;
  now: PicScan;
  before: PicScan | null;
  /** The report's choices name this scan as the "after": it is drawn even when it is later than the report's month. */
  chosen?: boolean;
}

export const cellClass = (r: number | null) => (r == null ? "r5" : r <= 3 ? "r1" : r <= 6 ? "r2" : r <= 10 ? "r3" : "r4");

/** The legend, said once above the pictures. */
export const GRID_LEGEND = "Each number is the shop's place in Google Maps from one spot: dark green is the top 3, light green 4 to 6, orange 7 to 10, yellow 11 or lower, grey not found.";

const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dayOf = (ms: number, zone?: string | null) => dayIn(ms, zone);

/** The cells of a scan from its points (a point the check failed on counts as not found). */
export function cellsOf(size: number, points: readonly { row: number; col: number; rank: number | null; suspect?: boolean }[]): (number | null)[][] {
  const cells: (number | null)[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => null));
  for (const p of points) if (cells[p.row]?.[p.col] !== undefined) cells[p.row][p.col] = p.suspect ? null : p.rank;
  return cells;
}

/** The parts of the server's scan answer (`/api/market/grid/scan`) a picture reads. */
export interface GridDetailIn {
  scan: { keyword: string; size: number; spacingMiles: number; startedAt: number; finishedAt: number | null; source?: string; depth?: number; center?: { lat: number; lng: number }; zoom?: number; device?: string };
  metrics: { points: number; shareTop3: number | null; foundAt: number | null };
  points: readonly { row: number; col: number; rank: number | null; suspect?: boolean }[];
  previous?: { scan: GridDetailIn["scan"]; metrics: GridDetailIn["metrics"]; points: GridDetailIn["points"] } | null;
}

const picScan = (s: GridDetailIn["scan"], m: GridDetailIn["metrics"], points: GridDetailIn["points"], zone?: string | null): PicScan | null =>
  m.points > 0 && points.length ? { day: dayOf(s.finishedAt ?? s.startedAt, zone), size: s.size, spacingMiles: s.spacingMiles, ...(s.depth === 100 ? { depth: 100 } : {}), ...(s.center && Number.isFinite(s.center.lat) && Number.isFinite(s.center.lng) ? { center: { lat: s.center.lat, lng: s.center.lng } } : {}), ...(s.zoom != null ? { zoom: s.zoom } : {}), ...(s.device ? { device: s.device } : {}), ...(s.source && s.source !== "manual" && s.source !== "schedule" && s.source !== "claude" ? { source: s.source } : {}), spots: m.points, shareTop3: m.shareTop3, foundAt: m.foundAt, cells: cellsOf(s.size, points) } : null;

/** One scan's own picture (the "before" a report's choices name): its day, layout and cells. Null when it has no usable spots. */
export const scanOfDetail = (d: GridDetailIn | null | undefined, zone?: string | null): PicScan | null => (d?.scan ? picScan(d.scan, d.metrics, d.points, zone) : null);

/** The server's scan answer → a picture (null when the scan has no usable spots). The scan before it is used when it has some. */
export function pictureFromDetail(d: GridDetailIn | null | undefined, zone?: string | null): ReportGridPicture | null {
  if (!d?.scan) return null;
  const now = picScan(d.scan, d.metrics, d.points, zone);
  if (!now) return null;
  const before = d.previous ? picScan(d.previous.scan, d.previous.metrics, d.previous.points, zone) : null;
  return { keyword: d.scan.keyword, now, before };
}

const layout = (s: PicScan) => `${s.size}×${s.size}, ${s.spacingMiles} mi`;
/** The same grid: source, depth, size, spacing, and (when both scans say) the same pin, zoom and device. */
export const sameLayout = (a: PicScan, b: PicScan) =>
  (a.source ?? "own") === (b.source ?? "own") && (a.depth ?? 20) === (b.depth ?? 20) && a.size === b.size && a.spacingMiles === b.spacingMiles &&
  (!a.center || !b.center || (Math.abs(a.center.lat - b.center.lat) < 0.0005 && Math.abs(a.center.lng - b.center.lng) < 0.0005)) &&
  (a.zoom == null || b.zoom == null || a.zoom === b.zoom) && (!a.device || !b.device || a.device === b.device);
/**
 * Fix 14 item 3: a Before/After needs two scans of the same grid from DIFFERENT months, the earlier month first. Two scans of one month are never a
 * before and an after (a "drop" from 53% to 14% inside October is two readings, not a change). Keyword is the picture's own, so both scans share it.
 */
export const comparableScans = (before: PicScan | null | undefined, now: PicScan): before is PicScan => !!before && before.day.slice(0, 7) < now.day.slice(0, 7) && sameLayout(before, now);

/** One scan's grid of coloured cells. */
export function miniGrid(cells: readonly (readonly (number | null)[])[], label: string): string {
  return `<table class="mini" aria-label="${esc(label)}"><tbody>${cells.map((row) => `<tr>${row.map((r) => `<td class="${cellClass(r)}">${r ?? "–"}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** "In the top 3 at 41% of spots." (or TO CONFIRM when the scan has no share). */
export const shareLine = (s: Pick<PicScan, "shareTop3">) => (s.shareTop3 == null ? `In the top 3 at ${TO_CONFIRM} of spots.` : `In the top 3 at ${s.shareTop3}% of spots.`);

function one(label: string, s: PicScan, keyword: string, showLayout: boolean): string {
  return `<div><h4>${esc(label)}, ${esc(longDay(s.day))}${s.source ? ` (${esc(sourceName(s.source))}, ${layout(s)})` : showLayout ? ` (${layout(s)})` : ""}</h4>${miniGrid(s.cells, `Map grid for ${keyword} on ${s.day}`)}<div class="sub">${esc(shareLine(s))}</div></div>`;
}

/**
 * The pictures of a monthly report: the legend once, then per keyword the scan before beside the newest one of the month; a keyword with one scan shows that one, labelled.
 * Empty string with nothing to draw.
 */
export function renderGridPictures(pics: readonly ReportGridPicture[], size: "small" | "medium" | "large" = "medium", reportMonth?: string): string {
  if (!pics.length) return "";
  // The cell size: the default is the medium; small and large scale every cell of the section's pictures.
  const cell = size === "small" ? 4.6 : size === "large" ? 8.4 : 0;
  const sizeStyle = cell ? `<style>.gpics .mini td{width:${cell}mm!important;height:${cell}mm!important}</style>` : "";
  const body = pics
    .map((p) => {
      const before = comparableScans(p.before, p.now) ? p.before : null;
      if (!before && reportMonth && p.now.day.slice(0,7) < reportMonth) {
        const blank = `<table class="mini" aria-label="Next scan not available"><tbody>${Array.from({length:p.now.size},()=>`<tr>${Array.from({length:p.now.size},()=>'<td class="r5">&nbsp;</td>').join("")}</tr>`).join("")}</tbody></table>`;
        return `<div class="gcard gcompare"><h3>${esc(p.keyword)}</h3><div class="gridpair">${one("Before",p.now,p.keyword,false)}<div><h4>After: next scan not available</h4>${blank}<p class="sub">No newer scan is stored for this report yet.</p></div></div><p class="gridchange">${esc(shareLine(p.now))} The change will show when a matching scan is available.</p></div>`;
      }
      if (!before) return `<div class="gcard"><h3>${esc(p.keyword)}</h3><div class="gridpair">${one("Only scan so far", p.now, p.keyword, false)}</div>${p.before ? '<p class="sub">The earlier scan used a different grid, so it is not compared here.</p>' : ""}</div>`;
      const change = before.shareTop3 != null && p.now.shareTop3 != null ? `<p class="gridchange">Top 3 at <strong>${before.shareTop3}%</strong> of spots then, <strong>${p.now.shareTop3}%</strong> now.</p>` : "";
      return `<div class="gcard gcompare"><h3>${esc(p.keyword)}</h3><div class="gridpair">${one("Scan before", before, p.keyword, false)}${one("Newest scan", p.now, p.keyword, false)}</div>${change}</div>`;
    })
    .join("");
  return `<h3>Where the shop shows around the area</h3><p class="sub">${esc(GRID_LEGEND)}</p>${sizeStyle}<div class="gpics ${size === "small" ? "gsmall" : ""}">${body}</div>`;
}

/** The spots of a scan that show the shop in the top 3, counted from the cells that are drawn. */
export const top3Spots = (s: Pick<PicScan, "cells">): number => s.cells.flat().filter((n) => n != null && n <= 3).length;
