// ---------------------------------------------------------------------------
// "Google Maps lists no businesses here" is an ANSWER, not a failure (2026-11-03, Fick's Detailing, 'tesla ppf near me': 81 of 81 points
// came back empty and the same scan was bought three times in a day). A scan where Google Maps listed no businesses at (nearly) every
// point is stored as status `no_results` with the reason, kept like any scan, and:
//   - the schedule does not buy that keyword again for 90 days (gridScanDue), then tries once more;
//   - the Map grid page says so in plain words and asks for another keyword;
//   - the setup gate counts the keyword as answered (readiness.ts) and says "pick a grid keyword that shows on Maps" when ALL of them are empty;
//   - Claude's tools say "do not re-scan" and grid_scan refuses it unless `force: true` (mcp/tools/grid.mjs).
// Before a whole grid is bought for a keyword with no good scan yet, ONE point (the shop's) is checked first; if Maps lists nothing there the
// grid is not bought (gridScanner.mjs).
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

/** The status a scan gets when Maps listed nothing at (nearly) every point. Added next to running | done | partial | failed. */
export const NO_RESULTS_STATUS = "no_results";

/** The reason a single point carries when Maps listed no businesses there (stored on the point, the scanner and the migration read it). */
export const NO_BUSINESSES_REASON = "Google Maps listed no businesses for this point";

/** A scan is `no_results` when at least this share of its points listed no businesses ("nearly every point"). */
export const NO_RESULTS_SHARE = 0.95;

/** A keyword stored `no_results` is not scanned again by the schedule (or by Claude without force) for this long, then tried once more. */
export const NO_RESULTS_RETRY_DAYS = 90;
const DAY = 86_400_000;

/** Does this point's reason say Maps listed no businesses? */
export const isNoBusinessesPoint = (p: { suspect?: string | null } | null | undefined): boolean => String(p?.suspect ?? "") === NO_BUSINESSES_REASON;

/** Did Maps list no businesses at (nearly) every point of this grid? `total` is the grid's points (size²). */
export function isNoResultsGrid(points: readonly { suspect?: string | null }[], total: number): boolean {
  if (!(total > 0)) return false;
  const empty = points.filter(isNoBusinessesPoint).length;
  return empty > 0 && empty >= Math.ceil(total * NO_RESULTS_SHARE);
}

/** The reason stored on a no_results scan: "Google Maps listed no businesses at 81 of 81 points." */
export const noResultsReason = (empty: number, total: number): string => `Google Maps listed no businesses at ${empty} of ${total} points.`;

/** The reason stored when ONE point (the shop's) was checked first and listed nothing, so the grid was never bought. */
export const noResultsPreflightReason = (savedUsd: number): string => `Google Maps listed no businesses at the shop's own point, so the rest of the grid was not bought (saved about $${savedUsd.toFixed(4)}).`;

/** "3 Nov" for the sentences below (UTC, so the server and the app agree on the day). */
export function shortDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The Map grid page's sentence, plain. */
export const noResultsPageText = (checkedAt: number): string => `Google Maps shows no businesses for this search here (checked ${shortDay(checkedAt)}). Pick another keyword for the grid.`;

/** Where a keyword's newest answer says "no results": { at, until } (the day it may be scanned again), or null. A newer good scan clears it. */
export function noResultsHold(scans: readonly { status: string; startedAt: number }[], now: number): { at: number; until: number; expired: boolean } | null {
  const newest = scans.find((s) => s.status === "done" || s.status === "partial" || s.status === NO_RESULTS_STATUS);
  if (!newest || newest.status !== NO_RESULTS_STATUS) return null;
  const until = newest.startedAt + NO_RESULTS_RETRY_DAYS * DAY;
  return { at: newest.startedAt, until, expired: now >= until };
}

/** What Claude is told: "no Maps results for "tesla ppf near me" since 3 Nov: do not re-scan; pick another grid keyword". */
export function noResultsClaudeText(keyword: string, at: number): string {
  return `no Maps results for "${keyword}" since ${shortDay(at)}: do not re-scan; pick another grid keyword`;
}

/** The sentence on screen for the retry rule: "It is tried again after 1 Feb." */
export const noResultsRetryText = (at: number): string => `The schedule tries it again after ${shortDay(at + NO_RESULTS_RETRY_DAYS * DAY)} (${NO_RESULTS_RETRY_DAYS} days).`;
