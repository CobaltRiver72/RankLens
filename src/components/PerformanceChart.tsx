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
import { Plus, X, Flag } from "lucide-react";
import { db, type DateRow } from "@/lib/db";
import { addAnnotation, removeAnnotation } from "@/lib/annotations";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { fmtInt, fmtPos } from "@/lib/utils";

type Metric = "clicks" | "impressions" | "position";
const METRICS: { key: Metric; label: string; color: string }[] = [
  { key: "clicks", label: "Clicks", color: "hsl(243 75% 59%)" },
  { key: "impressions", label: "Impressions", color: "hsl(217 91% 60%)" },
  { key: "position", label: "Position", color: "hsl(38 92% 50%)" },
];

/** Daily performance line chart with project annotations as reference lines. */
export function PerformanceChart({ projectId, dates }: { projectId: string | null; dates: DateRow[] }) {
  const [metric, setMetric] = React.useState<Metric>("clicks");
  const [adding, setAdding] = React.useState(false);
  const [annDate, setAnnDate] = React.useState("");
  const [annLabel, setAnnLabel] = React.useState("");

  const annotations =
    useLiveQuery(() => (projectId ? db.annotation.where("projectId").equals(projectId).toArray() : []), [projectId]) ??
    [];

  const data = React.useMemo(() => [...dates].sort((a, b) => a.date.localeCompare(b.date)), [dates]);
  if (data.length < 2) return null;

  const minDate = data[0].date;
  const maxDate = data[data.length - 1].date;
  const inRange = annotations.filter((a) => a.date >= minDate && a.date <= maxDate);
  const color = METRICS.find((m) => m.key === metric)!.color;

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
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Performance over time</h3>
        <div className="flex items-center gap-1">
          {METRICS.map((m) => (
            <button
              key={m.key}
              onClick={() => setMetric(m.key)}
              className={`rounded-md px-2 py-1 text-xs font-medium ${
                metric === m.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
              }`}
            >
              {m.label}
            </button>
          ))}
          <Button size="sm" variant="outline" className="ml-1" onClick={() => setAdding((v) => !v)}>
            <Flag className="h-3.5 w-3.5" /> Annotate
          </Button>
        </div>
      </div>

      {adding && (
        <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border bg-background p-3">
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">Date</span>
            <Input type="date" min={minDate} max={maxDate} value={annDate} onChange={(e) => setAnnDate(e.target.value)} className="h-8 text-xs" />
          </label>
          <label className="flex-1 space-y-1">
            <span className="text-[11px] text-muted-foreground">What changed?</span>
            <Input
              value={annLabel}
              onChange={(e) => setAnnLabel(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              placeholder="e.g. Rewrote homepage title"
              className="h-8 text-xs"
            />
          </label>
          <Button size="sm" onClick={submit} disabled={!annDate || !annLabel.trim()}>
            <Plus className="h-3.5 w-3.5" /> Add
          </Button>
        </div>
      )}

      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
          <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" minTickGap={32} />
          <YAxis
            tick={{ fontSize: 10 }}
            stroke="hsl(var(--muted-foreground))"
            reversed={metric === "position"}
            domain={metric === "position" ? [1, "dataMax"] : [0, "auto"]}
            allowDecimals={false}
          />
          <Tooltip
            formatter={(v: number) => (metric === "position" ? fmtPos(v) : fmtInt(v))}
            contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid hsl(var(--border))" }}
          />
          {inRange.map((a) => (
            <ReferenceLine
              key={a.id}
              x={a.date}
              stroke="hsl(243 75% 59%)"
              strokeDasharray="4 3"
              label={{ value: a.label, position: "top", fontSize: 10, fill: "hsl(243 60% 45%)" }}
            />
          ))}
          <Line type="monotone" dataKey={metric} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>

      {inRange.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {inRange.map((a) => (
            <span key={a.id} className="flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs">
              <Flag className="h-3 w-3 text-primary" />
              {a.date}: {a.label}
              <button onClick={() => removeAnnotation(a.id)} className="text-muted-foreground hover:text-destructive">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}
