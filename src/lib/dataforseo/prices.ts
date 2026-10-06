// ---------------------------------------------------------------------------
// DataForSEO list prices, USD: the ONE catalog the app, the server and the MCP price a paid action from
// (docs/LOCAL-AND-AI-PLAN.md, principle 2; docs/DATAFORSEO-RESEARCH-2026-10-06.md for where each came from).
//
// Every figure is the list price on dataforseo.com read on 2026-10-06. "queue" is what we use: the standard queue
// (post a task, collect it ~5 minutes later). `priority` and `live` are there so a caller can show what a faster
// run would cost, never to pick them quietly. A figure marked ESTIMATE has no list price: the model's tokens pass
// through, so the real cost is read from the response (`money_spent`) after a pilot.
//
// Pure: the server and the MCP load it directly.
// ---------------------------------------------------------------------------

export type Queue = "standard" | "priority" | "live";

/** Organic SERP: per page of 10 results. Depth 20 is two pages. */
export const ORGANIC_PER_10 = { standard: 0.0006, priority: 0.0012, live: 0.002 } as const;
/** Google Maps SERP: per SERP of up to 100 results, so depth 20 and depth 100 cost the same. */
export const MAPS_PER_100 = { standard: 0.0006, priority: 0.0012, live: 0.002 } as const;
/** Local Finder ("More places"): per 10 results (whether 20 is one or two charges is unconfirmed). */
export const LOCAL_FINDER_PER_10 = { standard: 0.0006, priority: 0.0012, live: 0.002 } as const;
/** Google AI Mode answer. */
export const AI_MODE_PER_RUN = { standard: 0.0012, priority: 0.0024, live: 0.004 } as const;
/** Extra for `load_async_ai_overview` on an organic check. */
export const AI_OVERVIEW_EXTRA = 0.0006;
/** A SERP screenshot (the image link lasts one day: copy it to R2). */
export const SCREENSHOT = 0.004;

/** Business Data API: Google Business Profile. */
export const BUSINESS_DATA = {
  /** my_business_info, per profile (live is $0.0054). */
  myBusinessInfo: { standard: 0.0015, live: 0.0054 },
  /** my_business_updates (posts): the task, then per 10 posts. */
  myBusinessUpdatesTask: 0.0015,
  myBusinessUpdatesPer10: 0.00075,
  /** reviews: per 10 reviews. */
  reviewsPer10: 0.00075,
  /** extended_reviews: per 20, by cid. */
  extendedReviewsPer20: 0.0015,
  /** Business Listings search: per call, then per business returned. */
  listingsSearchCall: 0.012,
  listingsSearchPerBusiness: 0.00036,
} as const;

/** AI platforms: a real-app scrape, per prompt. */
export const LLM_SCRAPER_PER_PROMPT = { standard: 0.0012, priority: 0.0024, live: 0.004 } as const;
/** LLM Responses: the base fee; the provider's tokens and web-search fee pass through (ESTIMATE until measured). */
export const LLM_RESPONSES_BASE = { standard: 0.0002, live: 0.0006 } as const;
/** Bing organic with the Copilot summary. */
export const BING_COPILOT_PER_RUN = 0.0006;
/** LLM Mentions (pay as you go since 2026-07-01). */
export const LLM_MENTIONS = { perRequest: 0.1, perRow: 0.001 } as const;

/** Keywords Data. */
export const KEYWORDS_DATA = {
  /** Google Ads search_volume / ad_traffic_by_keywords: per task, up to 1,000 keywords. */
  perTask: 0.06,
  trends: 0.0027,
} as const;

const q = (queue: Queue | undefined): Queue => (queue === "live" || queue === "priority" ? queue : "standard");
/** Round to a hundredth of a cent: 10 × 0.0006 is 0.005999… in floating point. */
export const usd = (n: number): number => +n.toFixed(6);

/** 10–100, rounded up to whole pages of 10 (DataForSEO bills a part page as a whole one). */
export function organicPages(depth: unknown): number {
  const v = typeof depth === "number" && Number.isFinite(depth) ? depth : 100;
  return Math.min(100, Math.max(10, Math.ceil(v / 10) * 10)) / 10;
}

/** One keyword's organic check at this depth. */
export function organicCost(depth: unknown, queue?: Queue): number {
  return usd(organicPages(depth) * ORGANIC_PER_10[q(queue)]);
}

/** One Maps check: billed per 100 results. */
export function mapsCost(depth: unknown = 20, queue?: Queue): number {
  const serps = Math.max(1, Math.ceil((Number(depth) || 20) / 100));
  return usd(serps * MAPS_PER_100[q(queue)]);
}

/** One Maps check per grid point: `points` tasks, posted 100 to a POST (so the price is just points × the check). */
export function gridScanCost(points: number, depth: unknown = 20, queue?: Queue): number {
  return usd(Math.max(0, Math.floor(points)) * mapsCost(depth, queue));
}

/** Local Finder at this depth. */
export function localFinderCost(depth: unknown = 20, queue?: Queue): number {
  return usd(Math.max(1, Math.ceil((Number(depth) || 20) / 10)) * LOCAL_FINDER_PER_10[q(queue)]);
}

/** Business Listings search that returns this many businesses. */
export function listingsSearchCost(businesses: number): number {
  return usd(BUSINESS_DATA.listingsSearchCall + Math.max(0, Math.floor(businesses)) * BUSINESS_DATA.listingsSearchPerBusiness);
}

/** `my_business_updates` for this many posts. */
export function postsCost(posts: number): number {
  return usd(BUSINESS_DATA.myBusinessUpdatesTask + Math.ceil(Math.max(0, posts) / 10) * BUSINESS_DATA.myBusinessUpdatesPer10);
}

/** `reviews` for this many reviews. */
export function reviewsCost(reviews: number): number {
  return usd(Math.ceil(Math.max(0, reviews) / 10) * BUSINESS_DATA.reviewsPer10);
}
