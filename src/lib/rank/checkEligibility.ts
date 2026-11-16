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
export function checkLocationProblem(c: any, project: any, tracked: readonly any[]): string | null {
  const k = tracked.find((k) => rosterKey(k.query) === rosterKey(c.keyword));
  if (!k) return null; // An exploratory search with no roster entry has no known intended location.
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
  if (!expected) return "The keyword has no saved location.";
  if (locationKey(actual) !== locationKey(expected) && !isZip(actual) && !fromChosenPoint) return `Checked from ${actual || "an unknown place"}; this keyword belongs to ${expected}.`;
  if (asked?.locationName && locationKey(asked.locationName) !== locationKey(expected) && !isZip(asked.locationName)) return `Asked Google from ${asked.locationName}; this keyword belongs to ${expected}.`;
  // Reject coordinate tests made far from a known check point, even if saved with the keyword's city label.
  const reference = chosenPoint ?? project.homePoint;
  if (coordinate && reference?.lat != null && Math.hypot(coordinate.lat-reference.lat, (coordinate.lng-reference.lng)*Math.cos(coordinate.lat*Math.PI/180)) > .5) return "The requested point is outside the keyword's saved area.";
  return null;
}
/** `includeSetAside`: a check set aside as broken stays in the list (the report build reads them so it can say "No clean reading" and hand a phone check's day to the computer check; it never counts one as a rank). */
export function eligibleCheck(c: any, project: any, tracked: readonly any[], includeSetAside = false): boolean {
  return !c.error && !c.suspect && (includeSetAside || c.asideAt == null) && tracked.some((k) => rosterKey(k.query) === rosterKey(c.keyword) && k.status !== "retired") && !checkLocationProblem(c, project, tracked);
}
export const eligibleChecks = (checks: readonly any[], project: any, tracked: readonly any[], includeSetAside = false) => checks.filter((c) => eligibleCheck(c, project, tracked, includeSetAside));
