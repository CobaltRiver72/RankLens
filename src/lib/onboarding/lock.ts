// ---------------------------------------------------------------------------
// What "tracking first" locks (Kalraj, 2026-10-22; docs/ONBOARDING-PLAN.md §1.2), and the sentence every refusal says.
//
// Locked until Tracking ready (or Kalraj unlocks the client): a Monthly PR (create, approve), a Link Plan item or a bought link (including the
// marketplace's and the gap's "Plan a link"), a placement kit, filing a link, and Work Plan items that change the website or the Business
// Profile. Never locked: reading anything, reports, imports, tracking setup itself, research, and fixing a broken site.
//
// Work kinds (src/lib/work/types.ts WORK_KINDS) are split here. A new kind is LOCKED until it is placed in OPEN_WORK_KINDS: the safe side.
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { missingLabels } from "./readiness.ts";

/**
 * Work that stays open for a client that is not tracking-ready: urgent fixes to a broken site (technical), setup, research and reporting.
 * "force-index" acts on a link already placed and "disavow" is clean-up of what is already there: neither starts new link work.
 */
export const OPEN_WORK_KINDS: ReadonlySet<string> = new Set([
  // technical: fixing the site
  "indexing",
  "redirect",
  "speed",
  "sitemap",
  "canonical",
  // links already placed / clean-up
  "force-index",
  "disavow",
  // reporting, calls, audits and setup
  "monthly-report",
  "client-call",
  "audit",
  "tracking-setup",
  "keyword-research",
  "tracking-first-result",
  "baseline-saved",
  "monitoring-summary",
  "ai-sources",
  "ai-compare",
  "map-report",
]);

/** Is a new Work Plan item of this kind blocked until tracking is ready? Everything not listed as open is locked (site, content, Business Profile, link and PR work). */
export const isLockedWorkKind = (kind: string | null | undefined): boolean => !OPEN_WORK_KINDS.has(String(kind ?? ""));

/** The one sentence the app's banner and the MCP's refusals use. */
export function lockMessage(clientName: string, missing: readonly { label: string }[]): string {
  return `Tracking isn't ready for ${clientName}: missing ${missingLabels(missing, 6)}.`;
}

/** The MCP's refusal: the sentence, then what to do. */
export function lockRefusal(clientName: string, missing: readonly { label: string }[]): string {
  return `${lockMessage(clientName, missing)} Finish the tracking setup first (Client → Setup, or onboarding_status), so the result of this work can be measured. Only Kalraj can unlock a client, in the app ("Unlock anyway").`;
}
