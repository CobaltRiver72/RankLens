// ---------------------------------------------------------------------------
// The local map grid (docs/LOCAL-AND-AI-PLAN.md, phase L2): a square of points around the shop, each one a Google Maps check
// from that exact spot, so the rank at every spot can be drawn: where the shop is found, and where a competitor owns the map.
//
// An odd size (3 to 15, BrightLocal's list) puts the shop's own pin at the middle point. Spacing is in miles between neighbouring
// points (meters are accepted and shown beside the miles).
// Row 0 is the northern edge, column 0 the western edge.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { validPoint, type LatLng } from "../serp/point.ts";
import { DEFAULT_MAPS_ZOOM, OLD_DEFAULT_MAPS_ZOOM, mapsCoordinate } from "../serp/point.ts";
import { gridScanCost } from "../dataforseo/prices.ts";

export const GRID_SIZES = [3, 5, 7, 9, 11, 13, 15] as const;
export type GridSize = (typeof GRID_SIZES)[number];

export interface GridConfig {
  size: GridSize;
  /** Miles between neighbouring points. */
  spacingMiles: number;
  /** Google Maps zoom for each point (3–21; default 12: see serp/point.ts DEFAULT_MAPS_ZOOM). */
  zoom: number;
}

export const DEFAULT_GRID: GridConfig = { size: 7, spacingMiles: 1, zoom: DEFAULT_MAPS_ZOOM };
/** Results read per point: rank 21 and beyond is "not found" (billed per 100, so 20 costs the same as 100). */
export const GRID_DEPTH = 20;
/** A business not found counts as this rank in the "average total rank". */
export const NOT_FOUND_RANK = GRID_DEPTH + 1;
export const MIN_SPACING = 0.1;
export const MAX_SPACING = 10;

/** Meters in a mile. */
export const METERS_PER_MILE = 1609.344;
export const milesToMeters = (miles: number) => Math.round(miles * METERS_PER_MILE);
/** Meters as miles, to 4 places (250 m = 0.1553 mi), the unit the grid is stored in. */
export const metersToMiles = (m: number) => Math.round((m / METERS_PER_MILE) * 10000) / 10000;

/** The spacings offered: 0.1, 0.25 and 0.5 mile, then 1 to 10 whole miles, and two in meters. Each is stored in miles. */
export const SPACING_MILES: readonly number[] = [0.1, 0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export const SPACING_METERS: readonly number[] = [250, 500];

/** "0.25 mi (402 m)", "1 mi (1,609 m)": a spacing in both units. */
export const spacingLabel = (miles: number) => `${Math.round(miles * 10000) / 10000} mi (${milesToMeters(miles).toLocaleString("en-US")} m)`;

/** Every spacing the grid can be set to, in miles, smallest first (the miles list and the meters presets, in one). */
export const spacingOptions = (): { miles: number; label: string }[] =>
  [...new Set([...SPACING_MILES, ...SPACING_METERS.map(metersToMiles)])].sort((a, b) => a - b).map((miles) => ({ miles, label: spacingLabel(miles) }));

export const isGridSize = (n: unknown): n is GridSize => (GRID_SIZES as readonly number[]).includes(Number(n));

const MILES_PER_DEG_LAT = 69.05;
const MILES_PER_DEG_LNG_EQ = 69.172;

/** A grid config as typed, made safe (a size from the list, sane spacing and zoom). */
export function normalizeGrid(g: Partial<GridConfig> | null | undefined): GridConfig {
  const size = (GRID_SIZES as readonly number[]).includes(Number(g?.size)) ? (Number(g?.size) as GridSize) : DEFAULT_GRID.size;
  const sp = Number(g?.spacingMiles);
  const z = Math.round(Number(g?.zoom));
  return {
    size,
    spacingMiles: Number.isFinite(sp) ? Math.min(MAX_SPACING, Math.max(MIN_SPACING, Math.round(sp * 10000) / 10000)) : DEFAULT_GRID.spacingMiles,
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
/**
 * A client's SAVED grid settings (project.mapGrid), made safe. A saved zoom of 14 is the old default, written by every save before
 * 2026-10-15 (no screen sets the zoom), so it reads as the new default. A scan keeps the zoom it was made with (normalizeGrid).
 */
export function savedGrid(g: Partial<GridConfig> | null | undefined): GridConfig {
  const { zoom, ...rest } = g ?? {};
  return normalizeGrid(zoom === OLD_DEFAULT_MAPS_ZOOM ? rest : { ...rest, ...(zoom != null ? { zoom } : {}) });
}

/**
 * The zooms a person chooses for a client's grid (Map grid → Scan settings, MCP set_grid_schedule): how wide an area Google Maps
 * answers for at each point. Closer in lists fewer businesses: at 14 Google listed only 1–3 a point (a thin answer), so 13 is the
 * closest offered. A one-time scan (grid_scan) can still pass any zoom.
 */
export const ZOOM_CHOICES: readonly { zoom: number; label: string; help: string }[] = [
  { zoom: 13, label: "Neighbourhood (13)", help: "Busy city areas, many shops close together." },
  { zoom: DEFAULT_MAPS_ZOOM, label: "Town (12, default)", help: "Most towns and cities. Matches BrightLocal's grids." },
  { zoom: 11, label: "Wide area (11)", help: "Suburbs and spread-out towns." },
  { zoom: 10, label: "Rural (10)", help: "Small towns and the countryside, where businesses are miles apart." },
];
export const isZoomChoice = (z: unknown) => ZOOM_CHOICES.some((c) => c.zoom === Number(z));
export const zoomLabel = (z: number) => ZOOM_CHOICES.find((c) => c.zoom === z)?.label ?? `Zoom ${z}`;

export const pointCoordinate = (p: LatLng, cfg: GridConfig) => mapsCoordinate(p, normalizeGrid(cfg).zoom);

/** How many Maps checks a scan of `keywords` keywords makes, and what it costs (standard queue). */
export function scanCost(cfg: GridConfig, keywords: number): { points: number; checks: number; usd: number; perKeywordUsd: number } {
  const points = normalizeGrid(cfg).size ** 2;
  const perKeywordUsd = gridScanCost(points, GRID_DEPTH);
  return { points, checks: points * Math.max(0, keywords), usd: +(perKeywordUsd * Math.max(0, keywords)).toFixed(6), perKeywordUsd };
}

/** The width of the grid in miles (edge to edge), for "covers 6 × 6 miles". */
export const gridSpanMiles = (cfg: GridConfig) => (normalizeGrid(cfg).size - 1) * normalizeGrid(cfg).spacingMiles;
