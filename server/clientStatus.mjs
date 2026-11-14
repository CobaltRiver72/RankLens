// A client's status, as the Slack bot sees it. One source: project.reportingClassification, read through reportEligibility() (the hard-coded roster
// list is only the fallback until the owner's list is moved onto the project rows). Pure: no storage, no network.
//
//   active      gets monthly SEO reports                                 → the bot may pick it for reports, alerts, digests, work lists
//   website-only / offboarded / paused / sample / other
//               left out on purpose                                      → the bot never picks it itself; a NAMED one gets one plain line
//   undecided   new, nobody has decided yet ("Reporting classification required")
//               not reported until the owner says so, but not "left out": alerts, digests and work lists still include it
import { CLIENT_KINDS, kindFromReason, reportEligibility } from "./reportEligibility.mjs";

/** @returns {{ key: string, label: string, reason: string|null, reportable: boolean, inScope: boolean }} */
export function clientStatus(project, packageResult = null) {
  const e = reportEligibility(project, packageResult);
  if (e.included) return { key: "active", label: CLIENT_KINDS.active, reason: null, reportable: true, inScope: true };
  if (/classification required/i.test(e.reason ?? "")) return { key: "undecided", label: "Not set up yet", reason: e.reason, reportable: false, inScope: true };
  const stored = project?.reportingClassification?.kind;
  const key = CLIENT_KINDS[stored] && stored !== "active" ? stored : (kindFromReason(e.reason) ?? "other");
  return { key, label: CLIENT_KINDS[key] ?? "Left out", reason: e.reason ?? null, reportable: false, inScope: false };
}

/** A client row from the Slack list, as a status (a row with no status is active: older callers and tests pass plain {id,name,domain}). */
export const statusOfRow = (c) => c?.status ?? { key: "active", label: CLIENT_KINDS.active, reason: null, reportable: true, inScope: true };
/** May the bot pick this client for a report on its own? Active only. */
export const reportableRow = (c) => statusOfRow(c).reportable !== false;
/** May the bot pick this client for alerts, digests and work lists on its own? Active, or new and still undecided. */
export const inScopeRow = (c) => statusOfRow(c).inScope !== false;

const SAYS = {
  offboarded: "is off-boarded",
  "website-only": "is website only",
  paused: "is paused",
  sample: "is a sample client",
};

/**
 * The one line for a client that was NAMED and is left out of the monthly reports ("407 Sunset Customs is off-boarded, so it has no monthly
 * report"). Null when the client is fine.
 */
export function leftOutLine(c) {
  const s = statusOfRow(c);
  if (s.reportable !== false) return null;
  if (s.key === "undecided") return `${c.name} hasn't been set up for monthly reports yet, so it has no report. It gets one once Kalraj sets its Client status to Active SEO.`;
  const says = SAYS[s.key] ?? `is left out of the monthly reports${s.reason ? ` (${s.reason})` : ""}`;
  return `${c.name} ${says}, so it has no monthly report.`;
}
