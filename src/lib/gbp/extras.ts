// ---------------------------------------------------------------------------
// The Business Profile extras on Local (spam listings, the review race, competitors' posts and photos, the profile checklist, reviews from
// other sites): who the client is compared with, what each paid read is and costs, and the two monthly switches.
//
// MONEY (the standing rule): every read has a price shown first. `plan*` is that price and buys nothing. The review race and the posts and
// photos have a monthly switch each, OFF until the owner turns it on with the monthly cost shown. Reads reuse what GBP tracking and the map
// checks already stored: a business read in the last 25 days (by anything) is not bought again, and the 12-month history of reviews is bought
// ONCE per business, then only what is new.
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

import { BUSINESS_DATA, postsCost, reviewsCost, usd } from "../dataforseo/prices.ts";
import type { MapsCheckLike } from "./types.ts";
import { isOwnFamily, type GbpIdentity } from "./compare.ts";

export const DAY_MS = 86_400_000;

/** The client is compared with this many rivals: the businesses that hold the top of the Maps results on its main keywords. */
export const RACE_RIVALS = 3;
/** The months the review race and the posts count look back. */
export const RACE_MONTHS = 12;
/** Reviews read the first time a business is read (newest first): enough for 12 months of an active shop. */
export const REVIEWS_BACKFILL_DEPTH = 300;
/** Reviews read each month after that. */
export const REVIEWS_MONTHLY_DEPTH = 60;
/** Posts read the first time, and each month after that. */
export const POSTS_BACKFILL_DEPTH = 100;
export const POSTS_MONTHLY_DEPTH = 30;
/** Reviews asked of `extended_reviews` (Google plus the sites it shows): two pages of 20. */
export const OTHER_SITES_DEPTH = 40;
/** A business read this recently, by any read, is not bought again. */
export const FRESH_DAYS = 25;
/** The monthly switches run this often. */
export const MONTH_EVERY_DAYS = 30;

export type ExtrasFeature = "reviews" | "posts";
export const EXTRAS_FEATURES: readonly ExtrasFeature[] = ["reviews", "posts"];
export const FEATURE_LABEL: Record<ExtrasFeature | "other-sites", string> = { reviews: "Review race", posts: "Posts and photos", "other-sites": "Reviews from other sites" };

export interface ExtrasSwitch {
  on: boolean;
  since: number | null;
}
export const normalizeSwitch = (s: Partial<ExtrasSwitch> | null | undefined): ExtrasSwitch => ({ on: !!s?.on, since: s?.on && typeof s.since === "number" ? s.since : null });

// --- who is compared ----------------------------------------------------------------------------------------------------------

export interface Rival {
  cid: string;
  name: string;
  domain: string | null;
  /** On how many of the main keywords it is in the top 3 / the top 10 of the newest Maps check. */
  top3: number;
  top10: number;
  /** Its average place over the main keywords (a keyword it is not in counts as 11). */
  avgRank: number;
  keywords: number;
}

/**
 * The rivals on the client's main keywords: the businesses (never the client) that hold the top of the newest Maps check of each. Ordered by
 * the keywords it is in the top 3 of, then the top 10, then its average place. `keywords`: the main keywords' queries (lower case); empty =
 * every keyword that has a check.
 */
export function pickRivals(checks: readonly MapsCheckLike[], identity: GbpIdentity, keywords: readonly string[] = [], n = RACE_RIVALS): { rivals: Rival[]; keywords: string[] } {
  const want = new Set(keywords.map((k) => k.toLowerCase().trim()).filter(Boolean));
  const newest = new Map<string, MapsCheckLike>();
  for (const c of checks) {
    const k = c.keyword.toLowerCase().trim();
    if (want.size && !want.has(k)) continue;
    const cur = newest.get(k);
    if (!cur || c.checkedAt > cur.checkedAt) newest.set(k, c);
  }
  const used = [...newest.keys()];
  const by = new Map<string, { cid: string; name: string; domain: string | null; top3: number; top10: number; ranks: number[] }>();
  for (const c of newest.values()) {
    const seen = new Set<string>();
    for (const it of [...c.items].sort((a, b) => (a.rankGroup ?? 99) - (b.rankGroup ?? 99))) {
      if (it.type !== "maps" || it.rankGroup == null || it.rankGroup > 10 || !it.cid || isOwnFamily(it, identity) || seen.has(it.cid)) continue;
      seen.add(it.cid);
      const e = by.get(it.cid) ?? { cid: it.cid, name: it.title ?? it.domain ?? it.cid, domain: it.domain ? String(it.domain).replace(/^www\./, "") : null, top3: 0, top10: 0, ranks: [] };
      e.top10++;
      if (it.rankGroup <= 3) e.top3++;
      e.ranks.push(it.rankGroup);
      by.set(it.cid, e);
    }
  }
  const total = used.length;
  const rivals = [...by.values()]
    .map((e): Rival => ({ cid: e.cid, name: e.name, domain: e.domain, top3: e.top3, top10: e.top10, keywords: total, avgRank: Math.round(((e.ranks.reduce((a, b) => a + b, 0) + (total - e.ranks.length) * 11) / Math.max(1, total)) * 10) / 10 }))
    .sort((a, b) => b.top3 - a.top3 || b.top10 - a.top10 || a.avgRank - b.avgRank || a.name.localeCompare(b.name))
    .slice(0, n);
  return { rivals, keywords: used };
}

// --- what each read is and costs --------------------------------------------------------------------------------------------

/** What is known about a business before a read: from the stores, never from a call. */
export interface ReadState {
  cid: string;
  name: string;
  isYou?: boolean;
  /** Reviews it has on Google (the Maps check's count), for sizing the first read. */
  reviewsTotal?: number | null;
  /** Reviews stored, and the oldest one's time. */
  stored?: number;
  oldestReviewAt?: number | null;
  /** When each read last succeeded (ms), by anything (this feature or GBP tracking). */
  reviewsAt?: number | null;
  profileAt?: number | null;
  postsAt?: number | null;
  /** The 12-month read was already made for this business (this feature's own log). */
  reviewsBackfilled?: boolean;
  postsBackfilled?: boolean;
}

export interface PlanItem {
  cid: string;
  name: string;
  action: "read" | "skip";
  /** What would be read: reviews (depth), a profile (photos) and posts (depth). */
  reads: { kind: "reviews" | "profile" | "posts" | "other-sites"; depth?: number; usd: number; first?: boolean }[];
  usd: number;
  reason?: string;
}

export interface ReadPlan {
  feature: ExtrasFeature | "other-sites";
  label: string;
  items: PlanItem[];
  /** The most this read costs, list price (USD). */
  usd: number;
  /** What the same read costs each month once the first one is made. */
  monthlyUsd: number;
  /** What the first read costs beyond a month's (the 12-month history, bought once). */
  firstExtraUsd: number;
  businesses: number;
  reading: number;
}

const fresh = (at: number | null | undefined, now: number) => at != null && now - at < FRESH_DAYS * DAY_MS;

/** Do the stored reviews already reach back RACE_MONTHS, or is every review of the business stored. */
export const reviewsCoverTwelveMonths = (s: ReadState, now: number): boolean => (s.oldestReviewAt != null && now - s.oldestReviewAt >= RACE_MONTHS * 30 * DAY_MS) || (s.reviewsTotal != null && (s.stored ?? 0) >= s.reviewsTotal && (s.stored ?? 0) > 0);

/** Depth of the reviews read of one business: the 12-month history once, then a month's worth. */
export function reviewsDepth(s: ReadState, now: number): { depth: number; first: boolean } {
  if (s.reviewsBackfilled || reviewsCoverTwelveMonths(s, now)) return { depth: REVIEWS_MONTHLY_DEPTH, first: false };
  const need = s.reviewsTotal != null ? Math.ceil(Math.max(REVIEWS_MONTHLY_DEPTH, s.reviewsTotal) / 10) * 10 : REVIEWS_BACKFILL_DEPTH;
  return { depth: Math.min(REVIEWS_BACKFILL_DEPTH, need), first: true };
}

export function planReviews(states: readonly ReadState[], now: number): ReadPlan {
  const items = states.map((s): PlanItem => {
    const { depth, first } = reviewsDepth(s, now);
    if (fresh(s.reviewsAt, now) && !first) return { cid: s.cid, name: s.name, action: "skip", reads: [], usd: 0, reason: "its reviews were read in the last 25 days" };
    const cost = reviewsCost(depth);
    return { cid: s.cid, name: s.name, action: "read", reads: [{ kind: "reviews", depth, usd: cost, first }], usd: cost };
  });
  const monthly = states.length * reviewsCost(REVIEWS_MONTHLY_DEPTH);
  const total = usd(items.reduce((n, i) => n + i.usd, 0));
  const firstExtra = usd(items.reduce((n, i) => n + (i.reads[0]?.first ? Math.max(0, i.usd - reviewsCost(REVIEWS_MONTHLY_DEPTH)) : 0), 0));
  return { feature: "reviews", label: FEATURE_LABEL.reviews, items, usd: total, monthlyUsd: usd(monthly), firstExtraUsd: firstExtra, businesses: states.length, reading: items.filter((i) => i.action === "read").length };
}

export function planPosts(states: readonly ReadState[], now: number): ReadPlan {
  const items = states.map((s): PlanItem => {
    const first = !s.postsBackfilled;
    const depth = first ? POSTS_BACKFILL_DEPTH : POSTS_MONTHLY_DEPTH;
    const reads: PlanItem["reads"] = [];
    // The profile (its photo count) and the posts are read apart; each is skipped when something read it lately.
    if (!fresh(s.profileAt, now)) reads.push({ kind: "profile", usd: BUSINESS_DATA.myBusinessInfo.standard });
    if (!fresh(s.postsAt, now) || first) reads.push({ kind: "posts", depth, usd: postsCost(depth), first });
    if (!reads.length) return { cid: s.cid, name: s.name, action: "skip", reads: [], usd: 0, reason: "its profile and posts were read in the last 25 days" };
    return { cid: s.cid, name: s.name, action: "read", reads, usd: usd(reads.reduce((n, r) => n + r.usd, 0)) };
  });
  const monthly = usd(states.length * (BUSINESS_DATA.myBusinessInfo.standard + postsCost(POSTS_MONTHLY_DEPTH)));
  const total = usd(items.reduce((n, i) => n + i.usd, 0));
  const firstExtra = usd(items.reduce((n, i) => n + (i.reads.find((r) => r.kind === "posts")?.first ? postsCost(POSTS_BACKFILL_DEPTH) - postsCost(POSTS_MONTHLY_DEPTH) : 0), 0));
  return { feature: "posts", label: FEATURE_LABEL.posts, items, usd: total, monthlyUsd: monthly, firstExtraUsd: firstExtra, businesses: states.length, reading: items.filter((i) => i.action === "read").length };
}

/** `extended_reviews` for this many reviews of one business: $0.0015 per 20, by cid (DataForSEO bills a part page as a whole one). */
export const extendedReviewsCost = (reviews: number): number => usd(Math.ceil(Math.max(0, reviews) / 20) * BUSINESS_DATA.extendedReviewsPer20);

export function planOtherSites(states: readonly ReadState[]): ReadPlan {
  const items = states.map((s): PlanItem => {
    const cost = extendedReviewsCost(OTHER_SITES_DEPTH);
    return { cid: s.cid, name: s.name, action: "read", reads: [{ kind: "other-sites", depth: OTHER_SITES_DEPTH, usd: cost }], usd: cost };
  });
  const total = usd(items.reduce((n, i) => n + i.usd, 0));
  return { feature: "other-sites", label: FEATURE_LABEL["other-sites"], items, usd: total, monthlyUsd: 0, firstExtraUsd: 0, businesses: states.length, reading: items.length };
}

/** The words after the dot of a switch's button: "about $0.02 a month". */
export const usdWords = (n: number): string => `$${n < 0.01 ? n.toFixed(4) : n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
export const monthlyWords = (p: Pick<ReadPlan, "monthlyUsd">): string => `about ${usdWords(p.monthlyUsd)} a month`;

/** A failed pass is tried again a day later, at most this many times in a row (a business that never answers is not bought every day for ever). */
export const MAX_FAILED_PASSES = 3;

/**
 * A monthly switch is due when it is on and its last whole pass is a month old (or none was made). A pass that FAILED (a batch failed or stopped at the
 * ceiling, or only some businesses answered: server/gbpExtras.mjs writes it as one pass row) waits a day and is then tried again, whatever the age of
 * the last good pass: it left businesses unread, and only those are bought. After MAX_FAILED_PASSES failed passes in a row it waits for the month.
 */
export function monthlyDue(o: { on: boolean; lastOkAt: number | null; lastFailAt?: number | null; failedInARow?: number }, now: number): boolean {
  if (!o.on) return false;
  if (o.lastFailAt != null && (o.lastOkAt == null || o.lastFailAt > o.lastOkAt)) {
    if (now - o.lastFailAt < DAY_MS) return false;
    if ((o.failedInARow ?? 1) < MAX_FAILED_PASSES) return true;
  }
  return o.lastOkAt == null || now - o.lastOkAt >= (MONTH_EVERY_DAYS - 1) * DAY_MS;
}
