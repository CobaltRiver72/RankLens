// ---------------------------------------------------------------------------
// Queued sources, shaped for the planning views.
//
// "Add to plan" in the Sources tab writes a citation LinkAction whose subject is
// a DOMAIN. Every view that could plausibly show it was blind to it: the Action
// Queue lists link subjects only, the Work Plan reads workItem, and the Game
// Plan reads gamePlanItem. Three plans, and the one you actually built lived in
// none of them — it existed only as a dropdown on a row in a 78-item checklist.
//
// This is the join that fixes that, in one place so the views cannot drift.
//
// Read directly from linkAction and LEFT-joined to the gap rows, deliberately in
// that order. The gap list is the nicer source — it already carries the client's
// own listing URL and whether the source is present — but computeGap filters by
// industry tags and checklist eligibility, so a source can silently fall out of
// it while its citation still sits in the database. Driving from the actions
// means a queued source can never vanish from your plan because the library
// entry was edited; the gap row only ever adds detail when it happens to be
// there.
// ---------------------------------------------------------------------------

import type { LinkAction, LinkActionStatus, SourceGapRow, SourceLibraryEntry } from "@/lib/backlinks/types";
import { safeHref } from "@/lib/safeHref";

export interface SourcePlanItem {
  /** The citation action's id — NOT a gamePlanItem id. Views must not confuse them. */
  actionId: string;
  domainKey: string;
  name: string;
  category: string;
  status: LinkActionStatus;
  /** True once a tool actually sees the link — the job is done, not just claimed. */
  present: boolean;
  /** Where to click, resolved the same way the source row's own link is. */
  url: string;
  priority?: string;
  notes?: string;
  createdAt: number;
}

/**
 * Same fallback order SourceGapRow uses, so a plan row and a checklist row never
 * disagree about where a source lives: the client's real listing if a tool found
 * one, else where to submit, else the homepage, else the bare domain.
 */
export function sourcePlanUrl(entry: SourceLibraryEntry | undefined, matchedUrl?: string): string {
  // Every candidate through safeHref: the listing URL comes from an import and
  // submit/homepage are free text, and this value is rendered as an href.
  return (
    safeHref(matchedUrl) ??
    safeHref(entry?.submitUrl) ??
    safeHref(entry?.homepageUrl) ??
    `https://${entry?.domainKey ?? ""}`
  );
}

export function buildSourcePlan(
  citations: LinkAction[],
  library: SourceLibraryEntry[],
  gapRows: SourceGapRow[],
): SourcePlanItem[] {
  const entryByKey = new Map(library.map((e) => [e.domainKey, e]));
  const gapByKey = new Map(gapRows.map((r) => [r.entry.domainKey, r]));

  return citations
    .filter((a) => a.kind === "citation" && a.subjectKind === "domain")
    .map((a) => {
      const entry = entryByKey.get(a.subjectKey);
      const gap = gapByKey.get(a.subjectKey);
      return {
        actionId: a.id,
        domainKey: a.subjectKey,
        // notes carries the source name at queue time, so a citation whose
        // library entry was later deleted still reads as something a human
        // named rather than a bare hostname.
        name: entry?.name ?? a.notes ?? a.subjectKey,
        category: entry?.category ?? "other",
        status: a.status,
        present: gap?.present ?? false,
        url: sourcePlanUrl(entry ?? ({ domainKey: a.subjectKey } as SourceLibraryEntry), gap?.matchedUrl),
        priority: entry?.priority,
        notes: entry?.notes,
        createdAt: a.createdAt,
      };
    })
    .sort((a, b) => Number(a.present) - Number(b.present) || a.createdAt - b.createdAt);
}

/**
 * Citation vocabulary mapped onto the Game Plan's three columns.
 *
 * "indexed" is the citation table's word for live/listed — see sources.ts.
 *
 * `present` deliberately does NOT force "done". A tool seeing a link from a
 * domain is not the same as the job being finished: an UNCLAIMED directory
 * listing is present and still needs claiming, which is why the verdict
 * vocabulary has a word for exactly that. Collapsing present to done would hide
 * that work and, worse, make the To do and Submitted buttons dead clicks on any
 * present row — the status you set would be written and then ignored. Presence
 * is shown as its own badge instead, and it sorts outstanding work to the top.
 */
export function planStatusOf(item: SourcePlanItem): "todo" | "doing" | "done" {
  if (item.status === "indexed") return "done";
  if (item.status === "submitted") return "doing";
  return "todo";
}

/** Game Plan status control → the citation status it should write. */
export const CITATION_STATUS_FOR: Record<"todo" | "doing" | "done", LinkActionStatus> = {
  todo: "todo",
  doing: "submitted",
  done: "indexed",
};
