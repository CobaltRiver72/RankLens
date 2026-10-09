// One Work Plan row: a table row on a wide screen, a card on a narrow one. Task, target, why, priority, due, status, and an arrow that
// opens the row. With `client` it is the all-clients row (a Client column first, and the arrow goes to that client's Work Plan).

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClaudeBadge } from "@/components/Provenance";
import { FOCUS_RING } from "@/lib/recordNav";
import { cn } from "@/lib/utils";
import { kindLabel, type WorkItem, type WorkPriority, type WorkStatus } from "@/lib/work/types";
import { todayIso } from "@/lib/work/store";
import { AREA_ACCENT, AreaChip, DueCell, PriorityControl, ROW_COLS, ROW_COLS_CLIENT, StatusControl, TargetCell, WhyCell } from "@/views/workplan/parts";
import { WorkDetail, type UpdateWork } from "@/views/workplan/WorkDetail";

export function WorkHeader({ client }: { client?: boolean }) {
  const h = "text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
  return (
    <div className={cn("mb-1.5 hidden gap-x-3 px-3 xl:grid", client ? ROW_COLS_CLIENT : ROW_COLS)} aria-hidden>
      {client && <div className={h}>Client</div>}
      <div className={h}>Task</div>
      <div className={h}>Target</div>
      <div className={h}>Why / evidence</div>
      <div className={h}>Priority</div>
      <div className={h}>Due</div>
      <div className={h}>Status</div>
      <div />
    </div>
  );
}

export function WorkRow({
  item,
  late,
  client,
  readOnly,
  open,
  onToggle,
  onUpdate,
  origin,
  focus,
  focusRef,
}: {
  item: WorkItem;
  late: boolean;
  /** The client's name: set on the all-clients screen. */
  client?: string;
  /** All-clients screen: the chips are not editable, and the arrow opens the client's Work Plan (onToggle). */
  readOnly?: boolean;
  open?: boolean;
  onToggle: () => void;
  onUpdate?: UpdateWork;
  origin?: { label: string; open: () => void } | null;
  focus?: boolean;
  focusRef?: ((el: HTMLElement | null) => void) | undefined;
}) {
  // Marking done asks WHEN. Without this the date is always today, so a week of work logged on Friday lands five interventions on
  // Friday, and the Rank Tracker pivots on that date: it would drag pre-change days into the "after" window.
  const [picking, setPicking] = React.useState(false);
  const [when, setWhen] = React.useState(todayIso());
  const update = onUpdate ?? (async () => {});
  const setStatus = (s: WorkStatus) => {
    if (s === "done") {
      setWhen(todayIso());
      setPicking(true);
    } else void update(item.id, { status: s });
  };
  const dim = item.status === "done" || item.status === "dropped";
  return (
    <li ref={focusRef} id={`work-${item.id}`} className={cn("rounded-lg border border-l-2 bg-card", AREA_ACCENT[item.area], focus && FOCUS_RING)}>
      <div className={cn("grid items-start gap-x-3 gap-y-2 px-3 py-2", client ? ROW_COLS_CLIENT : ROW_COLS)}>
        {client && (
          <div className="min-w-0 truncate text-sm font-medium" title={client}>
            {client}
          </div>
        )}
        <div className="min-w-0">
          <button type="button" onClick={onToggle} className="block max-w-full text-left" aria-expanded={readOnly ? undefined : !!open}>
            <span className={cn("text-sm font-medium [overflow-wrap:anywhere]", dim && "text-muted-foreground", item.status === "dropped" && "line-through")}>{item.title}</span>
          </button>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <AreaChip area={item.area} />
            {item.title !== kindLabel(item.kind) && <span className="text-[11px] text-muted-foreground">{kindLabel(item.kind)}</span>}
            <ClaudeBadge row={item} />
          </div>
        </div>
        <TargetCell item={item} />
        <WhyCell item={item} />
        <div className="flex flex-wrap items-center gap-2 xl:contents">
          <PriorityControl item={item} readOnly={readOnly} onChange={(p: WorkPriority) => void update(item.id, { priority: p })} />
          <DueCell item={item} late={late} />
          <StatusControl item={item} readOnly={readOnly} late={late} onChange={setStatus} />
          <button
            type="button"
            onClick={onToggle}
            aria-label={readOnly ? `Open ${item.title} in the Work Plan` : `${open ? "Close" : "Open"} ${item.title}`}
            title={readOnly ? "Open in this client's Work Plan" : open ? "Close" : "Open"}
            className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground xl:ml-0"
          >
            <ChevronRight className={cn("h-4 w-4 transition-transform", open && !readOnly && "rotate-90")} />
          </button>
        </div>
      </div>
      {picking && (
        <div className="flex flex-wrap items-center gap-2 border-t bg-muted/20 px-3 py-2 text-xs">
          <label htmlFor={`done-${item.id}`} className="font-medium text-muted-foreground">
            When was it done?
          </label>
          <input id={`done-${item.id}`} type="date" value={when} max={todayIso()} onChange={(e) => setWhen(e.target.value)} className="h-7 rounded-md border bg-background px-1.5 text-xs" />
          <Button
            size="sm"
            className="h-7 px-2 text-[11px]"
            disabled={!when}
            onClick={() => {
              void update(item.id, { status: "done", doneOn: when });
              setPicking(false);
            }}
          >
            Log it
          </Button>
          <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setPicking(false)}>
            Cancel
          </Button>
        </div>
      )}
      {open && !readOnly && <WorkDetail item={item} onUpdate={update} origin={origin} />}
    </li>
  );
}
