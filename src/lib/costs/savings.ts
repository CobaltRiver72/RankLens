// ---------------------------------------------------------------------------
// Money saved (docs/COSTS-PLAN.md §4): what the tools RankLens and CloudPush stand in for would cost for a month, against what was spent on the
// matching features.
//
// The comparison table is the owner's: every row has a price (a range where the vendor has tiers), where the price came from and the day it was checked.
// The seeded rows are prices read off review sites on 2026-10-09 and say so: they are not taken from the vendors' own pages.
//
// A saving is NEVER one exact number. It is a range (the cheapest the other tools would cost, to the dearest, less what we spent), per currency, and its
// wording says "about". A row with no way to count its quantity (a per-keyword price with no keyword count) is listed and left out of the total, with why.
//
// Pure.
// ---------------------------------------------------------------------------

import { addMoney, formatMoney, round2, tidyMoney, upperCurrency, type CostItem, type Money } from "./model.ts";

export type ComparisonKind = "ranklens" | "cloudpush";
export type ComparisonPer = "client" | "location" | "keyword" | "flat";
export const COMPARISON_PER: readonly ComparisonPer[] = ["client", "location", "keyword", "flat"];
export const PER_LABEL: Record<ComparisonPer, string> = { client: "per client", location: "per location", keyword: "per keyword", flat: "flat, per month" };

export interface ComparisonRow {
  id: string;
  /** The tool or service RankLens (or a CloudPush platform) stands in for. */
  tool: string;
  kind: ComparisonKind;
  per: ComparisonPer;
  /** The monthly price per unit: low and high (the same number when there is one price). */
  low: number;
  high: number;
  currency: string;
  /** How many units to price. Null: count them (the active clients for per client or per location, the tracked keywords for per keyword, 1 for flat). */
  quantity: number | null;
  /** Which of our costs stand against it: "feature:grid", "vendor:Ahrefs" or "category:publishing". */
  matches: string[];
  /** Which of our features it replaces, in plain words. */
  replaces: string;
  note: string;
  source: string;
  /** yyyy-mm-dd the price was last checked. */
  checkedOn: string | null;
  active: boolean;
  updatedAt: number;
}

const SEEDED_FROM = "Review-site pricing, research of 2026-10-09 (not the vendor's own page): check before you rely on it";

/** The prices the comparison starts from (docs/COSTS-PLAN.md §4). All editable; none is a guess about our own spending. */
export const SEED_COMPARISON: Omit<ComparisonRow, "updatedAt">[] = [
  {
    id: "cmp_brightlocal",
    tool: "BrightLocal",
    kind: "ranklens",
    per: "location",
    low: 39,
    high: 49,
    currency: "USD",
    quantity: null,
    matches: ["feature:rankings-maps", "feature:rankings-finder", "feature:grid", "feature:area"],
    replaces: "Google Maps tracking, the map grid and the shops-nearby list",
    note: "About $39–49 a location a month, by plan.",
    source: SEEDED_FROM,
    checkedOn: "2026-10-09",
    active: true,
  },
  {
    id: "cmp_localfalcon",
    tool: "Local Falcon",
    kind: "ranklens",
    per: "flat",
    low: 199.99,
    high: 199.99,
    currency: "USD",
    quantity: null,
    matches: ["feature:grid"],
    replaces: "The map grid scans",
    note: "Premium plan: $199.99 a month for 63,000 credits.",
    source: SEEDED_FROM,
    checkedOn: "2026-10-09",
    active: true,
  },
  {
    id: "cmp_otterly",
    tool: "Otterly (AI visibility)",
    kind: "ranklens",
    per: "flat",
    low: 189,
    high: 189,
    currency: "USD",
    quantity: null,
    matches: ["feature:ai-visibility"],
    replaces: "AI visibility tracking",
    note: "Standard plan: $189 a month for 100 prompts.",
    source: SEEDED_FROM,
    checkedOn: "2026-10-09",
    active: true,
  },
  {
    id: "cmp_ranktracker",
    tool: "Daily rank tracker",
    kind: "ranklens",
    per: "flat",
    low: 129,
    high: 224,
    currency: "USD",
    quantity: null,
    matches: ["feature:rankings"],
    replaces: "The daily Google rank checks",
    note: "About $129–224 a month for the size of plan that covers our keywords.",
    source: SEEDED_FROM,
    checkedOn: "2026-10-09",
    active: true,
  },
  {
    id: "cmp_agencyanalytics",
    tool: "AgencyAnalytics",
    kind: "ranklens",
    per: "client",
    low: 20,
    high: 25,
    currency: "USD",
    quantity: null,
    matches: ["feature:reports"],
    replaces: "The monthly client reports",
    note: "About $20–25 a client a month.",
    source: SEEDED_FROM,
    checkedOn: "2026-10-09",
    active: true,
  },
];

/** Does a cost item stand against a row? "feature:x" matches a measured feature, "vendor:x" a vendor (any case), "category:x" a category. */
export function itemMatches(item: Pick<CostItem, "feature" | "vendor" | "category">, matches: readonly string[]): boolean {
  for (const m of matches) {
    const i = m.indexOf(":");
    if (i < 0) continue;
    const kind = m.slice(0, i);
    const value = m.slice(i + 1).trim().toLowerCase();
    if (kind === "feature" && item.feature && item.feature.toLowerCase() === value) return true;
    if (kind === "vendor" && item.vendor.toLowerCase() === value) return true;
    if (kind === "category" && item.category.toLowerCase() === value) return true;
  }
  return false;
}

export interface SavingsRowOut {
  id: string;
  tool: string;
  kind: ComparisonKind;
  per: ComparisonPer;
  replaces: string;
  currency: string;
  /** Units priced (clients, locations, keywords or 1); null when it could not be counted. */
  quantity: number | null;
  /** What the other tool would cost for the month, as a range; null when the row could not be priced. */
  wouldCost: { low: number; high: number } | null;
  /** Why the row is not in the total, in plain words. */
  left: string | null;
  source: string;
  checkedOn: string | null;
  note: string;
}

export interface Saved {
  low: number;
  high: number;
}
export interface SavingsReport {
  month: string;
  rows: SavingsRowOut[];
  /** What the other tools would cost for the month: the cheapest and the dearest, per currency. */
  wouldCost: Record<string, Saved>;
  /** What we spent on the matching features, per currency (each cost counted once, however many rows it stands against). */
  spent: Money;
  spentOn: { label: string; vendor: string; amount: number; currency: string; source: "entered" | "measured" }[];
  /** The saving as a range per currency: would-cost less spent. */
  saved: Record<string, Saved>;
  /** The saving in words: "about $400–$650", never one exact figure. */
  text: string;
  /** How old the oldest price is, in days, as of the month's end or today; null when none has a date. */
  oldestCheckDays: number | null;
  note: string;
}

const dayNumber = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

/**
 * "about $400–$650" (or "about $400" when the two ends match once rounded to ten). Spending more than the other tools would cost is never shown as a
 * saving: "none: about $50 more than the other tools", or "from about $50 more to $100 saved" when the range crosses zero.
 */
export function rangeText(r: Record<string, Saved>): string {
  const parts: string[] = [];
  for (const c of Object.keys(r).sort()) {
    const lo = Math.round(r[c].low / 10) * 10;
    const hi = Math.round(r[c].high / 10) * 10;
    const money = (n: number) => formatMoney({ [c]: n });
    if (hi < 0) parts.push(lo === hi ? `none: about ${money(-hi)} more than the other tools` : `none: about ${money(-hi)}–${money(-lo)} more than the other tools`);
    else if (lo < 0) parts.push(`from about ${money(-lo)} more to ${money(hi)} saved`);
    else parts.push(lo === hi ? `about ${money(lo)}` : `about ${money(lo)}–${money(hi)}`);
  }
  return parts.length ? parts.join(" + ") : "nothing to compare yet";
}

/**
 * The savings for a month.
 * @param items       everything that cost something that month (typed and measured)
 * @param clientCount the active clients that month (prices per client or per location)
 * @param keywordCount the tracked keywords, when known (prices per keyword)
 */
export function computeSavings(o: { month: string; rows: readonly ComparisonRow[]; items: readonly CostItem[]; clientCount: number; keywordCount?: number | null; today?: string }): SavingsReport {
  // A month still running has only some of its spending: the other tools' monthly prices are counted for the same days, not for the whole month.
  const [y, m] = o.month.split("-").map(Number);
  const monthDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysSoFar = o.today && o.today.slice(0, 7) === o.month ? Math.min(monthDays, Number(o.today.slice(8, 10))) : monthDays;
  const share = daysSoFar / monthDays;
  const rows: SavingsRowOut[] = [];
  const priced: ComparisonRow[] = [];
  const would: Record<string, Saved> = {};
  for (const r of o.rows) {
    if (!r.active) continue;
    const cur = upperCurrency(r.currency);
    const auto = r.per === "flat" ? 1 : r.per === "keyword" ? (o.keywordCount ?? null) : o.clientCount;
    const quantity = r.quantity ?? auto;
    const base = { id: r.id, tool: r.tool, kind: r.kind, per: r.per, replaces: r.replaces, currency: cur, source: r.source, checkedOn: r.checkedOn, note: r.note };
    if (quantity === null || !(quantity > 0)) {
      rows.push({ ...base, quantity: quantity ?? null, wouldCost: null, left: r.per === "keyword" ? "no keyword count to price it by: set a quantity on the row" : r.quantity === 0 || quantity === 0 ? "no active clients this month" : "could not be counted" });
      continue;
    }
    const low = round2(Math.min(r.low, r.high) * quantity * share);
    const high = round2(Math.max(r.low, r.high) * quantity * share);
    rows.push({ ...base, quantity, wouldCost: { low, high }, left: null });
    priced.push(r);
    const t = (would[cur] ??= { low: 0, high: 0 });
    t.low = round2(t.low + low);
    t.high = round2(t.high + high);
  }
  // What we spent on what those tools replace: each cost counted once.
  const spent: Money = {};
  const spentOn: SavingsReport["spentOn"] = [];
  const matches = priced.flatMap((r) => r.matches);
  for (const i of o.items) {
    if (!matches.length || !itemMatches(i, matches)) continue;
    addMoney(spent, i.currency, i.amount);
    spentOn.push({ label: i.label, vendor: i.vendor, amount: round2(i.amount), currency: i.currency, source: i.source });
  }
  const saved: Record<string, Saved> = {};
  for (const c of Object.keys(would)) {
    const s = spent[c] ?? 0;
    saved[c] = { low: round2(would[c].low - s), high: round2(would[c].high - s) };
  }
  let oldest: number | null = null;
  const ref = o.today ?? `${o.month}-28`;
  for (const r of priced) if (r.checkedOn) oldest = Math.max(oldest ?? 0, dayNumber(ref) - dayNumber(r.checkedOn));
  return {
    month: o.month,
    rows,
    wouldCost: Object.fromEntries(Object.entries(would).map(([c, v]) => [c, { low: round2(v.low), high: round2(v.high) }])),
    spent: tidyMoney(spent),
    spentOn,
    saved,
    text: rangeText(saved),
    oldestCheckDays: oldest,
    note: `A range, not an exact figure: the other tools' prices come from review sites and change, and a row marked as left out is not counted. Our own spend is only what RankLens measured or you entered.${share < 1 ? ` The month is still running: the other tools are priced for its first ${daysSoFar} of ${monthDays} days, as our spending so far is.` : ""}`,
  };
}
