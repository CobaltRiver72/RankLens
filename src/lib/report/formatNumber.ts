/** Shared client-facing number formatting; source values stay numeric. */
export const formatNumber = (n: number | null | undefined, digits = 0): string =>
  n == null ? 'Not available' : n.toLocaleString('en-US', {maximumFractionDigits: digits});
