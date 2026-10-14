// Costs → Overview: the last 12 months as bars, measured and entered stacked. Hover, tap or the arrow keys pick a month (docs/PROMPT-INTERACTIVE-CHARTS.md).
// Kept in its own file so the chart's box can have the panel height of the design guide (CHART_H.panel, 220 px) as a plain class.

import * as React from "react";
import { formatMoney } from "@/lib/costs/model";
import type { CostReport } from "@/lib/costs/report";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { columnAt } from "@/lib/charts/chartMath";
import { cn } from "@/lib/utils";
import { monthLong, monthShort } from "./ui";

type Series = "measured" | "entered";

export function Trend({ r }: { r: CostReport }) {
  // Bars are drawn in one currency (dollars when there are any): money in another currency is never added into them.
  const present = new Set(r.trend.flatMap((t) => Object.keys(t.total)));
  const cur = present.has("USD") || !present.size ? "USD" : ([...present].sort()[0] as string);
  const others = r.trend.some((t) => Object.keys(t.total).some((c) => c !== cur));
  // The legend shows or hides a series; the last one shown cannot be hidden.
  const [hidden, setHidden] = React.useState<Record<Series, boolean>>({ measured: false, entered: false });
  const toggle = (k: string) =>
    setHidden((h) => {
      const next = { ...h, [k as Series]: !h[k as Series] };
      return next.measured && next.entered ? h : next;
    });
  const bars = r.trend.map((t) => {
    const m = hidden.measured ? 0 : (t.measured[cur] ?? 0);
    const e = hidden.entered ? 0 : (t.entered[cur] ?? 0);
    return { month: t.month, m, e, total: m + e };
  });
  const peak = Math.max(0, ...bars.map((b) => b.total));
  const heightOf = (total: number) => (peak ? Math.max(total ? 3 : 0, Math.round((total / peak) * 100)) : 0);
  const ptr = useChartPointer<HTMLDivElement>({
    count: r.trend.length,
    pick: (cx, _cy, el) => {
      const b = el.getBoundingClientRect();
      return columnAt(r.trend.length, b.width ? (cx - b.left) / b.width : 0);
    },
  });
  const act = ptr.active != null ? r.trend[ptr.active] : null;
  const anchor = (() => {
    if (ptr.active == null || !ptr.ref.current) return null;
    const b = ptr.ref.current.getBoundingClientRect();
    const h = heightOf(bars[ptr.active].total);
    return { x: b.left + ((ptr.active + 0.5) / r.trend.length) * b.width, y: b.bottom - (h / 100) * (b.height - 20) - 20 };
  })();
  return (
    <div className="space-y-3">
      <div
        ref={ptr.ref}
        tabIndex={0}
        {...ptr.handlers}
        className="flex h-[220px] touch-pan-y items-end gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="img"
        aria-label={`Spending in ${cur} over the last 12 months. Use the arrow keys to read each month.`}
      >
        {bars.map((b, i) => {
          const share = b.total ? (b.m / b.total) * 100 : 0;
          return (
            <div key={b.month} className={cn("flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 transition-opacity", ptr.active != null && ptr.active !== i && "opacity-50")}>
              <div className={cn("flex w-full max-w-10 flex-col justify-end overflow-hidden rounded-t-md", b.month === r.month && "ring-2 ring-ring")} style={{ height: `${heightOf(b.total)}%` }}>
                <div className="bg-info" style={{ height: `${100 - share}%` }} />
                <div className="bg-primary" style={{ height: `${share}%` }} />
              </div>
              <div className="text-[11px] text-muted-foreground">{monthShort(b.month)}</div>
            </div>
          );
        })}
      </div>
      {act && (
        <FloatingTooltip anchor={anchor}>
          <ChartTooltipBox
            title={monthLong(act.month)}
            rows={[
              { label: "Total", value: formatMoney(act.total), strong: true },
              { label: "Measured", value: formatMoney(act.measured), swatchClass: "bg-primary" },
              { label: "Entered", value: formatMoney(act.entered), swatchClass: "bg-info" },
            ]}
            footer={act.month === r.month ? "The month shown above." : undefined}
          />
        </FloatingTooltip>
      )}
      <ChartLegend
        onToggle={toggle}
        items={[
          { key: "measured", label: "Measured", swatch: <span className="inline-block h-2 w-2 rounded-sm bg-primary" />, hidden: hidden.measured },
          { key: "entered", label: "Entered", swatch: <span className="inline-block h-2 w-2 rounded-sm bg-info" />, hidden: hidden.entered },
        ]}
      >
        {peak > 0 && <span>Tallest month: {formatMoney({ [cur]: peak })}.</span>}
        {others && <span>Money in other currencies is in the tables, not in the bars.</span>}
      </ChartLegend>
    </div>
  );
}
