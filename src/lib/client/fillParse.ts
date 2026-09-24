// ---------------------------------------------------------------------------
// Reading the regular shapes out of an intake answer.
//
// Split from fill.ts so every parser here can be tested without a database,
// because THIS is the file that can publish something false. Everything else
// in the fill is bookkeeping; these functions decide what a sentence a client
// typed actually means, and a confident wrong reading ends up on their site.
//
// THE RULE IS THE SAME ONE THE PRICE READER LEARNED THE HARD WAY: a shape is
// either regular enough to be certain about, or it goes back to the operator
// untouched. "Preferred - $600 and Premium - $900" is two tiers and two
// prices, and nothing about that is a guess. "More than one of these" is an
// answer to a multiple-choice question and means nothing on its own. There is
// no middle tier where this module tries its best.
//
// Every parser returns undefined rather than a partial result. Half a tier row
// is worse than none: it looks filled in.
// ---------------------------------------------------------------------------

/** One tier as an answer describes it. Any field may be absent. */
export interface ParsedTier {
  name: string;
  price?: string;
  warranty?: string;
}

/** Strip the connectives a list picks up: "and Premium" → "Premium". */
function tidy(s: string): string {
  return s
    .replace(/^[\s,;]*(?:and|or|both)\s+/i, "")
    .replace(/^[\s,;]+|[\s,;]+$/g, "")
    .trim();
}

const NOISE = new Set([
  "both", "and", "or", "n/a", "na", "none", "no", "yes", "all", "other",
  "more than one of these", "both of these", "all of these",
]);

function meaningful(s: string): boolean {
  const t = s.trim().toLowerCase();
  return t.length > 1 && t.length <= 60 && !NOISE.has(t) && /[a-z]/i.test(t);
}

/**
 * "Preferred - $600 and Premium - $900" → two named prices.
 *
 * Requires a separator between a name and a number for EVERY pair found, and
 * at least one pair. A sentence that merely contains a number does not match,
 * which is what keeps a coating answer of the shape "N year from <price>, M
 * year from <price>" out — there the "name" would be the warranty term, which
 * is exactly the mistake that published a three-dollar coating.
 */
export function parseNamedPrices(text: string): ParsedTier[] | undefined {
  const out: ParsedTier[] = [];
  const re = /([A-Za-z][A-Za-z0-9 &'/+-]{1,40}?)\s*[-–—:]\s*(\$\s?[\d,]+(?:\.\d{2})?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = tidy(m[1]);
    if (!meaningful(name)) continue;
    out.push({ name, price: m[2].replace(/\s+/g, "") });
  }
  if (out.length === 0) return undefined;
  // A repeated name means the shape was misread, not that a tier is listed
  // twice.
  const names = new Set(out.map((t) => t.name.toLowerCase()));
  if (names.size !== out.length) return undefined;
  return out;
}

/**
 * "4 Years on Preferred and 8 year on Premium" → warranty by tier name.
 *
 * The "<term> on <tier>" shape is common in this trade and unambiguous. A
 * warranty sentence with no "on" is a single warranty for the service, not a
 * per-tier one, and is handled by the caller.
 */
export function parseNamedWarranties(text: string): ParsedTier[] | undefined {
  const out: ParsedTier[] = [];
  const re = /((?:limited\s+)?(?:lifetime|\d+)\s*[-\s]?(?:years?|yrs?)?)\s+on\s+([A-Za-z][A-Za-z0-9 &'/+-]{1,40}?)(?=\s+and\s+|\s*[,;]|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = tidy(m[2]);
    if (!meaningful(name)) continue;
    out.push({ name, warranty: m[1].trim() });
  }
  if (out.length === 0) return undefined;
  const names = new Set(out.map((t) => t.name.toLowerCase()));
  if (names.size !== out.length) return undefined;
  return out;
}

/**
 * "Both Preferred and Premium", "Full Vehicle,Two Doors, " → tier names.
 *
 * Names only — no price, no warranty, and no pretence of either. Refuses
 * anything that reads like a sentence rather than a list: a comma list whose
 * members run long is prose with commas in it.
 */
export function parseTierNames(text: string): string[] | undefined {
  const t = text.trim();
  if (!t) return undefined;
  // A list this long is a paragraph. Real tier lists are short.
  if (t.length > 160) return undefined;
  // Sentence punctuation means prose, not a list.
  if (/[.!?]\s+[A-Z]/.test(t) || /:\s/.test(t)) return undefined;

  const parts = t
    .split(/\s*,\s*|\s+and\s+|\s*\/\s*/i)
    .map(tidy)
    .filter((p) => p.length > 0);
  const names = parts.filter(meaningful);
  if (names.length < 2) return undefined;
  const seen = new Set(names.map((n) => n.toLowerCase()));
  if (seen.size !== names.length) return undefined;
  return names;
}

/**
 * "Incognito X (Limited Lifetime Warranty), Stärke (10-Year Warranty)" →
 * product-line names.
 *
 * The parenthetical is dropped on purpose. It is a warranty for a PRODUCT,
 * not for a tier the shop sells, and there is nowhere honest to put it — the
 * brand list takes names.
 */
export function parseProductLines(text: string): string[] | undefined {
  const t = text.trim();
  if (!t || t.length > 300) return undefined;
  const stripped = t.replace(/\([^)]*\)/g, "");
  const parts = stripped.split(/\s*,\s*|\s+and\s+/i).map(tidy).filter(meaningful);
  if (parts.length === 0) return undefined;
  const seen = new Set(parts.map((p) => p.toLowerCase()));
  if (seen.size !== parts.length) return undefined;
  return parts;
}

/**
 * Merge what several answers say about the same service's tiers.
 *
 * Prices are the spine because a priced tier is the one worth publishing.
 * Names from a packages answer fill in tiers nobody priced. A warranty is
 * attached ONLY to a tier whose name it actually matches — a warranty naming
 * a tier no other answer mentions is left for the operator rather than
 * creating a tier out of a warranty sentence.
 */
export function mergeTiers(sources: {
  prices?: ParsedTier[];
  names?: string[];
  warranties?: ParsedTier[];
  /** One warranty covering the whole service, when no tier was named. */
  flatWarranty?: string;
}): { tiers: ParsedTier[]; unmatchedWarranties: ParsedTier[] } {
  const byKey = new Map<string, ParsedTier>();
  const key = (n: string) => n.trim().toLowerCase();

  for (const t of sources.prices ?? []) byKey.set(key(t.name), { ...t });
  for (const n of sources.names ?? []) if (!byKey.has(key(n))) byKey.set(key(n), { name: n });

  const unmatched: ParsedTier[] = [];
  for (const w of sources.warranties ?? []) {
    const hit = byKey.get(key(w.name));
    if (hit) hit.warranty = w.warranty;
    else unmatched.push(w);
  }

  const tiers = [...byKey.values()];
  // A single warranty for the service goes on every tier only when no tier
  // carries its own — otherwise it would overwrite the specific with the
  // general.
  if (sources.flatWarranty && tiers.length > 0 && tiers.every((t) => !t.warranty)) {
    for (const t of tiers) t.warranty = sources.flatWarranty;
  }
  return { tiers, unmatchedWarranties: unmatched };
}
