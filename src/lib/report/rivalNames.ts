// FIX 18 R10: a shop is ONE row in "Other shops AI tools mention", however its name is written ("Greeley Auto Spa" and "Greeley Auto Spa / Sun Stoppers",
// "Foss Audio & Tint" and "Foss Audio and Tint", "T.C. Detailing" and "TC Detailing LLC", "Ceramic Pro" and "Ceramic Pro Vancouver"). Pure.

/** The name with the words that do not tell shops apart removed, letters and digits only. */
export const compactShop = (name: string): string =>
  name.toLowerCase().replace(/&/g, " and ").replace(/\b(?:llc|l\.l\.c|inc|co|corp|ltd|the|and)\b/g, " ").replace(/[^a-z0-9]+/g, "");

/** True when two names are the same shop: the same letters, or one name inside the other (at least 7 letters, so "Pro" is not "Ceramic Pro"). */
export const sameShop = (a: string, b: string): boolean => {
  const x = compactShop(a), y = compactShop(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 7 && long.includes(short);
};

/** Rows of {name, named} with each shop once: the best-counted row's name, the larger count (answers naming it under either name), the same denominator. */
export function mergeRivals<T extends { name: string; named: { hits: number; of: number } }>(rows: readonly T[]): T[] {
  const out: T[] = [];
  for (const row of [...rows].sort((a, b) => b.named.hits - a.named.hits)) {
    const seen = out.find((o) => sameShop(o.name, row.name));
    if (!seen) out.push(row);
    else if (row.named.of > seen.named.of) seen.named = { hits: Math.max(seen.named.hits, row.named.hits), of: row.named.of };
  }
  return out;
}
