// ---------------------------------------------------------------------------
// The five visibility measures of a market and their colours (docs/MARKET-PLAN.md, rule 1 and 6). Position-weighted, never impressions:
//
//   organic     the share of #1's clicks at the client's best position (ctrCurve), i.e. ctr(position) / ctr(1); colour by position:
//               top 3 wins, 4-10 is close, anything else (or not found in the depth read) is losing
//   mapPack     the top 3 only: 1, .54, .35 of #1's value; outside the top 3 is 0. 1-3 wins, 4-10 is close, else losing
//   grid        the share of grid points where the client is in the top 3. 50% wins, 20% is close
//   ai          named in N of M answers (the samples counted). 50% wins, 20% is close
//   aiOverview  the same, on Google's AI Overview answers only
//
// A place with no reading is `off` (value null, "not measured"): never a zero. A map or grid cell for a market far outside the shop's area is
// `hardToWin`: shown, left out of the market's status and out of Next moves.
//
// Pure: the server, the route and the MCP load it.
// ---------------------------------------------------------------------------

import { MIN_AI_READINGS } from "../ai/sample.ts";
import { expectedCtr } from "../engine/ctrCurve.ts";
import { sourceName } from "../grid/import.ts";
import type { Cell, CellState, Market, Place, Proof } from "./types.ts";
import { PLACES } from "./types.ts";

/** A share-type measure (grid, AI): at least this is a win, at least `CLOSE_AT` is close. */
export const WIN_AT = 0.5;
export const CLOSE_AT = 0.2;
/** A market whose check point is further than this from the shop is hard to win on the map. */
export const HARD_TO_WIN_MILES = 20;

const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const ctrRatio = (position: number) => Math.round((expectedCtr(position) / expectedCtr(1)) * 1000) / 1000;

export const offCell = (): Cell => ({ state: "off", value: null, label: "not measured", detail: null, checkedAt: null, place: null, proof: null });

/** A cell far outside the shop's area: shown with its number, never counted as a loss. */
export const hardToWin = (cell: Cell, miles: number): Cell =>
  cell.state === "off" ? cell : { ...cell, state: "hardToWin", detail: `${Math.round(miles)} miles from the shop: hard to win, left out of Next moves${cell.detail ? `. ${cell.detail}` : ""}` };

export const isFarFromShop = (miles: number | null | undefined) => miles != null && Number.isFinite(miles) && miles > HARD_TO_WIN_MILES;

const stateOfPosition = (pos: number | null): CellState => (pos == null ? "losing" : pos <= 3 ? "win" : pos <= 10 ? "close" : "losing");
export const stateOfShare = (s: number): CellState => (s >= WIN_AT ? "win" : s >= CLOSE_AT ? "close" : "losing");

/** The client's best organic position in one check (null: not in the results read). */
export function organicCell(o: { position: number | null; depth: number; checkedAt: number; place: string | null; proof: Proof }): Cell {
  const { position: pos } = o;
  return {
    state: stateOfPosition(pos),
    value: pos == null ? 0 : ctrRatio(pos),
    label: pos == null ? `not in the top ${o.depth}` : `#${pos}`,
    detail: pos == null ? `depth ${o.depth}` : `${pct(ctrRatio(pos))} of #1's clicks; depth ${o.depth}`,
    checkedAt: iso(o.checkedAt),
    place: o.place,
    proof: o.proof,
  };
}

/** A cell's label as a chip in a narrow column: "#8 (outside the top 3)" is cut to "#8 (outside the t…" there, so it reads "#8 (not top 3)" (the full words stay in the hover). */
export const chipLabel = (label: string): string => label.replace(/ \(outside the top 3\)$/, " (not top 3)");

/** The client's best position in the map pack check (the top 3 counts for the number; 4-10 is close). */
export function mapPackCell(o: { position: number | null; depth: number; checkedAt: number; place: string | null; proof: Proof }): Cell {
  const { position: pos } = o;
  const inTop3 = pos != null && pos <= 3;
  return {
    state: stateOfPosition(pos),
    value: inTop3 ? ctrRatio(pos as number) : 0,
    label: pos == null ? `not in the top ${o.depth}` : inTop3 ? `#${pos}` : `#${pos} (outside the top 3)`,
    detail: inTop3 ? `${pct(ctrRatio(pos as number))} of #1's value; map pack top 3` : `the map pack's top 3 is what counts; depth ${o.depth}`,
    checkedAt: iso(o.checkedAt),
    place: o.place,
    proof: o.proof,
  };
}

/** The client's share of grid points in the top 3 (0..100), from the newest scan of a keyword. */
export function gridCell(o: { shareTop3: number | null; points: number; size: number; checkedAt: number; proof: Proof; source?: string; spacingMiles?: number }): Cell {
  if (o.shareTop3 == null || !o.points) return offCell();
  const s = o.shareTop3 / 100;
  // A scan imported from another tool says so: its grid is not RankLens's own.
  const from = o.source ? `${sourceName(o.source)} import, ` : "";
  const apart = o.source && o.spacingMiles ? `, ${o.spacingMiles} mi apart` : "";
  return {
    state: stateOfShare(s),
    value: Math.round(s * 1000) / 1000,
    label: `top 3 at ${o.shareTop3}% of points`,
    detail: `${from}${o.points} points read on a ${o.size}×${o.size} grid${apart}`,
    checkedAt: iso(o.checkedAt),
    place: `${from}grid ${o.size}×${o.size} around the shop${apart}`,
    proof: o.proof,
  };
}

/** Named in `hits` of `of` answers; `detail` says what the samples are. `of` 0 is off. */
export function aiCell(o: { hits: number; of: number; checkedAt: number | null; place: string | null; detail: string | null; proof: Proof | null; noun?: string }): Cell {
  if (!o.of) return offCell();
  if (o.of < MIN_AI_READINGS) return { ...offCell(), label: `named in ${o.hits} of ${o.of} answers; too few readings yet`, checkedAt: iso(o.checkedAt), detail: o.detail, place: o.place, proof: o.proof };
  const s = o.hits / o.of;
  const noun = o.noun ?? "answers";
  return {
    state: stateOfShare(s),
    value: Math.round(s * 1000) / 1000,
    label: `named in ${o.hits} of ${o.of} ${o.of === 1 ? noun.replace(/s$/, "") : noun}`,
    detail: o.detail,
    checkedAt: iso(o.checkedAt),
    place: o.place,
    proof: o.proof,
  };
}

/** Fewer measured places than this and a market is "unmeasured": one Google position is not a verdict on a market. */
export const MIN_MEASURED_PLACES = 2;

/** A market's status from its cells. Cells that are off or hard to win do not count either way. */
export function marketStatus(cells: Record<Place, Cell>): Market["status"] {
  const measured = PLACES.map((p) => cells[p]).filter((c) => c && (c.state === "win" || c.state === "close" || c.state === "losing"));
  if (measured.length < MIN_MEASURED_PLACES) return "unmeasured";
  const wins = measured.filter((c) => c.state === "win").length;
  if (wins * 2 >= measured.length) return "won";
  return measured.some((c) => c.state === "win" || c.state === "close") ? "close" : "lost";
}

/** The weight of a market when scoring: its demand, or 1 when no volumes are read (every market weighs the same). */
export const marketWeight = (m: Pick<Market, "demand">, haveDemand: boolean): number => (haveDemand ? m.demand?.searches ?? 0 : 1);
