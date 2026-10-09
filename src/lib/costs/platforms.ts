// ---------------------------------------------------------------------------
// The CloudPush platforms (docs/COSTS-PLAN.md §9): CloudPush publishes every client on the same cloud platforms. The PLATFORMS are a fixed list; the AMOUNT
// differs per client and per month. Each amount is one cell of a client × platform grid for a month, and a cell is stored as an ordinary ledger line
// (once, vendor = the platform, that client, that month, category publishing) whose dedupe key says which cell it is, so the same report entered twice changes
// nothing and the lines flow into the by-category, by-vendor and per-client numbers like any other cost.
//
// Pure. The server (costStore, costApi), the MCP and the Platforms screen all load this file.
// ---------------------------------------------------------------------------

import { activeClientsIn, addMoney, tidyMoney, type ClientInfo, type Money } from "./model.ts";

/** Kalraj's 14, in his order. No amount is seeded. */
export const SEED_PLATFORMS: readonly string[] = ["AWS", "Azure", "DigitalOcean", "Vultr", "Wasabi", "Linode", "Oracle", "Backblaze", "Bunny", "IBM", "OVHcloud", "UpCloud", "Scaleway", "Netlify"];

/** The category of a grid cell's ledger line: "Publishing platforms (CloudPush)". */
export const PLATFORM_CATEGORY = "publishing";
export const GRID_NOTE = "Platform grid (CloudPush)";
/** Why a cleared cell's line is voided. */
export const CLEARED_REASON = "cleared in the grid";
/** The client key of a bill that is not per client. */
export const SHARED_KEY = "shared";

/** A name reduced to what identifies it: "OVH cloud" and "OVHcloud" are one platform. */
export const platformKey = (name: string): string => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
/** A stable id from a name, kept when the platform is renamed. */
export const platformSlug = (name: string): string => platformKey(name).slice(0, 40);

/** The dedupe key of one cell: platform id, client id (or "shared") and month. */
export const cellDedupeKey = (platformId: string, client: string | null, month: string): string => `platform|${platformId}|${client ?? SHARED_KEY}|${month}`;
/** The platform id inside a cell's dedupe key, or null when the key is not a grid cell's. */
export function platformOfKey(key: string | null | undefined): string | null {
  const m = /^platform\|([^|]+)\|/.exec(String(key ?? ""));
  return m ? m[1] : null;
}
export const isGridKey = (key: string | null | undefined): boolean => platformOfKey(key) !== null;
/** A voided cell's key is renamed, so the cell can be entered again. */
export const VOIDED_SUFFIX = "|voided|";

export interface PlatformInfo {
  id: string;
  name: string;
  retired: boolean;
}

/** One entered cell as the grid reads it. */
export interface GridCellIn {
  platformId: string;
  /** A project id, or null for the shared row. */
  client: string | null;
  amount: number;
  currency: string;
  lineId: string;
}
export interface GridCell {
  amount: number;
  currency: string;
  lineId: string;
}
export interface GridRow {
  /** The client's id, or "shared". */
  key: string;
  client: { id: string; name: string } | null;
  shared: boolean;
  /** An active client that month. A row for anyone else is there only because it holds an amount. */
  active: boolean;
  cells: Record<string, GridCell>;
  total: Money;
}
export interface PlatformGrid {
  month: string;
  /** The columns: every platform in use, and a retired one only if it holds an amount this month. */
  platforms: PlatformInfo[];
  rows: GridRow[];
  columnTotals: Record<string, Money>;
  total: Money;
  /** Cells entered among the active clients and the platforms in use. */
  entered: number;
  /** Active clients × platforms in use. */
  expected: number;
  /** Cells outside that count: the shared row, a client not active that month, a retired platform. */
  extra: number;
}

export function buildPlatformGrid(o: { month: string; platforms: readonly PlatformInfo[]; cells: readonly GridCellIn[]; clients: readonly ClientInfo[] }): PlatformGrid {
  const inUse = o.platforms.filter((p) => !p.retired);
  const withCells = new Set(o.cells.map((c) => c.platformId));
  const shown = o.platforms.filter((p) => !p.retired || withCells.has(p.id));
  const active = activeClientsIn(o.clients, o.month).slice().sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(o.clients.map((c) => [c.id, c.name] as const));

  const rows = new Map<string, GridRow>();
  for (const c of active) rows.set(c.id, { key: c.id, client: { id: c.id, name: c.name }, shared: false, active: true, cells: {}, total: {} });
  const shownIds = new Set(shown.map((p) => p.id));
  const columnTotals: Record<string, Money> = Object.fromEntries(shown.map((p) => [p.id, {}]));
  const total: Money = {};
  let entered = 0;
  let extra = 0;
  const activePlatformIds = new Set(inUse.map((p) => p.id));

  for (const c of o.cells) {
    if (!shownIds.has(c.platformId)) continue; // a platform that is not in the list: not shown
    const key = c.client ?? SHARED_KEY;
    let row = rows.get(key);
    if (!row) {
      row = c.client === null ? { key, client: null, shared: true, active: false, cells: {}, total: {} } : { key, client: { id: c.client, name: names.get(c.client) ?? `Unknown client (${c.client})` }, shared: false, active: false, cells: {}, total: {} };
      rows.set(key, row);
    }
    row.cells[c.platformId] = { amount: c.amount, currency: c.currency, lineId: c.lineId };
    addMoney(row.total, c.currency, c.amount);
    addMoney(columnTotals[c.platformId], c.currency, c.amount);
    addMoney(total, c.currency, c.amount);
    if (row.active && activePlatformIds.has(c.platformId)) entered++;
    else extra++;
  }
  if (!rows.has(SHARED_KEY)) rows.set(SHARED_KEY, { key: SHARED_KEY, client: null, shared: true, active: false, cells: {}, total: {} });

  const ordered = [...rows.values()].sort((a, b) => Number(a.shared) - Number(b.shared) || Number(b.active) - Number(a.active) || (a.client?.name ?? "").localeCompare(b.client?.name ?? ""));
  for (const r of ordered) r.total = tidyMoney(r.total);
  for (const id of Object.keys(columnTotals)) columnTotals[id] = tidyMoney(columnTotals[id]);
  return { month: o.month, platforms: shown, rows: ordered, columnTotals, total: tidyMoney(total), entered, expected: inUse.length * active.length, extra };
}
