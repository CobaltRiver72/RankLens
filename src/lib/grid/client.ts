// The app's reads and the one paid action of the Map grid tab (server/marketApi.mjs, /api/market/grid/*).

import type { GridConfig } from "./geometry";
import type { GridScheduled } from "./schedule";
import type { GridMetrics, ScanPoint, Widening } from "./metrics";

export interface GridScanRow {
  depth?: number;
  id: string;
  keyword: string;
  center: { lat: number; lng: number };
  size: number;
  spacingMiles: number;
  zoom: number;
  device?: string;
  startedAt: number;
  finishedAt: number | null;
  costUsd: number;
  /** `no_results`: Google Maps lists no businesses for this search around the shop: an answer, kept, not a failure (noResults.ts). */
  status: "running" | "done" | "partial" | "failed" | "no_results";
  /** True for a `no_results` scan. */
  noResults?: boolean;
  /** Who made the scan: RankLens ("manual", "schedule", "claude") or an import tool ("brightlocal": another tool's grid, free, never mixed into a RankLens comparison). */
  source: "manual" | "schedule" | "claude" | "brightlocal";
  imported?: boolean;
  /** An imported scan: the average map rank as the tool printed it. */
  printedAverageRank?: number;
  /** The first finished scan of this keyword: its baseline, kept for good. */
  baseline?: boolean;
  error?: string;
  metrics: GridMetrics | null;
  previousId?: string;
  change?: { shareTop3: number | null; avgTotalRank: number | null; avgRank: number | null; foundAt: number | null };
  /** A running scan: the points saved so far (answered, of which failed) of all the grid's points, and how long it has run. Each point is saved the moment its answer arrives. */
  progress?: { answered: number; failed: number; total: number; elapsedMs: number };
  /** Thin points asked again wider: where that stands (grid/metrics.ts wideningText says it in words). */
  widening?: Widening;
  /** Set aside (kept, never deleted): hidden from the numbers, comparisons, trends and reports until brought back. Only listed with includeSetAside. */
  setAside?: { at: number; reason: string | null; by: string };
}

export interface GridLeader extends GridMetrics {
  key: string;
  name: string;
  domain: string | null;
  /** From an imported scan's competitor table (the tool's own columns; `avgRank` is the average rank it printed). */
  reviews?: number | null;
  rating?: number | null;
  primaryCategory?: string | null;
  categories?: string[];
  links?: number | null;
  authority?: number | null;
}

export interface GridScanDetail {
  scan: GridScanRow;
  metrics: GridMetrics;
  points: ScanPoint[];
  businesses: Record<string, { title: string | null; domain: string | null }>;
  leaders: GridLeader[];
  previous?: { scan: GridScanRow; metrics: GridMetrics; points: ScanPoint[] };
  change?: GridScanRow["change"];
}

export interface GridPlan {
  canScan: boolean;
  blocked: { code: string; reason: string } | null;
  cfg: GridConfig;
  keywords: string[];
  cost: { points: number; checks: number; usd: number; perKeywordUsd: number };
}

async function call<T>(method: "GET" | "POST", q: string): Promise<T> {
  const res = await fetch(`/api/market/grid/${q}`, { method, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Map grid: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}
const c = encodeURIComponent;
const cfgQ = (g: Partial<GridConfig>) => `${g.size ? `&size=${g.size}` : ""}${g.spacingMiles ? `&spacing=${g.spacingMiles}` : ""}${g.zoom ? `&zoom=${g.zoom}` : ""}`;

/** Per keyword: its newest RankLens scan, how many, its newest imported one (BrightLocal…), whether one is running. */
export interface GridKeywordState {
  keyword: string;
  lastScanAt: number | null;
  scans: number;
  lastImportedAt: number | null;
  running: boolean;
  /** How many of its scans are set aside. */
  setAside?: number;
  /** A scheduled keyword whose scans gave up (two failed in a row): the last error. Scan by hand to start again. */
  gaveUp?: boolean;
  gaveUpError?: string | null;
  gaveUpAt?: number | null;
  /** The newest answer is "Google Maps lists no businesses for this keyword": its day, the day the schedule tries again, the plain sentence for the page and Claude's. */
  noResults?: { at: number; until: number; retryDue: boolean; text: string; claudeText: string };
  /** The newest such scan's day (the keyword list's own field). */
  lastNoResultsAt?: number;
}
export const gridKeywords = (projectId: string) => call<{ ok: true; keywords: GridKeywordState[] }>("GET", `keywords?client=${c(projectId)}`);
export const gridScans = (projectId: string, keyword?: string, includeSetAside = false) =>
  call<{ ok: true; config: GridConfig & { weekly: string[]; scheduled?: GridScheduled[] }; scans: GridScanRow[]; setAsideCount?: number }>("GET", `scans?client=${c(projectId)}${keyword ? `&keyword=${c(keyword)}` : ""}${includeSetAside ? "&includeSetAside=1" : ""}`);
/** Set a scan aside (kept, hidden, with an optional reason) or bring it back. Free; nothing is deleted. */
export const gridAside = (projectId: string, id: string, aside: boolean, reason?: string) => call<{ ok: true; changed: boolean; scan: GridScanRow }>("POST", `aside?client=${c(projectId)}&id=${c(id)}&aside=${aside ? 1 : 0}${aside && reason?.trim() ? `&reason=${c(reason.trim())}` : ""}`);
export const gridScan = (projectId: string, id: string) => call<{ ok: true } & GridScanDetail>("GET", `scan?client=${c(projectId)}&id=${c(id)}`);
/** What a scan would be and cost; nothing is posted or spent. */
export const gridPlan = (projectId: string, keywords: string[], g: Partial<GridConfig>) => call<{ ok: true } & GridPlan>("GET", `plan?client=${c(projectId)}&keywords=${c(keywords.join("|"))}${cfgQ(g)}`);
/** Start scans. SPENDS (about $0.03 a keyword for 7×7): call only after the second click. They run in the background. */
export const gridStart = (projectId: string, keywords: string[], g: Partial<GridConfig>) => call<{ ok: true; started: { id: string; keyword: string }[]; costUsd: number }>("POST", `scan?client=${c(projectId)}&keywords=${c(keywords.join("|"))}${cfgQ(g)}&force=1&confirm=1`);

/** One keyword in "All keywords": its newest scan, the four numbers and the change, a thumbnail of the grid (ranks row by row: -1 no usable answer, 0 not found), who owns it. */
export interface GridOverviewRow {
  keyword: string;
  scanId: string;
  startedAt: number;
  imported: boolean;
  source: string;
  size: number;
  spacingMiles: number;
  zoom: number;
  scans: number;
  running: boolean;
  metrics: GridMetrics;
  previousId?: string;
  previousAt?: number;
  change?: { shareTop3: number | null; avgTotalRank: number | null; avgRank: number | null; foundAt: number | null } | null;
  cells: number[];
  owner: { name: string; you?: boolean; shareTop3?: number | null; avgRank?: number | null } | null;
  /** When the newest scan finished, when the owner last opened the keyword here, and the "New" light: finished after he opened it, within 7 days (lib/grid/seen.ts). */
  finishedAt?: number | null;
  seenAt?: number | null;
  isNew?: boolean;
}
/** A scan running now, from the one read of all the client's running scans: its points answered of the grid's points. */
export interface GridRunning {
  keyword: string;
  scanId: string;
  startedAt: number;
  answered: number;
  failed: number;
  total: number;
  size: number;
  spacingMiles: number;
  zoom: number;
}
/** Every scan running for the client with its progress: ONE light request (the table's per-row "Scanning 23/81" bars). */
export const gridRunning = (projectId: string) => call<{ ok: true; running: GridRunning[] }>("GET", `running?client=${c(projectId)}`);
/** The owner opened these keywords (or, with no list, all of them): their "New" light goes out. Free. */
export const gridSeen = (projectId: string, keywords?: string[]) => call<{ ok: true; marked: number }>("POST", `seen?client=${c(projectId)}&${keywords ? `keywords=${c(keywords.join("|"))}` : "all=1"}`);
export const gridOverview = (projectId: string) => call<{ ok: true; keywords: GridOverviewRow[]; setAsideCount: number; noResults?: { keyword: string; at: number; until: number; retryDue: boolean; text: string }[] }>("GET", `overview?client=${c(projectId)}`);

/** A business on a scan's map: its pin (when known), its share of the top 3, and the points where it was #1. */
export interface GridBusiness {
  key: string;
  name: string;
  you: boolean;
  lat?: number;
  lng?: number;
  located: boolean;
  shareTop3: number | null;
  avgRank: number | null;
  avgTotalRank: number | null;
  foundAt: number | null;
  firstAt: number;
}
export const gridBusinesses = (projectId: string, id: string) => call<{ ok: true; home: { lat: number; lng: number } | null; businesses: GridBusiness[] }>("GET", `businesses?client=${c(projectId)}&id=${c(id)}`);

/** DELETE a scan for good (the owner's own exception, grid scans only): the server needs the word DELETE. */
export const gridDelete = (projectId: string, id: string, typed: string) => call<{ ok: true; deleted: boolean; keyword: string }>("POST", `delete?client=${c(projectId)}&id=${c(id)}&confirm=${c(typed)}`);
