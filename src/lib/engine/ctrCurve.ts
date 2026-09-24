// Built-in position -> expected-CTR curve (organic search, blended).
// Editable later; these are sane defaults for typical sites.
const CURVE: Record<number, number> = {
  1: 0.285,
  2: 0.155,
  3: 0.1,
  4: 0.073,
  5: 0.053,
  6: 0.04,
  7: 0.033,
  8: 0.028,
  9: 0.024,
  10: 0.021,
  11: 0.018,
  12: 0.016,
  13: 0.014,
  14: 0.012,
  15: 0.011,
  16: 0.01,
  17: 0.009,
  18: 0.0085,
  19: 0.008,
  20: 0.0075,
};

/**
 * Whether a row actually has an average position.
 *
 * Search Console never reports one below 1, but an unparseable export cell is
 * coerced to 0 on import, and read as a number that 0 is "better than #1": it
 * got the top expected CTR, a four-figure opportunity and a "Top 3" badge for
 * a row whose position nobody knows.
 */
export function hasPosition(position: number | null | undefined): position is number {
  return typeof position === "number" && Number.isFinite(position) && position >= 1;
}

/** Expected CTR (0..1) for a (possibly fractional) average position. */
export function expectedCtr(position: number): number {
  if (!Number.isFinite(position) || position <= 1) return CURVE[1];
  if (position >= 20) {
    // Gentle decay past page 2.
    return Math.max(0.002, CURVE[20] * (20 / position));
  }
  const lo = Math.floor(position);
  const hi = Math.min(20, lo + 1);
  const frac = position - lo;
  return CURVE[lo] + (CURVE[hi] - CURVE[lo]) * frac;
}

/** A realistic "target" position to model the upside of an improvement. */
export function targetPosition(position: number): number {
  if (position <= 3) return 1;
  if (position <= 10) return 3;
  if (position <= 20) return 8;
  return 12;
}
