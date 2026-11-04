// Read policy only: exploratory checks remain stored and available in history.
import { toSerpLocation } from "../serp/location.ts";
import { rosterKey } from "./types.ts";
const locationKey = (raw: unknown) => {
  const text = String(raw ?? "");
  return (toSerpLocation(text.replace(/,\s*United States$/i, ""))?.locationName ?? toSerpLocation(text)?.locationName ?? text).toLowerCase().replace(/\s+/g, "");
};
const pointOf = (raw: unknown) => {
  if (typeof raw !== "string") return null;
  const [lat, lng] = raw.split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? {lat,lng} : null;
};
const samePoint = (a: any, b: any) => a?.lat != null && b?.lat != null && Math.abs(a.lat-b.lat) < .005 && Math.abs(a.lng-b.lng) < .005;
export function eligibleCheck(c: any, project: any, tracked: readonly any[]): boolean {
  if (c.error || c.suspect) return false;
  const k = tracked.find((k) => rosterKey(k.query) === rosterKey(c.keyword) && k.status !== "retired");
  if (!k) return false;
  const expected = k.location || project.cities?.[0];
  const actual = c.location ?? c.locationName;
  const asked = c.askedLocation;
  const coordinate = pointOf(asked?.locationCoordinate);
  const chosenPoint = k.checkFrom?.kind === "home" ? project.homePoint : k.checkFrom?.lat != null ? k.checkFrom : project.checkLocation?.mode === "pin" ? project.homePoint : null;
  const nearMe = /\bnear me\b/i.test(k.query);
  const mode = nearMe ? project.checkLocation?.nearMe : project.checkLocation?.mode;
  const zip = String(project.checkLocation?.zip ?? project.business?.postalCode ?? "").match(/\b\d{5}\b/)?.[0];
  const isZip = (raw: unknown) => mode === "zip" && zip && String(raw ?? "").startsWith(zip + ",");
  const fromChosenPoint = coordinate && samePoint(coordinate, chosenPoint);
  if (!expected || (locationKey(actual) !== locationKey(expected) && !isZip(actual) && !fromChosenPoint)) return false;
  if (asked?.locationName && locationKey(asked.locationName) !== locationKey(expected) && !isZip(asked.locationName)) return false;
  // Reject coordinate tests made far from a known check point, even if saved with the keyword's city label.
  const reference = chosenPoint ?? project.homePoint;
  if (coordinate && reference?.lat != null && Math.hypot(coordinate.lat-reference.lat, (coordinate.lng-reference.lng)*Math.cos(coordinate.lat*Math.PI/180)) > .5) return false;
  return true;
}
export const eligibleChecks = (checks: readonly any[], project: any, tracked: readonly any[]) => checks.filter((c) => eligibleCheck(c, project, tracked));
