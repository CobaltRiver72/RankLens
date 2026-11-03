// ---------------------------------------------------------------------------
// GBP tracking (phase L1, paid): the per-client switch, what it costs a month, which businesses it reads and how
// often, what the stored reviews say, and what changed between two profile snapshots.
//
// OFF until the user switches it on, with the monthly cost shown first (docs/LOCAL-AND-AI-PLAN.md, principle 2).
// Every read goes through the server's spend guard (server/gbpTracker.mjs).
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

import { BUSINESS_DATA, postsCost, reviewsCost, usd } from "../dataforseo/prices.ts";
import type { GbpPostSummary, GbpProfile, GbpReview, GbpTracking, ReviewStats } from "./types.ts";

export const DAY_MS = 86_400_000;

/** How often each read is repeated, in days. Profiles daily so a change is dated to the day; reviews and posts weekly. */
export const EVERY_DAYS = { profile: 1, reviews: 7, posts: 7 } as const;
/** Reviews read per weekly run (newest first), and for the one-off backfill. */
export const REVIEWS_PER_RUN = 20;
export const REVIEWS_BACKFILL = 200;
/** Posts read per weekly run. */
export const POSTS_PER_RUN = 10;
/**
 * Most businesses read for one client: it, the map competitors the owner chose for the main keywords (5 each), its main
 * competitors, and the map pack's top few. Was 10 before the chosen map competitors (2026-10-12).
 */
export const MAX_BUSINESSES = 25;

/** What a switch made before the map competitors existed was agreed at. */
export const LEGACY_BUSINESSES = 10;

export const DEFAULT_TRACKING: GbpTracking = { on: false, reviews: true, posts: true, backfill: false };

/** The most businesses an onboarding profile reads (the client and its chosen map competitors) unless the profile says otherwise. */
export const DEFAULT_READ_CAP = 15;

export const GBP_LIST_LABEL: Record<NonNullable<GbpTracking["list"]>, string> = {
  chosen: "Only the map competitors you chose",
  auto: "The ones you chose, then nearby businesses to fill up",
};

export function normalizeTracking(t: Partial<GbpTracking> | null | undefined): GbpTracking {
  return {
    on: !!t?.on,
    reviews: t?.reviews !== false,
    posts: t?.posts !== false,
    backfill: !!t?.backfill,
    ...(t?.since ? { since: t.since } : {}),
    ...(t?.businesses ? { businesses: Math.max(1, Math.min(MAX_BUSINESSES, Math.floor(t.businesses))) } : {}),
    ...(t?.list === "chosen" ? { list: "chosen" as const } : {}),
  };
}

/** The most businesses a read may cover: what the owner agreed at the switch (10 for one made before the map competitors), the full 25 when asking what a switch would cost. */
export function readCap(t: Partial<GbpTracking> | null | undefined): number {
  const c = normalizeTracking(t);
  return c.on ? (c.businesses ?? LEGACY_BUSINESSES) : MAX_BUSINESSES;
}

export interface TrackingCost {
  businesses: number;
  /** Per month (30 days), USD, standard queue. */
  profilesUsd: number;
  reviewsUsd: number;
  postsUsd: number;
  usd: number;
  /** The one-off read of the last 200 reviews of each business (only when the backfill is on). */
  backfillUsd: number;
  /** Reads per month. */
  reads: { profiles: number; reviews: number; posts: number };
}

/** What `businesses` businesses cost a month with this switch (the plan's numbers: about $0.27 + $0.05 + $0.06 for six). */
export function trackingCost(businesses: number, t: Partial<GbpTracking> | null | undefined): TrackingCost {
  const n = Math.max(0, Math.min(MAX_BUSINESSES, Math.floor(businesses)));
  const cfg = normalizeTracking(t);
  const profiles = n * (30 / EVERY_DAYS.profile);
  const reviews = cfg.reviews ? n * (30 / EVERY_DAYS.reviews) : 0;
  const posts = cfg.posts ? n * (30 / EVERY_DAYS.posts) : 0;
  const profilesUsd = usd(profiles * BUSINESS_DATA.myBusinessInfo.standard);
  const reviewsUsd = usd(reviews * reviewsCost(REVIEWS_PER_RUN));
  const postsUsd = usd(posts * postsCost(POSTS_PER_RUN));
  return {
    businesses: n,
    profilesUsd,
    reviewsUsd,
    postsUsd,
    usd: usd(profilesUsd + reviewsUsd + postsUsd),
    backfillUsd: cfg.reviews && cfg.backfill ? usd(n * reviewsCost(REVIEWS_BACKFILL)) : 0,
    reads: { profiles, reviews: Math.round(reviews * 10) / 10, posts: Math.round(posts * 10) / 10 },
  };
}

export type ReadKind = "profile" | "reviews" | "posts";

/**
 * When the Business Profile tracking last read something: the newest ok read of any business's profile, reviews or posts. The shops-nearby pull
 * writes its own row into the same table ("-|area"): that is not a profile read, and it made "Last read" show the area pull's day.
 */
export function lastProfileRead(runs: Record<string, { okAt?: number | null }> | null | undefined): number {
  let best = 0;
  for (const [key, r] of Object.entries(runs ?? {})) {
    const kind = key.slice(key.lastIndexOf("|") + 1);
    if (kind === "profile" || kind === "reviews" || kind === "posts") best = Math.max(best, r?.okAt ?? 0);
  }
  return best;
}

/** Is this read due: never done, or older than its cadence. */
export function isDue(lastAt: number | null | undefined, kind: ReadKind, now: number): boolean {
  return lastAt == null || now - lastAt >= EVERY_DAYS[kind] * DAY_MS - 60 * 60_000; // an hour of slack so a daily read doesn't drift a day
}

/**
 * Did a profile read bring back anything about the business? DataForSEO answers "nothing found" with an empty result, which the parser reads as
 * null (or a bare { cid }). Stored and diffed against the snapshot before, that looked like a profile that lost every category (a false
 * "categories removed" event) and the next real read like one that gained them all. An empty answer is a failed read, not a profile.
 */
export function hasProfileData(data: unknown): boolean {
  return !!data && typeof data === "object" && Object.entries(data as Record<string, unknown>).some(([k, v]) => k !== "cid" && v !== undefined && v !== null);
}

// --- reviews --------------------------------------------------------------------------------------------------

const month = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/** The numbers from a business's stored reviews. */
export function reviewStats(reviews: readonly GbpReview[], now: number): ReviewStats {
  const dated = reviews.filter((r) => r.at != null) as (GbpReview & { at: number })[];
  const answered = reviews.filter((r) => !!r.ownerAnswer);
  const hours = answered.filter((r) => r.at != null && r.ownerAt != null && r.ownerAt >= r.at).map((r) => ((r.ownerAt as number) - (r.at as number)) / 3_600_000);
  hours.sort((a, b) => a - b);
  const med = hours.length ? (hours.length % 2 ? hours[(hours.length - 1) / 2] : (hours[hours.length / 2 - 1] + hours[hours.length / 2]) / 2) : null;
  const byMonth = new Map<string, number>();
  for (const r of dated) byMonth.set(month(r.at), (byMonth.get(month(r.at)) ?? 0) + 1);
  return {
    stored: reviews.length,
    last30: dated.filter((r) => now - r.at <= 30 * DAY_MS).length,
    last90: dated.filter((r) => now - r.at <= 90 * DAY_MS).length,
    replyRate: reviews.length ? answered.length / reviews.length : null,
    medianReplyHours: med == null ? null : Math.round(med * 10) / 10,
    unanswered: reviews.length - answered.length,
    newestAt: dated.length ? Math.max(...dated.map((r) => r.at)) : null,
    oldestAt: dated.length ? Math.min(...dated.map((r) => r.at)) : null,
    byMonth: [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  };
}

export function postSummary(posts: readonly { at: number | null }[], now: number): GbpPostSummary {
  const at = posts.map((p) => p.at).filter((v): v is number => v != null);
  return { last30: at.filter((t) => now - t <= 30 * DAY_MS).length, newestAt: at.length ? Math.max(...at) : null, stored: posts.length };
}

// --- profile changes ------------------------------------------------------------------------------------------

export type GbpChangeKind = "gbp_category" | "gbp_hours" | "gbp_name" | "gbp_photos" | "gbp_rating" | "gbp_claimed" | "gbp_reviews" | "gbp_post" | "gbp_description";

export interface GbpChange {
  kind: GbpChangeKind;
  severity: "high" | "normal" | "info";
  summary: string;
  detail?: Record<string, unknown>;
}

const lc = (s: string) => s.toLowerCase().trim();
const setDiff = (a: readonly string[], b: readonly string[]) => {
  const bs = new Set(b.map(lc));
  return a.filter((x) => !bs.has(lc(x)));
};

/** What changed between two snapshots of one business's profile. Quiet when nothing worth a line did. */
export function diffProfiles(prev: GbpProfile | null | undefined, cur: GbpProfile, { you = false } = {}): GbpChange[] {
  if (!prev) return [];
  const out: GbpChange[] = [];
  const name = cur.title ?? prev.title ?? "This business";
  if (prev.title && cur.title && lc(prev.title) !== lc(cur.title)) out.push({ kind: "gbp_name", severity: "normal", summary: `${name} changed its name from "${prev.title}" to "${cur.title}".`, detail: { from: prev.title, to: cur.title } });
  if (prev.category && cur.category && lc(prev.category) !== lc(cur.category)) {
    out.push({ kind: "gbp_category", severity: "high", summary: `${name} changed its main category from "${prev.category}" to "${cur.category}".`, detail: { from: prev.category, to: cur.category } });
  }
  const added = setDiff(cur.additionalCategories ?? [], prev.additionalCategories ?? []);
  const removed = setDiff(prev.additionalCategories ?? [], cur.additionalCategories ?? []);
  if (added.length) out.push({ kind: "gbp_category", severity: "normal", summary: `${name} added ${added.length === 1 ? "a category" : "categories"}: ${added.map((a) => `"${a}"`).join(", ")}.`, detail: { added } });
  if (removed.length) out.push({ kind: "gbp_category", severity: "normal", summary: `${name} removed ${removed.length === 1 ? "a category" : "categories"}: ${removed.map((a) => `"${a}"`).join(", ")}.`, detail: { removed } });
  if (prev.workHours && cur.workHours && JSON.stringify(prev.workHours) !== JSON.stringify(cur.workHours)) out.push({ kind: "gbp_hours", severity: "info", summary: `${name} changed its opening hours.` });
  if (prev.isClaimed != null && cur.isClaimed != null && prev.isClaimed !== cur.isClaimed) out.push({ kind: "gbp_claimed", severity: "normal", summary: `${name} is ${cur.isClaimed ? "now claimed" : "no longer claimed"}.` });
  if (prev.totalPhotos != null && cur.totalPhotos != null) {
    const d = cur.totalPhotos - prev.totalPhotos;
    if (d >= 10 || (prev.totalPhotos >= 10 && d >= prev.totalPhotos * 0.2)) out.push({ kind: "gbp_photos", severity: "info", summary: `${name} added ${d} photos (${prev.totalPhotos} → ${cur.totalPhotos}).`, detail: { from: prev.totalPhotos, to: cur.totalPhotos } });
  }
  if (prev.rating != null && cur.rating != null && prev.rating - cur.rating >= 0.2) {
    out.push({ kind: "gbp_rating", severity: you ? "high" : "info", summary: `${name}'s rating fell from ${prev.rating.toFixed(1)} to ${cur.rating.toFixed(1)}.`, detail: { from: prev.rating, to: cur.rating } });
  }
  if (prev.reviews != null && cur.reviews != null && cur.reviews - prev.reviews >= 5) {
    out.push({ kind: "gbp_reviews", severity: "info", summary: `${name} gained ${cur.reviews - prev.reviews} reviews in a day (${prev.reviews} → ${cur.reviews}).`, detail: { from: prev.reviews, to: cur.reviews } });
  }
  return out;
}

/** A business that just posted: new posts since the last read. */
export function postChange(name: string, fresh: readonly { text?: string | null }[]): GbpChange | null {
  if (!fresh.length) return null;
  const first = (fresh[0].text ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
  return { kind: "gbp_post", severity: "info", summary: `${name} posted ${fresh.length === 1 ? "once" : `${fresh.length} times`}${first ? `: “${first}${(fresh[0].text ?? "").length > 90 ? "…" : ""}”` : "."}` };
}
