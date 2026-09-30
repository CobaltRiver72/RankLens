// ---------------------------------------------------------------------------
// Fixed, non-editable modifier vocabulary for the Local grid (see the Local
// round-5 spec, Step 3, and round-6's Part 2 point 3). These are recognized
// as labels on a query — kept as metadata, never bucketed as a service or
// allowed to become a place — never customized per client, unlike
// services/places/competitors which are.
//
// Product brands (3M, XPEL, STEK, SunTek, Fireball) are round-6's addition:
// the client's own db.brand table (src/lib/schema/brands.ts) tags a
// COMPETITOR or the client's own brand name for a different purpose (branded-
// search detection), not these third-party material brands — a query like "3m
// window tinting naples fl" needs "3m" read as a label, not guessed at as a
// place or folded into a service's own name, for every client, not just ones
// who happened to type it into their own brand list.
// ---------------------------------------------------------------------------

export type ModifierCategory = "pricing" | "mobile" | "quality" | "vehicleType" | "brand";

export interface ModifierRule {
  category: ModifierCategory;
  key: string;
  pattern: RegExp;
}

export const LOCAL_MODIFIERS: ModifierRule[] = [
  { category: "pricing", key: "price", pattern: /\bprice\b/i },
  { category: "pricing", key: "cost", pattern: /\bcosts?\b/i },
  { category: "pricing", key: "quote", pattern: /\bquotes?\b/i },
  { category: "pricing", key: "packages", pattern: /\bpackages?\b/i },
  { category: "mobile", key: "mobile", pattern: /\bmobile\b/i },
  { category: "quality", key: "best", pattern: /\bbest\b/i },
  { category: "vehicleType", key: "rv", pattern: /\brv\b/i },
  { category: "vehicleType", key: "boat", pattern: /\bboat\b/i },
  { category: "vehicleType", key: "tesla", pattern: /\btesla\b/i },
  { category: "vehicleType", key: "motorcycle", pattern: /\bmotorcycle\b/i },
  { category: "brand", key: "3m", pattern: /\b3m\b/i },
  { category: "brand", key: "xpel", pattern: /\bxpel\b/i },
  { category: "brand", key: "stek", pattern: /\bstek\b/i },
  { category: "brand", key: "suntek", pattern: /\bsuntek\b/i },
  { category: "brand", key: "fireball", pattern: /\bfireball\b/i },
];

/** The single-word form of every rule above — the guard set matchPlace() uses to keep a modifier word from being read as a place (e.g. "mobile" in "mobile detailing naples fl"). */
export const LOCAL_MODIFIER_WORDS: Set<string> = new Set(LOCAL_MODIFIERS.map((m) => m.key));

export const VEHICLE_TYPE_WORDS: Set<string> = new Set(
  LOCAL_MODIFIERS.filter((m) => m.category === "vehicleType").map((m) => m.key),
);

/** Every LOCAL_MODIFIERS rule that matches `query`, as {category, key} metadata — not consumed for place/service bucketing beyond the matchPlace() guard. */
export function matchModifiers(query: string): { category: ModifierCategory; key: string }[] {
  const hits: { category: ModifierCategory; key: string }[] = [];
  for (const rule of LOCAL_MODIFIERS) if (rule.pattern.test(query)) hits.push({ category: rule.category, key: rule.key });
  return hits;
}
