import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Flag, Plus, TrendingUp } from "lucide-react";
import { db, type DateRow } from "@/lib/db";
import { addAnnotation, removeAnnotation } from "@/lib/annotations";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState } from "@/components/EmptyState";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { RangeButtons, shownRange, useChartRange } from "@/components/charts/RangeButtons";
import { dateWords, filterByRange, numText, posText, rangeOptions, spanDays } from "@/lib/charts/chartMath";
import { CHART_H, ICON } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";

type Metric = "clicks" | "impressions" | "position";
const METRICS: { key: Metric; label: string; color: string }[] = [
  { key: "clicks", label: "Clicks", color: "hsl(var(--primary))" },
  { key: "impressions", label: "Impressions", color: "hsl(var(--info))" },
  { key: "position", label: "Position", color: "hsl(var(--warning))" },
];

/**
 * Daily performance line chart with project annotations as reference lines. Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): the tooltip
 * gives the day in words, the metric's exact value and the day's other two numbers, and any annotation on that day; the arrow keys move
 * day by day; a history longer than 60 days gets range buttons, kept while the page is open.
 */
export function PerformanceChart({ projectId, dates }: { projectId: string | null; dates: DateRow[] }) {
  const [metric, setMetric] = React.useState<Metric>("clicks");
  const [adding, setAdding] = React.useState(false);
  const [annDate, setAnnDate] = React.useState("");
  const [annLabel, setAnnLabel] = React.useState("");

  const annotations =
    useLiveQuery(() => (projectId ? db.annotation.where("projectId").equals(projectId).toArray() : []), [projectId]) ??
    [];

  const all = React.useMemo(() => [...dates].sort((a, b) => a.date.localeCompare(b.date)), [dates]);
  const [range, setRange] = useChartRange("performance-over-time", "all");
  const touch = useTouchDismiss();
  const dayMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
  const options = rangeOptions(spanDays(all.map((d) => dayMs(d.date))));
  const data = React.useMemo(() => filterByRange(all, shownRange(range, options), (d) => dayMs(d.date)), [all, range, options.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  // A range with fewer than two days has no line to draw: the card stays (its range buttons are the way back) and says so.
  const thin = data.length < 2;

  const minDate = data[0]?.date ?? "";
  const maxDate = data[data.length - 1]?.date ?? "";
  const inRange = thin ? [] : annotations.filter((a) => a.date >= minDate && a.date <= maxDate);
  // A short date on the axis ("14 Oct"); the year comes back when the chart spans more than one.
  const tickDate = (d: string) => (minDate.slice(0, 4) === maxDate.slice(0, 4) ? fmtDate(d).slice(0, -5) : fmtDate(d));
  const muted = "hsl(var(--muted-foreground))";
  const color = METRICS.find((m) => m.key === metric)!.color;
  const metricLabel = METRICS.find((m) => m.key === metric)!.label;
  const tipContent = rechartsTip((label) => {
    const d = data.find((x) => x.date === label);
    if (!d) return null;
    const notes = annotations.filter((a) => a.date === d.date).map((a) => a.label);
    const others = METRICS.filter((m) => m.key !== metric).map((m) => (m.key === "position" ? `position ${posText(d.position)}` : `${numText(d[m.key])} ${m.label.toLowerCase()}`));
    return {
      title: dateWords(d.date),
      rows: [{ label: metricLabel, value: metric === "position" ? posText(d.position) : numText(d[metric]), color, note: others.join(" · ") }],
      footer: notes.length ? `Annotated: ${notes.join("; ")}` : undefined,
    };
  });

  async function submit() {
    // Enter reaches here even while the Add button is disabled. addAnnotation
    // quietly refuses a missing date, and the reset below then threw the typed
    // label away and closed the form — so refuse here, keeping what was typed.
    if (!projectId || !annDate || !annLabel.trim()) return;
    await addAnnotation(projectId, annDate, annLabel);
    setAnnLabel("");
    setAnnDate("");
    setAdding(false);
  }

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Performance over time</h3>
        <div className="flex flex-wrap items-center gap-2">
          <RangeButtons options={options} value={range} onChange={setRange} label="Performance over time: how far back" />
          <Segmented
            options={METRICS.map((m) => ({ value: m.key, label: m.label }))}
            value={metric}
            onChange={setMetric}
            label="Chart metric"
          />
          <Button size="sm" variant="outline" onClick={() => setAdding((v) => !v)}>
            <Flag aria-hidden /> Annotate
          </Button>
        </div>
      </div>

      {adding && (
        <div className="mb-3 flex flex-wrap items-end gap-3 border-t pt-3">
          <Field label="Date" className="w-full sm:w-44">
            <Input type="date" min={all[0].date} max={all[all.length - 1].date} value={annDate} onChange={(e) => setAnnDate(e.target.value)} />
          </Field>
          <Field label="What changed?" className="min-w-56 flex-1">
            <Input value={annLabel} onChange={(e) => setAnnLabel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="e.g. Rewrote homepage title" />
          </Field>
          <Button onClick={submit} disabled={!annDate || !annLabel.trim()}>
            <Plus aria-hidden /> Add
          </Button>
        </div>
      )}

      {thin ? (
        <div style={{ height: CHART_H.section }} className="flex items-center">
          <EmptyState compact className="w-full" icon={TrendingUp} title="Not enough days in this range" description="Pick a longer range to see the line." />
        </div>
      ) : (
        <div {...touch.containerProps} className="touch-pan-y">
          <ResponsiveContainer width="100%" height={CHART_H.section}>
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }} accessibilityLayer>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: muted }} tickFormatter={tickDate} stroke={muted} minTickGap={32} />
              <YAxis
                tick={{ fontSize: 11, fill: muted }}
                stroke={muted}
                reversed={metric === "position"}
                domain={metric === "position" ? [1, "dataMax"] : [0, "auto"]}
                allowDecimals={false}
              />
              <Tooltip content={tipContent} active={touch.tooltipActive} cursor={{ stroke: muted, strokeDasharray: "3 3" }} isAnimationActive={false} />
              {inRange.map((a) => (
                <ReferenceLine key={a.id} x={a.date} stroke={muted} strokeDasharray="4 3" label={{ value: a.label, position: "top", fontSize: 11, fill: muted }} />
              ))}
              <Line type="monotone" dataKey={metric} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {inRange.length > 0 && (
        <ul className="mt-3 divide-y border-t" aria-label="Notes on this chart">
          {inRange.map((a) => (
            <li key={a.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2 text-sm">
              <Flag className={`${ICON.inline} shrink-0 text-muted-foreground`} aria-hidden />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="text-muted-foreground">{fmtDate(a.date)}</span> {a.label}
              </span>
              <ConfirmCost
                label="Remove"
                variant="destructive"
                size="xs"
                title={`Remove the note "${a.label}"`}
                onConfirm={async () => {
                  await removeAnnotation(a.id);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
