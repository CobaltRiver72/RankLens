// ---------------------------------------------------------------------------
// Sending a referring domain to the Work Plan.
//
// The Backlinks screens could queue a LINK (queueLink hardcodes
// subjectKind:"link" and a sourceUrlKey) but had no way to record work about a
// DOMAIN — so "claim this listing on tintingsource.com" had nowhere to go, even
// though it is exactly the off-page work that ends up in a client report.
//
// This writes a workItem rather than a linkAction, and the split is deliberate:
//
//   linkAction  mechanical operations on one URL, with their own lifecycle
//               (submitted -> indexed). Force-indexing, disavow review.
//   workItem    the work you plan, schedule into a month, mark done on a date,
//               and report on. Claiming a listing, buying a placement, outreach.
//
// "Claim this listing" is the second kind, so it belongs where the three-month
// plan and the cross-client campaign grid can already see it.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { addWork, monthKey } from "./store";
import type { WorkItem } from "./types";

/** The off-page kinds worth starting from a referring domain. */
export const DOMAIN_WORK_KINDS = [
  { kind: "citation", verb: "Claim listing" },
  { kind: "outreach", verb: "Outreach" },
  { kind: "guest-post", verb: "Guest post" },
  { kind: "link-purchase", verb: "Paid placement" },
  { kind: "disavow", verb: "Disavow" },
  { kind: "force-index", verb: "Force-index" },
] as const;

export type DomainWorkKind = (typeof DOMAIN_WORK_KINDS)[number]["kind"];

export function domainWorkTitle(kind: string, host: string): string {
  const verb = DOMAIN_WORK_KINDS.find((k) => k.kind === kind)?.verb ?? kind;
  return `${verb} — ${host}`;
}

/**
 * Open work already recorded for this host, so a button can show state rather
 * than silently adding a duplicate on every click.
 *
 * Matched on host alone, not host+kind: what the operator needs to know at a
 * glance is "have I already got something planned here", and a second row for
 * the same domain under a different kind is nearly always a mistake made by
 * forgetting the first.
 */
export async function openWorkForHost(projectId: string, host: string): Promise<WorkItem[]> {
  const rows = await db.workItem.where("[projectId+status]").equals([projectId, "planned"]).toArray();
  const doing = await db.workItem.where("[projectId+status]").equals([projectId, "doing"]).toArray();
  const h = host.toLowerCase();
  return [...rows, ...doing].filter((i) => (i.subjectValue ?? "").toLowerCase() === h);
}

/** Add off-page work for one referring domain. Returns the new item's id, or null if it already existed. */
export async function addDomainWork(
  projectId: string,
  host: string,
  kind: DomainWorkKind,
  opts: { plannedFor?: string; notes?: string } = {},
): Promise<string | null> {
  const existing = await openWorkForHost(projectId, host);
  if (existing.some((i) => i.kind === kind)) return null;
  return addWork({
    projectId,
    kind,
    title: domainWorkTitle(kind, host),
    subjectValue: host,
    plannedFor: opts.plannedFor ?? monthKey(new Date()),
    notes: opts.notes,
  });
}
