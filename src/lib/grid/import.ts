// ---------------------------------------------------------------------------
// Map grid scans made in another tool (BrightLocal's Local Search Grid, others later), brought in so a client's old history sits
// beside RankLens's own scans. An imported scan:
//   - has its own size, spacing, centre and date (the tool's grid, not RankLens's setting);
//   - holds the rank at each point (1–depth; "not found" = depth + 1; a point the tool didn't give is left out, never guessed);
//   - keeps the average map rank as the tool printed it, and the tool's competitor table;
//   - costs nothing and is never posted to DataForSEO;
//   - is never mixed into a RankLens average: it only compares with scans of the same source over the same grid (metrics.ts, sameGrid).
//
// Pure: the server, the MCP and the tests load it. Nothing here reads or writes a store.
// ---------------------------------------------------------------------------

import { validPoint, type LatLng } from "../serp/point.ts";
import { GRID_SIZES, MAX_SPACING, MIN_SPACING, NOT_FOUND_RANK, gridPoints, isGridSize, metersToMiles } from "./geometry.ts";

/** Tools a scan can be imported from. */
export const GRID_IMPORT_SOURCES = ["brightlocal"] as const;
export type GridImportSource = (typeof GRID_IMPORT_SOURCES)[number];
/** What RankLens's own scans carry in `source` (who started them). */
export const OWN_GRID_SOURCES = ["manual", "schedule", "claude"] as const;

export const isImportedSource = (source: string | null | undefined): boolean => (GRID_IMPORT_SOURCES as readonly string[]).includes(String(source));
/** The grid a scan belongs to for comparing: RankLens's own scans are one family ("own"), each import tool another. */
export const gridFamily = (source: string | null | undefined): string => (isImportedSource(source) ? String(source) : "own");

const SOURCE_NAME: Record<GridImportSource, string> = { brightlocal: "BrightLocal" };
export const sourceName = (source: string): string => SOURCE_NAME[source as GridImportSource] ?? source;

const miles = (n: number) => `${Math.round(n * 10000) / 10000} mi`;
/** "BrightLocal · 9×9 · 2 mi": how an imported scan is labelled everywhere it shows. */
export const importLabel = (s: { source: string; size: number; spacingMiles: number; depth?: number }): string => `${sourceName(s.source)} · ${s.size}×${s.size} · ${miles(s.spacingMiles)}${s.depth === 100 ? " · top 100" : ""}`;

const STARTED_BY: Record<string, string> = { manual: "by you", schedule: "on its schedule", claude: "by Claude" };
/**
 * Every scan's settings, the same in the scan list, the map's heading and the MCP: "9×9 · 2 mi · zoom 12 · by you" for RankLens's own
 * (who started it: a person, the schedule or Claude), "BrightLocal · 9×9 · 2 mi" for an imported one (that tool's zoom is unknown).
 * Before 2026-10-15 the list named the grid of imported scans only, so scans made at different settings could not be told apart.
 */
export const scanLabel = (s: { source: string; size: number; spacingMiles: number; depth?: number; zoom?: number | null; imported?: boolean }): string =>
  s.imported || SOURCE_NAME[s.source as GridImportSource]
    ? importLabel(s)
    : `${s.size}×${s.size} · ${miles(s.spacingMiles)}${s.zoom ? ` · zoom ${s.zoom}` : ""}${STARTED_BY[s.source] ? ` · ${STARTED_BY[s.source]}` : ""}`;

export interface ImportedCompetitor {
  name: string;
  /** The competitor's average map rank over the grid as the tool printed it (up to depth + 1). */
  averageRank: number | null;
  reviews: number | null;
  rating: number | null;
  primaryCategory: string | null;
  categories: string[];
  links: number | null;
  authority: number | null;
}

export interface GridImportInput {
  depth?: unknown;
  source?: unknown;
  scannedOn?: unknown;
  keyword?: unknown;
  size?: unknown;
  spacingMiles?: unknown;
  spacingMeters?: unknown;
  center?: unknown;
  points?: unknown;
  averageRank?: unknown;
  competitors?: unknown;
}

export interface ImportedPoint {
  row: number;
  col: number;
  /** 1–depth, or null when not found in the results read. */
  rank: number | null;
}

export interface GridImport {
  /** Results read at each point. Older imports read the top 20. */
  depth: 20 | 100;
  source: GridImportSource;
  /** yyyy-mm-dd, the day the tool scanned. */
  scannedOn: string;
  /** Noon UTC of that day, so every time zone reads the same day. */
  scannedAt: number;
  keyword: string;
  size: number;
  spacingMiles: number;
  /** Where the grid is centred when the PDF/tool states it; null = the client's confirmed pin. */
  center: LatLng | null;
  /** The points given (a point the tool left out is not here). */
  points: ImportedPoint[];
  /** How many points the tool left out. */
  missing: number;
  /** The average map rank as the tool printed it (not found counted as depth + 1); null when it printed none ("-": the client was not found anywhere). */
  averageRank: number | null;
  competitors: ImportedCompetitor[];
}

export type GridImportResult = { ok: true; value: GridImport; warnings: string[] } | { ok: false; errors: string[] };

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const text = (x: unknown, max = 200) => (typeof x === "string" ? x.trim().slice(0, max) : "");
const numOrNull = (x: unknown): number | null => (x == null || x === "" ? null : isNum(x) ? x : Number.NaN);

/** A real calendar day, yyyy-mm-dd. */
export function realDay(s: unknown): string | null {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T12:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s ? s : null;
}

/** Earliest date accepted: Google's local pack grids did not exist before this. */
const EARLIEST_DAY = "2012-01-01";
const DAY_MS = 86_400_000;
const MAX_COMPETITORS = 60;

/**
 * Check an import and put it in one shape. Refuses (never fixes) a size that is not on the list, rows that don't match the size,
 * a rank outside 1–(depth + 1), a date that is not a real day, in the future or before 2012, a missing keyword or spacing, and a bad centre.
 * The printed average that doesn't match the points is a warning, not a refusal (tools round and count differently).
 */
export function validateGridImport(input: GridImportInput, opts: { now?: number } = {}): GridImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const now = opts.now ?? Date.now();

  const source = text(input.source).toLowerCase();
  if (!(GRID_IMPORT_SOURCES as readonly string[]).includes(source)) errors.push(`source must be one of: ${GRID_IMPORT_SOURCES.join(", ")} (got ${JSON.stringify(input.source ?? null)}).`);

  const day = realDay(input.scannedOn);
  if (!day) errors.push(`scannedOn must be a real day as yyyy-mm-dd (got ${JSON.stringify(input.scannedOn ?? null)}).`);
  else if (day < EARLIEST_DAY) errors.push(`scannedOn ${day} is before ${EARLIEST_DAY}: check the date.`);
  else if (Date.parse(`${day}T00:00:00Z`) > now + DAY_MS) errors.push(`scannedOn ${day} is in the future.`);

  const keyword = text(input.keyword);
  if (!keyword) errors.push("keyword is required (the search the grid was scanned for, as the tool printed it).");

  const depth = input.depth == null ? 20 : input.depth;
  if (depth !== 20 && depth !== 100) errors.push("depth must be 20 or 100: the results read at each point.");
  const notFoundRank = depth === 100 ? 101 : NOT_FOUND_RANK;

  const size = Number(input.size);
  if (!isGridSize(size)) errors.push(`size must be one of ${GRID_SIZES.join(", ")} (got ${JSON.stringify(input.size ?? null)}): the number of points on a side.`);

  let spacingMiles = Number.NaN;
  if (input.spacingMiles != null && input.spacingMeters != null) errors.push("Give spacingMiles or spacingMeters, not both.");
  else if (input.spacingMiles != null) spacingMiles = Number(input.spacingMiles);
  else if (input.spacingMeters != null) spacingMiles = metersToMiles(Number(input.spacingMeters));
  else errors.push("spacingMiles (or spacingMeters) is required: the distance between neighbouring points. Ask the owner if the PDF doesn't say.");
  if ((input.spacingMiles != null || input.spacingMeters != null) && !(Number.isFinite(spacingMiles) && spacingMiles >= MIN_SPACING && spacingMiles <= MAX_SPACING)) {
    errors.push(`the spacing must be between ${MIN_SPACING} and ${MAX_SPACING} miles (got ${JSON.stringify(input.spacingMiles ?? input.spacingMeters)}${input.spacingMiles == null ? " m" : ""}).`);
    spacingMiles = Number.NaN;
  }
  if (Number.isFinite(spacingMiles)) spacingMiles = Math.round(spacingMiles * 10000) / 10000;

  let center: LatLng | null = null;
  if (input.center != null) {
    const c = input.center as { lat?: unknown; lng?: unknown };
    const p = isNum(c?.lat) && isNum(c?.lng) ? validPoint(c.lat, c.lng) : null;
    if (p) center = { lat: p.lat, lng: p.lng };
    else errors.push("center must be { lat, lng } with real coordinates, or left out (then the client's confirmed pin is used).");
  }

  // The points: one array per row, north first, each with `size` entries: a rank 1–(depth + 1), or null for a point the tool left out.
  const points: ImportedPoint[] = [];
  let missing = 0;
  const rows = input.points;
  if (!Array.isArray(rows)) errors.push("points must be an array of rows (north first), each an array of ranks (west first).");
  else if (isGridSize(size)) {
    if (rows.length !== size) errors.push(`points has ${rows.length} row(s) but a ${size}×${size} grid has ${size}. Read the grid again; never pad or trim it.`);
    else {
      rows.forEach((row, r) => {
        if (!Array.isArray(row) || row.length !== size) errors.push(`row ${r + 1} has ${Array.isArray(row) ? row.length : "no"} entries but a ${size}×${size} grid has ${size} per row.`);
        else
          row.forEach((v, c) => {
            if (v == null) return void missing++;
            if (!isNum(v) || !Number.isInteger(v) || v < 1 || v > notFoundRank) errors.push(`row ${r + 1}, column ${c + 1}: ${JSON.stringify(v)} is not a rank. Use 1–${depth}, ${notFoundRank} for not found, or null for a point you could not read.`);
            else points.push({ row: r, col: c, rank: v === notFoundRank ? null : v });
          });
      });
    }
  }
  if (errors.length === 0 && points.length === 0) errors.push("every point is empty: nothing to import.");

  const avgRaw = numOrNull(input.averageRank);
  if (avgRaw != null && !(Number.isFinite(avgRaw) && avgRaw >= 1 && avgRaw <= notFoundRank)) errors.push(`averageRank must be between 1 and ${notFoundRank}, or null when the tool printed "–" (got ${JSON.stringify(input.averageRank)}).`);

  const competitors: ImportedCompetitor[] = [];
  if (input.competitors != null) {
    if (!Array.isArray(input.competitors)) errors.push("competitors must be an array.");
    else {
      if (input.competitors.length > MAX_COMPETITORS) errors.push(`at most ${MAX_COMPETITORS} competitors (got ${input.competitors.length}).`);
      input.competitors.slice(0, MAX_COMPETITORS).forEach((raw, i) => {
        const c = (raw ?? {}) as Record<string, unknown>;
        const name = text(c.name);
        if (!name) return void errors.push(`competitor ${i + 1} has no name.`);
        const avg = numOrNull(c.averageRank);
        const reviews = numOrNull(c.reviews);
        const rating = numOrNull(c.rating);
        const links = numOrNull(c.links);
        const authority = numOrNull(c.authority);
        if (avg != null && !(avg >= 1 && avg <= notFoundRank)) errors.push(`competitor "${name}": averageRank must be 1–${notFoundRank} or null.`);
        if (reviews != null && !(reviews >= 0)) errors.push(`competitor "${name}": reviews must be 0 or more.`);
        if (rating != null && !(rating >= 0 && rating <= 5)) errors.push(`competitor "${name}": rating must be 0–5.`);
        if (links != null && !(links >= 0)) errors.push(`competitor "${name}": links must be 0 or more.`);
        if (authority != null && !(authority >= 0)) errors.push(`competitor "${name}": authority must be 0 or more.`);
        const cats = Array.isArray(c.categories) ? c.categories.map((x) => text(x, 120)).filter(Boolean).slice(0, 12) : [];
        competitors.push({ name, averageRank: avg, reviews, rating, primaryCategory: text(c.primaryCategory, 120) || null, categories: cats, links, authority });
      });
    }
  }

  if (errors.length || !day || !isGridSize(size) || !Number.isFinite(spacingMiles)) return { ok: false, errors };

  // The printed average against the points. BrightLocal prints the average over EVERY point with a point where the shop was not found ("-")
  // counted as depth + 1 (what RankLens calls the average total rank), and a dash when it was found nowhere. A small gap is rounding (it prints one
  // decimal); a larger one means a number was misread, or points were left out.
  const found = points.filter((p) => p.rank != null).map((p) => p.rank as number);
  const avgFound = found.length ? found.reduce((a, b) => a + b, 0) / found.length : null;
  const avgTotal = points.length ? points.reduce((a, p) => a + (p.rank ?? notFoundRank), 0) / points.length : null;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  if (avgRaw != null && avgTotal != null && Math.abs(avgRaw - avgTotal) > 0.3) {
    warnings.push(`the printed average ${avgRaw} is not close to the average of the points (${r1(avgTotal)} with not found counted as ${notFoundRank}${avgFound != null ? `; ${r1(avgFound)} over the points where it was found` : ""}): re-read the grid before relying on it.`);
  }
  if (avgRaw == null && avgFound != null) warnings.push("no printed average was given, so there is nothing to check the points against.");
  if (avgRaw != null && avgFound == null) warnings.push(`the printed average is ${avgRaw} but no point has a rank (all not found).`);
  if (missing) warnings.push(`${missing} point${missing === 1 ? " was" : "s were"} left out (null): they count in no number.`);

  return {
    ok: true,
    warnings,
    value: { source: source as GridImportSource, depth: depth as 20 | 100, scannedOn: day, scannedAt: Date.parse(`${day}T12:00:00Z`), keyword, size, spacingMiles, center, points, missing, averageRank: avgRaw, competitors },
  };
}

/**
 * The points of an imported scan placed on the map: the centre is the PDF's, else the client's confirmed pin; the size and spacing
 * the tool's; row 0 = north and column 0 = west, exactly as RankLens's own grids (geometry.ts, gridPoints).
 */
export function placeImportedPoints(g: Pick<GridImport, "size" | "spacingMiles" | "points"> & { depth?: number }, center: LatLng): { row: number; col: number; lat: number; lng: number; rank: number | null; notFoundRank?: number }[] {
  const at = new Map(gridPoints(center, { size: g.size as never, spacingMiles: g.spacingMiles, zoom: 14 }).map((p) => [`${p.row}:${p.col}`, p]));
  return g.points.flatMap((p) => {
    const pos = at.get(`${p.row}:${p.col}`);
    return pos ? [{ row: p.row, col: p.col, lat: pos.lat, lng: pos.lng, rank: p.rank, ...(g.depth === 100 ? { notFoundRank: 101 } : {}) }] : [];
  });
}

/** What the import would write, in words: for the dry run and for the skill's owner prompts. */
export function importSummary(g: GridImport, o: { client: string; center: LatLng; replaces: boolean }): string {
  const found = g.points.filter((p) => p.rank != null).length;
  return `${o.replaces ? "Replaces" : "Adds"} ${sourceName(g.source)}'s ${g.size}×${g.size} scan of “${g.keyword}” on ${g.scannedOn} for ${o.client} (${g.spacingMiles} mi apart): ${g.points.length} points read, found at ${found}${g.missing ? `, ${g.missing} left out` : ""}${g.averageRank != null ? `, printed average ${g.averageRank}` : ""}, ${g.competitors.length} competitor${g.competitors.length === 1 ? "" : "s"}. Costs nothing.`;
}
