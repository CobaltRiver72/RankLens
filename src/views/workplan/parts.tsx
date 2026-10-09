// The small pieces a Work Plan row is made of, shared by the one-client Work Plan and the all-clients Work screen.

import * as React from "react";
import { cn } from "@/lib/utils";
import { AREA_LABEL, STATUS_LABEL, type WorkArea, type WorkItem, type WorkPriority, type WorkStatus } from "@/lib/work/types";
import { whyLine } from "@/lib/work/board";

export const AREA_CHIP: Record<WorkArea, string> = {
  onpage: "bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200",
  content: "bg-violet-50 text-violet-800 dark:bg-violet-950/40 dark:text-violet-200",
  technical: "bg-orange-50 text-orange-800 dark:bg-orange-950/40 dark:text-orange-200",
  offpage: "bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200",
  gmb: "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200",
  reporting: "bg-indigo-50 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200",
};

export const AREA_ACCENT: Record<WorkArea, string> = {
  onpage: "border-l-sky-500",
  content: "border-l-violet-500",
  technical: "border-l-orange-500",
  offpage: "border-l-teal-500",
  gmb: "border-l-rose-500",
  reporting: "border-l-indigo-500",
};

export const PRIORITY_CLASS: Record<WorkPriority, string> = {
  high: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200",
  medium: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  low: "bg-muted text-muted-foreground",
};
export const PRIORITY_LABEL: Record<WorkPriority, string> = { high: "High", medium: "Medium", low: "Low" };

export const STATUS_CLASS: Record<WorkStatus, string> = {
  planned: "bg-card text-foreground",
  doing: "border-amber-200 bg-amber-100 text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200",
  done: "border-emerald-200 bg-emerald-100 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
  dropped: "bg-muted text-muted-foreground",
};

/** The row's columns from `xl` up (below that a row is a card): task, target, why, priority, due, status, the open arrow. */
export const ROW_COLS = "xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,2fr)_5.25rem_5.75rem_6.75rem_1.5rem]";
export const ROW_COLS_CLIENT = "xl:grid-cols-[minmax(0,1.1fr)_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1.8fr)_5.25rem_5.75rem_6.75rem_1.5rem]";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Oct 2026" from yyyy-mm. */
export const shortMonth = (m: string | undefined): string => {
  if (!m) return "No month";
  const [y, mo] = m.split("-").map(Number);
  return y && mo ? `${MONTHS[mo - 1]} ${y}` : m;
};
/** "14 Oct" from yyyy-mm-dd; with the year when it is not `year`. */
export const shortDay = (d: string, year?: string): string => {
  const [y, mo, da] = d.split("-").map(Number);
  if (!y || !mo || !da) return d;
  return `${da} ${MONTHS[mo - 1]}${year && String(y) !== year ? ` ${y}` : ""}`;
};

export function AreaChip({ area }: { area: WorkArea }) {
  return <span className={cn("shrink-0 rounded px-1.5 py-px text-[10px] font-medium", AREA_CHIP[area])}>{AREA_LABEL[area]}</span>;
}

const CHIP_BASE = "h-6 max-w-full cursor-pointer appearance-none rounded-md border px-2 text-[11px] font-medium outline-none transition-colors hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default";

export function PriorityControl({ item, onChange, readOnly }: { item: Pick<WorkItem, "priority" | "title">; onChange?: (p: WorkPriority) => void; readOnly?: boolean }) {
  if (readOnly || !onChange) return <span className={cn("inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium", PRIORITY_CLASS[item.priority])}>{PRIORITY_LABEL[item.priority]}</span>;
  return (
    <select
      value={item.priority}
      onChange={(e) => onChange(e.target.value as WorkPriority)}
      aria-label={`Priority of ${item.title}`}
      title="Click to change the priority"
      className={cn(CHIP_BASE, PRIORITY_CLASS[item.priority])}
    >
      {(["high", "medium", "low"] as const).map((p) => (
        <option key={p} value={p}>
          {PRIORITY_LABEL[p]}
        </option>
      ))}
    </select>
  );
}

export function StatusControl({ item, onChange, readOnly, late }: { item: Pick<WorkItem, "status" | "title">; onChange?: (s: WorkStatus) => void; readOnly?: boolean; late?: boolean }) {
  const cls = late && item.status !== "done" && item.status !== "dropped" ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200" : STATUS_CLASS[item.status];
  if (readOnly || !onChange) return <span className={cn("inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium", cls)}>{STATUS_LABEL[item.status]}</span>;
  return (
    <select value={item.status} onChange={(e) => onChange(e.target.value as WorkStatus)} aria-label={`Status of ${item.title}`} title="Click to change the status" className={cn(CHIP_BASE, cls)}>
      {(["planned", "doing", "done", "dropped"] as const).map((s) => (
        <option key={s} value={s}>
          {STATUS_LABEL[s]}
        </option>
      ))}
    </select>
  );
}

/** The month, and the day when one is set. Red when the item is late. */
export function DueCell({ item, late }: { item: Pick<WorkItem, "dueOn" | "plannedFor" | "status" | "doneOn">; late?: boolean }) {
  const year = item.plannedFor?.slice(0, 4);
  const tone = late ? "text-rose-700 dark:text-rose-300" : "text-foreground";
  if (item.status === "done" && item.doneOn) {
    return (
      <div className="min-w-0 text-xs leading-tight">
        <div className="text-emerald-700 dark:text-emerald-300">Done {shortDay(item.doneOn, year)}</div>
        <div className="text-[11px] text-muted-foreground">{shortMonth(item.plannedFor)}</div>
      </div>
    );
  }
  return (
    <div className="min-w-0 text-xs leading-tight" title={late ? "Overdue" : undefined}>
      {item.dueOn ? (
        <>
          <div className={cn("font-medium", tone)}>{shortDay(item.dueOn)}{late ? " · overdue" : ""}</div>
          <div className="text-[11px] text-muted-foreground">{shortMonth(item.plannedFor)}</div>
        </>
      ) : (
        <div className={cn(late ? "font-medium" : "", tone)}>
          {shortMonth(item.plannedFor)}
          {late ? " · overdue" : ""}
        </div>
      )}
    </div>
  );
}

const SUBJECT_TYPE = { site: "Whole site", page: "Page", keyword: "Keyword", domain: "Domain" } as const;

/** The page, keyword or domain, with its type. */
export function TargetCell({ item }: { item: Pick<WorkItem, "subjectKind" | "subjectValue"> }) {
  const raw = item.subjectValue?.trim();
  const shown = !raw ? "" : item.subjectKind === "page" ? raw.replace(/^https?:\/\/[^/]+/i, "") || "/" : raw;
  return (
    <div className="min-w-0 text-xs leading-tight">
      <div className={cn("truncate", shown ? "text-foreground" : "text-muted-foreground")} title={raw || undefined}>
        {shown || (item.subjectKind === "site" ? "Whole site" : "—")}
      </div>
      {shown && <div className="text-[11px] text-muted-foreground">{SUBJECT_TYPE[item.subjectKind]}</div>}
    </div>
  );
}

const dayLabel = (iso: string) => shortDay(iso, String(new Date().getFullYear()));

/** One line: the reason or the number, then its source and date. */
export function WhyCell({ item }: { item: WorkItem }) {
  const w = whyLine(item);
  if (!w.text && !w.source) return <div className="hidden text-xs text-muted-foreground xl:block">—</div>;
  const meta = [w.source, w.date ? dayLabel(w.date) : null].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 text-xs leading-tight" title={[w.text, meta].filter(Boolean).join(" — ")}>
      {w.text && <div className="line-clamp-2 [overflow-wrap:anywhere]">{w.text}</div>}
      {meta && <div className="truncate text-[11px] text-muted-foreground">{meta}</div>}
    </div>
  );
}

/** A collapsible group: a heading with its count. */
export function Group({ title, count, tone, open: forceOpen, defaultOpen = true, children }: { title: React.ReactNode; count: number; tone?: "overdue"; open?: boolean; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const shown = open || !!forceOpen;
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={shown}
        className={cn("mb-2 flex w-full items-center gap-1.5 text-left text-xs font-semibold uppercase tracking-wide", tone === "overdue" ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}
      >
        <span aria-hidden className={cn("inline-block transition-transform", shown ? "rotate-90" : "")}>
          ›
        </span>
        {title} <span className="font-normal tabular-nums">· {count}</span>
      </button>
      {shown && children}
    </section>
  );
}
