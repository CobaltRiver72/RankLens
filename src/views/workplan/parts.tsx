// The small pieces a Work Plan row is made of, shared by the one-client Work Plan and the all-clients Work screen: the priority and status
// menus, the due, target and why cells. No colour of their own: a status says it in words, and only "late" and "done" take a meaning
// colour (docs/DESIGN-SYSTEM.md §1.1).

import * as React from "react";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/ui/format";
import { STATUS_LABEL, type WorkItem, type WorkPriority, type WorkStatus } from "@/lib/work/types";
import { whyLine } from "@/lib/work/board";
import { monthLabel } from "@/lib/work/store";

export const PRIORITY_LABEL: Record<WorkPriority, string> = { high: "High", medium: "Medium", low: "Low" };

/** A menu inside a clickable table row: its click must not open the row. */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

export function PriorityControl({ item, onChange, readOnly }: { item: Pick<WorkItem, "priority" | "title">; onChange?: (p: WorkPriority) => void; readOnly?: boolean }) {
  if (readOnly || !onChange) return <Chip variant={item.priority === "high" ? "warning" : "neutral"}>{PRIORITY_LABEL[item.priority]}</Chip>;
  return (
    <span className="inline-flex max-w-full" onClick={stop}>
      <Select size="sm" value={item.priority} onChange={(e) => onChange(e.target.value as WorkPriority)} aria-label={`Priority of ${item.title}`} title="Click to change the priority">
        {(["high", "medium", "low"] as const).map((p) => (
          <option key={p} value={p}>
            {PRIORITY_LABEL[p]}
          </option>
        ))}
      </Select>
    </span>
  );
}

export function StatusControl({ item, onChange, readOnly, late }: { item: Pick<WorkItem, "status" | "title">; onChange?: (s: WorkStatus) => void; readOnly?: boolean; late?: boolean }) {
  const open = item.status !== "done" && item.status !== "dropped";
  if (readOnly || !onChange) {
    const variant = late && open ? "bad" : item.status === "done" ? "good" : item.status === "doing" ? "info" : "neutral";
    return <Chip variant={variant}>{STATUS_LABEL[item.status]}</Chip>;
  }
  return (
    <span className="inline-flex max-w-full" onClick={stop}>
      <Select size="sm" value={item.status} onChange={(e) => onChange(e.target.value as WorkStatus)} aria-label={`Status of ${item.title}`} title="Click to change the status" className={late && open ? "text-bad" : undefined}>
        {(["planned", "doing", "done", "dropped"] as const).map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </Select>
    </span>
  );
}

/** The day when one is set, else the month. Red when the item is late. A right-aligned column: both lines align with the header. */
export function DueCell({ item, late }: { item: Pick<WorkItem, "dueOn" | "plannedFor" | "status" | "doneOn" | "doneMonth">; late?: boolean }) {
  const month = item.plannedFor ? monthLabel(item.plannedFor) : "No month";
  if (item.status === "done" && (item.doneOn || item.doneMonth)) {
    return (
      <div className="min-w-0 leading-tight">
        <div className="truncate text-sm tabular-nums text-good">Done {item.doneOn ? fmtDate(item.doneOn) : monthLabel(item.doneMonth!)}</div>
        <div className="truncate text-[11px] text-muted-foreground">{month}</div>
      </div>
    );
  }
  const second = late ? "Overdue" : item.dueOn && item.plannedFor ? month : null;
  return (
    <div className="min-w-0 leading-tight" title={late ? "Overdue" : undefined}>
      <div className={cn("truncate text-sm tabular-nums", late && "font-medium text-bad")}>{item.dueOn ? fmtDate(item.dueOn) : month}</div>
      {second && <div className={cn("truncate text-[11px]", late ? "text-bad" : "text-muted-foreground")}>{second}</div>}
    </div>
  );
}

/** The page, keyword or domain it is about. The column's heading says "Target"; the value says the rest. */
export function TargetCell({ item }: { item: Pick<WorkItem, "subjectKind" | "subjectValue"> }) {
  const raw = item.subjectValue?.trim();
  const shown = !raw ? "" : item.subjectKind === "page" ? raw.replace(/^https?:\/\/[^/]+/i, "") || "/" : raw;
  return (
    <div className={cn("min-w-0 truncate text-sm", !shown && "text-muted-foreground")} title={raw || undefined}>
      {shown || (item.subjectKind === "site" ? "Whole site" : "—")}
    </div>
  );
}

/** Two lines: the reason or the number, then its source and date. */
export function WhyCell({ item }: { item: WorkItem }) {
  const w = whyLine(item);
  if (!w.text && !w.source) return <div className="text-sm text-muted-foreground">—</div>;
  const meta = [w.source, w.date ? fmtDate(w.date) : null].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 leading-tight" title={[w.text, meta].filter(Boolean).join(" — ")}>
      {w.text && <div className="truncate text-sm">{w.text}</div>}
      {meta && <div className="truncate text-[11px] text-muted-foreground">{meta}</div>}
    </div>
  );
}
