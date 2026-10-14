// ---------------------------------------------------------------------------
// Round 7 §2: what links and releases cost, and what that bought.
//
//   committed — ordered or later (the Link Plan's SPENDING_STATUSES): the
//               money is promised whether or not the link survives
//   paid      — a paid date is on record
//   verified  — the last check found it live, dofollow, on the planned page
//
// Cost per verified link comes two ways, both shown:
//   all-in:        every committed dollar ÷ links verified now — what one
//                  working link really cost, lost and wrong-target ones included
//   verified-only: what the verified links themselves cost ÷ their number
// Money is summed per currency, never across currencies.
//
// Pure. Shared by the app (Link spend view) and the MCP (placement_report).
// ---------------------------------------------------------------------------

import type { LinkBudget, LinkPlanItem } from "../linkplan/model.ts";
import { isSpent } from "../linkplan/model.ts";
import type { PrRelease } from "./types.ts";

export type Money = Record<string, number>;

const round2 = (n: number) => Math.round(n * 100) / 100;
const add = (m: Money, currency: string | undefined, n: number) => {
  if (!n) return;
  const c = (currency || "USD").toUpperCase();
  m[c] = round2((m[c] ?? 0) + n);
};

/** An item's cost: price plus fees. */
export function itemCost(i: Pick<LinkPlanItem, "price" | "fees">): number {
  return round2((i.price ?? 0) + (i.fees ?? 0));
}

/** Ordered or later, or paid and then cancelled: a cancelled link's paid money stays spent (lib/linkplan/model.ts isSpent). */
export const isCommitted = (i: Pick<LinkPlanItem, "status" | "paidAt">) => isSpent(i);
export const isVerified = (i: Pick<LinkPlanItem, "status" | "lastCheck">) => i.status === "verified" && (!i.lastCheck || i.lastCheck.outcome === undefined || i.lastCheck.outcome === "verified");

export interface SpendSummary {
  items: number;
  committed: Money;
  paid: Money;
  /** Committed but no paid date yet. */
  unpaid: Money;
  verifiedLinks: number;
  lostOrWrong: number;
  /** Committed ÷ verified, per currency; null with no verified link. */
  costPerVerifiedAllIn: Money | null;
  /** What the verified links cost ÷ their number. */
  costPerVerifiedOnly: Money | null;
}

export function spendSummary(items: readonly LinkPlanItem[]): SpendSummary {
  const committed: Money = {};
  const paid: Money = {};
  const unpaid: Money = {};
  const verifiedCost: Money = {};
  let verified = 0;
  let lostOrWrong = 0;
  for (const i of items) {
    if (!isCommitted(i)) continue;
    const c = itemCost(i);
    add(committed, i.currency, c);
    if (i.paidAt) add(paid, i.currency, c);
    else add(unpaid, i.currency, c);
    if (isVerified(i)) {
      verified++;
      add(verifiedCost, i.currency, c);
    }
    if (i.status === "lost" || i.status === "wrong-target") lostOrWrong++;
  }
  const per = (m: Money): Money | null => (verified ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, round2(v / verified)])) : null);
  return {
    items: items.filter(isCommitted).length,
    committed,
    paid,
    unpaid,
    verifiedLinks: verified,
    lostOrWrong,
    costPerVerifiedAllIn: per(committed),
    costPerVerifiedOnly: per(verifiedCost),
  };
}

export interface MonthBudget {
  month: string;
  budget: { amount: number; currency: string } | null;
  committed: Money;
  paid: Money;
  /** Budget minus committed, in the budget's currency; null with no budget. */
  remaining: number | null;
  overBudget: boolean;
}

/** Budget vs committed vs paid, per month, for one client. */
export function budgetByMonth(items: readonly LinkPlanItem[], budgets: readonly LinkBudget[]): MonthBudget[] {
  const months = [...new Set([...items.map((i) => i.month), ...budgets.map((b) => b.month)])].sort();
  return months.map((month) => {
    const s = spendSummary(items.filter((i) => i.month === month));
    const b = budgets.find((x) => x.month === month) ?? null;
    const cur = (b?.currency || "USD").toUpperCase();
    const spent = s.committed[cur] ?? 0;
    return {
      month,
      budget: b ? { amount: b.amount, currency: cur } : null,
      committed: s.committed,
      paid: s.paid,
      remaining: b ? round2(b.amount - spent) : null,
      overBudget: b ? spent > b.amount : false,
    };
  });
}

export interface SpendRow extends SpendSummary {
  key: string;
}

/** The same summary per vendor (by vendor domain) or per client (by projectId). */
export function spendBy(items: readonly LinkPlanItem[], by: "vendor" | "project"): SpendRow[] {
  const groups = new Map<string, LinkPlanItem[]>();
  for (const i of items) {
    const key = by === "vendor" ? i.vendorDomain || "(no vendor)" : i.projectId;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.entries()]
    .map(([key, rows]) => ({ key, ...spendSummary(rows) }))
    .filter((r) => r.items > 0)
    .sort((a, b) => sumMoney(b.committed) - sumMoney(a.committed) || a.key.localeCompare(b.key));
}

/** For sorting only — never shown as a total across currencies. */
const sumMoney = (m: Money) => Object.values(m).reduce((a, b) => a + b, 0);

/**
 * What a month's press releases cost to distribute: sent or later, ONE per client and month (the version chain). Two sent versions of the same
 * release are one distribution: the newest version with a cost counts, not both ($300, not $600).
 */
export function prSpend(releases: readonly PrRelease[]): Money {
  const out: Money = {};
  const newest = new Map<string, PrRelease>();
  for (const r of releases) {
    if (!["sent", "published"].includes(r.status) || !r.distribution?.cost) continue;
    const k = `${r.projectId}|${r.month}`;
    const cur = newest.get(k);
    if (!cur || r.version > cur.version) newest.set(k, r);
  }
  for (const r of newest.values()) add(out, r.distribution?.currency, r.distribution?.cost ?? 0);
  return out;
}

export function formatMoney(m: Money | null | undefined): string {
  if (!m || !Object.keys(m).length) return "—";
  return Object.entries(m)
    .map(([c, v]) => `${c === "USD" ? "$" : `${c} `}${v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`)
    .join(" + ");
}

/** A card number or bank account never goes on record (plan §0): an invoice reference must not look like one. */
export function looksLikePaymentDetails(s: string): boolean {
  const digits = s.replace(/[\s-]/g, "");
  if (/^\d{13,19}$/.test(digits) && luhn(digits)) return true;
  if (isIban(s)) return true;
  return false;
}

/**
 * IBAN lengths by country (ISO 13616 registry). A real IBAN is one of these countries at exactly its length AND passes the mod-97
 * check. The shape alone (two letters, two digits, letters and digits) also matches ordinary order numbers, e.g. a Legiit order
 * "LE1791928667553670", which is why the shape is never enough.
 */
const IBAN_LENGTH: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22,
  DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28,
  IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24,
  ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24, SC: 31,
  SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

/** A real IBAN: a known country, that country's length, and the mod-97 checksum (the remainder is 1). */
export function isIban(raw: string): boolean {
  const s = raw.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return false;
  if (IBAN_LENGTH[s.slice(0, 2)] !== s.length) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}
function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}
