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
  /** What the client said this package covers, when they wrote it out. */
  notes?: string;
}

/**
 * The longest intake answer these parsers read. A client types the answers (and imports them as a file), so a long run of one character must not
 * freeze the operator's tab (security audit 2026-10-27): longer is refused, like every other "not a list" shape here. 8000 characters is several
 * times the longest real add-on price list seen.
 */
export const MAX_ANSWER_CHARS = 8000;

/** `s` without the characters `edge` matches at either end. A loop, not `/[…]+$/`, which is quadratic on a long run that is not at the end. */
function trimEdges(s: string, lead: RegExp, trail: RegExp = lead): string {
  let a = 0;
  let b = s.length;
  while (a < b && lead.test(s[a])) a++;
  while (b > a && trail.test(s[b - 1])) b--;
  return s.slice(a, b);
}
const SEPARATOR = /[\s,;]/;

/** Strip the connectives a list picks up: "and Premium" → "Premium". */
function tidy(s: string): string {
  return trimEdges(trimEdges(s, SEPARATOR, /[]/).replace(/^(?:and|or|both)\s+/i, ""), SEPARATOR).trim();
}

const NOISE = new Set([
  "both", "and", "or", "n/a", "na", "none", "no", "yes", "all", "other",
  "more than one of these", "both of these", "all of these",
]);

/**
 * NEVER pass this straight to Array.filter. `filter` supplies the index as the
 * second argument, which lands in `max` — so element 0 gets a cap of zero and
 * every list comes back empty. That is the second time an optional second
 * parameter has been quietly filled in by a callback's index in this codebase;
 * the first put a city in the wrong state.
 *
 * `max` differs by caller on purpose. A name pulled out from beside a price is
 * structurally anchored, so it can afford to be long — one real add-on is
 * "Wear and Tear Package (Door edge guards, Door cups, Door sills)", which a
 * 60-character cap silently dropped. A name pulled out of a comma list has no
 * such anchor, so length is the main thing separating a tier name from prose.
 */
function meaningful(s: string, max = 60): boolean {
  const t = s.trim().toLowerCase();
  return t.length > 1 && t.length <= max && !NOISE.has(t) && /[a-z]/i.test(t);
}

/**
 * "Standard - $600 and Deluxe - $900" → named prices.
 *
 * ANCHORED ON THE CURRENCY SYMBOL, and each name is whatever text sits
 * between the previous price and this one. That is the opposite of matching
 * "<name><separator><price>" with a character class for the name, which was
 * the first attempt: a class tight enough to avoid swallowing the previous
 * price also excluded brackets and commas, so a real add-on line reading
 * "Wear and Tear Package (Door edge guards, Door cups): $290" had its name
 * truncated to the last fragment that happened to fit.
 *
 * Requiring the symbol is what keeps a coating answer of the shape "N year
 * from <number>, M year from <number>" out — there the "name" would be the
 * warranty term, and that is the mistake that published a three-dollar
 * coating. A price nobody marked as money is not a price this will publish.
 */
export function parseNamedPrices(text: string): ParsedTier[] | undefined {
  if (text.length > MAX_ANSWER_CHARS) return undefined;
  // Ends on a digit, so the comma after "$400," is punctuation rather than
  // part of the price; takes any decimals and a "k", so "$1.5k" is fifteen
  // hundred rather than "$1" with ".5k, Premium" as the next tier's name.
  const re = /[$£€]\s?[\d,]*\d(?:\.\d+)?(?:\s?k\b)?/gi;
  // The far end of a range written straight after a price, marked or not.
  const rangeEnd = /^\s*(?:-|–|—|to)\s*[$£€]?\s?[\d,]*\d(?:\.\d+)?(?:\s?k\b)?/i;
  // A floor or a ceiling the client put in front of the price.
  const qualifier = /\s*\b(from|starting at|starts at|as low as|up to)$/i;
  const trimName = (s: string) => tidy(trimEdges(s, /[\s,;/|+&\-–—]/, /[\s:.\-–—]/));

  const hits = [...text.matchAll(re)];
  if (hits.length === 0) return undefined;

  const out: ParsedTier[] = [];
  let from = 0;
  for (const h of hits) {
    const at = h.index ?? 0;
    // Already read, as the far end of the range before it.
    if (at < from) continue;
    // "$500-$800" is ONE price. Read as two, the first became the tier's price
    // and the ceiling was silently thrown away — "a range stays a range", the
    // rule the price reader already keeps.
    const tail = rangeEnd.exec(text.slice(at + h[0].length))?.[0] ?? "";
    let price = (h[0] + tail).replace(/\s+/g, "");
    // The name is the run of text since the last price ended. Trailing
    // separators and leading connectives come off; everything else — brackets,
    // commas, ampersands — is part of what the client called it.
    let name = trimName(text.slice(from, at));
    from = at + h[0].length + tail.length;
    // "Standard starting at $400" is a floor on Standard, not a tier called
    // "Standard starting at" with an exact price of $400.
    // Only the last few characters can hold the qualifier: matching it against the whole name is quadratic on a long run of spaces.
    const nameEnd = name.slice(-40);
    const q = qualifier.exec(nameEnd);
    if (q) {
      name = trimName(name.slice(0, name.length - nameEnd.length + q.index));
      price = `${q[1].toLowerCase()} ${price}`;
    }
    // A price with no name before it, or a name that starts inside a number,
    // means the answer is not "<name> <price>" throughout — "$600 Standard,
    // $900 Deluxe" would pair Standard with $900. Every parser here refuses
    // rather than returning part of an answer.
    if (!meaningful(name, 90) || /^[.)\]%]/.test(name)) return undefined;
    out.push({ name, price });
  }
  if (out.length === 0) return undefined;
  const names = new Set(out.map((t) => t.name.toLowerCase()));
  if (names.size !== out.length) return undefined;
  return out;
}

/**
 * "Premium Package: … Preferred Package: … Full Body Package: …" → named
 * tiers, each keeping its own description.
 *
 * The one prose shape worth reading, because it is how every one of these
 * shops writes out what their packages cover. The label has to END in a word
 * that means "this is a package" — Package, Tier, Plan, Level, Option — which
 * is what separates it from ordinary prose containing a colon. Two labels
 * minimum: one is a sentence, not a list.
 *
 * The description goes to the tier's notes rather than being thrown away or
 * mistaken for a price.
 */
export function parseLabelledPackages(text: string): ParsedTier[] | undefined {
  const re = /([A-Z][A-Za-z0-9 &'/+-]{0,40}?\b(?:Package|Tier|Plan|Level|Option)s?)\s*:\s*/g;
  const hits = [...text.matchAll(re)];
  if (hits.length < 2) return undefined;

  const out: ParsedTier[] = [];
  hits.forEach((h, i) => {
    const start = (h.index ?? 0) + h[0].length;
    const end = i + 1 < hits.length ? hits[i + 1].index ?? text.length : text.length;
    const name = tidy(h[1]);
    const body = text.slice(start, end).trim().replace(/\s+/g, " ");
    if (!meaningful(name, 90)) return;
    out.push({ name, notes: body || undefined });
  });
  if (out.length < 2) return undefined;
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
  if (text.length > MAX_ANSWER_CHARS) return undefined;
  const out: ParsedTier[] = [];
  // (?<!\d): a match starts at the beginning of a number, not at every digit of a long run (that was quadratic).
  const re = /((?<!\d)(?:limited\s+)?(?:lifetime|\d+)\s*[-\s]?(?:years?|yrs?)?)\s+on\s+([A-Za-z][A-Za-z0-9 &'/+-]{1,40}?)(?=\s+and\s+|\s*[,;]|$)/gi;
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
  const names = parts.filter((x) => meaningful(x));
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
  const parts = stripped.split(/\s*,\s*|\s+and\s+/i).map(tidy).filter((x) => meaningful(x));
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
  /** Tiers that came with their own description. */
  described?: ParsedTier[];
  names?: string[];
  warranties?: ParsedTier[];
  /** One warranty covering the whole service, when no tier was named. */
  flatWarranty?: string;
}): { tiers: ParsedTier[]; unmatchedWarranties: ParsedTier[] } {
  const byKey = new Map<string, ParsedTier>();
  const key = (n: string) => n.trim().toLowerCase();

  for (const t of sources.prices ?? []) byKey.set(key(t.name), { ...t });
  for (const t of sources.described ?? []) {
    const hit = byKey.get(key(t.name));
    if (hit) hit.notes = hit.notes ?? t.notes;
    else byKey.set(key(t.name), { ...t });
  }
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
