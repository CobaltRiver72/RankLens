// ---------------------------------------------------------------------------
// Issue events for the change timeline (docs/DATA-PLAN.md §5.6, data session 1's chart): "an issue was found" and "an issue was fixed" as
// markers, each opening the issue (ref.issueId, Issues screen deep link ?focus=<id>).
//
// Shaped like src/lib/timeline/events.ts's TimelineEvent so the chart can take them as one more source, but not added to its source list
// from here: the timeline is data session 1's. This is the adapter they call (see the note in docs/ISSUES-HISTORY-PLAN.md).
//
// Pure.
// ---------------------------------------------------------------------------

import type { Issue } from "./model.ts";
import { fixedDay, type IssueEvent } from "./history.ts";

export interface IssueTimelineEvent {
  /** Stable: built from the issue's id. */
  id: string;
  day: string;
  source: "issue";
  kind: "issue-found" | "issue-fixed";
  title: string;
  detail?: string;
  url?: string;
  subject: { kind: "site" } | { kind: "page"; value: string };
  /** Found = down (a problem), fixed = up. */
  tone: "up" | "down";
  ref: { issueId: string };
}

/** One client's found and fixed markers, oldest first. `issues` and `events` are that client's. */
export function issueTimelineEvents(issues: readonly Issue[], events: readonly IssueEvent[]): IssueTimelineEvent[] {
  const out: IssueTimelineEvent[] = [];
  for (const i of issues) {
    const subject = i.url ? ({ kind: "page", value: i.url } as const) : ({ kind: "site" } as const);
    const base = { source: "issue" as const, subject, ...(i.url ? { url: i.url } : {}), ref: { issueId: i.id } };
    if (/^\d{4}-\d{2}-\d{2}$/.test(i.firstSeen)) out.push({ ...base, id: `is|${i.id}|found`, day: i.firstSeen, kind: "issue-found", title: `Issue found: ${i.title}`, detail: `${i.severity} · ${i.category}`, tone: "down" });
    const fx = fixedDay(i, events);
    if (fx) out.push({ ...base, id: `is|${i.id}|fixed`, day: fx, kind: "issue-fixed", title: `Issue fixed: ${i.title}`, tone: "up" });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
}
