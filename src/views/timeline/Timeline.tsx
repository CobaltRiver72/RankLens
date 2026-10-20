// ---------------------------------------------------------------------------
// Timeline (docs/DATA-PLAN.md §5.6): one chart per client, page or keyword — position, clicks, map coverage or AI named-in over time —
// with a marker for every event on it (links live or lost, changes the page watch saw, work done, GBP changes, Google updates, changes
// someone logged) and a line where the work started. Click a marker for what it was, before → after, and "Did it work?".
//
// Two tabs: the Chart (this page) and the Log (ChangeLog.tsx: every change and action of the client, with who, when, before → after, cost and the
// result so far; "See on the Chart" there opens this chart at that entry).
//
// Every number is read from a store on this server and says which (the line under the chart). Nothing here spends or fetches.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { History, Loader2 } from "lucide-react";
import { db, type WorkItem } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { Tabs } from "@/components/ui/tabs";
import { ChangeLog } from "@/views/timeline/ChangeLog";
import type { ChartLink } from "@/lib/changelog/types";
import { LogChangeButton } from "@/components/LogChange";
import { DidItWork } from "@/views/work/DidItWork";
import { learnEvents, learnSeries, type EventsOut, type SeriesOut } from "@/lib/timeline/client";
import { SOURCE_LABEL, eventScope, inScope, markersByDay, scopeContext, type EventSource, type Marker, type Scope, type TimelineEvent } from "@/lib/timeline/events";
import { WhatChangedAfterButton } from "@/views/timeline/WhatChangedAfter";
import { noteMarkerElements, useChartNotes } from "@/components/charts/NoteMarkers";
import { cn } from "@/lib/utils";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { dateWords, monthWords, numText, posText } from "@/lib/charts/chartMath";
import { CHART_H } from "@/lib/ui/sizes";
import { fmtDate, fmtRange } from "@/lib/ui/format";

type MetricTab = "position" | "clicks" | "coverage" | "ai";
const METRIC_TABS: { value: MetricTab; label: string }[] = [
  { value: "position", label: "Position" },
  { value: "clicks", label: "Clicks" },
  { value: "coverage", label: "Map coverage" },
  { value: "ai", label: "AI named-in" },
];
const RANGES = [
  { value: "180", label: "6 months" },
  { value: "365", label: "12 months" },
  { value: "730", label: "2 years" },
] as const;

// One token per kind of event; the legend and the list name each one in words, so colour is never the only signal.
const COLOR: Record<EventSource, string> = {
  logged: "hsl(var(--primary))",
  work: "hsl(var(--good))",
  "page-watch": "hsl(var(--warning))",
  link: "hsl(var(--info))",
  gbp: "hsl(var(--main))",
  "google-update": "hsl(var(--claude))",
  issue: "hsl(var(--bad))",
  patch: "hsl(var(--muted-foreground))",
};
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The value the line has on or just before a day (so a marker sits on the line), else the first one after. */
function valueAt(points: { day: string; value: number | null }[], day: string): number | null {
  let last: number | null = null;
  for (const p of points) {
    if (p.value == null) continue;
    if (p.day <= day) last = p.value;
    else return last ?? p.value;
  }
  return last;
}

export function Timeline() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  if (!projectId || !project) {
    return (
      <ScrollView>
        <PageHeader title="Timeline" subtitle="Everything done for a client, on one line with what the rankings did." />
        <EmptyState icon={History} title="Pick a client" description="The timeline is read from the client's stored data." />
      </ScrollView>
    );
  }
  return <TimelineFor key={project.id} projectId={project.id} projectName={project.name} />;
}

type TimelineTab = "chart" | "log";
const TABS: { id: TimelineTab; label: string }[] = [
  { id: "chart", label: "Chart" },
  { id: "log", label: "Log" },
];
/** Where the Chart opens when the Log sends it here: the entry's line, scope and day. `n` makes a second click on the same entry count. */
interface ChartFocus {
  n: number;
  chart: ChartLink;
}

function TimelineFor({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [tab, setTab] = useScreenTab<TimelineTab>("chart", TABS.map((t) => t.id));
  const [focus, setFocus] = React.useState<ChartFocus | null>(null);
  // The scope the Chart is showing, so "Log a change" in the header is pre-filled with it.
  const [logContext, setLogContext] = React.useState<{ url?: string; keywords?: string[] } | undefined>(undefined);
  // The Log's "See on the Chart": the chart opens on the entry's line, scope and day.
  const openChart = React.useCallback(
    (chart: ChartLink) => {
      setFocus((f) => ({ n: (f?.n ?? 0) + 1, chart }));
      setTab("chart");
    },
    [setTab],
  );
  return (
    <ScrollView>
      <PageHeader title="Timeline" subtitle={`${projectName}: what was done, when, and what the rankings did next.`} actions={<LogChangeButton context={tab === "chart" ? logContext : undefined} />} />
      <Tabs label="Timeline" tabs={TABS} value={tab} onChange={setTab} />
      {tab === "chart" ? <ChartTab projectId={projectId} focus={focus} onContext={setLogContext} /> : <ChangeLog projectId={projectId} onOpenChart={openChart} />}
    </ScrollView>
  );
}

function ChartTab({ projectId, focus, onContext }: { projectId: string; focus: ChartFocus | null; onContext: (c: { url?: string; keywords?: string[] } | undefined) => void }) {
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const f0 = focus?.chart;
  const [metric, setMetric] = React.useState<MetricTab>(f0?.metric ?? "position");
  const [range, setRange] = React.useState<(typeof RANGES)[number]["value"]>(() => {
    if (!f0) return "365";
    const days = (Date.now() - dayMs(f0.day)) / 86_400_000;
    return days <= 170 ? "180" : days <= 360 ? "365" : "730";
  });
  const [scopeKey, setScopeKey] = React.useState(f0 ? (f0.scope.kind === "site" ? "site" : f0.scope.kind === "page" ? `p:${f0.scope.value}` : `k:${f0.scope.value}`) : "site");
  // The day the Log sent us to: a dashed line on the chart and the list for that day.
  const [focusDay, setFocusDay] = React.useState<string | null>(f0?.day ?? null);
  const [data, setData] = React.useState<EventsOut | null>(null);
  const [series, setSeries] = React.useState<SeriesOut | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<string | null>(f0?.day ?? null);
  const [loading, setLoading] = React.useState(false);
  // Dot kinds hidden from the chart with the legend (the list below keeps every event).
  const [hiddenSources, setHiddenSources] = React.useState<EventSource[]>([]);
  const touch = useTouchDismiss();
  // The day under the pointer or the arrow keys (recharts reports both through onMouseMove), for Enter.
  const activeDay = React.useRef<string | null>(null);

  const pages = React.useMemo(() => [...new Set(tracked.filter((t) => t.status !== "retired" && t.pageUrl).map((t) => t.pageUrl as string))], [tracked]);
  const keywords = React.useMemo(() => tracked.filter((t) => t.status !== "retired").map((t) => t.query), [tracked]);
  const scope: Scope = scopeKey === "site" ? { kind: "site" } : scopeKey.startsWith("p:") ? { kind: "page", value: scopeKey.slice(2) } : { kind: "keyword", value: scopeKey.slice(2) };
  // The notes (what was done, by you or Claude) are the shared layer's: a dashed line and a dot per day, hover for the words, click for "What changed after".
  // A Google update logged as a note is the "Google update" dot below, so it is not drawn twice.
  const chartNotes = useChartNotes(projectId, scope);
  const shownNotes = React.useMemo(() => (hiddenSources.includes("logged") ? [] : chartNotes.notes.filter((n) => n.kind !== "algorithm-update")), [chartNotes.notes, hiddenSources]);
  // A scope the Log named that is not a tracked page or keyword (a page nobody tracks) falls back to the whole client, once the tracked ones are known.
  React.useEffect(() => {
    if (!tracked.length || scopeKey === "site") return;
    const ok = scopeKey.startsWith("p:") ? pages.includes(scopeKey.slice(2)) : keywords.includes(scopeKey.slice(2));
    if (!ok) setScopeKey("site");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracked]);
  React.useEffect(() => {
    onContext(scope.kind === "page" ? { url: scope.value } : scope.kind === "keyword" ? { keywords: [scope.value] } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  // Events: when the client is opened, and again a few seconds after a change is logged or work is marked done here (the server reads
  // them from the vault, which this browser saves to in the background).
  const edits = useLiveQuery(async () => (await db.annotation.where("projectId").equals(projectId).count()) * 1000 + (await db.workItem.where("projectId").equals(projectId).filter((w) => w.status === "done").count()), [projectId]);
  const first = React.useRef(true);
  React.useEffect(() => {
    let off = false;
    const run = () =>
      learnEvents(projectId).then(
        (d) => !off && setData(d),
        (e) => !off && setError(e instanceof Error ? e.message : String(e)),
      );
    if (first.current) {
      first.current = false;
      setData(null);
      void run();
      return () => {
        off = true;
      };
    }
    // Twice: the save to the server is in the background and takes a few seconds.
    const timers = [3500, 9000].map((ms) => window.setTimeout(() => void run(), ms));
    return () => {
      off = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [projectId, edits]);

  // The line: position reads the daily rank checks where the scope has them, else Search Console's average position.
  React.useEffect(() => {
    let off = false;
    setLoading(true);
    setError(null);
    const to = iso(Date.now());
    const from = iso(Date.now() - Number(range) * 86_400_000);
    (async () => {
      let s: SeriesOut;
      if (metric === "position") {
        s = await learnSeries(projectId, "rank", scope, from, to);
        if (s.points.length < 3) s = await learnSeries(projectId, "gsc-position", scope, from, to);
      } else s = await learnSeries(projectId, metric === "clicks" ? "clicks" : metric, scope, from, to);
      if (!off) setSeries(s);
    })()
      .catch((e) => !off && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, metric, range, scopeKey]);

  const ctx = React.useMemo(() => scopeContext(tracked), [tracked]);
  const from = iso(Date.now() - Number(range) * 86_400_000);
  const events = React.useMemo(() => (data?.events ?? []).filter((e) => e.day >= from && inScope(e, scope, ctx)), [data, scopeKey, ctx, from]); // eslint-disable-line react-hooks/exhaustive-deps
  const markers = React.useMemo(() => markersByDay(events), [events]);
  const pts = (series?.points ?? []).filter((p) => p.value != null).map((p) => ({ t: dayMs(p.day), day: p.day, value: p.value as number }));
  const lower = series?.better === "lower";
  const selected: Marker | null = markers.find((m) => m.day === picked) ?? null;
  const startedOn = data?.startedOn && data.startedOn >= from ? data.startedOn : null;
  // The chart starts where the line does: a dot before the first number would sit on nothing (it is still in the list below).
  const domainMin = pts.length ? pts[0].t : dayMs(from);
  const drawn = React.useMemo(() => markersByDay(events.filter((e) => e.source !== "logged" && !hiddenSources.includes(e.source))), [events, hiddenSources]).filter((m) => dayMs(m.day) >= domainMin);
  const valueText = (v: number) => (lower ? posText(v) : series?.unit.startsWith("%") ? `${Math.round(v * 10) / 10}%` : numText(v));
  const tipContent = rechartsTip((label) => {
    const t = Number(label);
    const pt = pts.find((x) => x.t === t);
    if (!pt) return null;
    const m = drawn.find((x) => x.day === pt.day);
    return {
      title: dateWords(pt.day),
      rows: [
        { label: series?.label ?? "Value", value: valueText(pt.value), color: "hsl(var(--primary))", note: series?.unit },
        ...(m?.events ?? []).slice(0, 4).map((e) => ({ label: SOURCE_LABEL[e.source], value: "", swatchClass: undefined, color: COLOR[e.source], note: e.title })),
        ...shownNotes.filter((n) => n.day === pt.day).slice(0, 3).map((n) => ({ label: SOURCE_LABEL.logged, value: "", swatchClass: undefined, color: COLOR.logged, note: n.label })),
      ],
      footer: m || shownNotes.some((n) => n.day === pt.day) ? `${m && m.events.length > 4 ? `${m.events.length - 4} more. ` : ""}Click or press Enter for what happened that day.` : startedOn === pt.day ? "Work started this day." : undefined,
    };
  });
  const domainMax = Date.now();

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented size="default" options={METRIC_TABS} value={metric} onChange={setMetric} label="What the line shows" />
        <Field label="For" className="max-w-full">
          <Select value={scopeKey} onChange={(e) => (setScopeKey(e.target.value), setPicked(null))} className="max-w-[16rem]" aria-label="Whole client, a page or a keyword">
            <option value="site">The whole client</option>
            {pages.length > 0 && (
              <optgroup label="A page">
                {pages.map((p) => (
                  <option key={p} value={`p:${p}`}>
                    {p.replace(/^https?:\/\/(www\.)?/, "")}
                  </option>
                ))}
              </optgroup>
            )}
            {keywords.length > 0 && (
              <optgroup label="A keyword">
                {keywords.map((k) => (
                  <option key={k} value={`k:${k}`}>
                    {k}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
        </Field>
        <Segmented size="default" options={RANGES.map((r) => ({ value: r.value, label: r.label }))} value={range} onChange={setRange} label="How far back" />
        {loading && <Loader2 className="mb-2.5 h-4 w-4 animate-spin text-muted-foreground" aria-label="Reading" />}
      </div>

      {error && <Note tone="bad">The timeline could not be read. Try again in a minute.</Note>}
      {focusDay && (
        <Note tone="info" actions={<Button size="sm" variant="ghost" onClick={() => (setFocusDay(null), setPicked(null))}>Clear</Button>}>
          Showing the Chart at the Log entry from {fmtDate(focusDay)} (the dashed line).
        </Note>
      )}

      <Card className="p-4" role="region" aria-label="Timeline chart">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 className="text-sm font-semibold">{series ? `${series.label}${scope.kind === "site" ? "" : `: ${scope.kind === "page" ? scope.value.replace(/^https?:\/\/(www\.)?/, "") : scope.value}`}` : "…"}</h2>
          {series && <span className="text-xs text-muted-foreground">{series.unit}{lower ? " (up is better)" : ""}</span>}
        </div>
        {!series ? (
          error ? null : (
            <div className="flex items-center justify-center" style={{ minHeight: CHART_H.page }} role="status" aria-label="Loading">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden />
            </div>
          )
        ) : pts.length === 0 && !loading ? (
          <div className="flex flex-col justify-center" style={{ minHeight: CHART_H.page }}>
            <EmptyState icon={History} compact title="Nothing stored for this yet" description={series.note ?? "Nothing is on record for this view."} />
          </div>
        ) : (
          <div
            {...touch.containerProps}
            className="w-full touch-pan-y"
            onKeyDown={(e) => {
              // Enter on the point the arrow keys reached opens that day's events, as a click on its dot does.
              if (e.key !== "Enter") return;
              const day = activeDay.current;
              if (day && drawn.some((m) => m.day === day)) setPicked(day === picked ? null : day);
            }}
          >
            <ResponsiveContainer width="100%" height={CHART_H.page}>
              <ComposedChart
                data={pts}
                margin={{ top: 12, right: 12, bottom: 0, left: -8 }}
                accessibilityLayer
                onMouseMove={(st: { activeLabel?: string | number } | undefined) => {
                  activeDay.current = st?.activeLabel != null ? iso(Number(st.activeLabel)) : null;
                }}
                onMouseLeave={() => {
                  activeDay.current = null;
                }}
                onClick={(st: { activeLabel?: string | number } | undefined) => {
                  // A tap or click on a point with events opens them (the dots are small to hit on a phone).
                  const day = st?.activeLabel != null ? iso(Number(st.activeLabel)) : null;
                  if (day) chartNotes.pickDay(day);
                  if (day && drawn.some((m) => m.day === day)) setPicked(day === picked ? null : day);
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="t" type="number" scale="time" domain={[domainMin, domainMax]} tickFormatter={(t: number) => monthWords(iso(t).slice(0, 7))} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" minTickGap={28} />
                <YAxis reversed={lower} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} domain={lower ? [1, "auto"] : [0, "auto"]} width={36} />
                <Tooltip content={tipContent} active={touch.tooltipActive} cursor={{ stroke: "hsl(var(--muted-foreground))", strokeDasharray: "3 3" }} isAnimationActive={false} />
                {startedOn && <ReferenceLine x={dayMs(startedOn)} stroke="hsl(var(--muted-foreground))" strokeDasharray="6 3" label={{ value: "Work started", position: "insideTopLeft", fontSize: 11 }} />}
                {focusDay && dayMs(focusDay) >= domainMin && <ReferenceLine x={dayMs(focusDay)} stroke="hsl(var(--primary))" strokeDasharray="2 3" label={{ value: "Log entry", position: "insideTopRight", fontSize: 11 }} />}
                <Line type="monotone" dataKey="value" stroke="hsl(var(--primary))" strokeWidth={2} dot={pts.length < 40} isAnimationActive={false} connectNulls />
                {drawn.map((m) => {
                  const y = valueAt(series?.points ?? [], m.day);
                  if (y == null) return null;
                  return (
                    <ReferenceDot
                      key={m.day}
                      x={dayMs(m.day)}
                      y={y}
                      r={picked === m.day ? 8 : 5}
                      fill={COLOR[m.source]}
                      stroke="hsl(var(--card))"
                      strokeWidth={1.5}
                      ifOverflow="visible"
                      className="cursor-pointer"
                      onClick={() => setPicked(m.day === picked ? null : m.day)}
                    />
                  );
                })}
                {noteMarkerElements({ notes: shownNotes.filter((n) => dayMs(n.day) >= domainMin), x: (d) => dayMs(d), y: (d) => valueAt(series?.points ?? [], d), onOpen: chartNotes.open })}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <div aria-label="What the dots are (click one to show or hide its dots)">
          <ChartLegend
            className="mt-2"
            items={(Object.keys(COLOR) as EventSource[]).map((src) => ({ key: src, label: SOURCE_LABEL[src], hidden: hiddenSources.includes(src), swatch: <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLOR[src] }} aria-hidden /> }))}
            onToggle={(k) => setHiddenSources((h) => (h.includes(k as EventSource) ? h.filter((x) => x !== k) : [...h, k as EventSource]))}
          >
            {startedOn && (
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-0 w-4 border-t-2 border-dashed border-muted-foreground" aria-hidden />
                Work started {fmtDate(startedOn)}
              </span>
            )}
          </ChartLegend>
        </div>
        {chartNotes.bar && <div className="mt-2">{chartNotes.bar}</div>}
        {chartNotes.ui}
        {series && (
          <p className="mt-2 text-xs text-muted-foreground">
            Source: {series.source}, {fmtRange(series.from, series.to)}. {data ? `${events.length} events on this view` : "Reading the events…"}; the dots are what was done or seen, and a dot on the line is not proof that it moved it.
            {series.note && pts.length > 0 ? ` ${series.note}` : ""}
          </p>
        )}
      </Card>

      <section aria-label="Events" className="space-y-2">
        <h2 className="text-sm font-semibold">{selected ? `What happened on ${fmtDate(selected.day)}` : "Click a dot for what it was"}</h2>
        {selected ? <EventList projectId={projectId} events={selected.events} /> : <EventList projectId={projectId} events={[...events].reverse().slice(0, 8)} compact />}
        {!selected && events.length > 8 && <p className="text-xs text-muted-foreground">The newest 8 of {events.length}. Click a dot to see a day's.</p>}
        {data && events.length === 0 && <p className="text-sm text-muted-foreground">Nothing is on record for this view yet. Log a change, mark work done, or let the page watch read the pages for a week.</p>}
      </section>
    </>
  );
}

/**
 * A synthetic finished work item, so an event reads through the same "Did it work?" as work does. A note naming several keywords has no single
 * subject there: its table is "What changed after" (null here).
 */
function asWork(projectId: string, e: TimelineEvent): WorkItem | null {
  const { scope } = eventScope(e);
  if (scope.kind === "keywords") return null;
  const subjectKind = scope.kind;
  const subjectValue = scope.kind === "site" ? undefined : scope.value;
  return { id: `event|${e.id}`, projectId, kind: e.kind, title: e.title, status: "done", doneOn: e.day, subjectKind, subjectValue } as unknown as WorkItem;
}

/** Events a keyword-by-keyword table can be read for: what was done (not a Google update, an issue marker or a profile read). */
const READABLE: EventSource[] = ["logged", "work", "link", "patch", "page-watch"];

function EventList({ projectId, events, compact = false }: { projectId: string; events: TimelineEvent[]; compact?: boolean }) {
  return (
    <ul className="space-y-2">
      {events.map((e) => (
        <li key={e.id} className="rounded-xl border bg-card p-3 text-sm shadow-soft">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {/* The dot is the colour the chart draws this kind in; the words say which kind it is. */}
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: COLOR[e.source] }} aria-hidden />
            <span className="font-medium text-foreground">{SOURCE_LABEL[e.source]}</span>
            <span>{fmtDate(e.day)}</span>
          </div>
          <p className={cn("mt-1 [overflow-wrap:anywhere]", e.tone === "down" && "text-bad")}>{e.title}</p>
          {(e.before != null || e.after != null) && (
            <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              Before: <span className="text-foreground">{e.before ?? "(none)"}</span> → After: <span className="text-foreground">{e.after ?? "(none)"}</span>
            </p>
          )}
          {e.detail && <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{e.detail}</p>}
          {e.keywords && e.keywords.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Keywords: {e.keywords.join(", ")}</p>}
          {e.url && e.source !== "google-update" && <p className="mt-1 break-all text-xs text-muted-foreground">Page: {e.url}</p>}
          {!compact && e.source !== "google-update" && (() => {
            const w = asWork(projectId, e);
            return w ? <DidItWork item={w} /> : null;
          })()}
          {READABLE.includes(e.source) && e.kind !== "link-lost" && (
            <div className="mt-2">
              <WhatChangedAfterButton projectId={projectId} event={e.id} label={e.title} day={e.day} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
