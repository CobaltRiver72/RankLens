// FIX 17, stage 3: ONE definition of "top 3 on the Google map" for a whole report.
//
// It is: of the tracked searches that have a map reading this month (the cohort the report draws), how many are in the top 3 of the map. The "SERP top 3 map" card shows
// that as a percent, the headline says "N of M searches are in the top 3 on the Google map", the honest part's "Top 3 on the Google map: N, from S" starts from the same N,
// and the Google results table says under itself how many of the M it lists. "Reached the top 3" (movement) is a separate fact and says so in words ("new this month").
// Pure.
import type { RankingsPart } from "./rankings.ts";

/** The cohort's searches that have a map reading (a rank, or a check that did not find the shop). */
export function mapReadRows(k: Pick<RankingsPart, "keywords" | "cohortKeywords"> | null | undefined) {
  const cohort = k?.cohortKeywords ?? k?.keywords ?? [];
  return cohort.filter((x) => x.map.end != null || x.mapRead === true || x.measurements?.map?.state === "checked-not-found");
}
/** N of M: searches in the top 3 on the map, of the searches with a map reading. Null when no search has a map reading. */
export function mapTop3Reading(k: Pick<RankingsPart, "keywords" | "cohortKeywords" | "summary"> | null | undefined): { now: number; of: number } | null {
  const read = mapReadRows(k);
  if (!k || !read.length) return null;
  return { now: k.summary?.mapTop3Now ?? read.filter((x) => x.map.end != null && x.map.end <= 3).length, of: read.length };
}
