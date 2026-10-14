// AI Visibility → Overview: a score card per platform (named, average rank, cited, and the change since the last cycle), the trend,
// share of voice against the competitors, and what changed. Every number says how many runs it is made of. Prompts that name the client
// (brand checks) are never counted: the AIs name a business when asked about it by name. Their answers are listed on their own.

import * as React from "react";
import { Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiOverview, type AiOverview } from "@/lib/ai/client";
import { rateText, share } from "@/lib/ai/metrics";
import { NOT_OFFERED, NOT_OFFERED_TEXT, platformOf } from "@/lib/ai/platforms";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { RangeButtons, shownRange, useChartRange } from "@/components/charts/RangeButtons";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { dateWords, filterByRange, nearestIndex, rangeOptions, spanDays, toViewX, toggleSeries } from "@/lib/charts/chartMath";

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

function Change({ points }: { points: number | null }) {
  if (points == null) return <span className="text-[11px] text-muted-foreground">first cycle: nothing to compare</span>;
  if (points === 0) return <span className="text-[11px] text-muted-foreground">no change since last cycle</span>;
  return (
    <span className={cn("text-[11px] font-medium", points > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
      {points > 0 ? "▲" : "▼"} {Math.abs(points)} points since last cycle
    </span>
  );
}

function Trend({ points }: { points: AiOverview["trend"] }) {
  // Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys give a cycle's date and both numbers under a
  // crosshair; the legend shows or hides each line; more than 60 days of cycles get range buttons.
  const all = points.filter((p) => p.share != null);
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [range, setRange] = useChartRange("ai-trend", "all");
  const options = rangeOptions(spanDays(all.map((p) => p.cycleAt)));
  const pts = filterByRange(all, shownRange(range, options), (p) => p.cycleAt);
  const W = 320;
  const H = 70;
  const xy = (i: number, v: number) => [8 + (i * (W - 16)) / Math.max(1, pts.length - 1), H - 8 - v * (H - 16)] as const;
  const ptr = useChartPointer<SVGSVGElement>({
    count: pts.length,
    pick: (cx, _cy, el) => {
      const b = el.getBoundingClientRect();
      return nearestIndex(
        pts.map((_, i) => xy(i, 0)[0]),
        toViewX(cx, b.left, b.width, W),
      );
    },
  });
  if (all.length < 2) return <p className="text-xs text-muted-foreground">The trend appears after the second cycle.</p>;
  const line = (key: "share" | "rolling") =>
    pts
      .map((p, i) => (p[key] == null ? null : xy(i, p[key] as number)))
      .filter(Boolean)
      .map((c) => `${c![0].toFixed(1)},${c![1].toFixed(1)}`)
      .join(" ");
  const a = ptr.active != null ? pts[ptr.active] : null;
  const ax = ptr.active != null ? xy(ptr.active, 0)[0] : 0;
  const anchor = (() => {
    if (!a || !ptr.ref.current) return null;
    const b = ptr.ref.current.getBoundingClientRect();
    const v = !hidden.includes("rolling") && a.rolling != null ? a.rolling : a.share ?? 0;
    return { x: b.left + (ax / W) * b.width, y: b.top + (xy(0, v)[1] / H) * b.height };
  })();
  return (
    <div>
      {options.length > 0 && (
        <div className="mb-1 flex justify-end">
          <RangeButtons options={options} value={range} onChange={setRange} label="AI trend: how far back" />
        </div>
      )}
      <svg
        ref={ptr.ref}
        tabIndex={0}
        {...ptr.handlers}
        viewBox={`0 0 ${W} ${H}`}
        className="h-20 w-full max-w-md touch-pan-y rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="img"
        aria-label="Share of runs naming the client, by cycle. Use the arrow keys to read each cycle."
      >
        {a && <line x1={ax} x2={ax} y1={4} y2={H - 4} stroke="currentColor" strokeOpacity="0.35" strokeDasharray="3 3" />}
        {!hidden.includes("share") && <polyline fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" points={line("share")} />}
        {!hidden.includes("rolling") && <polyline fill="none" stroke="hsl(var(--primary))" strokeWidth="2" points={line("rolling")} />}
        {a && !hidden.includes("share") && a.share != null && <circle cx={ax} cy={xy(0, a.share)[1]} r="2.5" fill="currentColor" fillOpacity="0.5" />}
        {a && !hidden.includes("rolling") && a.rolling != null && <circle cx={ax} cy={xy(0, a.rolling)[1]} r="3" fill="hsl(var(--primary))" />}
      </svg>
      {a && (
        <FloatingTooltip anchor={anchor}>
          <ChartTooltipBox
            title={dateWords(a.cycleAt)}
            rows={[
              ...(!hidden.includes("share") ? [{ label: "Runs naming the client", value: pct(a.share), color: "hsl(var(--muted-foreground))" }] : []),
              ...(!hidden.includes("rolling") ? [{ label: "4-cycle rolling average", value: pct(a.rolling), color: "hsl(var(--primary))" }] : []),
            ]}
          />
        </FloatingTooltip>
      )}
      <ChartLegend
        className="mt-1 text-[11px]"
        items={[
          { key: "share", label: "Each cycle", hidden: hidden.includes("share"), swatch: <span className="inline-block h-0.5 w-4 rounded bg-muted-foreground/40" aria-hidden /> },
          { key: "rolling", label: "4-cycle rolling average", hidden: hidden.includes("rolling"), swatch: <span className="inline-block h-0.5 w-4 rounded bg-primary" aria-hidden /> },
        ]}
        onToggle={(k) => setHidden((h) => toggleSeries(h, k, ["share", "rolling"]))}
      />
      <p className="text-[11px] text-muted-foreground">
        Share of runs that name the client, per cycle ({day(pts[0].cycleAt)} to {day(pts[pts.length - 1].cycleAt)}); the dark line is the 4-cycle rolling average.
      </p>
    </div>
  );
}

export function Overview({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiOverview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    setData(null);
    aiOverview(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, project.aiTracking?.on]);

  if (error) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the stored answers…</p>;
  const on = !!project.aiTracking?.on;
  if (!data.runs) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-5 shadow-soft">
        <h3 className="text-sm font-semibold">No answers yet</h3>
        <p className="max-w-xl text-sm text-muted-foreground">
          {on
            ? `AI tracking is on. The first cycle is queued or running: DataForSEO answers within minutes to an hour, and the results appear here. ${data.status.counts.queued + data.status.counts.posted} runs are waiting.`
            : "AI tracking is off for this client, so nothing has been sent to ChatGPT, Gemini or Google. Review the prompts and switch it on in Settings: it shows the monthly cost first and asks a second click."}
        </p>
        <Button size="sm" variant="outline" onClick={goSettings}>
          Open Settings
        </Button>
        {data.status.lastError && <p className="text-xs text-rose-600">Last problem: {data.status.lastError.error}</p>}
      </div>
    );
  }
  return (
    <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
      <p className="text-xs text-muted-foreground">
        From the cycle of {data.cycleAt ? day(data.cycleAt) : "—"}; {data.runs} answers stored. Source: each platform's own answer, read through DataForSEO. A number says how many runs it is made of.
        {data.brand.prompts.length > 0 && ` Counted: only prompts that don't name the client (${data.brand.prompts.length} brand ${data.brand.prompts.length === 1 ? "check is" : "checks are"} left out and shown below).`}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.platforms.map((s) => {
          const pl = platformOf(s.platform)!;
          return (
            <section key={s.platform} className="space-y-1 rounded-xl border bg-card p-4 shadow-soft" aria-label={pl.label}>
              <h3 className="text-sm font-semibold">{pl.label}</h3>
              {s.now.runs === 0 ? (
                <p className="text-xs text-muted-foreground">No runs in the latest cycle.</p>
              ) : (
                <>
                  <p className="text-2xl font-semibold tabular-nums">{pct(share(s.now.mentioned))}</p>
                  <p className="text-xs text-muted-foreground">named in {rateText(s.now.mentioned)} runs</p>
                  <Change points={s.visibilityChange} />
                  <dl className="mt-1 grid grid-cols-2 gap-x-3 text-xs">
                    <dt className="text-muted-foreground">Average position</dt>
                    <dd className="tabular-nums">{s.now.avgRank != null ? `#${s.now.avgRank}` : "not named"}</dd>
                    <dt className="text-muted-foreground">Site cited</dt>
                    <dd className="tabular-nums">{rateText(s.now.cited)}</dd>
                  </dl>
                </>
              )}
              {pl.caveat && <p className="text-[11px] text-amber-700">{pl.caveat}</p>}
            </section>
          );
        })}
      </div>
      {data.brand.prompts.length > 0 && (
        <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">Brand checks (not counted)</h3>
          <p className="text-xs text-muted-foreground">
            Prompts that name the client. The AIs name a business when asked about it by name, so these say how the AIs describe it, not whether people find it. Open them on the Prompts tab.
          </p>
          <ul className="space-y-0.5 text-xs">
            {data.brand.prompts.map((x) => (
              <li key={x.id} className="[overflow-wrap:anywhere]">"{x.text}"</li>
            ))}
          </ul>
          {data.brand.platforms.some((s) => s.now.runs > 0) && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {data.brand.platforms
                .filter((s) => s.now.runs > 0)
                .map((s) => (
                  <li key={s.platform}>
                    <span className="font-medium">{platformOf(s.platform)?.label}</span> <span className="text-muted-foreground">named in {rateText(s.now.mentioned)}, site cited in {rateText(s.now.cited)}</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">Trend</h3>
          <Trend points={data.trend} />
        </section>
        <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">Share of voice</h3>
          <p className="text-xs text-muted-foreground">Of all the mentions of the client and the tracked competitors in the latest cycle.</p>
          <ul className="space-y-1.5">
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
                    footer: "Of all the mentions of the client and the tracked competitors in the latest cycle.",
                  }}
                >
                  <div className={cn("h-1.5 rounded", s.key === "client" ? "bg-primary" : "bg-muted-foreground/50")} style={{ width: `${Math.round((s.share ?? 0) * 100)}%` }} />
                </Tip>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {data.sentiment && (
        <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="text-sm font-semibold">How the sentences about the client read</h3>
          <p className="text-xs text-muted-foreground">Each sentence of the latest cycle that names the client, read by a small model call (positive, neutral or negative; "unclear" when it could not tell).</p>
          <ul className="space-y-1 text-xs">
            {Object.entries(data.sentiment).map(([id, t]) => (
              <li key={id} className="flex flex-wrap gap-x-3">
                <span className="min-w-[8rem] font-medium">{platformOf(id)?.label ?? id}</span>
                <span className="text-emerald-700 dark:text-emerald-300">{t!.positive} positive</span>
                <span className="text-muted-foreground">{t!.neutral} neutral</span>
                <span className="text-rose-700 dark:text-rose-300">{t!.negative} negative</span>
                {t!.unclear > 0 && <span className="text-muted-foreground">{t!.unclear} unclear</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">What changed since the last cycle</h3>
        {data.changes.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing gained or lost: where the client was named by most runs, it still is, and the reverse.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {data.changes.map((c) => (
              <li key={`${c.promptId}|${c.platform}`} className="flex flex-wrap gap-x-2">
                <span className={cn("font-medium", c.kind === "lost" ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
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
      </section>
      <p className="text-[11px] text-muted-foreground">
        Not offered by our data provider (never faked): {NOT_OFFERED.map((n) => n.label).join(", ")}: {NOT_OFFERED_TEXT}.
      </p>
    </div>
  );
}
