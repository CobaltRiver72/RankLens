// "Where are we this month": Planned, In progress, Done and Overdue as counts and percentages, and one bar ("6 of 12 done").
// Each card can filter the list below to that status.

import { StatCard, StatGrid } from "@/components/ui/stat-card";
import type { MonthProgress, StatusFilter } from "@/lib/work/board";
import { StackedBar } from "@/components/charts/BarTip";
import { cn } from "@/lib/utils";

const CARDS: { key: "planned" | "doing" | "done" | "overdue"; label: string; bar: string }[] = [
  { key: "planned", label: "Planned", bar: "bg-muted-foreground/40" },
  { key: "doing", label: "In progress", bar: "bg-warning" },
  { key: "done", label: "Done", bar: "bg-good" },
  { key: "overdue", label: "Overdue", bar: "bg-bad" },
];

export function Progress({ p, monthName, status, onStatus }: { p: MonthProgress; monthName: string; status: StatusFilter; onStatus: (s: StatusFilter) => void }) {
  return (
    <section aria-label={`Progress for ${monthName}`} className="space-y-3">
      <StatGrid cols={4}>
        {CARDS.map((c) => {
          const on = status === c.key;
          return (
            <StatCard
              key={c.key}
              label={c.label}
              value={p[c.key]}
              meta={`${p.pct[c.key]}%`}
              tone={c.key === "overdue" && p.overdue > 0 ? "bad" : "neutral"}
              link={on ? "Show everything" : `Show only ${c.label.toLowerCase()}`}
              onLink={() => onStatus(on ? "all" : c.key)}
              className={cn(on && "ring-2 ring-primary")}
            />
          );
        })}
      </StatGrid>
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
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">{p.done}</span> of {p.total} done · {monthName}
        </span>
      </div>
    </section>
  );
}
