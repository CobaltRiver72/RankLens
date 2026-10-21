// AI Visibility → Overview: how each AI answered (named, change since the last check, average position, cited), the trend, share of voice
// against the competitors, and what changed. Every number says how many answers it is made of. Questions that name the client (brand
// checks) are never counted: the AIs name a business when asked about it by name. Their answers are listed on their own.

import * as React from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ColumnDef } from "@tanstack/react-table";
import { Sparkles } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiOverview, type AiOverview } from "@/lib/ai/client";
import { rateText, share, type PlatformScore } from "@/lib/ai/metrics";
import { NOT_OFFERED, platformOf } from "@/lib/ai/platforms";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, CHART_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import { rechartsTip } from "@/components/charts/ChartTooltip";
import { useTouchDismiss } from "@/components/charts/useChartPointer";
import { RangeButtons, shownRange, useChartRange } from "@/components/charts/RangeButtons";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { noteMarkerElements, useChartNotes, valueOnLine } from "@/components/charts/NoteMarkers";
import { dateWords, filterByRange, rangeOptions, spanDays, toggleSeries } from "@/lib/charts/chartMath";
import { AiVisits } from "@/views/ga4channels/AiVisits";
import { ReadError, Reading, namedVariant } from "./parts";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const PRIMARY = "hsl(var(--primary))";
const GREY = "hsl(var(--muted-foreground))";

/** The change in how often the AI names the client since the check before, in points: up is good, down is bad. */
function Change({ points }: { points: number | null }) {
  if (points == null) return <span className="text-muted-foreground" title="First check: nothing to compare yet">—</span>;
  if (points === 0) return <span className="text-muted-foreground">no change</span>;
  return (
    <span className={cn("tabular-nums", points > 0 ? "text-good" : "text-bad")}>
      {points > 0 ? "▲" : "▼"} {Math.abs(points)} points
    </span>
  );
}

function NamedCell({ s }: { s: PlatformScore }) {
  if (s.now.runs === 0) return <span className="text-muted-foreground">No answers in the latest check</span>;
  return (
    <span className="block min-w-0">
      <Chip variant={namedVariant(share(s.now.mentioned))}>{pct(share(s.now.mentioned))}</Chip>
      <span className="block truncate text-xs text-muted-foreground">named in {rateText(s.now.mentioned)} answers</span>
    </span>
  );
}

const positionText = (s: PlatformScore) => (s.now.runs === 0 ? "—" : s.now.avgRank != null ? `#${s.now.avgRank}` : "not named");
const citedText = (s: PlatformScore) => (s.now.runs === 0 ? "—" : rateText(s.now.cited));

const SCORE_COLUMNS: ColumnDef<PlatformScore, unknown>[] = [
  {
    id: "platform",
    header: "AI",
    size: COL_W.text,
    accessorFn: (s) => platformOf(s.platform)?.label ?? s.platform,
    cell: ({ row }) => <span className="block truncate text-sm font-medium">{platformOf(row.original.platform)?.label ?? row.original.platform}</span>,
    meta: { label: "AI" } satisfies ColumnMetaRL,
  },
  {
    id: "named",
    header: "Named",
    size: COL_W.status,
    accessorFn: (s) => share(s.now.mentioned) ?? undefined,
    cell: ({ row }) => <NamedCell s={row.original} />,
    meta: { label: "Named (share of answers that name the client)", exportValue: (s: PlatformScore) => rateText(s.now.mentioned) } satisfies ColumnMetaRL,
  },
  {
    id: "change",
    header: "Since the last check",
    size: COL_W.status,
    accessorFn: (s) => s.visibilityChange ?? undefined,
    cell: ({ row }) => <Change points={row.original.visibilityChange} />,
    meta: { label: "Change since the last check (points)", align: "right", exportValue: (s: PlatformScore) => s.visibilityChange ?? undefined } satisfies ColumnMetaRL,
  },
  {
    id: "position",
    header: "Average position",
    size: COL_W.number,
    accessorFn: (s) => s.now.avgRank ?? undefined,
    cell: ({ row }) => <span className="tabular-nums">{positionText(row.original)}</span>,
    meta: { label: "Average position", align: "right", exportValue: (s: PlatformScore) => positionText(s) } satisfies ColumnMetaRL,
  },
  {
    id: "cited",
    header: "Site cited",
    size: COL_W.number,
    accessorFn: (s) => share(s.now.cited) ?? undefined,
    cell: ({ row }) => <span className="tabular-nums">{citedText(row.original)}</span>,
    meta: { label: "Site cited", align: "right", exportValue: (s: PlatformScore) => citedText(s) } satisfies ColumnMetaRL,
  },
];

function Trend({ points, projectId }: { points: AiOverview["trend"]; projectId: string }) {
  // Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys give a check's date and both numbers; the legend shows or
  // hides each line; more than 60 days of checks get range buttons.
  const all = points.filter((p) => p.share != null);
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [range, setRange] = useChartRange("ai-trend", "all");
  const touch = useTouchDismiss();
  // The client's notes ("we fixed X"): AI answers are about the whole business, so every note of the client (shared layer, charts/NoteMarkers).
  const chartNotes = useChartNotes(projectId, { kind: "site" });
  const options = rangeOptions(spanDays(all.map((p) => p.cycleAt)));
  const pts = filterByRange(all, shownRange(range, options), (p) => p.cycleAt);
  const data = pts.map((p) => ({ t: p.cycleAt, share: p.share == null ? undefined : Math.round(p.share * 100), rolling: p.rolling == null ? undefined : Math.round(p.rolling * 100) }));
  const tip = rechartsTip((label) => {
    const t = Number(label);
    const row = data.find((d) => d.t === t);
    if (!row) return null;
    return {
      title: dateWords(t),
      rows: [
        ...(!hidden.includes("share") ? [{ label: "Answers naming the client", value: row.share == null ? "—" : `${row.share}%`, color: GREY }] : []),
        ...(!hidden.includes("rolling") ? [{ label: "Average of the last four checks", value: row.rolling == null ? "—" : `${row.rolling}%`, color: PRIMARY }] : []),
      ],
    };
  });
  if (all.length < 2) return <p className="text-xs text-muted-foreground">The trend appears after the second check.</p>;
  const lo = data[0].t;
  const hi = data[data.length - 1].t;
  return (
    <div className="space-y-2">
      {options.length > 0 && (
        <div className="flex justify-end">
          <RangeButtons options={options} value={range} onChange={setRange} label="AI trend: how far back" />
        </div>
      )}
      <div {...touch.containerProps} className="w-full min-w-0 touch-pan-y" role="img" aria-label="Share of answers naming the client, by check. Use the arrow keys to read each check.">
        <ResponsiveContainer width="100%" height={CHART_H.panel}>
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer onClick={(st: { activeLabel?: string | number } | undefined) => st?.activeLabel != null && chartNotes.pickDay(new Date(Number(st.activeLabel)).toISOString().slice(0, 10))}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={[lo, hi === lo ? lo + 86_400_000 : hi]} tickFormatter={(t: number) => fmtDate(t).slice(0, -5)} tick={{ fontSize: 11 }} />
            <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11 }} width={40} />
            <Tooltip content={tip} active={touch.tooltipActive} cursor={{ stroke: GREY, strokeDasharray: "3 3" }} isAnimationActive={false} />
            <Line type="monotone" dataKey="share" name="Each check" stroke={GREY} strokeOpacity={0.6} strokeWidth={1.5} dot={{ r: 2.5 }} connectNulls isAnimationActive={false} hide={hidden.includes("share")} />
            <Line type="monotone" dataKey="rolling" name="Average of the last four checks" stroke={PRIMARY} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls isAnimationActive={false} hide={hidden.includes("rolling")} />
            {noteMarkerElements({ notes: chartNotes.notes, x: (d) => Date.parse(`${d}T12:00:00Z`), y: (d) => valueOnLine(data.map((r) => ({ day: new Date(r.t).toISOString().slice(0, 10), value: r.rolling ?? r.share ?? null })), d), onOpen: chartNotes.open })}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ChartLegend
        items={[
          { key: "share", label: "Each check", hidden: hidden.includes("share"), swatch: <span className="inline-block h-0.5 w-4 rounded bg-muted-foreground/40" aria-hidden /> },
          { key: "rolling", label: "Average of the last four checks", hidden: hidden.includes("rolling"), swatch: <span className="inline-block h-0.5 w-4 rounded bg-primary" aria-hidden /> },
        ]}
        onToggle={(k) => setHidden((h) => toggleSeries(h, k, ["share", "rolling"]))}
      />
      {chartNotes.bar}
      {chartNotes.ui}
      <p className="text-xs text-muted-foreground">
        Share of answers that name the client, per check ({fmtDate(pts[0].cycleAt)} to {fmtDate(pts[pts.length - 1].cycleAt)}).
      </p>
    </div>
  );
}

export function Overview({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [data, setData] = React.useState<AiOverview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    aiOverview(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, project.aiTracking?.on, tick]);

  if (error) return <ReadError what="the answers" onRetry={() => setTick((n) => n + 1)} />;
  if (!data) return <Reading what="the stored answers" />;
  const on = !!project.aiTracking?.on;
  if (!data.runs) {
    return (
      <>
        <EmptyState
          icon={Sparkles}
          title="No answers yet"
          description={
            on
              ? `AI tracking is on. The first check is queued or running: DataForSEO answers within minutes to an hour, and the results appear here. ${data.status.counts.queued + data.status.counts.posted} answers are waiting.`
              : "AI tracking is off for this client, so nothing has been sent to ChatGPT, Gemini or Google. Review the questions and switch it on in Settings: it shows the monthly cost first and asks a second click."
          }
          action={<Button onClick={goSettings}>Open Settings</Button>}
        />
        {data.status.lastError && <Note tone="warning">The last answer that failed said: {data.status.lastError.error}</Note>}
      </>
    );
  }
  const caveats = data.platforms.map((s) => platformOf(s.platform)).filter((p) => p?.caveat);
  return (
    <>
      <p className="text-xs text-muted-foreground">
        From the check of {data.cycleAt ? fmtDateTime(data.cycleAt) : "—"}; {data.runs} answers stored. Source: each AI's own answer, read through DataForSEO. A number says how many answers it is made of.
        {data.brand.prompts.length > 0 && ` Counted: only questions that don't name the client (${data.brand.prompts.length} brand ${data.brand.prompts.length === 1 ? "check is" : "checks are"} left out and shown below).`}
      </p>
      <Section title="How each AI answered">
        {wide ? (
          <TableFrame rows={data.platforms.length} density="twoLine">
            <DataTable<PlatformScore>
              data={data.platforms}
              columns={SCORE_COLUMNS}
              getRowId={(s) => s.platform}
              searchText={(s) => platformOf(s.platform)?.label ?? s.platform}
              searchPlaceholder="Search the AIs…"
              exportName="ranklens-ai-overview"
              density="twoLine"
            />
          </TableFrame>
        ) : (
          <PhoneCards
            rows={data.platforms}
            getId={(s) => s.platform}
            title={(s) => <span className="text-sm font-medium">{platformOf(s.platform)?.label ?? s.platform}</span>}
            stats={(s) => [
              { label: "Named", value: <NamedCell s={s} /> },
              { label: "Since the last check", value: <Change points={s.visibilityChange} /> },
              { label: "Average position", value: positionText(s) },
              { label: "Site cited", value: citedText(s) },
            ]}
          />
        )}
        {caveats.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {caveats.map((p) => p!.label).join(" and ")}: {caveats[0]!.caveat}.
          </p>
        )}
      </Section>
      <AiVisits key={project.id} project={project} />
      {data.brand.prompts.length > 0 && (
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Brand checks (not counted)</h3>
          <p className="text-xs text-muted-foreground">
            Questions that name the client. The AIs name a business when asked about it by name, so these say how the AIs describe it, not whether people find it. Open them on the Questions tab.
          </p>
          <ul className="space-y-0.5 text-xs">
            {data.brand.prompts.map((x) => (
              <li key={x.id} className="[overflow-wrap:anywhere]">"{x.text}"</li>
            ))}
          </ul>
          {data.brand.platforms.some((s) => s.now.runs > 0) && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs">
              {data.brand.platforms
                .filter((s) => s.now.runs > 0)
                .map((s) => (
                  <li key={s.platform}>
                    <span className="font-medium">{platformOf(s.platform)?.label}</span> <span className="text-muted-foreground">named in {rateText(s.now.mentioned)}, site cited in {rateText(s.now.cited)}</span>
                  </li>
                ))}
            </ul>
          )}
        </Card>
      )}
      <div className="grid items-stretch gap-3 lg:grid-cols-2">
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Trend</h3>
          <Trend points={data.trend} projectId={project.id} />
        </Card>
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Share of voice</h3>
          <p className="text-xs text-muted-foreground">Of all the mentions of the client and the tracked competitors in the latest check.</p>
          <ul className="space-y-2">
            {data.shareOfVoice.map((s) => (
              <li key={s.key} className="text-xs">
                <div className="flex justify-between gap-2">
                  <span className={cn("min-w-0 truncate", s.key === "client" && "font-semibold")}>{s.key === "client" ? "You" : s.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {pct(s.share)} · {s.mentions} mentions
                  </span>
                </div>
                <Tip
                  className="mt-0.5 h-1.5 rounded bg-muted"
                  label={`${s.key === "client" ? "You" : s.name}: ${pct(s.share)} of the mentions, ${s.mentions} mentions`}
                  tip={{
                    title: s.key === "client" ? "You" : s.name,
                    rows: [
                      { label: "Share of voice", value: pct(s.share), swatchClass: s.key === "client" ? "bg-primary" : "bg-muted-foreground/50", strong: true },
                      { label: "Mentions", value: String(s.mentions) },
                      { label: "Citations", value: `${s.citations}${s.citationShare != null ? ` · ${pct(s.citationShare)} of citations` : ""}` },
                    ],
                    footer: "Of all the mentions of the client and the tracked competitors in the latest check.",
                  }}
                >
                  <div className={cn("h-1.5 rounded", s.key === "client" ? "bg-primary" : "bg-muted-foreground/50")} style={{ width: `${Math.round((s.share ?? 0) * 100)}%` }} />
                </Tip>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {data.sentiment && (
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">How the sentences about the client read</h3>
          <p className="text-xs text-muted-foreground">Each sentence of the latest check that names the client, read by a small AI model as positive, neutral or negative ("unclear" when it could not tell).</p>
          <ul className="space-y-1 text-xs">
            {Object.entries(data.sentiment).map(([id, t]) => (
              <li key={id} className="flex flex-wrap gap-x-3">
                <span className="min-w-[8rem] font-medium">{platformOf(id)?.label ?? id}</span>
                <span className="text-good">{t!.positive} positive</span>
                <span className="text-muted-foreground">{t!.neutral} neutral</span>
                <span className="text-bad">{t!.negative} negative</span>
                {t!.unclear > 0 && <span className="text-muted-foreground">{t!.unclear} unclear</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold">What changed since the last check</h3>
        {data.changes.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing gained or lost: where the client was named by most answers, it still is, and the reverse.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {data.changes.map((c) => (
              <li key={`${c.promptId}|${c.platform}`} className="flex flex-wrap gap-x-2">
                <span className={cn("font-medium", c.kind === "lost" ? "text-bad" : "text-good")}>
                  {c.kind === "lost" ? "No longer named" : "Now named"} by {platformOf(c.platform)?.label}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">"{c.prompt}"</span>
                <span className="text-muted-foreground">
                  (was {c.before.hits}/{c.before.of}, now {c.now.hits}/{c.now.of})
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-muted-foreground">
        Not offered by our data provider (never faked): {NOT_OFFERED.map((n) => n.label).join(", ")}.
      </p>
    </>
  );
}
