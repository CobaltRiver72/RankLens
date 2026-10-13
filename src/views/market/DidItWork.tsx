// 6. Did it work? One timeline per market: the places' readings over time, with every change marked on it (work items, page patches,
// citations, Business Profile changes, notes). A reading is a visibility share (0 to 100%), so places are comparable; a place with one
// reading is one dot, not a line. Whether a change WORKED is for What worked (control keywords, Google updates); this shows the order of events.

import * as React from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PLACES, type MarketOverview, type Place, type TimelineChange } from "@/lib/market/types";
import { PLACE_LABEL, fmtDay, marketTitle, sortMarkets } from "./format";

const PLACE_COLOR: Record<Place, string> = { organic: "#2563eb", mapPack: "#059669", grid: "#d97706", ai: "#7c3aed", aiKeyword: "#0891b2", aiOverview: "#db2777" };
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
  const points = React.useMemo(() => (tl ? buildPoints(tl.series) : []), [tl]);
  const changes: TimelineChange[] = React.useMemo(() => [...(tl?.changes ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), [tl]);
  const shown = PLACES.filter((p) => (tl?.series[p]?.length ?? 0) > 0);
  const times = [...points.map((p) => p.t), ...changes.map((c) => Date.parse(c.at))].filter((t) => !Number.isNaN(t));
  const lo = Math.min(...times);
  const hi = Math.max(...times);

  return (
    <section aria-labelledby="mk-did" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="mk-did" className="text-base font-semibold">Did it work?</h2>
          <p className="text-sm text-muted-foreground">Each place's readings over time, with the changes made marked on the line. Whether a change worked is judged on What worked.</p>
        </div>
        {markets.length > 0 && (
          <label className="flex min-w-0 max-w-full items-center gap-2 text-xs text-muted-foreground">
            Market
            <select className="h-8 min-w-0 max-w-[16rem] rounded-md border border-input bg-card px-2 text-sm text-foreground" value={id} onChange={(e) => setPick(e.target.value)}>
              {markets.map((m) => (
                <option key={m.id} value={m.id}>
                  {marketTitle(m)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!market || points.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No readings for this market yet, so there is no line to draw.</Card>
      ) : (
        <Card className="space-y-4 p-4">
          <div className="h-64 w-full min-w-0" role="img" aria-label={`${marketTitle(market)}: visibility of each place over time, with ${changes.length} change${changes.length === 1 ? "" : "s"} marked`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="t" type="number" scale="time" domain={[lo, hi === lo ? lo + 86_400_000 : hi]} tickFormatter={(t: number) => fmtDay(new Date(t).toISOString())} tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
                <Tooltip labelFormatter={(t: number) => fmtDay(new Date(t).toISOString())} formatter={(v, name) => [`${v}%`, PLACE_LABEL[String(name) as Place] ?? String(name)]} />
                <Legend formatter={(name: string) => PLACE_LABEL[name as Place] ?? name} wrapperStyle={{ fontSize: 12 }} />
                {changes.map((c, i) => (
                  <ReferenceLine key={`${c.at}-${i}`} x={Date.parse(c.at)} stroke="#94a3b8" strokeDasharray="4 3" />
                ))}
                {shown.map((p) => (
                  <Line key={p} type="monotone" dataKey={p} name={p} stroke={PLACE_COLOR[p]} strokeWidth={2} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Changes marked (dashed lines)</h3>
            {changes.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing has been changed for this market yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {changes.map((c, i) => (
                  <li key={`${c.at}-${i}`} className={cn("flex flex-wrap items-baseline gap-x-2 text-xs")}>
                    <span className="w-14 shrink-0 text-muted-foreground">{fmtDay(c.at)}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{KIND_WORD[c.kind] ?? c.kind}</span>
                    <span className="min-w-0 flex-1">{c.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}
    </section>
  );
}
