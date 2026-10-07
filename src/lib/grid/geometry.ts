// ---------------------------------------------------------------------------
// The local map grid (docs/LOCAL-AND-AI-PLAN.md, phase L2): a square of points around the shop, each one a Google Maps check
// from that exact spot, so the rank at every spot can be drawn: where the shop is found, and where a competitor owns the map.
//
// An odd size (5, 7 or 9) puts the shop's own pin at the middle point. Spacing is in miles between neighbouring points.
// Row 0 is the northern edge, column 0 the western edge.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { validPoint, type LatLng } from "../serp/point.ts";
import { mapsCoordinate } from "../serp/point.ts";
import { gridScanCost } from "../dataforseo/prices.ts";

export const GRID_SIZES = [5, 7, 9] as const;
export type GridSize = (typeof GRID_SIZES)[number];

export interface GridConfig {
  size: GridSize;
  /** Miles between neighbouring points. */
  spacingMiles: number;
  /** Google Maps zoom for each point (3–21; 14 = the neighbourhood). */
  zoom: number;
}

export const DEFAULT_GRID: GridConfig = { size: 7, spacingMiles: 1, zoom: 14 };
/** Results read per point: rank 21 and beyond is "not found" (billed per 100, so 20 costs the same as 100). */
export const GRID_DEPTH = 20;
/** A business not found counts as this rank in the "average total rank". */
export const NOT_FOUND_RANK = GRID_DEPTH + 1;
export const MIN_SPACING = 0.25;
export const MAX_SPACING = 10;

const MILES_PER_DEG_LAT = 69.05;
const MILES_PER_DEG_LNG_EQ = 69.172;

/** A grid config as typed, made safe (odd size, sane spacing and zoom). */
export function normalizeGrid(g: Partial<GridConfig> | null | undefined): GridConfig {
  const size = (GRID_SIZES as readonly number[]).includes(Number(g?.size)) ? (Number(g?.size) as GridSize) : DEFAULT_GRID.size;
  const sp = Number(g?.spacingMiles);
  const z = Math.round(Number(g?.zoom));
  return {
    size,
    spacingMiles: Number.isFinite(sp) ? Math.min(MAX_SPACING, Math.max(MIN_SPACING, Math.round(sp * 100) / 100)) : DEFAULT_GRID.spacingMiles,
    zoom: Number.isFinite(z) && z >= 3 && z <= 21 ? z : DEFAULT_GRID.zoom,
  };
}

export interface GridPointPos extends LatLng {
  row: number;
  col: number;
}

/** The points of a grid around a center, row by row from the north-west corner. Empty when the center is not a real place. */
export function gridPoints(center: LatLng, cfg: GridConfig): GridPointPos[] {
  const c = validPoint(center.lat, center.lng);
  if (!c) return [];
  const { size, spacingMiles } = normalizeGrid(cfg);
  const half = (size - 1) / 2;
  const dLat = spacingMiles / MILES_PER_DEG_LAT;
  const dLng = spacingMiles / (MILES_PER_DEG_LNG_EQ * Math.cos((c.lat * Math.PI) / 180));
  const out: GridPointPos[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const p = validPoint(c.lat + (half - row) * dLat, c.lng + (col - half) * dLng);
      if (p) out.push({ row, col, ...p });
    }
  }
  return out;
}

/** The point the Maps request is sent with for one grid point ("lat,lng,14z"). */
export const pointCoordinate = (p: LatLng, cfg: GridConfig) => mapsCoordinate(p, normalizeGrid(cfg).zoom);

/** How many Maps checks a scan of `keywords` keywords makes, and what it costs (standard queue). */
export function scanCost(cfg: GridConfig, keywords: number): { points: number; checks: number; usd: number; perKeywordUsd: number } {
  const points = normalizeGrid(cfg).size ** 2;
  const perKeywordUsd = gridScanCost(points, GRID_DEPTH);
  return { points, checks: points * Math.max(0, keywords), usd: +(perKeywordUsd * Math.max(0, keywords)).toFixed(6), perKeywordUsd };
}

/** The width of the grid in miles (edge to edge), for "covers 6 × 6 miles". */
export const gridSpanMiles = (cfg: GridConfig) => (normalizeGrid(cfg).size - 1) * normalizeGrid(cfg).spacingMiles;
