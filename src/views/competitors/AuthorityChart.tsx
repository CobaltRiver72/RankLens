// The chart of Domain Rating, traffic or referring domains over time (docs/COMPETITOR-RESEARCH.md): the client against its chosen competitors,
// month by month. Plain SVG like the other charts (docs/DESIGN-SYSTEM.md §8): CHART_H.section tall, the width of its box; the client is the primary
// colour, the competitors grey in steps (each also named in the legend, and each a different dash, so colour is never the only difference).
// Hover, tap or the arrow keys read a month; the legend shows and hides a line (never the last one).

import * as React from "react";
import { LineChart } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { ChartTooltipBox, FloatingTooltip, type TipRow } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { chartRows, METRIC_LABEL, type AuthorityMetric, type AuthoritySeries } from "@/lib/research/authority";
import { monthWords, nearestIndex, numText, toViewX, toggleSeries } from "@/lib/charts/chartMath";
import { CHART_H } from "@/lib/ui/sizes";

const W0 = 640;
const H = CHART_H.section;
const PAD = { l: 44, r: 10, t: 10, b: 22 };
/** Greys for the competitors, darkest first, and the dashes that tell them apart. */
const GREY = [0.95, 0.7, 0.5, 0.38, 0.28, 0.2];
const DASH = [undefined, "6 3", "2 3", "8 3 2 3", "4 2", "1 3"];

/** A tidy top for the axis: 100 for a rating, a round number above the highest value otherwise. */
function niceMax(metric: AuthorityMetric, hi: number): number {
  if (metric === "authority") return 100;
  if (hi <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(hi));
  const n = hi / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function AuthorityChart({ series, metric }: { series: readonly AuthoritySeries[]; metric: AuthorityMetric }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [W, setW] = React.useState(W0);
  const [hidden, setHidden] = React.useState<string[]>([]);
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

  const rows = React.useMemo(() => chartRows(series, metric), [series, metric]);
  const withData = series.filter((s) => rows.some((r) => r[s.domain] != null));
  const shown = withData.filter((s) => !hidden.includes(s.domain));
  const months = rows.map((r) => r.month);
  const hi = Math.max(0, ...shown.flatMap((s) => rows.map((r) => (typeof r[s.domain] === "number" ? (r[s.domain] as number) : 0))));
  const top = niceMax(metric, hi);
  const x = (i: number) => PAD.l + (months.length <= 1 ? (W - PAD.l - PAD.r) / 2 : (i / (months.length - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  const p = useChartPointer<SVGSVGElement>({
    count: months.length,
    pick: (cx, _cy, el) => {
      const r = el.getBoundingClientRect();
      return nearestIndex(months.map((_, i) => x(i)), toViewX(cx, r.left, r.width, W));
    },
  });

  if (months.length < 2 || withData.length === 0) {
    return (
      <div ref={box} className="grid" style={{ minHeight: H }}>
        <EmptyState compact icon={LineChart} title={months.length ? "One month so far" : "Nothing read yet"} description={months.length ? "A line needs two or more months. The history grows with each monthly read." : "Read these sites below (the price shows first) and the months appear here."} />
      </div>
    );
  }

  const line = (s: AuthoritySeries) => {
    // A gap in the data breaks the line instead of drawing across it.
    const segs: string[][] = [[]];
    rows.forEach((r, i) => {
      const v = r[s.domain];
      if (typeof v === "number") segs[segs.length - 1].push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
      else if (segs[segs.length - 1].length) segs.push([]);
    });
    return segs.filter((g) => g.length > 0);
  };
  const compIndex = (s: AuthoritySeries) => Math.max(0, series.filter((t) => t.role === "competitor").findIndex((t) => t.domain === s.domain));
  const styleOf = (s: AuthoritySeries) => (s.role === "client" ? { stroke: "hsl(var(--primary))", opacity: 1, dash: undefined, width: 2.25 } : { stroke: "hsl(var(--muted-foreground))", opacity: GREY[compIndex(s) % GREY.length], dash: DASH[compIndex(s) % DASH.length], width: 1.5 });

  const act = p.active != null ? p.active : null;
  const tipRows: TipRow[] =
    act != null
      ? shown.map((s) => {
          const v = rows[act][s.domain];
          const st = styleOf(s);
          return { label: s.role === "client" ? `${s.domain} (you)` : s.domain, value: typeof v === "number" ? numText(v) : "—", color: st.stroke, strong: s.role === "client" };
        })
      : [];
  const anchor = (() => {
    if (act == null || !p.ref.current) return null;
    const r = p.ref.current.getBoundingClientRect();
    return { x: r.left + (x(act) / W) * r.width, y: r.top + (PAD.t / H) * r.height + 20 };
  })();
  const rungs = [0, top / 2, top];

  return (
    <div ref={box} className="min-w-0">
      <figure className="space-y-1.5">
        <svg
          ref={p.ref}
          viewBox={`0 0 ${W} ${H}`}
          height={H}
          className="block w-full touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="img"
          tabIndex={0}
          aria-label={`${METRIC_LABEL[metric]} by month for the client and its competitors. Use the arrow keys to read each month.`}
          {...p.handlers}
        >
          {rungs.map((r) => (
            <g key={r}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(r)} y2={y(r)} className="stroke-border" strokeWidth="1" />
              <text x={PAD.l - 6} y={y(r) + 3} textAnchor="end" className="fill-muted-foreground" fontSize="11">
                {numText(r)}
              </text>
            </g>
          ))}
          <text x={PAD.l} y={H - 6} className="fill-muted-foreground" fontSize="11">
            {monthWords(months[0])}
          </text>
          <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-muted-foreground" fontSize="11">
            {monthWords(months[months.length - 1])}
          </text>
          {act != null && <line x1={x(act)} x2={x(act)} y1={PAD.t} y2={H - PAD.b} className="stroke-muted-foreground" strokeWidth="1" strokeDasharray="3 3" />}
          {/* The competitors first, the client last, so the client's line is never under a grey one. */}
          {[...shown].sort((a, b) => Number(a.role === "client") - Number(b.role === "client")).map((s) => {
            const st = styleOf(s);
            return (
              <g key={s.domain}>
                {line(s).map((g, i) => (g.length === 1 ? <circle key={i} cx={Number(g[0].split(",")[0])} cy={Number(g[0].split(",")[1])} r="2.5" fill={st.stroke} fillOpacity={st.opacity} /> : <polyline key={i} points={g.join(" ")} fill="none" stroke={st.stroke} strokeOpacity={st.opacity} strokeWidth={st.width} strokeDasharray={st.dash} strokeLinejoin="round" strokeLinecap="round" />))}
                {act != null && typeof rows[act][s.domain] === "number" && <circle cx={x(act)} cy={y(rows[act][s.domain] as number)} r="4" fill={st.stroke} fillOpacity={st.opacity} className="stroke-background" strokeWidth="1.5" />}
              </g>
            );
          })}
        </svg>
        {act != null && (
          <FloatingTooltip anchor={anchor}>
            <ChartTooltipBox title={monthWords(months[act])} rows={tipRows} />
          </FloatingTooltip>
        )}
        <figcaption>
          <ChartLegend
            items={withData.map((s) => {
              const st = styleOf(s);
              return {
                key: s.domain,
                hidden: hidden.includes(s.domain),
                swatch: <span className="inline-block h-0.5 w-4 rounded" style={{ background: st.stroke, opacity: st.opacity }} aria-hidden />,
                label: s.role === "client" ? `${s.domain} (you)` : s.domain,
              };
            })}
            onToggle={(k) => setHidden((h) => toggleSeries(h, k, withData.map((s) => s.domain)))}
          />
        </figcaption>
      </figure>
    </div>
  );
}
