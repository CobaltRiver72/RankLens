// 6. Did it work? One timeline per market: the places' readings over time, with every change marked on it (work items, page patches,
// citations, Business Profile changes, notes). A reading is a visibility share (0 to 100%), so places are comparable; a place with one
// reading is one dot, not a line. Whether a change WORKED is for What worked (control keywords, Google updates); this shows the order of events.
// Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): the tooltip gives the day in words, each place's share and the changes made that day;
// the legend shows or hides a place; the arrow keys move reading by reading; more than 60 days of readings get range buttons.

import * as React from "react";
import { LineChart as LineChartIcon } from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { RangeButtons, shownRange, useChartRange } from "@/components/charts/RangeButtons";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { dateWords, rangeOptions, rangeStart, spanDays, toggleSeries } from "@/lib/charts/chartMath";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/EmptyState";
import { Section } from "@/components/ui/section";
import { Select } from "@/components/ui/field";
import { CHART_H } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { PLACES, type MarketOverview, type Place, type TimelineChange } from "@/lib/market/types";
import { PLACE_LABEL, marketTitle, sortMarkets } from "./format";

// Six places, never a rainbow (docs/DESIGN-SYSTEM.md §8): the brand colour, the info colour and a grey, each solid and again dashed.
// Every line is also named in the legend, and the colours of good, warning and bad keep their own meaning.
const PRIMARY = "hsl(var(--primary))";
const INFO = "hsl(var(--info))";
const GREY = "hsl(var(--muted-foreground))";
const PLACE_LINE: Record<Place, { color: string; dash?: string }> = {
  organic: { color: PRIMARY },
  mapPack: { color: INFO },
  grid: { color: GREY },
  ai: { color: PRIMARY, dash: "6 3" },
  aiKeyword: { color: INFO, dash: "6 3" },
  aiOverview: { color: GREY, dash: "6 3" },
};
const KIND_WORD: Record<string, string> = { patch: "Page change", gbp: "Business Profile", citation: "Citation", note: "Note", work: "Work item" };

interface Point {
  t: number;
  [place: string]: number | undefined;
}

function buildPoints(series: Partial<Record<Place, { at: string; value: number }[]>>): Point[] {
  const byTime = new Map<number, Point>();
  for (const p of PLACES) {
    for (const pt of series[p] ?? []) {
      const t = Date.parse(pt.at);
      if (Number.isNaN(t)) continue;
      const row = byTime.get(t) ?? { t };
      row[p] = Math.round(pt.value * 1000) / 10;
      byTime.set(t, row);
    }
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

export function DidItWork({ data }: { data: MarketOverview }) {
  const markets = sortMarkets(data.markets);
  // Open on the market with the most changes: that is where "did it work?" has something to say.
  const first = React.useMemo(() => [...markets].sort((a, b) => (data.timeline.markets[b.id]?.changes.length ?? 0) - (data.timeline.markets[a.id]?.changes.length ?? 0))[0]?.id ?? "", [markets, data.timeline.markets]);
  const [pick, setPick] = React.useState<string | null>(null);
  const id = pick && markets.some((m) => m.id === pick) ? pick : first;
  const market = markets.find((m) => m.id === id);
  const tl = id ? data.timeline.markets[id] : undefined;
  const allPoints = React.useMemo(() => (tl ? buildPoints(tl.series) : []), [tl]);
  const allChanges: TimelineChange[] = React.useMemo(() => [...(tl?.changes ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), [tl]);
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [range, setRange] = useChartRange("market-did-it-work", "all");
  const touch = useTouchDismiss();
  const allTimes = [...allPoints.map((p) => p.t), ...allChanges.map((c) => Date.parse(c.at))].filter((t) => !Number.isNaN(t));
  const options = rangeOptions(spanDays(allTimes));
  const start = rangeStart(shownRange(range, options), allTimes.length ? Math.max(...allTimes) : 0);
  const points = start == null ? allPoints : allPoints.filter((p) => p.t >= start);
  const changes = start == null ? allChanges : allChanges.filter((c) => Date.parse(c.at) >= start);
  const present = PLACES.filter((p) => (tl?.series[p]?.length ?? 0) > 0);
  const shown = present.filter((p) => !hidden.includes(p));
  const times = [...points.map((p) => p.t), ...changes.map((c) => Date.parse(c.at))].filter((t) => !Number.isNaN(t));
  const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
  const tipContent = rechartsTip((label) => {
    const t = Number(label);
    const row = points.find((p) => p.t === t);
    if (!row) return null;
    const that = changes.filter((c) => dayOf(Date.parse(c.at)) === dayOf(t));
    return {
      title: dateWords(t),
      rows: shown.filter((p) => row[p] != null).map((p) => ({ label: PLACE_LABEL[p], value: `${row[p]}%`, color: PLACE_LINE[p].color })),
      footer: that.length ? `Changed that day: ${that.map((c) => `${KIND_WORD[c.kind] ?? c.kind}: ${c.title}`).join("; ")}` : undefined,
    };
  });
  const lo = Math.min(...times);
  const hi = Math.max(...times);

  return (
    <Section
      title="Did it work?"
      description="Each place's readings over time, with the changes made marked on the line. Whether a change worked is judged on What worked."
      actions={
        markets.length > 0 ? (
          <>
            <RangeButtons options={options} value={range} onChange={setRange} label="Did it work: how far back" />
            <Select size="sm" aria-label="Market" value={id} onChange={(e) => setPick(e.target.value)} className="max-w-[16rem]">
              {markets.map((m) => (
                <option key={m.id} value={m.id}>
                  {marketTitle(m)}
                </option>
              ))}
            </Select>
          </>
        ) : undefined
      }
    >
      {!market || points.length === 0 ? (
        <EmptyState icon={LineChartIcon} compact title="No readings for this market yet" description="There is no line to draw until a check has read it." />
      ) : (
        <Card className="space-y-4 p-4">
          <div {...touch.containerProps} className="w-full min-w-0 touch-pan-y" role="img" aria-label={`${marketTitle(market)}: visibility of each place over time, with ${changes.length} change${changes.length === 1 ? "" : "s"} marked. Use the arrow keys to read each reading.`}>
            <ResponsiveContainer width="100%" height={CHART_H.section}>
              <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="t" type="number" scale="time" domain={[lo, hi === lo ? lo + 86_400_000 : hi]} tickFormatter={(t: number) => fmtDate(t).slice(0, -5)} tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
                <Tooltip content={tipContent} active={touch.tooltipActive} cursor={{ stroke: GREY, strokeDasharray: "3 3" }} isAnimationActive={false} />
                {changes.map((c, i) => (
                  <ReferenceLine key={`${c.at}-${i}`} x={Date.parse(c.at)} stroke={GREY} strokeOpacity={0.5} strokeDasharray="4 3" />
                ))}
                {present.map((p) => (
                  <Line key={p} type="monotone" dataKey={p} name={p} stroke={PLACE_LINE[p].color} strokeDasharray={PLACE_LINE[p].dash} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls isAnimationActive={false} hide={hidden.includes(p)} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <ChartLegend
            className="justify-center"
            items={present.map((p) => ({
              key: p,
              label: PLACE_LABEL[p],
              hidden: hidden.includes(p),
              swatch: <span className="inline-block w-4 border-t-2" style={{ borderColor: PLACE_LINE[p].color, borderStyle: PLACE_LINE[p].dash ? "dashed" : "solid" }} aria-hidden />,
            }))}
            onToggle={(k) => setHidden((h) => toggleSeries(h, k, present))}
          />
          <div className="space-y-2 border-t pt-3">
            <h3 className="text-sm font-semibold">Changes marked (dashed vertical lines)</h3>
            {changes.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing has been changed for this market yet.</p>
            ) : (
              <ul className="space-y-2">
                {changes.map((c, i) => (
                  <li key={`${c.at}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDate(c.at)}</span>
                    <Chip variant="neutral">{KIND_WORD[c.kind] ?? c.kind}</Chip>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}
    </Section>
  );
}
