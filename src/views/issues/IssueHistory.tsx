// ---------------------------------------------------------------------------
// An issue's history on the opened issue, newest first (docs/ISSUES-HISTORY-PLAN.md §6): every change, with the day and time, who made it
// (you, Claude, LinkMap or a check) and what it was before. Read from the server, which writes a row when a save lands, so a change made
// a moment ago can take a few seconds to appear; it is read again whenever the issue itself changes.
// ---------------------------------------------------------------------------

import * as React from "react";
import { eventLine, newestFirst, whoLabel, SOURCE_NOTE, EDIT_FIELDS, type IssueEvent } from "@/lib/issues/history";
import { fetchIssueEvents } from "@/lib/issues/store";
import type { Issue } from "@/lib/issues/model";
import { fmtAgo, fmtDate } from "@/lib/ui/format";

/** "5 min ago" for a recent change, the day for an older one (the day is in the line's title for the exact time). */
const when = (at: number) => (Date.now() - at < 48 * 3_600_000 ? fmtAgo(at) : fmtDate(at));
const exact = (at: number) => {
  const d = new Date(at);
  return `${fmtDate(at)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function IssueHistory({ issue }: { issue: Issue }) {
  const [events, setEvents] = React.useState<IssueEvent[] | null>(null);
  React.useEffect(() => {
    let live = true;
    const read = () => void fetchIssueEvents(issue.projectId, issue.id).then((e) => live && setEvents(e));
    read();
    // The server records a change when the browser's save lands, a few seconds later.
    const t = window.setTimeout(read, 6000);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [issue.id, issue.projectId, issue.updatedAt]);

  const list = [...(events ?? [])].sort(newestFirst);
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">History</h3>
      {events === null ? (
        <p className="text-muted-foreground">Reading the history…</p>
      ) : list.length === 0 ? (
        <p className="text-muted-foreground">No history kept for this issue yet. Changes from now on are dated here.</p>
      ) : (
        <ol className="space-y-2">
          {list.map((e) => (
            <li key={e.id} className="rounded-md border px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                <span title={exact(e.at)}>
                  {when(e.at)} · {whoLabel(e.who)}
                </span>
                {SOURCE_NOTE[e.source] ? <span className="italic">{SOURCE_NOTE[e.source]}</span> : null}
              </div>
              <div>{eventLine(e)}</div>
              {e.kind === "edited" && (e.before || e.after) ? (
                <div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground" title={EDIT_FIELDS[e.field ?? ""]}>
                  {e.before ? <div className="break-words line-through">{e.before}</div> : null}
                  {e.after ? <div className="break-words">{e.after}</div> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
