// ---------------------------------------------------------------------------
// "What Google did after" a fixed issue (docs/ISSUES-HISTORY-PLAN.md §3): the page's, keyword's or site's clicks, impressions and position 28
// days before against 28 days after the day it was fixed, with the same rules as "Did it work?" (src/lib/work/results.ts): too soon under 28
// days, too few clicks to tell, judged against the rest of the site. An issue is read as work done on its fixed day (issueAsWork). Patterns,
// not proof. Read from the stored Search Console history when asked, never on every render.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type WorkItem } from "@/lib/db";
import { fixedDay, type IssueEvent } from "@/lib/issues/history";
import { issueAsWork } from "@/lib/issues/month";
import type { Issue } from "@/lib/issues/model";
import { isoDay } from "@/lib/placement/results";
import { liveStatus } from "@/lib/gsc/live";
import { usableRange } from "@/lib/gsc/coverage";
import { VERDICT_TEXT, type WorkResult } from "@/lib/work/results";
import { readWorkResult, DidItWork } from "@/views/work/DidItWork";
import { cn } from "@/lib/utils";

/** The issue as the finished work "Did it work?" reads, or null while it has no fixed day. */
export function pseudoWork(issue: Issue, events: readonly IssueEvent[], keywords: ReadonlySet<string>): WorkItem | null {
  const w = issueAsWork(issue, fixedDay(issue, events), keywords);
  return w ? (w as unknown as WorkItem) : null;
}

const TONE: Record<string, string> = {
  improved: "text-emerald-700 dark:text-emerald-300",
  declined: "text-rose-700 dark:text-rose-300",
  mixed: "text-amber-700 dark:text-amber-300",
};

/** On the opened issue: the full reading, on one click. */
export function IssueAfter({ issue, events }: { issue: Issue; events: readonly IssueEvent[] }) {
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(issue.projectId).toArray(), [issue.projectId]);
  const item = React.useMemo(() => pseudoWork(issue, events, new Set((tracked ?? []).map((t) => t.query.toLowerCase().replace(/\s+/g, " ")))), [issue, events, tracked]);
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">What Google did after the fix</h3>
      {item ? (
        <>
          <p className="text-xs text-muted-foreground">
            {issue.url ? "This page" : "The site"}, 28 days before {item.doneOn} against 28 days after, judged against the rest of the site. A pattern, not proof.
          </p>
          <DidItWork item={item} />
        </>
      ) : (
        <p className="text-muted-foreground">Not fixed yet, so there is nothing to compare.</p>
      )}
    </section>
  );
}

/** A reading per issue: the result, or null when it couldn't be read (the store didn't answer, or its data doesn't cover the windows). */
const cache = new Map<string, WorkResult | null>();

/**
 * The small "after" column of the Issues list: one reading per fixed issue, read one after another in the background (each asks the Search
 * Console store), kept until the issue's fixed day, page or the day changes. Issues that are not fixed have none.
 */
export function useIssueAfter(issues: readonly Issue[], events: readonly IssueEvent[]): Map<string, WorkResult | null | undefined> {
  const [version, bump] = React.useReducer((n: number) => n + 1, 0);
  const annotations = useLiveQuery(() => db.annotation.toArray(), []);
  const workItems = useLiveQuery(() => db.workItem.toArray(), []);
  const updateRows = useLiveQuery(() => db.googleUpdate.toArray(), []);
  const tracked = useLiveQuery(() => db.trackedKeyword.toArray(), []);
  const today = isoDay(Date.now());
  const key = (i: Issue) => `${i.id}|${fixedDay(i, events) ?? ""}|${i.url ?? ""}|${i.subject ?? ""}|${today}`;
  const todo = issues.filter((i) => i.status === "fixed" && fixedDay(i, events) && !cache.has(key(i))).slice(0, 40);
  const todoIds = todo.map(key).join(",");
  React.useEffect(() => {
    if (!todo.length || !annotations || !workItems || !updateRows || !tracked) return;
    let live = true;
    void (async () => {
      let status: Awaited<ReturnType<typeof liveStatus>>;
      try {
        status = await liveStatus(true);
      } catch {
        // The store didn't answer: say so on these rows rather than "reading…" for ever. Read again the next day (or reload).
        for (const i of todo) cache.set(key(i), null);
        if (live) bump();
        return;
      }
      for (const i of todo) {
        if (!live) return;
        const kws = new Set(tracked.filter((t) => t.projectId === i.projectId).map((t) => t.query.toLowerCase().replace(/\s+/g, " ")));
        const item = pseudoWork(i, events, kws);
        const range = usableRange(status.byProject.get(i.projectId), today);
        let result: WorkResult | null = null;
        if (item && range.ok) {
          try {
            result = await readWorkResult(item, { range, today, annotations: annotations.filter((a) => a.projectId === i.projectId), workItems: workItems.filter((w) => w.projectId === i.projectId), updateRows });
          } catch {
            result = null;
          }
        }
        cache.set(key(i), result);
        if (live) bump();
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todoIds, !!annotations, !!workItems, !!updateRows, !!tracked]);
  // Kept as one value until a reading lands or the issues change, so a table that takes it as a column's input is not rebuilt on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // undefined: not read yet; null: couldn't be read.
  return React.useMemo(() => new Map(issues.map((i): [string, WorkResult | null | undefined] => [i.id, cache.has(key(i)) ? cache.get(key(i))! : undefined])), [version, issues, events, today]);
}

/** The cell: the verdict in a few words, or why there is none. */
export function AfterCell({ issue, result, fixed }: { issue: Issue; result: WorkResult | null | undefined; fixed: boolean }) {
  if (!fixed) return <span className="text-muted-foreground">—</span>;
  if (result === null && issue.status === "fixed")
    return (
      <span className="text-muted-foreground" title="Search Console couldn't be read for this fix: the store didn't answer, or its stored days don't cover the 28 days before and after. Open the issue to try again.">
        can't read
      </span>
    );
  if (!result) return <span className="text-muted-foreground">{issue.status === "fixed" ? "reading…" : "—"}</span>;
  const short = result.verdict === "improved" ? "Up" : result.verdict === "declined" ? "Down" : result.verdict === "flat" ? "No change" : result.verdict === "mixed" ? "Mixed" : result.verdict === "too-soon" ? "Too soon" : result.verdict === "too-little-data" ? "Too few clicks" : "—";
  return (
    <span className={cn("block truncate text-xs", TONE[result.verdict])} title={`${VERDICT_TEXT[result.verdict]}. ${result.note}`}>
      {short}
    </span>
  );
}
