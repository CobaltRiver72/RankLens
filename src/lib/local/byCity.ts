// The rules of Search Console keywords → By city (it was Local's Demand tab): how a place × service cell reads in words, and how the cells are
// split into "your target cities" (on top) and "possible new targets" (below). Pure: the screen and its test load it.

import type { LocalCell } from "./grid";
import type { TargetPlace } from "./useLocalGrid";
import { fmtInt } from "../utils";

export const FLAG_LABEL: Record<string, string> = {
  "demand-no-page": "Demand, no page",
  "page-no-demand": "Page, no demand",
  "wrong-page": "Wrong page",
  cannibalised: "Cannibalised",
  "close-to-page1": "Close to page 1",
};

export const plural = (n: number, one: string, many: string) => `${fmtInt(n)} ${n === 1 ? one : many}`;
/** A score, rounded for reading. */
export const score = (n: number) => String(Math.round(n * 10) / 10);
export const placeOf = (c: LocalCell) => `${c.place}${c.region ? `, ${c.region}` : ""}`;
export const pageOf = (c: LocalCell) => (c.ourPage ? (c.ourPage.matches ? "our page ranks" : "wrong page ranks") : c.rankingPage ? "no page yet" : "—");
export const flagsOf = (c: LocalCell) => c.flags.map((f) => FLAG_LABEL[f.kind] ?? f.kind);

/**
 * Two lists (2026-10-19: "at the top the cities we have on the website, below the possible targets"): the cities the client targets now
 * (its list and every city its site has a page for, plus "Implicit local"), then every other city people search for its services.
 * LinkMap reads only the first (local_grid targetOnly / target: true). `quiet` is the target cities with no searches in the period.
 */
export function splitCities(cells: readonly LocalCell[], targetPlaces: readonly TargetPlace[]) {
  const targets = cells.filter((c) => !c.isOutsideServiceArea);
  const possible = cells.filter((c) => c.isOutsideServiceArea);
  const seenPlaces = new Set(cells.map((c) => c.place.toLowerCase()));
  const quiet = targetPlaces.filter((t) => !seenPlaces.has(t.name.toLowerCase()));
  return { targets, possible, quiet };
}
