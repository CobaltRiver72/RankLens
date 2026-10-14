// A small trend line (the KPI cards). Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys show the day and the
// exact value under a crosshair; no axes and no range, it stays small.

import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { dateWords } from "@/lib/charts/chartMath";

export function Sparkline({
  data,
  color = "hsl(var(--primary))",
  height = 36,
  labels,
  name = "Value",
  format = (n: number) => n.toLocaleString(),
}: {
  /** null is a gap (a day with no value), drawn as a break in the line rather than as 0. */
  data: (number | null)[];
  color?: string;
  height?: number;
  /** The day of each value (yyyy-mm-dd), for the tooltip's title. */
  labels?: readonly string[];
  /** What the value is ("Clicks"), and how it is written. */
  name?: string;
  format?: (n: number) => string;
}) {
  const touch = useTouchDismiss();
  if (!data || data.length < 2) return <div style={{ height }} />;
  const series = data.map((v, i) => ({ i, v, day: labels?.[i] }));
  const content = rechartsTip((_label, payload) => {
    const row = payload[0]?.payload as { i: number; v: number | null; day?: string } | undefined;
    if (!row) return null;
    return { title: row.day ? dateWords(row.day) : `Point ${row.i + 1} of ${series.length}`, rows: [{ label: name, value: row.v == null ? "no data" : format(row.v), color }] };
  });
  return (
    <div {...touch.containerProps} style={{ height }} className="touch-pan-y">
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={series} margin={{ top: 2, bottom: 2, left: 0, right: 0 }} accessibilityLayer>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Tooltip content={content} active={touch.tooltipActive} cursor={{ stroke: "hsl(var(--muted-foreground))", strokeDasharray: "3 3" }} allowEscapeViewBox={{ x: false, y: true }} wrapperStyle={{ zIndex: 50 }} isAnimationActive={false} />
          <Line type="monotone" dataKey="v" stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
