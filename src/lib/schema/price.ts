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
}

const SYMBOLS: Record<string, string> = {
  "$": "USD", "US$": "USD", "usd": "USD",
  "£": "GBP", "gbp": "GBP",
  "€": "EUR", "eur": "EUR",
  "C$": "CAD", "cad": "CAD",
  "A$": "AUD", "aud": "AUD",
};

const FROM_WORDS = /\b(from|starting at|starts at|as low as|min(?:imum)?)\b/i;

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
  const nums = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)]
    .map((m) => toNumber(m[1] + (m[2] ? "k" : "")))
    .filter((n): n is number => n !== undefined);

  if (nums.length === 0) return { ...out, currency, from };

  const unitMatch = /(?:\/\s*([a-z]{1,12})|\bper\s+([a-z]{1,12}))/i.exec(text);
  const unit = unitMatch ? (unitMatch[1] ?? unitMatch[2]) : undefined;

  // A range needs a separator BETWEEN two numbers, or "$1,200" reads as a range
  // from 1 to 200 the moment the comma is taken for a dash.
  const ranged = /\d[\d,.]*\s*(?:-|–|—|to)\s*\D{0,3}\d/i.test(text);

  if (ranged && nums.length >= 2) {
    const [a, b] = [nums[0], nums[1]];
    return { raw: text, currency: currency ?? defaultCurrency, min: Math.min(a, b), max: Math.max(a, b), from, unit, ok: true };
  }
  return { raw: text, currency: currency ?? defaultCurrency, amount: nums[0], from, unit, ok: true };
}

/** One line a human can check: what we think they meant. Empty when unparsed. */
export function describePrice(p: ParsedPrice): string {
  if (!p.ok) return "";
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
 * and Organization and does not exist on Offer at all. "From $800" is the same
 * shape with no ceiling.
 *
 * Returns null when nothing is emittable, so the caller omits the offer rather
 * than building an empty one.
 */
export function offerFields(
  p: ParsedPrice,
): { "@type": "Offer" | "AggregateOffer"; price?: string; lowPrice?: string; highPrice?: string; priceCurrency: string } | null {
  if (!p.ok) return null;
  const cur = p.currency ?? "USD";
  // priceRange belongs to LocalBusiness and Organization, NOT to Offer, so a
  // range becomes an AggregateOffer with lowPrice and highPrice — the shape
  // schema.org actually defines for "somewhere between these two".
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
