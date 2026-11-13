// The words for "is this report ready to approve", said once for the Reports screen and the Slack bot (2026-11-13: the screen showed one run-on paragraph with
// the same prefix twelve times, raw state keys ("needs-review", "disconnected:") and copy ids ("search/part.your-services-in-google-s-own-search-data"), and
// Slack counted a different list). Pure: no DOM, no server.

import type { ReportReadiness } from "./health.ts";

/** "needs-review" → "Needs review". The key stays in the data; people read this. */
export const READINESS_WORDS: Record<ReportReadiness["state"], string> = { ready: "Ready", "needs-review": "Needs review", invalid: "Cannot be approved yet" };

/** "3 things to review" / "1 thing to review": what Slack and the screen both say. Empty when there is nothing. */
export function readinessCount(r: Pick<ReportReadiness, "exceptions"> | null | undefined): string {
  const n = r?.exceptions?.length ?? 0;
  return n ? `${n} thing${n === 1 ? "" : "s"} to review` : "";
}

const SOURCE_STATE: Record<string, string> = {
  measured: "Read",
  disconnected: "Not connected yet",
  unread: "Could not be read",
  "not-checked-in-period": "No checks in this month",
  "insufficient-sample": "Not enough stored days yet",
  "not-applicable": "Switched off for this client",
};
const JARGON = /business\.manage|Cloud project|API access|location mapping|authorized Google account/i;

/** One line for a source in "Sources and dates": "Not connected yet. …" with no state key and no API words. */
export function plainSourceStatus(source: string, state: string, reason: string): string {
  const head = SOURCE_STATE[state] ?? state.replace(/-/g, " ");
  if (JARGON.test(reason)) return `${head}. ${/profile|listing/i.test(source) ? "Google Business Profile performance needs Google's approval for RankLens; until then this part stays empty." : "This needs a Google permission that has not been granted yet."}`;
  const clean = reason.replace(/\s*\((?:the user )?connects? it on Imports\)/i, "").trim();
  return clean ? `${head}. ${clean}` : `${head}.`;
}

/** The plain name of an edited line from its copy id: "search/part.your-services-in-google-s-own-search-data" → "Your services in Google's own search data". */
export function plainCopyName(id: string): string {
  const last = id.split("/").filter((x) => x && x !== "raw" && x !== "text").pop() ?? id;
  let slug = last.replace(/^(?:part|paragraph|div|h2|h3|li|td|th|p|span)\./, "");
  // A paragraph id ends in a short hash ("…-this-month-2mmqm").
  slug = slug.replace(/-(?=[a-z0-9]*\d)[a-z0-9]{4,6}$/, "");
  const words = slug.replace(/-s-/g, "'s ").replace(/-/g, " ").replace(/\bgoogle\b/gi, "Google").replace(/\bai\b/gi, "AI").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : id;
}

/** A saved-copy warning (written with the copy id) made a sentence the owner can act on. */
export function plainCopyWarning(w: string): string {
  const m = /^(\S+): (.*)$/s.exec(w);
  if (!m) return w;
  const [, id, rest] = m;
  const name = `“${plainCopyName(id)}”`;
  if (/not present in the current automatic report/i.test(rest)) return `Your edited ${name} text no longer matches a part of the report. Check it or remove the edit.`;
  if (/edited numbers no longer match/i.test(rest)) return `The numbers in your edited ${name} text no longer match the report. Update them or remove the edit.`;
  if (/edited label changes/i.test(rest)) return `Your edited ${name} label changes what the number means. Put the original label back.`;
  return `${name}: ${rest}`;
}
