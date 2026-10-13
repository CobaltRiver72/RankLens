// Words and colours the Market page shares. One place, so a cell, a legend and a badge never disagree.

import { PLACE_LABEL, type CellState, type Competitor, type CoveragePlace, type CoverageRow, type Market, type MarketOverview } from "@/lib/market/types";

export { PLACE_LABEL };

/** "ppf" is a name, not a word: it prints as PPF; everything else gets a capital. */
const ACRONYMS = new Set(["ppf", "gbp", "ai", "seo", "led", "uv"]);
export function serviceLabel(service: string): string {
  return service
    .split(" ")
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export const marketTitle = (m: Pick<Market, "service" | "area">): string => `${serviceLabel(m.service)} · ${m.area}`;

export function fmtUsd(n: number): string {
  if (n < 10) return `$${n.toFixed(2)}`;
  return `$${Math.round(n)}`;
}

/** "13 Oct" from an ISO time; an empty string for a missing or unreadable one. */
export function fmtDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
}

export interface StateStyle {
  /** The word printed next to the dot: colour is never the only signal. */
  word: string;
  box: string;
  dot: string;
}

export const CELL_STYLE: Record<CellState, StateStyle> = {
  win: { word: "Winning", box: "border-emerald-200 bg-emerald-50 text-emerald-900", dot: "bg-emerald-500" },
  close: { word: "Close", box: "border-amber-200 bg-amber-50 text-amber-900", dot: "bg-amber-500" },
  losing: { word: "Losing", box: "border-red-200 bg-red-50 text-red-900", dot: "bg-red-500" },
  off: { word: "Not measured", box: "border-dashed border-border bg-muted/40 text-muted-foreground", dot: "bg-muted-foreground/40" },
  hardToWin: { word: "Hard to win", box: "border-slate-200 bg-slate-100 text-slate-700", dot: "bg-slate-400" },
};

export const STATUS_WORD: Record<Market["status"], { word: string; variant: "success" | "warning" | "danger" | "muted" }> = {
  won: { word: "Won", variant: "success" },
  close: { word: "Close", variant: "warning" },
  lost: { word: "Lost", variant: "danger" },
  unmeasured: { word: "Not measured", variant: "muted" },
};

/** Money markets first; inside a tier the order the data came in. */
const TIER_ORDER: Record<Market["tier"], number> = { money: 0, supporting: 1, unsorted: 2 };
export function sortMarkets(markets: readonly Market[]): Market[] {
  return markets.map((m, i) => ({ m, i })).sort((a, b) => TIER_ORDER[a.m.tier] - TIER_ORDER[b.m.tier] || a.i - b.i).map((x) => x.m);
}

export const TIER_WORD: Record<Market["tier"], string> = { money: "Money", supporting: "Supporting", unsorted: "Unsorted" };

export function coverageRow(data: MarketOverview, place: CoveragePlace): CoverageRow | undefined {
  return data.coverage.find((c) => c.place === place);
}

export function competitorName(data: MarketOverview, entityId: string): string {
  return data.competitors.find((c: Competitor) => c.entityId === entityId)?.name ?? entityId;
}

export function marketById(data: MarketOverview, id: string): Market | undefined {
  return data.markets.find((m) => m.id === id);
}
