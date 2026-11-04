// Read policy only: exploratory checks remain stored and available in history.
import { toSerpLocation } from "../serp/location.ts";
import { rosterKey } from "./types.ts";
const locationKey = (raw: unknown) => (toSerpLocation(String(raw ?? ""))?.locationName ?? String(raw ?? "")).toLowerCase().replace(/\s+/g, "");
export function eligibleCheck(c: any, project: any, tracked: readonly any[]): boolean {
  if (c.error || c.suspect) return false;
  const k = tracked.find((k) => rosterKey(k.query) === rosterKey(c.keyword) && k.status !== "retired");
  if (!k) return false;
  const expected = k.location || project.cities?.[0];
  if (!expected || locationKey(c.location ?? c.locationName) !== locationKey(expected)) return false;
  // Location labels are kept even for coordinate checks. Verify explicit request proof as well.
  const asked = c.askedLocation;
  if (asked?.locationName && locationKey(asked.locationName) !== locationKey(expected)) {
    const zip = project.checkLocation?.zip ?? project.business?.postalCode;
    if (!(project.checkLocation?.mode === "zip" && zip && String(asked.locationName).startsWith(String(zip).slice(0, 5) + ","))) return false;
  }
  return true;
}
export const eligibleChecks = (checks: readonly any[], project: any, tracked: readonly any[]) => checks.filter((c) => eligibleCheck(c, project, tracked));
