// The Google history chart of the Keyword page: where the client stood in each PAID SERP check of this keyword (DataForSEO), a computer line
// and a phone line, and optionally its Google Maps position. Search Console is left out on purpose: it averages every search, this is one
// search at a time. A check that did not find the client is not dropped: it sits on a strip at the bottom, "Not in the top 20", drawn as a
// hollow dot, so a lost ranking reads as lost and not as a gap. A point is a check: click it (or Enter, or a second tap) to read that
// check's results below the chart. Plain SVG like the other charts (docs/DESIGN-SYSTEM.md §8): 220 px tall, the width of its box, a tooltip,
// a legend that hides a line, range buttons past 60 days, the arrow keys.

import * as React from "react";
import { LineChart } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { ChartTooltipBox, FloatingTooltip, type TipRow } from "@/components/charts/ChartTooltip";
import { RangeButtons, shownRange, useChartRange } from "@/components/charts/RangeButtons";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { dateWords, nearestIndex, posText, rangeOptions, rangeStart, spanDays, toViewX, toggleSeries } from "@/lib/charts/chartMath";
import { HIST_DEVICE_NAME, HIST_DEVICES, deviceChecks, devicesPresent, notFoundLabel, plotted, positionWords, sinceStart, type HistDevice, type HistoryCheck } from "@/lib/keyword/serpHistory";
import { fmtDate } from "@/lib/ui/format";
import { CHART_H } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

export interface MapsPoint {
  id: string;
  at: number;
  position: number;
  place: string;
}

const W0 = 640;
const H = CHART_H.panel;
const PAD = { l: 34, r: 10, t: 10, b: 22 };
/** The strip at the bottom where "not found" checks sit. */
const STRIP = 34;
/** The numbers a long rank axis is marked at. */
const RUNG_STEPS = [10, 20, 50, 100];
const SERIES = ["desktop", "mobile", "maps"] as const;
// Same colours as the Position over time chart: the computer is the info colour, the phone the good colour and dashed.
const STROKE: Record<HistDevice, string> = { desktop: "stroke-info", mobile: "stroke-good" };
const FILL: Record<HistDevice, string> = { desktop: "fill-info", mobile: "fill-good" };
const BG: Record<HistDevice, string> = { desktop: "bg-info", mobile: "bg-good" };

type Target = { kind: "serp"; check: HistoryCheck; at: number } | { kind: "maps"; map: MapsPoint; at: number };

export function SerpHistoryChart({ history, maps, selectedId, onPick, chartId = "keyword-serp-history" }: { history: readonly HistoryCheck[]; maps: readonly MapsPoint[]; selectedId: string | null; onPick: (id: string) => void; chartId?: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [W, setW] = React.useState(W0);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 120) setW(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Maps counts to 100, so it starts hidden: the Google lines read closer without it.
  const [hidden, setHidden] = React.useState<string[]>(["maps"]);
  const [range, setRange] = useChartRange(chartId, "all");
  const present = devicesPresent(history);
  const split = present.length > 1;
  const times = [...history.map((h) => h.at), ...maps.map((m) => m.at)];
  const options = rangeOptions(spanDays(times));
  const start = rangeStart(shownRange(range, options), times.length ? Math.max(...times) : 0);

  const shown: Record<HistDevice, HistoryCheck[]> = { desktop: hidden.includes("desktop") ? [] : sinceStart(deviceChecks(history, "desktop"), start), mobile: hidden.includes("mobile") ? [] : sinceStart(deviceChecks(history, "mobile"), start) };
  const serp = [...shown.desktop, ...shown.mobile].sort((a, b) => a.at - b.at);
  const mp = hidden.includes("maps") ? [] : sinceStart(maps, start);
  const lost = serp.filter((c) => plotted(c) == null);
  const stripLabel = notFoundLabel(lost);

  const targets: Target[] = [...serp.map((c): Target => ({ kind: "serp", check: c, at: c.at })), ...mp.map((m): Target => ({ kind: "maps", map: m, at: m.at }))].sort((a, b) => a.at - b.at);
  const allAt = targets.map((t) => t.at);
  const t0 = allAt.length ? Math.min(...allAt) : 0;
  const t1 = allAt.length ? Math.max(...allAt) : 0;
  const x = (t: number) => PAD.l + (t1 === t0 ? (W - PAD.l - PAD.r) / 2 : ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r));

  const found = [...serp.map(plotted), ...mp.map((m) => m.position)].filter((p): p is number => p != null);
  const top = found.length ? Math.max(1, Math.floor(Math.min(...found))) : 1;
  const worst = Math.max(top + 4, found.length ? Math.ceil(Math.max(...found)) : 10);
  const bottom = worst <= 12 ? worst : (RUNG_STEPS.find((v) => v >= worst) ?? worst);
  const rungs = bottom <= 12 ? [top, Math.round(top + (bottom - top) / 2), bottom] : [top, ...RUNG_STEPS.filter((v) => v > top + (bottom - top) / 12 && v <= bottom)];
  const plotBottom = H - PAD.b - (lost.length ? STRIP : 0);
  const y = (pos: number) => PAD.t + ((pos - top) / (bottom - top)) * (plotBottom - PAD.t);
  const stripY = H - PAD.b - 9;
  const yOf = (c: HistoryCheck) => {
    const p = plotted(c);
    return p == null ? stripY : y(p);
  };

  const pickTarget = (clientX: number, _y: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    return nearestIndex(
      targets.map((t) => x(t.at)),
      toViewX(clientX, r.left, r.width, W),
    );
  };
  const p = useChartPointer<SVGSVGElement>({
    count: targets.length,
    pick: pickTarget,
    onActivate: (i) => {
      const t = targets[i];
      if (t?.kind === "serp") onPick(t.check.id);
    },
  });

  const legend = (
    <ChartLegend
      items={[
        ...(present.length ? present : (["desktop"] as HistDevice[])).map((d) => ({
          key: d,
          hidden: hidden.includes(d),
          swatch: <span className={cn("inline-block h-2 w-2 rounded-full", BG[d], split && d === "mobile" && "ring-1 ring-offset-1 ring-good")} aria-hidden />,
          label: <>{split ? `${HIST_DEVICE_NAME[d]} SERP checks (paid)` : d === "mobile" ? "SERP checks on a phone (paid)" : "SERP checks (paid)"}</>,
        })),
        ...(maps.length
          ? [
              {
                key: "maps",
                hidden: hidden.includes("maps"),
                swatch: <span className="inline-block h-2 w-2 bg-warning" aria-hidden />,
                label: <>Google Maps position (paid): counts to 100, so it starts hidden</>,
              },
            ]
          : []),
      ]}
      onToggle={(k) => setHidden((h) => toggleSeries(h, k, SERIES.filter((s) => (s === "maps" ? maps.length : deviceChecks(history, s).length) > 0)))}
    >
      <span>Higher on the chart is higher on Google. A hollow dot: the client was not found in that check.</span>
    </ChartLegend>
  );

  if (history.length < 2) {
    return (
      <div ref={box} className="grid" style={{ minHeight: CHART_H.panel }}>
        <EmptyState compact icon={LineChart} title={history.length ? "One check so far" : "No checks yet"} description={history.length ? "A line needs two or more checks. This check is shown below." : "No paid Google check of this keyword is stored."} />
      </div>
    );
  }

  const act = p.active != null ? targets[p.active] : null;
  const rows: TipRow[] = [];
  let title: string | undefined;
  if (act) {
    title = dateWords(act.at, { time: true });
    // Everything on the same day, so a computer check and a phone check of one morning are read together.
    const day = new Date(act.at).toDateString();
    for (const t of targets.filter((q) => new Date(q.at).toDateString() === day)) {
      if (t.kind === "serp") {
        const c = t.check;
        rows.push({ label: split ? `${HIST_DEVICE_NAME[c.device]} SERP check` : "SERP check", value: positionWords(c), swatchClass: BG[c.device], note: `${c.place.split(",")[0]} · top ${c.depth}`, strong: t === act });
      } else rows.push({ label: "Google Maps", value: posText(t.map.position, 0), swatchClass: "bg-warning", note: t.map.place.split(",")[0], strong: t === act });
    }
  }
  const anchor = (() => {
    if (!act || !p.ref.current) return null;
    const r = p.ref.current.getBoundingClientRect();
    const yy = act.kind === "serp" ? yOf(act.check) : y(act.map.position);
    return { x: r.left + (x(act.at) / W) * r.width, y: r.top + (yy / H) * r.height };
  })();
  const selected = history.find((h) => h.id === selectedId);
  const line = (pts: readonly { at: number; y: number }[]) => pts.map((q) => `${x(q.at).toFixed(1)},${q.y.toFixed(1)}`).join(" ");

  return (
    <div ref={box} className="min-w-0">
      <figure className="space-y-1.5">
        {options.length > 0 && (
          <div className="flex justify-end">
            <RangeButtons options={options} value={range} onChange={setRange} label="SERP history: how far back" />
          </div>
        )}
        <svg
          ref={p.ref}
          viewBox={`0 0 ${W} ${H}`}
          height={H}
          className="block w-full touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="img"
          tabIndex={0}
          aria-label={`Where the client stood in each paid SERP check of this keyword${split ? ", one line for the computer and one for the phone" : ""}${lost.length ? ", checks that did not find it at the bottom" : ""}. Use the arrow keys to read each check and Enter to open it.`}
          style={{ cursor: act?.kind === "serp" ? "pointer" : undefined }}
          {...p.handlers}
        >
          {rungs.map((r) => (
            <g key={r}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(r)} y2={y(r)} className="stroke-border" strokeWidth="1" />
              <text x={PAD.l - 6} y={y(r) + 3} textAnchor="end" className="fill-muted-foreground" fontSize="11">
                {r}
              </text>
            </g>
          ))}
          {lost.length > 0 && (
            <g>
              <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b - STRIP} y2={H - PAD.b - STRIP} className="stroke-muted-foreground" strokeWidth="1" strokeDasharray="4 3" strokeOpacity="0.6" />
              <text x={PAD.l + 4} y={H - PAD.b - STRIP - 5} className="fill-muted-foreground stroke-card" fontSize="11" strokeWidth="3" paintOrder="stroke">
                {stripLabel}
              </text>
            </g>
          )}
          <text x={PAD.l} y={H - 6} className="fill-muted-foreground" fontSize="11">
            {fmtDate(t0)}
          </text>
          <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-muted-foreground" fontSize="11">
            {fmtDate(t1)}
          </text>
          {selected && selected.at >= t0 && selected.at <= t1 && <line x1={x(selected.at)} x2={x(selected.at)} y1={PAD.t} y2={H - PAD.b} className="stroke-primary" strokeWidth="1" strokeOpacity="0.5" />}
          {act && <line x1={x(act.at)} x2={x(act.at)} y1={PAD.t} y2={H - PAD.b} className="stroke-muted-foreground" strokeWidth="1" strokeDasharray="3 3" />}
          {HIST_DEVICES.map((d) => shown[d].length > 1 && <polyline key={d} points={line(shown[d].map((c) => ({ at: c.at, y: yOf(c) })))} fill="none" className={STROKE[d]} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={split && d === "mobile" ? "5 3" : undefined} />)}
          {mp.length > 1 && <polyline points={line(mp.map((m) => ({ at: m.at, y: y(m.position) })))} fill="none" className="stroke-warning" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" strokeDasharray="2 3" />}
          {mp.map((m) => (
            <rect key={`maps|${m.id}`} x={x(m.at) - 3} y={y(m.position) - 3} width={6} height={6} className="fill-warning stroke-background" strokeWidth={act?.kind === "maps" && act.map.id === m.id ? 1.5 : 0} />
          ))}
          {serp.map((c) => {
            const on = act?.kind === "serp" && act.check.id === c.id;
            const lostIt = plotted(c) == null;
            return (
              <g key={c.id}>
                {c.id === selectedId && <circle cx={x(c.at)} cy={yOf(c)} r={7} fill="none" className="stroke-primary" strokeWidth="1.5" />}
                {lostIt ? (
                  <circle cx={x(c.at)} cy={yOf(c)} r={on ? 5 : 3.5} className={cn("fill-card", STROKE[c.device])} strokeWidth="1.5" />
                ) : (
                  <circle cx={x(c.at)} cy={yOf(c)} r={on ? 5 : 3} className={cn(FILL[c.device], "stroke-background")} strokeWidth={on ? 1.5 : 0} />
                )}
              </g>
            );
          })}
        </svg>
        {act && (
          <FloatingTooltip anchor={anchor}>
            <ChartTooltipBox title={title} rows={rows} footer={act.kind === "serp" ? "Click, Enter or tap again to read this check below" : undefined} />
          </FloatingTooltip>
        )}
        <figcaption>{legend}</figcaption>
      </figure>
    </div>
  );
}
