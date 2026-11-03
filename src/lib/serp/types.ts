// ---------------------------------------------------------------------------
// SERP Explorer — real keyword SERP snapshots via DataForSEO's Google Organic
// Advanced endpoint (see companion/providers/dataforseo.mjs's serpCheck()).
//
// "Local" and "state-level" are NOT two different data sources — both run the
// exact same call, differing only in which location (a city/place free-text
// name, vs. a US state picked from usStates.ts) is attached. Google Organic
// Advanced already embeds a `local_pack` item automatically whenever Google's
// real SERP shows one for that keyword+location, so one call surfaces both
// organic rank AND local-pack presence together — no separate Maps/Local
// Finder endpoint needed for this feature's scope.
//
// Project-scoped (unlike Link Marketplace): a SERP check is inherently about
// one client's visibility for one client's keywords, so rows live per-project
// like verificationResult/domainMetricsResult — permanent history, never
// overwritten by a later check (each run adds new rows; see serpCheck.ts).
// ---------------------------------------------------------------------------

export type SerpDevice = "desktop" | "mobile";

/** Which mode the check was run under — informational grouping for the UI's
 *  history table/filters. Not sent to DataForSEO; only locationCode/Name are. */
export type SerpLocationScope = "local" | "state" | "national";

/**
 * One SERP result element, trimmed from DataForSEO's raw `items[]` to the
 * fields this feature actually uses. Kept as an array of typed items — never
 * collapsed to a single "rank" number — so local_pack, organic, and whatever
 * else Google showed for that keyword+location all survive intact.
 */
export interface SerpResultItem {
  /** DataForSEO's own item type string, e.g. "organic", "local_pack", "people_also_ask". */
  type: string;
  rankGroup?: number;
  rankAbsolute?: number;
  title?: string;
  url?: string;
  domain?: string;
  description?: string;
  /** people_also_ask only: the questions Google showed (up to 12). Kept from 2026-10-13; older checks have none. */
  questions?: string[];
  /** ai_overview only: the pages the overview cites (up to 10); its text is `description` (up to 1200 characters). Kept from 2026-10-13. */
  references?: { url?: string; domain?: string; title?: string }[];
  /** local_pack only. */
  phone?: string;
  /** local_pack only — DataForSEO's rating.value / rating.votes_count. */
  ratingValue?: number;
  ratingVotes?: number;
  /** local_pack only — Google's client id for the establishment. */
  cid?: string;
  /** Maps only: where the business is. */
  lat?: number;
  lng?: number;
}

export interface SerpCheck {
  /** "claude" when run through the MCP (run_serp_check). */
  createdBy?: string;
  id: string;
  projectId: string;
  keyword: string;
  locationScope: SerpLocationScope;
  /** DataForSEO location_code, when the check used a picked (not free-text) location. */
  locationCode?: number;
  /** Display string — a free-text place name for "local", or "Pennsylvania,United States" etc. for "state". */
  locationName: string;
  device: SerpDevice;
  checkedAt: number;
  items: SerpResultItem[];
  /** Distinct item types present, e.g. ["organic","local_pack"] — lets the UI show a quick "local pack: yes/no" chip without re-scanning items every render. */
  itemTypes: string[];
  /** Results asked for, 10–100 (serp/depth.ts). Absent on checks before 2026-09-25, which asked for 10. */
  depth?: number;
  error?: string;
  /**
   * The proof of how it was run (docs/LOCAL-AND-AI-PLAN.md, L0): DataForSEO's own Google URL for the same search (open it
   * in a private window and compare), what we asked for and where it says it ran, and how many results Google reported.
   * Absent on checks made before 2026-10-06.
   */
  checkUrl?: string;
  /** What we sent: a coordinate, a location code or a name, and the place it came from (`from`). */
  askedLocation?: { locationCoordinate?: string; locationCode?: number; locationName?: string; searchPlaces?: boolean; zip?: string; placeFallback?: boolean; from?: SerpCheckedFrom };
  /** Where DataForSEO says it ran the check. */
  usedLocation?: { locationCode?: number; languageCode?: string; seDomain?: string; /** The spot and radius (metres) Google was given, read from DataForSEO's check URL. */ point?: { lat: number; lng: number; radiusM?: number } };
  seDomain?: string;
  resultsCount?: number;
  /** DataForSEO's id for the task (kept 30 days there): a screenshot of this very results page can be asked for with it. */
  taskId?: string;
  /** Where the keyword was checked from: the shop, a placed point, a city's point, or the city's center (no point). */
  checkedFrom?: SerpCheckedFrom;
  /** What DataForSEO charged for this check, as it said (absent before 2026-10-13, and on checks it did not price). */
  costUsd?: number;
}

export interface SerpCheckedFrom {
  /** "city-center" is how checks before 2026-11-03 said "by the city name"; "city-name" and "zip" are the new ones (docs/RANK-ACCURACY.md). */
  kind: "home" | "point" | "city" | "city-center" | "city-name" | "zip";
  label: string;
  lat?: number;
  lng?: number;
  /** The ZIP a "zip" check was made from. */
  zip?: string;
  /** A check meant to be made from a ZIP that was made by the city name instead (DataForSEO's list had no such ZIP): what was wanted. */
  fellBackFrom?: "zip";
}
