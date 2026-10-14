// "Where are we this month": Planned, In progress, Done and Overdue as counts and percentages, and one bar ("6 of 12 done").
// Each card filters the list below to that status when clicked.

import { cn } from "@/lib/utils";
import type { MonthProgress, StatusFilter } from "@/lib/work/board";
import { StackedBar } from "@/components/charts/BarTip";

const CARDS: { key: "planned" | "doing" | "done" | "overdue"; label: string; tone: string; bar: string }[] = [
  { key: "planned", label: "Planned", tone: "", bar: "bg-slate-300 dark:bg-slate-600" },
  { key: "doing", label: "In progress", tone: "text-amber-700 dark:text-amber-300", bar: "bg-amber-400" },
  { key: "done", label: "Done", tone: "text-emerald-700 dark:text-emerald-300", bar: "bg-emerald-500" },
  { key: "overdue", label: "Overdue", tone: "text-rose-700 dark:text-rose-300", bar: "bg-rose-500" },
];

export function Progress({ p, monthName, status, onStatus }: { p: MonthProgress; monthName: string; status: StatusFilter; onStatus: (s: StatusFilter) => void }) {
  return (
    <section aria-label={`Progress for ${monthName}`} className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CARDS.map((c) => {
          const on = status === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => onStatus(on ? "all" : c.key)}
              aria-pressed={on}
              title={on ? "Show everything again" : `Show only ${c.label.toLowerCase()}`}
              className={cn("rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent/50", on && "ring-2 ring-primary")}
            >
              <div className="text-xs font-medium text-muted-foreground">{c.label}</div>
              <div className={cn("mt-0.5 text-lg font-semibold tabular-nums", c.tone)}>
                {p[c.key]}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">{p.pct[c.key]}%</span>
              </div>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-3">
        {/* done first, so the bar reads as progress from the left; a click on a segment shows only that status */}
        <StackedBar
          className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
          title={`${monthName}: ${p.done} of ${p.total} done`}
          unit="item"
          total={p.total}
          segments={(["done", "doing", "overdue", "planned"] as const).map((k) => {
            const c = CARDS.find((x) => x.key === k)!;
            return { key: k, label: c.label, value: p[k], className: c.bar };
          })}
          onPick={(k) => onStatus(status === k ? "all" : (k as StatusFilter))}
        />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{p.done}</span> of {p.total} done · {monthName}
        </span>
      </div>
    </section>
  );
}
