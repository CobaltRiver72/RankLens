// ---------------------------------------------------------------------------
// Google Business Profile (GBP) intelligence (docs/LOCAL-AND-AI-PLAN.md, phase L1): shapes shared by the app, the server
// and the MCP.
//
// Two sources:
//   - FREE: the Google Maps checks we already run carry each listing's categories, rating, review count, rating spread,
//     photo count, claimed flag and opening hours (companion/providers/dataforseo.mjs `trimMapsItems`).
//   - PAID, per client switch "GBP tracking" (OFF): DataForSEO's Business Data API: daily profile snapshots,
//     the newest reviews (with the owner's replies), and the business's posts.
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

/** Opening hours as kept: per weekday, a list of [open, close] in minutes from midnight (close may be 1440). */
export type WorkHours = Partial<Record<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun", [number, number][]>>;

/** A map listing's GBP facts, as the Maps check returns them (extra fields beyond the old title/rating/category). */
export interface GbpMapFacts {
  additionalCategories?: string[];
  totalPhotos?: number;
  isClaimed?: boolean;
  /** Count of reviews by star, "1" to "5". */
  ratingDistribution?: Record<string, number>;
  workHours?: WorkHours;
  priceLevel?: string;
}

/** A Maps result item with its GBP facts (what the market store returns). */
export interface GbpMapItem extends GbpMapFacts {
  type: string;
  rankGroup?: number;
  title?: string;
  domain?: string;
  url?: string;
  cid?: string;
  placeId?: string;
  category?: string;
  address?: string;
  phone?: string;
  ratingValue?: number;
  ratingVotes?: number;
  lat?: number;
  lng?: number;
}

export interface MapsCheckLike {
  keyword: string;
  checkedAt: number;
  items: readonly GbpMapItem[];
}

/** One review of a business, as stored. */
export interface GbpReview {
  reviewId: string;
  rating: number | null;
  text: string | null;
  /** When it was written (ms). */
  at: number | null;
  reviewer: string | null;
  /** The owner's reply, and when (ms). */
  ownerAnswer: string | null;
  ownerAt: number | null;
  highlights?: string[];
}

/** The numbers kept per business from its stored reviews. */
export interface ReviewStats {
  /** Reviews stored for this business. */
  stored: number;
  last30: number;
  last90: number;
  /** Share of the stored reviews that have an owner reply (0–1), null when none are stored. */
  replyRate: number | null;
  /** Median hours from review to reply, null when none was answered. */
  medianReplyHours: number | null;
  /** Reviews without a reply, newest first (ids). */
  unanswered: number;
  /** Newest review time (ms), when any. */
  newestAt: number | null;
  /** Reviews written per month, oldest first: [yyyy-mm, count]. */
  byMonth: [string, number][];
  /** The oldest review stored: reviews older than this are not in the numbers. */
  oldestAt: number | null;
}

/** A snapshot of a business profile (Business Data `my_business_info`), reduced to what is compared and diffed. */
export interface GbpProfile {
  cid: string;
  title?: string;
  description?: string;
  category?: string;
  additionalCategories?: string[];
  rating?: number;
  reviews?: number;
  ratingDistribution?: Record<string, number>;
  totalPhotos?: number;
  isClaimed?: boolean;
  workHours?: WorkHours;
  phone?: string;
  website?: string;
  address?: string;
  /** Review keywords with counts (Google's own `place_topics`). */
  topics?: { topic: string; count: number }[];
  attributes?: { available?: string[]; unavailable?: string[] };
  services?: string[];
}

export interface GbpPostSummary {
  /** Posts in the last 30 days. */
  last30: number;
  /** Newest post time (ms), when any. */
  newestAt: number | null;
  stored: number;
}

/** The paid data held for one business, when GBP tracking is on. */
export interface GbpPaid {
  profile?: GbpProfile;
  /** The day the profile was taken (yyyy-mm-dd). */
  profileDay?: string;
  reviews?: ReviewStats;
  posts?: GbpPostSummary;
  /** The days the weekly reviews and posts were last read (yyyy-mm-dd). */
  reviewsDay?: string;
  postsDay?: string;
}

/** The client's GBP tracking switch (project.gbpTracking). Absent = off: nothing spends until it is switched on. */
export interface GbpTracking {
  on: boolean;
  /** Read each business's reviews (weekly). Default on, inside the switch. */
  reviews?: boolean;
  /** Read each business's posts (weekly). Default on, inside the switch. */
  posts?: boolean;
  /** Read the last 200 reviews of each business once, when it has none stored. */
  backfill?: boolean;
  /** When it was switched on (ms). */
  since?: number;
  /**
   * The most businesses the switch reads: set at the second click, with the monthly cost shown. Absent on a switch made before the map
   * competitors existed: 10, what it was agreed at. Choosing more map competitors never raises it; the owner agrees the new cost first.
   */
  businesses?: number;
  /**
   * Who is read besides the client. "chosen": ONLY the map competitors the owner chose for the main keywords, nothing filled in (up to the
   * cap in `businesses`). Absent or "auto": those first, then the main competitors and the map pack's busiest few, to fill the cap (what a
   * switch made before 2026-10-23 does; it brought in unrelated listings).
   */
  list?: "chosen" | "auto";
}
