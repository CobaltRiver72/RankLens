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
  if (short.length >= 7 && long.includes(short)) return true;
  // FIX 19 item 9: a listing's name often carries a tag line after its brand ("T.C. Detailing - Ceramic Coatings & Paint Protection Film"); AI answers name the same shop with another
  // tag ("T.C. Detailing & Coatings"). Names are the same shop when the brand before the tag line (at least 10 letters) starts the other name. (AI answers carry no listing id.)
  const head = (n: string) => compactShop(n.split(/\s+[-–—|:]\s+|,\s+/)[0]);
  const hx = head(a), hy = head(b);
  return (hx.length >= 10 && y.startsWith(hx)) || (hy.length >= 10 && x.startsWith(hy));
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

// FIX 18 E11 (batch 8): a Google listing that is not a competitor of this shop is left out of the competitor rows: a business that carries the shop's own name ("Fick's Autobody & Collision
// Center LLC" beside "Fick's Detailing"), and a business of a different trade (a body shop, a towing company, a tire shop, a dealership). Pure.
const TRADE_OR_GENERIC = new Set(["auto", "automotive", "car", "cars", "detail", "detailing", "detailer", "detailers", "tint", "tinting", "window", "windows", "wrap", "wraps", "ppf", "ceramic", "coating", "coatings", "paint", "protection", "film", "care", "shop", "studio", "studios", "spa", "pros", "pro", "mobile", "customs", "custom", "llc", "inc", "co", "the", "and", "of", "wash", "services", "service", "group", "center", "centre"]);
const OFF_TRADE_NAME = /\b(?:auto ?body|body (?:shop|works)|collision|towing|tow service|tires?|tyres?|mechanic|transmission|dealership|auto repair|oil change|smog)\b/i;

/** The words of a shop's name that tell it apart from other shops (lowercase, no punctuation, no trade words): "Fick's Detailing" is "ficks". */
export const brandWords = (name: string): string[] =>
  (name.toLowerCase().replace(/'s\b/g, "s").replace(/&/g, " and ").match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 4 && !TRADE_OR_GENERIC.has(w));

/**
 * True when a listing named `name` is NOT a competitor of the shop `client` (whose services are `services`): it shares every distinguishing word of the shop's own name (at least one
 * word of 4 or more letters), or its name says a different trade than the shop's own name and services do.
 */
export function notACompetitor(name: string, client: string, services: readonly string[] = []): boolean {
  const brand = brandWords(client);
  if (brand.length && brand.every((w) => brandWords(name).includes(w))) return true;
  const trade = OFF_TRADE_NAME.exec(name);
  if (!trade) return false;
  const own = `${client} ${services.join(" ")}`.toLowerCase();
  return !new RegExp(`\\b${trade[0].toLowerCase().replace(/\s+/g, "\\s*")}`, "i").test(own);
}
