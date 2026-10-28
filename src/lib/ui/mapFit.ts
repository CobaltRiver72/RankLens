// When the map grid's map zooms out to show EVERY pin (docs: GMB → Map grid opens on the whole grid, not zoomed in on the middle).
// PinMap (src/components/PinMap.tsx) asks here each time it draws. Pure, so test/grid_delete_check.mjs can pin the rule.

export interface FitState {
  key: string | undefined;
  /** How many pins the last fit covered (0: the map has never been fitted). */
  n: number;
}

/**
 * Fit the view to all the pins when the map has a fit key and at least two pins, and either it has never been fitted (the map is built a moment
 * AFTER the pins arrive: that first draw used to leave it zoomed on the middle), or the key changed (another scan, another keyword). A change of
 * pins inside the same key (looking at a competitor) never moves a view the person put where they want it.
 */
export function shouldFit(prev: FitState, fitKey: string | undefined, pins: number): boolean {
  if (!fitKey || pins < 2) return false;
  return prev.n === 0 || prev.key !== fitKey;
}

/** Room around the pins so the biggest dot is not cut off at an edge: half its width and a margin, in pixels. */
export const fitPadding = (sizes: readonly (number | undefined)[]): number => Math.ceil(Math.max(20, ...sizes.map((s) => s ?? 20)) / 2) + 14;
