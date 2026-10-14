// Words and colours the Market page shares. One place, so a cell, a legend and a badge never disagree.

import type { ChipProps } from "@/components/ui/chip";
import { PLACE_LABEL, type CellState, type Competitor, type CoveragePlace, type CoverageRow, type Market, type MarketOverview } from "@/lib/market/types";

export { PLACE_LABEL };

/** "ppf" is a name, not a word: it prints as PPF; everything else gets a capital. */
const ACRONYMS = new Set(["ppf", "gbp", "ai", "seo", "led", "uv"]);
export function serviceLabel(service: string): string {
  // The data now sends a canonical label ("PPF", "Window tinting"): leave it alone. Lower-case names (older data) are tidied.
  if (/[A-Z]/.test(service)) return service;
  return service
    .split(" ")
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export const marketTitle = (m: Pick<Market, "service" | "area">): string => `${serviceLabel(m.service)} · ${m.area}`;

export interface StateStyle {
  /** The word for the state: colour is never the only signal (read aloud, and in the cell's tooltip). */
  word: string;
  /** The quiet Chip that carries the cell's number. */
  variant: NonNullable<ChipProps["variant"]>;
}

export const CELL_STYLE: Record<CellState, StateStyle> = {
  win: { word: "Winning", variant: "good" },
  close: { word: "Close", variant: "warning" },
  losing: { word: "Losing", variant: "bad" },
  off: { word: "Not measured", variant: "neutral" },
  hardToWin: { word: "Hard to win", variant: "neutral" },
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

/** Cells with a reading (not "off", not "hardToWin"): what "Not enough measured" counts. */
export function measuredPlaces(m: Market): number {
  return Object.values(m.cells).filter((c) => c.state !== "off" && c.state !== "hardToWin").length;
}

/** The first clause of a cell's detail: the one short line a cell shows ("26% of #1's clicks"). The rest is its tooltip. */
export function shortLine(detail: string | null | undefined): string {
  if (!detail) return "";
  const first = detail.split(";")[0]?.trim() ?? "";
  return first.length > 60 ? `${first.slice(0, 57)}…` : first;
}

/** "#1 in Google results" and "named in 7 of 9 AI answers" (older data) read like "Google #1" and "AI 7 of 9" (newer data already does). */
function shortWhy(why: string): string {
  let m = /^#(\d+) in Google results/.exec(why);
  if (m) return `Google #${m[1]}`;
  m = /^#(\d+) in the map pack/.exec(why);
  if (m) return `Google Maps #${m[1]}`;
  m = /^named in (\d+) of (\d+) AI answers?/.exec(why);
  if (m) return `AI ${m[1]} of ${m[2]}`;
  m = /^top 3 at (\d+)% of grid points/.exec(why);
  if (m) return `Grid ${m[1]}% of points`;
  return why;
}

export interface AheadLine {
  entityId: string;
  name: string;
  parts: string[];
}

/** Who is ahead in a market: ONE line per merged competitor (the same business on Google, the map and in AI answers), not one per place. */
export function aheadLines(market: Market, data: MarketOverview): AheadLine[] {
  const byId = new Map<string, AheadLine>();
  for (const a of market.ahead) {
    const line = byId.get(a.entityId) ?? { entityId: a.entityId, name: competitorName(data, a.entityId), parts: [] };
    const part = shortWhy(a.why);
    if (!line.parts.includes(part)) line.parts.push(part);
    byId.set(a.entityId, line);
  }
  return [...byId.values()];
}
