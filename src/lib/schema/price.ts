// ---------------------------------------------------------------------------
// Understanding a price without ever losing one.
//
// The tool this replaces validated prices at the point it EMITTED them, which
// meant a price it could not parse simply vanished: five of seven perfectly
// ordinary formats disappeared between the field and the markup, and its editor
// could not express a currency at all. Nobody was told. The operator typed a
// real number and got silence.
//
// So two rules, and they are the whole module.
//
// FIRST, `raw` IS ALWAYS KEPT, byte for byte, whatever happens. Parsing is an
// interpretation laid alongside what the operator typed, never a replacement
// for it. "Call for pricing" is a legitimate answer to what something costs and
// survives here intact; it simply produces no Offer.
//
// SECOND, UNDERSTANDING IS A FACT WITH A VALUE OF ITS OWN. `ok` says whether
// this was understood, and an Offer needs a number of some kind — so
// `ok === false` means no Offer is emitted rather than an Offer emitted with a
// hole in it. An empty commercial claim is worse than none.
// ---------------------------------------------------------------------------

/** What a typed price turned out to mean. `raw` survives regardless. */
export interface ParsedPrice {
  /** Exactly what was typed. Never normalised, never trimmed away. */
  raw: string;
  /** ISO 4217, when a symbol or code identified one. */
  currency?: string;
  /** A single price. Mutually exclusive with min/max. */
  amount?: number;
  /** A range: "$800–$1,500". */
  min?: number;
  max?: number;
  /** "From $800", "starting at $800" — a floor, not a price. */
  from?: boolean;
  /** What it is per, when said: "/yr", "per panel". Kept as written. */
  unit?: string;
  /** Whether a number was recovered at all. Gates Offer emission. */
  ok: boolean;
  /**
   * Several numbers, and no way to tell which one is the price.
   *
   * Distinct from `ok: false` meaning "no number here at all", because the two
   * need different words in the UI: one says "kept as written", the other says
   * "which of these is it?". Coating prices arrive from intake as a sentence
   * listing several tiers with their warranty terms — of the shape "N year
   * from <price>, M year from <price>" — and this module confidently returned
   * N dollars, the first number in the string, which was a warranty term, and
   * published it as an AggregateOffer lowPrice. A wrong price on a client's
   * site is worse than no price, and far worse than a question.
   */
  ambiguous?: boolean;
}

const SYMBOLS: Record<string, string> = {
  "$": "USD", "US$": "USD", "usd": "USD",
  "£": "GBP", "gbp": "GBP",
  "€": "EUR", "eur": "EUR",
  "C$": "CAD", "cad": "CAD",
  "A$": "AUD", "aud": "AUD",
};

const FROM_WORDS = /\b(from|starting at|starts at|as low as|min(?:imum)?)\b/i;

/**
 * The two numbers on either side of a range separator.
 *
 * Captures the PAIR rather than merely proving a separator is present. The
 * short gap allows the currency symbol and space people put on the second end
 * ("$800 – $1,500") without letting a whole clause in between two unrelated
 * numbers count as a range.
 */
const RANGE_RE = /(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|—|to)\s*[^\d]{0,3}(\d[\d,]*(?:\.\d+)?)/gi;

/** A currency symbol immediately before a number — the writer saying "money". */
const CURRENCY_BEFORE = /(?:\$|£|€)\s*$/;

/** "1,200" -> 1200, "1.2k" -> 1200, "1200.50" -> 1200.5. */
function toNumber(text: string): number | undefined {
  let s = text.replace(/,/g, "").trim();
  let mult = 1;
  const k = /^([\d.]+)\s*k$/i.exec(s);
  if (k) { s = k[1]; mult = 1000; }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n * mult : undefined;
}

function currencyOf(raw: string): string | undefined {
  // Longest symbols first so "C$" is not read as "$".
  for (const sym of Object.keys(SYMBOLS).sort((a, b) => b.length - a.length)) {
    if (raw.toLowerCase().includes(sym.toLowerCase())) return SYMBOLS[sym];
  }
  return undefined;
}

/**
 * Read a price the way a person wrote it.
 *
 * Deliberately permissive about shape and strict about honesty: anything that
 * yields a number is understood, and anything that does not is kept and marked
 * unparsed rather than quietly dropped or coerced to zero. Zero is a real price
 * and must never be what "we could not tell" looks like.
 */
export function parsePrice(raw: string, defaultCurrency = "USD"): ParsedPrice {
  const text = String(raw ?? "");
  const out: ParsedPrice = { raw: text, ok: false };
  if (!text.trim()) return out;

  const currency = currencyOf(text);
  const from = FROM_WORDS.test(text);

  // Everything that looks like a quantity, in order. The unit suffix is read
  // from what follows the last one.
  const all = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)]
    .map((m) => ({ n: toNumber(m[1] + (m[2] ? "k" : "")), at: m.index ?? 0 }))
    .filter((x): x is { n: number; at: number } => x.n !== undefined);

  if (all.length === 0) return { ...out, currency, from };

  const unitMatch = /(?:\/\s*([a-z]{1,12})|\bper\s+([a-z]{1,12}))/i.exec(text);
  const unit = unitMatch ? (unitMatch[1] ?? unitMatch[2]) : undefined;

  // A RANGE IS DECIDED FIRST, and by capturing the two numbers that actually
  // flank the separator rather than by testing that a separator exists and
  // then picking numbers from elsewhere in the string.
  //
  // Both halves matter. Requiring a separator BETWEEN two digits stops
  // "$1,200" reading as one-to-two-hundred the moment a comma is taken for a
  // dash. Capturing the flanking pair is what makes "2 doors from $800-1500"
  // a range of 800 to 1500 rather than a range of 2 to 800.
  //
  // And it runs BEFORE the currency rule below, because a half-marked range
  // is the common way people write one. Deciding "$500-1500" by counting
  // marked numbers finds exactly one, reads it as a flat price, and publishes
  // five hundred as THE price with the ceiling silently dropped — which is a
  // worse lie than the parse it replaced.
  const ranges = [...text.matchAll(RANGE_RE)];
  if (ranges.length === 1) {
    const a = toNumber(ranges[0][1]);
    const b = toNumber(ranges[0][2]);
    if (a !== undefined && b !== undefined) {
      return { raw: text, currency: currency ?? defaultCurrency, min: Math.min(a, b), max: Math.max(a, b), from, unit, ok: true };
    }
  }
  // Two ranges in one box is two tiers in one box.
  if (ranges.length > 1) return { raw: text, currency, from, unit, ok: false, ambiguous: true };

  // Numbers the writer marked as money. When any exist, ONLY they are
  // candidates: "$1,200 for 2 doors" is twelve hundred dollars for two doors,
  // not a price of two.
  const marked = all.filter((x) => CURRENCY_BEFORE.test(text.slice(0, x.at)));
  const nums = (marked.length ? marked : all).map((x) => x.n);

  // More than one candidate and no separator saying they are the ends of a
  // range: this is a sentence listing several prices, or a sentence in which
  // only some of the numbers are money. Taking the first one is how a
  // three-year warranty became a three-dollar offer. Say so instead.
  if (nums.length > 1) {
    return { raw: text, currency, from, unit, ok: false, ambiguous: true };
  }
  return { raw: text, currency: currency ?? defaultCurrency, amount: nums[0], from, unit, ok: true };
}

/**
 * Why no Offer will be published for this, in the operator's words.
 *
 * Two different problems need two different sentences. "Kept as written" tells
 * somebody who typed "Call for pricing" that nothing is wrong; it would tell
 * somebody who typed three prices in one box that nothing is wrong either,
 * which is the opposite of true.
 */
export function priceProblem(p: ParsedPrice): string {
  if (p.ok || !p.raw.trim()) return "";
  return p.ambiguous
    ? "several numbers — put one price per tier"
    : "kept, not a number";
}

/** One line a human can check: what we think they meant. Empty when unparsed. */
export function describePrice(p: ParsedPrice): string {
  if (!p.ok) return ""; // covers `ambiguous`, which is a kind of not-understood
  const money = (n: number) =>
    new Intl.NumberFormat(undefined, { style: "currency", currency: p.currency ?? "USD", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
  const body = p.min !== undefined && p.max !== undefined ? `${money(p.min)} – ${money(p.max)}` : money(p.amount ?? 0);
  return `${p.from ? "from " : ""}${body}${p.unit ? ` per ${p.unit}` : ""}`;
}

/**
 * The offer node this price justifies — and nothing it does not.
 *
 * A range is never collapsed to a single `price`, because schema.org's price is
 * one number and quoting the floor as the price tells a customer something
 * untrue. It becomes an AggregateOffer with lowPrice and highPrice, which is the
 * shape schema.org defines for it; `priceRange` is a property of LocalBusiness
 * — only LocalBusiness — and does not exist on Offer at all. "From $800" is the
 * same shape with no ceiling.
 *
 * Returns null when nothing is emittable, so the caller omits the offer rather
 * than building an empty one.
 */
export function offerFields(
  p: ParsedPrice,
): { "@type": "Offer" | "AggregateOffer"; price?: string; lowPrice?: string; highPrice?: string; priceCurrency: string } | null {
  if (!p.ok) return null;
  const cur = p.currency ?? "USD";
  // priceRange's domain is LocalBusiness and nothing else — not Organization,
  // and certainly not Offer. So a range becomes an AggregateOffer with
  // lowPrice and highPrice, the shape schema.org actually defines for
  // "somewhere between these two". Stated exactly because a comment asserting
  // a wider domain is what licenses the next person to hang priceRange off the
  // Organization branch, where it is meaningless.
  if (p.min !== undefined && p.max !== undefined) {
    return { "@type": "AggregateOffer", lowPrice: String(p.min), highPrice: String(p.max), priceCurrency: cur };
  }
  // "From $800" is a floor and nothing more, which is lowPrice with no ceiling.
  if (p.from && p.amount !== undefined) {
    return { "@type": "AggregateOffer", lowPrice: String(p.amount), priceCurrency: cur };
  }
  if (p.amount !== undefined) return { "@type": "Offer", price: String(p.amount), priceCurrency: cur };
  return null;
}
