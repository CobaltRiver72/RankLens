// ---------------------------------------------------------------------------
// One keyword's position over time, both sources on one chart, said apart: Search Console's daily average (free, Google's own data,
// averaged over everything the keyword showed for) and the real SERP checks (paid, where the client actually stood in one search at
// one place on one device). A lower number is higher on Google, so the axis is flipped: up is better. Plain SVG, no chart library: it is
// CHART_H.panel tall (docs/DESIGN-SYSTEM.md §8) and draws at the width of the box it sits in, so the text is the same size in a sheet of any width.
//
// Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys show the day under the pointer with both sources'
// numbers and a crosshair; the legend shows or hides each source; a history longer than 60 days gets range buttons (kept while the
// page is open); a SERP check point opens that check (`onGoogleClick`).
//
// Google Maps (the keyword page, docs/PROMPT-KEYWORD-PAGE.md): `maps` adds the client's Maps position over time as a fourth line (squares, warning
// colour). Maps counts to 100, so a legend entry hides it and the axis re-fits the other lines.
//
// One line per device: a keyword checked on a computer AND a phone draws two lines (Computer, Phone), each with its own legend entry and
// colour (the second is also dashed, so colour is never the only difference). A computer check and a phone check are never joined.
// ---------------------------------------------------------------------------

import * as React from "react";
import { LineChart } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { CHART_H } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { ChartTooltipBox, FloatingTooltip, type TipRow } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { RangeButtons, shownRange, useChartRange } from "@/components/charts/RangeButtons";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { NoteDot, useChartNotes } from "@/components/charts/NoteMarkers";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dateWords, nearestIndex, numText, posText, rangeOptions, rangeStart, spanDays, toViewX, toggleSeries } from "@/lib/charts/chartMath";

export interface ChartPoint {
  /** Milliseconds. */
  at: number;
  position: number;
  /** Where and how the check ran, for the tooltip ("Wilmington", "computer"). */
  location?: string;
  /** "computer" / "phone" (or DataForSEO's "desktop" / "mobile"): which line the point is on. Absent = the computer's. */
  device?: string;
  /** One more line about it ("checked from the shop"). */
  note?: string;
}

export interface ScDay {
  date: string;
  position: number;
  clicks?: number;
  impressions?: number;
}

/** The width it draws at before the box has been measured (and where nothing can be measured). */
const W0 = 640;
const H = CHART_H.panel;
const PAD = { l: 34, r: 10, t: 10, b: 22 };

const dayMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Which device's line a SERP check point is on. */
type Dev = "desktop" | "mobile";
const devOf = (p: { device?: string }): Dev => (p.device === "phone" || p.device === "mobile" ? "mobile" : "desktop");
const DEV_LABEL: Record<Dev, string> = { desktop: "Computer", mobile: "Phone" };
const DEVS: readonly Dev[] = ["desktop", "mobile"];
// The second device's colour is the guide's next series colour (good), and its line is dashed.
const DEV_STROKE: Record<Dev, string> = { desktop: "stroke-info", mobile: "stroke-good" };
const DEV_FILL: Record<Dev, string> = { desktop: "fill-info", mobile: "fill-good" };
const DEV_BG: Record<Dev, string> = { desktop: "bg-info", mobile: "bg-good" };
/** The numbers a long rank axis is marked at. */
const RUNG_STEPS = [10, 20, 50, 100];
const SERIES = ["sc", "desktop", "mobile", "maps"] as const;

interface Target {
  kind: "sc" | "google" | "maps";
  device?: Dev;
  at: number;
  position: number;
  day: string;
}

export function PositionChart({
  searchConsole,
  google,
  onGoogleClick,
  chartId = "position-over-time",
  keyword,
  maps = [],
}: {
  searchConsole: readonly ScDay[];
  google: readonly ChartPoint[];
  /** Open a SERP check (a click, Enter, or a second tap on its point). */
  onGoogleClick?: (p: ChartPoint) => void;
  /** Keeps the range per chart while the page is open. */
  chartId?: string;
  /** The keyword this chart is for: its notes (its own, the ones on its target page and the client's) are drawn on it (charts/NoteMarkers). */
  keyword?: string;
  /** The client's Google Maps position per map check (1–100), drawn as its own line; none draws nothing. */
  maps?: readonly ChartPoint[];
}) {
  const { projectId } = useAppState();
  const chartNotes = useChartNotes(keyword ? projectId : null, keyword ? { kind: "keyword", value: keyword } : { kind: "site" });
  // The day last under the pointer, for "Log what we did on …".
  const lastDay = React.useRef<string | null>(null);
  // The width of the box it sits in: the chart draws at that width, so nothing is stretched.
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
  const scAll = React.useMemo(() => searchConsole.filter((p) => p.position > 0).map((p) => ({ ...p, at: dayMs(p.date) })).sort((a, b) => a.at - b.at), [searchConsole]);
  const gcAll = React.useMemo(() => [...google].filter((p) => p.position >= 0).sort((a, b) => a.at - b.at), [google]);
  const mapsAll = React.useMemo(() => [...maps].filter((p) => p.position >= 0).sort((a, b) => a.at - b.at), [maps]);
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [range, setRange] = useChartRange(chartId, "all");
  const allTimes = [...scAll.map((p) => p.at), ...gcAll.map((p) => p.at), ...mapsAll.map((p) => p.at)];
  const options = rangeOptions(spanDays(allTimes));
  const start = rangeStart(shownRange(range, options), allTimes.length ? Math.max(...allTimes) : 0);
  const inRange = (t: number) => start == null || t >= start;
  const sc = hidden.includes("sc") ? [] : scAll.filter((p) => inRange(p.at));
  // Each device's own points: the lines are drawn from these, never from the mix.
  const gcBy: Record<Dev, ChartPoint[]> = { desktop: gcAll.filter((p) => devOf(p) === "desktop"), mobile: gcAll.filter((p) => devOf(p) === "mobile") };
  const present = DEVS.filter((d) => gcBy[d].length > 0);
  const split = present.length > 1;
  const gcShown: Record<Dev, ChartPoint[]> = { desktop: hidden.includes("desktop") ? [] : gcBy.desktop.filter((p) => inRange(p.at)), mobile: hidden.includes("mobile") ? [] : gcBy.mobile.filter((p) => inRange(p.at)) };
  const gc = [...gcShown.desktop, ...gcShown.mobile].sort((a, b) => a.at - b.at);
  const mp = hidden.includes("maps") ? [] : mapsAll.filter((p) => inRange(p.at));
  const all = [...sc, ...gc, ...mp];

  // Every point the pointer can land on, in time order: a Search Console day or a SERP check.
  const targets: Target[] = [...sc.map((q) => ({ kind: "sc" as const, at: q.at, position: q.position, day: q.date })), ...gc.map((q) => ({ kind: "google" as const, device: devOf(q), at: q.at, position: q.position, day: dayOf(q.at) })), ...mp.map((q) => ({ kind: "maps" as const, at: q.at, position: q.position, day: dayOf(q.at) }))].sort((a, b) => a.at - b.at || (a.kind === "sc" ? -1 : 1));

  const t0 = all.length ? Math.min(...all.map((p) => p.at)) : 0;
  const t1 = all.length ? Math.max(...all.map((p) => p.at)) : 0;
  const x = (t: number) => PAD.l + (t1 === t0 ? (W - PAD.l - PAD.r) / 2 : ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r));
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
    onActivate: onGoogleClick
      ? (i) => {
          const t = targets[i];
          // A Search Console day with a SERP check on it opens that check too.
          if (t.kind === "maps") return;
          const g = t.kind === "google" ? gc.find((c) => c.at === t.at && devOf(c) === t.device) : gc.find((c) => dayOf(c.at) === t.day);
          if (g) onGoogleClick(g);
        }
      : undefined,
  });

  const legend = (
    <ChartLegend
      items={[
        {
          key: "sc",
          hidden: hidden.includes("sc"),
          swatch: <span className="inline-block h-0.5 w-4 rounded bg-primary" aria-hidden />,
          label: <>Search Console average, by day (free){scAll.length === 0 ? ": none for this keyword" : ""}</>,
        },
        // One entry per device with checks (a keyword on one device keeps the one "SERP checks" entry it always had).
        ...(present.length ? present : (["desktop"] as Dev[])).map((d) => ({
          key: d,
          hidden: hidden.includes(d),
          swatch: <span className={cn("inline-block rounded-full", DEV_BG[d], split && d === "mobile" ? "h-2 w-2 ring-1 ring-offset-1 ring-good" : "h-2 w-2")} aria-hidden />,
          label: (
            <>
              {split ? `${DEV_LABEL[d]} SERP checks (paid)` : d === "mobile" ? "SERP checks on a phone (paid)" : "SERP checks (paid)"}
              {gcAll.length === 0 ? ": none stored" : ""}
            </>
          ),
        })),
        ...(mapsAll.length
          ? [
              {
                key: "maps",
                hidden: hidden.includes("maps"),
                swatch: <span className="inline-block h-2 w-2 bg-warning" aria-hidden />,
                label: <>Google Maps position (paid){Math.max(...mapsAll.map((q) => q.position)) > 30 ? ": counts to 100, hide it to read the Google lines closer" : ""}</>,
              },
            ]
          : []),
      ]}
      onToggle={(k) => setHidden((h) => toggleSeries(h, k, SERIES.filter((s) => (s === "sc" ? scAll.length : s === "maps" ? mapsAll.length : gcBy[s].length) > 0)))}
    >
      <span>Higher on the chart is higher on Google.</span>
    </ChartLegend>
  );

  if (scAll.length + gcAll.length + mapsAll.length < 2) {
    const n = scAll.length + gcAll.length + mapsAll.length;
    // The chart's own height, so the sheet does not jump when the first point arrives.
    return (
      <div ref={box} className="grid" style={{ minHeight: CHART_H.panel }}>
        <EmptyState
          compact
          icon={LineChart}
          title={n ? "One point so far" : "No positions yet"}
          description={n ? "A line needs two or more days or checks." : "Search Console has no days for this keyword, and no SERP check is stored."}
        />
      </div>
    );
  }

  const maxPos = all.length ? Math.max(...all.map((q) => q.position)) : 10;
  const minPos = all.length ? Math.min(...all.map((q) => q.position)) : 1;
  // Whole-number rungs from the best position seen to the worst, never fewer than 4 apart so the lines don't flatten. A long axis snaps to the
  // numbers people read (1, 10, 20, 50, 100), not whatever the data's worst happened to be (1, 38, 74).
  const top = Math.max(1, Math.floor(minPos));
  const worst = Math.max(top + 4, Math.ceil(maxPos));
  const bottom = worst <= 12 ? worst : (RUNG_STEPS.find((v) => v >= worst) ?? worst);
  const rungs = bottom <= 12 ? [top, Math.round(top + (bottom - top) / 2), bottom] : [top, ...RUNG_STEPS.filter((v) => v > top + (bottom - top) / 12 && v <= bottom)];
  const y = (pos: number) => PAD.t + ((pos - top) / (bottom - top)) * (H - PAD.t - PAD.b);
  const line = (pts: readonly { at: number; position: number }[]) => pts.map((q) => `${x(q.at).toFixed(1)},${y(q.position).toFixed(1)}`).join(" ");

  const act = p.active != null ? targets[p.active] : null;
  if (act) lastDay.current = act.day;
  // Both sources on the active day.
  const scDay = act ? sc.find((q) => q.date === act.day) : undefined;
  const gcDay = act ? gc.filter((q) => dayOf(q.at) === act.day) : [];
  const rows: TipRow[] = [];
  if (scDay) rows.push({ label: "Search Console avg", value: posText(scDay.position), swatchClass: "bg-primary", note: scDay.clicks != null || scDay.impressions != null ? `${numText(scDay.clicks ?? 0)} click${scDay.clicks === 1 ? "" : "s"} · ${numText(scDay.impressions ?? 0)} impression${scDay.impressions === 1 ? "" : "s"}` : undefined });
  for (const g of gcDay) {
    const where = [g.location?.split(",")[0], g.device].filter(Boolean).join(", ");
    const d = devOf(g);
    rows.push({ label: split ? `${DEV_LABEL[d]} SERP check` : "SERP check", value: `${posText(g.position, 0)}${where ? `, ${where}` : ""}`, swatchClass: DEV_BG[d], note: g.note ?? (gcDay.length > 1 ? dateWords(g.at, { time: true }).split(", ")[1] : undefined) });
  }
  for (const m of mp.filter((q) => dayOf(q.at) === act?.day)) rows.push({ label: "Google Maps", value: `${posText(m.position, 0)}${m.location ? `, ${m.location.split(",")[0]}` : ""}`, swatchClass: "bg-warning", note: m.note });
  const canOpen = !!onGoogleClick && gcDay.length > 0;
  const anchor = (() => {
    if (!act || !p.ref.current) return null;
    const r = p.ref.current.getBoundingClientRect();
    return { x: r.left + (x(act.at) / W) * r.width, y: r.top + (y(act.position) / H) * r.height };
  })();

  return (
    <div ref={box} className="min-w-0">
      <figure className="space-y-1.5">
        {options.length > 0 && (
          <div className="flex justify-end">
            <RangeButtons options={options} value={range} onChange={setRange} label="Position over time: how far back" />
          </div>
        )}
        <svg
          ref={p.ref}
          viewBox={`0 0 ${W} ${H}`}
          height={H}
          className="block w-full touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="img"
          tabIndex={0}
          aria-label={`Position over time: Search Console's daily average and the SERP checks${split ? ", one line for the computer and one for the phone" : ""}${mapsAll.length ? " and Google Maps" : ""}. Use the arrow keys to read each day.`}
          style={{ cursor: canOpen ? "pointer" : undefined }}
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
          {all.length > 0 && (
            <>
              <text x={PAD.l} y={H - 6} className="fill-muted-foreground" fontSize="11">
                {fmtDate(t0)}
              </text>
              <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-muted-foreground" fontSize="11">
                {fmtDate(t1)}
              </text>
            </>
          )}
          {act && <line x1={x(act.at)} x2={x(act.at)} y1={PAD.t} y2={H - PAD.b} className="stroke-muted-foreground" strokeWidth="1" strokeDasharray="3 3" />}
          {/* Notes: a dashed line on each note day and a dot on it (hover for the words, click for what changed after). */}
          {all.length > 0 &&
            [...new Set(chartNotes.notes.map((n) => n.day))]
              .filter((d) => dayMs(d) >= t0 && dayMs(d) <= t1)
              .map((d) => {
                const day = chartNotes.notes.filter((n) => n.day === d);
                const nx = x(dayMs(d));
                return (
                  <g key={`note-${d}`}>
                    <line x1={nx} x2={nx} y1={PAD.t} y2={H - PAD.b} className="stroke-muted-foreground" strokeWidth="1" strokeDasharray="4 3" strokeOpacity="0.7" />
                    <NoteDot cx={nx} cy={PAD.t + 4} notes={day} day={d} onOpen={() => chartNotes.open(day)} />
                  </g>
                );
              })}
          {sc.length > 1 && <polyline points={line(sc)} fill="none" className="stroke-primary" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />}
          {DEVS.map((d) => gcShown[d].length > 1 && <polyline key={d} points={line(gcShown[d])} fill="none" className={DEV_STROKE[d]} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={split && d === "mobile" ? "5 3" : undefined} />)}
          {mp.length > 1 && <polyline points={line(mp)} fill="none" className="stroke-warning" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" strokeDasharray="2 3" />}
          {mp.map((q) => (
            <rect key={`maps|${q.at}`} x={x(q.at) - 3} y={y(q.position) - 3} width={6} height={6} className={cn("fill-warning", "stroke-background")} strokeWidth={act && dayOf(q.at) === act.day ? 1.5 : 0} />
          ))}
          {sc.length === 1 && <circle cx={x(sc[0].at)} cy={y(sc[0].position)} r="2.5" className="fill-primary" />}
          {gc.map((q) => (
            <circle key={`${devOf(q)}|${q.at}`} cx={x(q.at)} cy={y(q.position)} r={act && dayOf(q.at) === act.day ? 5 : 3} className={cn(DEV_FILL[devOf(q)], "stroke-background")} strokeWidth={act && dayOf(q.at) === act.day ? 1.5 : 0} />
          ))}
          {scDay && <circle cx={x(scDay.at)} cy={y(scDay.position)} r="4" className="fill-primary stroke-background" strokeWidth="1.5" />}
        </svg>
        {act && (
          <FloatingTooltip anchor={anchor}>
            <ChartTooltipBox title={dateWords(act.day)} rows={rows} footer={canOpen ? "Click, Enter or tap again to open the check" : undefined} />
          </FloatingTooltip>
        )}
        <figcaption className="space-y-1.5">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1">{legend}</div>
            {keyword && projectId && (
              <Button size="xs" variant="outline" className="shrink-0" onClick={() => chartNotes.log(lastDay.current ?? undefined)} title="Log what was done on a day: the day last under the pointer, else today">
                Log what we did{lastDay.current ? ` on ${fmtDate(lastDay.current).replace(/,? \d{4}$/, "")}` : ""}
              </Button>
            )}
          </div>
          {keyword && projectId && chartNotes.notes.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {chartNotes.notes.length} note{chartNotes.notes.length === 1 ? "" : "s"} on this chart: hover a dot for the words, click it for what changed after.
            </p>
          )}
          {chartNotes.ui}
        </figcaption>
      </figure>
    </div>
  );
}
