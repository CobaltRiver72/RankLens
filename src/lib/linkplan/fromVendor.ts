// Planning a link from a Link Marketplace vendor: the pure parts, shared by the app (Marketplace → Plan a link) and the MCP
// (create_link_plan_item with a vendor). No Dexie, no React: the rules about which price a vendor offers, what currency it is in,
// where a price came from, and whether one more link puts the month over its budget.

import type { LinkPlanItem, LinkPlanStatus } from "./model.ts";
import { linkPlanTotals } from "./model.ts";

/** The price fields of a vendor that matter here (a LinkVendor satisfies it). */
export interface VendorPrices {
  domain?: string;
  minPrice?: number;
  avgPrice?: number;
  medianPrice?: number;
  /** 3 letters when a price sheet said so; absent means dollars. */
  priceCurrency?: string;
}

export type PriceKey = "min" | "avg" | "median";

export interface PriceOption {
  key: PriceKey;
  label: string;
  amount: number;
  currency: string;
}

const OPTION_LABEL: Record<PriceKey, string> = { min: "Lowest price", avg: "Average price", median: "Median price" };

/** A vendor's currency: the one its prices came in, else dollars. */
export const vendorCurrency = (v: Pick<VendorPrices, "priceCurrency">): string => (/^[A-Za-z]{3}$/.test(v.priceCurrency ?? "") ? (v.priceCurrency as string).toUpperCase() : "USD");

/** The prices a vendor has on file, lowest first. A price of 0 or a missing one is not an option. */
export function vendorPriceOptions(v: VendorPrices): PriceOption[] {
  const currency = vendorCurrency(v);
  const out: PriceOption[] = [];
  const add = (key: PriceKey, amount: number | undefined) => {
    if (amount != null && Number.isFinite(amount) && amount > 0) out.push({ key, label: OPTION_LABEL[key], amount, currency });
  };
  add("min", v.minPrice);
  add("avg", v.avgPrice);
  add("median", v.medianPrice);
  return out;
}

/** What the app and the MCP both fill in when no price is given: the lowest price, else the average (the rule that was always used). */
export function defaultPriceOption(v: VendorPrices): PriceOption | undefined {
  const all = vendorPriceOptions(v);
  return all.find((o) => o.key === "min") ?? all.find((o) => o.key === "avg");
}

export interface VendorPrefill {
  vendorDomain: string;
  /** The price to start the form on: the chosen option, or none when the vendor has no price on file. */
  price?: number;
  /** The price's currency; unset when there is no price (the form then uses the month's budget currency). */
  currency?: string;
  /** Which option the price is. */
  priceKey?: PriceKey;
  /** Where the price came from, in words. Null when there is none. */
  priceSource: string | null;
  /** Every option, for a choice. */
  options: PriceOption[];
}

const sourceText = (domain: string | undefined, o: PriceOption) => `${domain ? `${domain}'s ` : "The vendor's "}${o.label.toLowerCase()} in the Link Marketplace (${o.currency} ${o.amount})`;

/** The Plan a link form's starting values for a vendor: its domain and the chosen price option (the lowest by default). */
export function vendorPrefill(v: VendorPrices & { domain: string }, choice?: PriceKey): VendorPrefill {
  const options = vendorPriceOptions(v);
  const picked = (choice && options.find((o) => o.key === choice)) || defaultPriceOption(v) || options[0];
  return {
    vendorDomain: v.domain.trim().toLowerCase(),
    ...(picked ? { price: picked.amount, currency: picked.currency, priceKey: picked.key } : {}),
    priceSource: picked ? sourceText(v.domain, picked) : null,
    options,
  };
}

export interface PriceFill {
  price: number | undefined;
  currency: string;
  /** Where the price came from: "given" (typed or sent by the caller), "marketplace" (the vendor's price on file) or "none". */
  from: "given" | "marketplace" | "none";
  /** One sentence saying so. Null when it was given. */
  note: string | null;
}

/**
 * The price and currency a planned link gets. A price that was given is kept, with the currency given with it (default USD). With none
 * given, the vendor's lowest price (else its average) is filled in the vendor's own currency, and the note says so. No vendor price and none
 * given: no price, and the note says the vendor has none on file.
 */
export function vendorPriceFill(vendor: VendorPrices | null | undefined, given: { price?: number | null; currency?: string | null }): PriceFill {
  const typedCurrency = /^[A-Za-z]{3}$/.test(given.currency ?? "") ? (given.currency as string).toUpperCase() : "USD";
  if (given.price != null) return { price: given.price, currency: typedCurrency, from: "given", note: null };
  if (!vendor) return { price: undefined, currency: typedCurrency, from: "none", note: null };
  const o = defaultPriceOption(vendor);
  if (!o) return { price: undefined, currency: typedCurrency, from: "none", note: `${vendor.domain ?? "The vendor"} has no price in the Link Marketplace, so none was filled in.` };
  return { price: o.amount, currency: o.currency, from: "marketplace", note: `No price was given: filled in from the Link Marketplace, ${sourceText(vendor.domain, o)}.` };
}

// ---------------------------------------------------------------------------
// The month's budget, with one more link on it
// ---------------------------------------------------------------------------

export interface BudgetCheck {
  /**
   * no-budget: the month has none set. other-currency: the new link's price is not in the budget's currency, so it cannot be added to the
   * total. ok: the month stays inside its budget. over: it goes over.
   */
  state: "no-budget" | "other-currency" | "ok" | "over";
  currency: string;
  budget: number | null;
  /** Everything planned this month so far (not cancelled), price plus fees, in the budget's currency. */
  planned: number;
  /** What is left before this link: the budget less everything planned. Null without a budget. May be negative. */
  left: number | null;
  /** What is left after this link. Null without a budget, or when the link is in another currency. */
  leftAfter: number | null;
  /** How far over the budget the month ends up. 0 unless state is "over" (it can already be over before this link: that counts). */
  over: number;
}

/**
 * Does one more link fit the month's budget? `items` are the client's planned links for that month, `budget` the month's budget (or none).
 * Only links in the budget's currency are added up, as the Link Plan budget card does. A price in another currency is never added in: the
 * answer is "other-currency", and the caller says so instead of guessing a rate.
 */
export function budgetCheck(items: readonly LinkPlanItem[], budget: { amount: number; currency?: string } | null | undefined, price: number | null | undefined, currency?: string | null): BudgetCheck {
  const cur = (budget?.currency || "USD").toUpperCase();
  const planned = linkPlanTotals(items, cur).planned;
  if (!budget) return { state: "no-budget", currency: cur, budget: null, planned, left: null, leftAfter: null, over: 0 };
  const left = budget.amount - planned;
  const add = price ?? 0;
  if (add > 0 && (currency || "USD").toUpperCase() !== cur) return { state: "other-currency", currency: cur, budget: budget.amount, planned, left, leftAfter: null, over: Math.max(0, -left) };
  const leftAfter = left - add;
  return { state: leftAfter < 0 ? "over" : "ok", currency: cur, budget: budget.amount, planned, left, leftAfter, over: Math.max(0, -leftAfter) };
}

// ---------------------------------------------------------------------------
// "Planned for <client> · <month>" on a vendor's row
// ---------------------------------------------------------------------------

const VERB: Partial<Record<LinkPlanStatus, string>> = { planned: "Planned for", ordered: "Ordered for", live: "Live for", verified: "Live for", "wrong-target": "Wrong target for", lost: "Lost for" };

type Planned = Pick<LinkPlanItem, "projectId" | "month" | "status" | "createdAt" | "vendorId" | "vendorDomain">;

/**
 * An index of the links planned through vendors, for a table of thousands of vendors: ask it for one vendor and get that vendor's links
 * (by its id, or by its domain for a link that was planned before the vendor was added), newest first, never the cancelled ones.
 */
export function planItemsByVendor<T extends Planned>(items: readonly T[]): (vendor: { id: string; domain: string }) => T[] {
  const byId = new Map<string, T[]>();
  const byDomain = new Map<string, T[]>();
  const push = (m: Map<string, T[]>, k: string, i: T) => m.set(k, [...(m.get(k) ?? []), i]);
  for (const i of items) {
    if (i.status === "cancelled") continue;
    if (i.vendorId) push(byId, i.vendorId, i);
    else if (i.vendorDomain) push(byDomain, i.vendorDomain.trim().toLowerCase(), i);
  }
  return (v) => {
    const hit = [...(byId.get(v.id) ?? []), ...(byDomain.get(v.domain.trim().toLowerCase()) ?? [])];
    return hit.length > 1 ? hit.sort((a, b) => b.createdAt - a.createdAt) : hit;
  };
}

/** The line under a vendor's domain: "Planned for SoFlo Suds · Oct 2026", with "+ N more" when several. Null when nothing is planned through it. */
export function plannedForLine<T extends Planned>(planned: readonly T[], clientName: (projectId: string) => string, monthName: (month: string) => string): string | null {
  const first = planned[0];
  if (!first) return null;
  const verb = VERB[first.status] ?? "Planned for";
  const more = planned.length > 1 ? ` + ${planned.length - 1} more` : "";
  return `${verb} ${clientName(first.projectId)} · ${monthName(first.month)}${more}`;
}
