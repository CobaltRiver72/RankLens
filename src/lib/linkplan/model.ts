// ---------------------------------------------------------------------------
// The link plan: links planned for a client, month by month, and what became
// of each one.
//
// A planned link is a promise with a price: this page, this anchor, from this
// vendor, this month. The Link Marketplace holds the vendors; this holds the
// purchases, so a month's spend can be read against the budget and every paid
// link can be checked later for whether it is still there and still dofollow.
//
// Pure: types and builders only. Shared by the app and the MCP server.
// ---------------------------------------------------------------------------

import type { Provenance } from "../provenance.ts";
import type { FileRef } from "../placement/types.ts";
import { pointsToCounts, type ListingSide, type PointsTo } from "./gbpListing.ts";

export { POINTS_TO, POINTS_TO_LABEL, POINTS_TO_SHORT, pointsToOf, pointsToCounts } from "./gbpListing.ts";
export type { PointsTo, ListingSide } from "./gbpListing.ts";

/** The anchor types of the Anchors tab, minus the ones nobody plans (empty, other). */
export const PLAN_ANCHOR_TYPES = ["branded", "partial", "exact", "naked", "generic"] as const;
export type PlanAnchorType = (typeof PLAN_ANCHOR_TYPES)[number];

/**
 * Where on the page the link is planned to sit (contract §15.2): LinkMap reads it with the article, to judge the link by where it will be.
 * Optional: unset means "not decided". Set by the owner in the Link Plan, or by Claude through update_link_plan_item.
 */
export const PLANNED_PLACEMENTS = ["article", "sidebar", "footer", "author-bio", "other"] as const;
export type PlannedPlacement = (typeof PLANNED_PLACEMENTS)[number];
export const PLACEMENT_LABEL: Record<PlannedPlacement, string> = { article: "In the article", sidebar: "Sidebar", footer: "Footer", "author-bio": "Author bio", other: "Other" };

/**
 * planned   — decided, not bought
 * ordered   — paid or requested, not yet live
 * live      — the vendor says it is up
 * verified     — fetched and confirmed: a dofollow link that reaches the planned page
 * wrong-target — fetched: a dofollow link to the client, but to a different page
 * lost         — missing from the page, or only nofollow / ugc / sponsored
 * cancelled — not going ahead. Kept, never deleted.
 */
export const LINK_PLAN_STATUSES = ["planned", "ordered", "live", "verified", "wrong-target", "lost", "cancelled"] as const;
export type LinkPlanStatus = (typeof LINK_PLAN_STATUSES)[number];

/** Statuses whose price counts against the month's budget. */
export const SPENDING_STATUSES: readonly LinkPlanStatus[] = ["ordered", "live", "verified", "wrong-target", "lost"];

/** Money spent on an item: ordered or later, or cancelled after it was paid (cancelling doesn't bring paid money back). */
export const isSpent = (i: Pick<LinkPlanItem, "status" | "paidAt">) => SPENDING_STATUSES.includes(i.status) || (i.status === "cancelled" && !!i.paidAt);

export interface PlacementCheck {
  checkedAt: number;
  /** HTTP status of the page. */
  statusCode: number | null;
  /** Whether a link to the client's site was found on it. */
  found: boolean;
  /** verified / wrong-target / lost / unreachable — see checkPlacement in mcp/tools/marketplace.mjs. */
  outcome?: "verified" | "wrong-target" | "lost" | "unreachable";
  /** The best matching link: its href, where it lands after redirects, rel and visible anchor. */
  linkUrl?: string;
  resolvedUrl?: string;
  pointsToTarget?: boolean;
  targetPage?: string;
  anchorMatch?: "exact" | "partial" | "different" | "not-planned";
  rel?: "dofollow" | "nofollow" | "ugc" | "sponsored";
  relRaw?: string;
  anchor?: string;
  /** Every link to the client found on the page (a page can carry several). */
  matches?: number;
  /** What the check was asked to find (FIX 16). Absent on checks made before: a website link. */
  pointsTo?: PointsTo;
  /** The website side, kept separately on a `both` item: a link to the client's site (and to the planned page) was found. */
  site?: { found: boolean; ok: boolean; outcome?: "verified" | "wrong-target" | "lost"; linkUrl?: string; rel?: "dofollow" | "nofollow" | "ugc" | "sponsored"; pointsToTarget?: boolean };
  /** The Google listing side: a link that resolves to the client's own listing, and any listing link to another business. */
  listing?: ListingSide;
  /** What the page really links to, whatever was planned: where a link's Points to is tagged from. */
  detected?: { site: boolean; listing: boolean; suggestedPointsTo?: PointsTo };
  error?: string;
}

export interface LinkPlanItem extends Provenance {
  id: string;
  projectId: string;
  /** yyyy-mm */
  month: string;
  /**
   * What the link points to (FIX 16): a website page, the client's own Google listing, or both. Absent = a website link (every item made before).
   * For `listing`, `targetPage` holds the client's saved listing address; for `website` and `both` it is the website page.
   */
  pointsTo?: PointsTo;
  targetPage: string;
  anchorType: PlanAnchorType;
  anchorText?: string;
  /** Where on the page the link is planned to sit; unset = not decided (contract §15.2). */
  plannedPlacement?: PlannedPlacement;
  /** The Link Marketplace vendor, when bought through one. */
  vendorId?: string;
  vendorDomain?: string;
  price?: number;
  currency?: string;
  status: LinkPlanStatus;
  /** The page the link is on, once known. */
  liveUrl?: string;
  verifiedAt?: number;
  lastCheck?: PlacementCheck;
  /** When the weekly re-check first found the link missing or not dofollow (ms). Cleared when it is back. */
  lostAt?: number;
  /** Is the live page in Google: a DataForSEO site: query at verification, then monthly. unknown when it could not be checked. */
  indexed?: { status: "indexed" | "not-indexed" | "unknown"; method?: string; checkedAt: number };
  /** The work item that tracks this purchase in the Work Plan. */
  workItemId?: string;
  notes?: string;
  /** yyyy-mm-dd: the first day it was seen live (status live or verified). Set once, never moved (placement/results.ts). */
  liveAt?: string;
  // round 7 costs (lib/placement/types.ts PlacementCostFields). Never card or bank details.
  fees?: number;
  /** yyyy-mm-dd */
  paidAt?: string;
  invoiceRef?: string;
  invoice?: FileRef;
  createdAt: number;
  updatedAt: number;
}

export interface LinkBudget extends Provenance {
  /** `${projectId}|${month}` — one budget per client per month. */
  id: string;
  projectId: string;
  month: string;
  amount: number;
  currency: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export const linkBudgetId = (projectId: string, month: string) => `${projectId}|${month}`;

export function linkPlanItemId(projectId: string, dedupeKey: string | undefined, random: () => string): string {
  return dedupeKey ? `lp|${projectId}|${dedupeKey}` : `lp|${random()}`;
}

export interface LinkPlanTotals {
  planned: number;
  committed: number;
  items: number;
  byStatus: Partial<Record<LinkPlanStatus, number>>;
  /** Links not cancelled, by what they point to: the client's Google listing, a website page, or both (FIX 16). */
  byPointsTo: Record<PointsTo, number>;
  /** With a currency asked for: the other currencies items are priced in, left out of the sums (never added together). */
  otherCurrencies?: string[];
}

/**
 * What a month's plan costs, price plus fees (as Link spend and Costs count it): `committed` counts what is spent (ordered or later, or paid and
 * then cancelled), `planned` everything not cancelled plus what was spent. With `currency`, only items in that currency are summed.
 */
export function linkPlanTotals(items: readonly LinkPlanItem[], currency?: string): LinkPlanTotals {
  let planned = 0;
  let committed = 0;
  const byStatus: Partial<Record<LinkPlanStatus, number>> = {};
  const want = currency?.toUpperCase();
  const others = new Set<string>();
  for (const i of items) {
    byStatus[i.status] = (byStatus[i.status] ?? 0) + 1;
    const spent = isSpent(i);
    if (i.status === "cancelled" && !spent) continue;
    const cur = (i.currency || "USD").toUpperCase();
    if (want && cur !== want) {
      if (i.price || i.fees) others.add(cur);
      continue;
    }
    const cost = (i.price ?? 0) + (i.fees ?? 0);
    planned += cost;
    if (spent) committed += cost;
  }
  return { planned, committed, items: items.filter((i) => i.status !== "cancelled").length, byStatus, byPointsTo: pointsToCounts(items), ...(want ? { otherCurrencies: [...others].sort() } : {}) };
}
