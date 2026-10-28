// Map grid → "Compare two scans" and "How it has moved" (docs/RANKLENS-BLUEPRINT.md, GMB → Map grid).
//
// Compare: pick scan A and scan B of one keyword (the newest against the one before it, laid out the same way, to start). Four views of the
// same two scans: side by side, one change map (each point coloured by its move), the four numbers, and who gained or lost share of the top 3.
// Two scans made on a different grid (size, spacing, zoom, device, centre, or a BrightLocal import against a RankLens scan) are NEVER drawn
// point by point: the page says so and points to the trend. The maths is src/lib/grid/compare.ts.
// Trend: one metric across every scan of the keyword, RankLens's own scans and imports as separate lines; a click opens that scan.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { ChartLegend } from "@/components/charts/ChartLegend";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { gridScan, type GridScanDetail, type GridScanRow } from "@/lib/grid/client";
import { TREND_METRICS, compareGrids, competitorChanges, defaultPair, gainedAndLost, moveCounts, numberChanges, pointMoves, trendSeries, type CompetitorChange, type MoveKind, type PointMove, type TrendMetric, type TrendPoint } from "@/lib/grid/compare";
import { scanLabel } from "@/lib/grid/import";
import { whereFromShop } from "@/lib/grid/where";
import { CHART_H, COL_W, MAP_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";
import { dateWords, nearestIndex, toViewX } from "@/lib/charts/chartMath";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import { BAND_COLOR } from "@/lib/grid/metrics";
import { DOT, dotSize, gridMarkers } from "@/views/local/gridParts";

/** A scan in a picker: its day (and time when the day has more than one scan), its settings. */
const pickLabel = (s: GridScanRow, all: readonly GridScanRow[]) =>
  `${all.some((o) => o.id !== s.id && fmtDate(o.startedAt) === fmtDate(s.startedAt)) ? fmtDateTime(s.startedAt) : fmtDate(s.startedAt)}${s.baseline ? " (baseline)" : ""} · ${scanLabel(s)}`;

const MOVE_TEXT: Record<MoveKind, (m: PointMove) => string> = {
  up: (m) => `▲${m.places}`,
  down: (m) => `▼${Math.abs(m.places ?? 0)}`,
  same: (m) => (m.before == null ? "–" : "="),
  new: () => "new",
  lost: () => "lost",
  none: () => "!",
};
const MOVE_COLOR: Record<MoveKind, string> = { up: DOT.good, down: DOT.bad, same: DOT.muted, new: DOT.good, lost: DOT.bad, none: DOT.unknown };

/** One map of the change: each point coloured by how its rank moved from A to B. */
export function moveMarkers(moves: readonly PointMove[], size: number, spacingMiles: number): PinMarker[] {
  const mid = (size - 1) / 2;
  return moves.map((m) => ({
    id: `${m.row}:${m.col}`,
    lat: m.lat,
    lng: m.lng,
    kind: "dot" as const,
    text: MOVE_TEXT[m.kind](m),
    color: MOVE_COLOR[m.kind],
    size: dotSize(size),
    ring: m.row === mid && m.col === mid,
    label: `${m.label} · ${whereFromShop(m.row, m.col, size, spacingMiles)}`,
  }));
}

type View = "side" | "change" | "numbers" | "who";
const VIEWS = [
  { value: "side", label: "Side by side" },
  { value: "change", label: "Change map" },
  { value: "numbers", label: "Numbers" },
  { value: "who", label: "Who gained / lost" },
] as const;

const signed = (n: number | null | undefined, unit = "") => (n == null ? "—" : n === 0 ? "no change" : `${n > 0 ? "+" : "−"}${Math.abs(Math.round(n * 10) / 10)}${unit}`);
const tone = (delta: number | null | undefined, better: "higher" | "lower") => (delta == null || delta === 0 ? "neutral" : (better === "higher" ? delta > 0 : delta < 0) ? "good" : "bad");

function useDetail(projectId: string, id: string) {
  const [d, setD] = React.useState<GridScanDetail | null>(null);
  React.useEffect(() => {
    setD(null);
    if (!id) return;
    let alive = true;
    gridScan(projectId, id).then((r) => alive && setD(r), () => {});
    return () => {
      alive = false;
    };
  }, [projectId, id]);
  return d;
}

const ColourKey = ({ items }: { items: readonly (readonly [string, string])[] }) => (
  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
    {items.map(([c, t]) => (
      <li key={t} className="flex items-center gap-1">
        <span className="inline-block h-3 w-3 rounded-full" style={{ background: c }} />
        {t}
      </li>
    ))}
  </ul>
);

/** The "Compare two scans" section. `scans` are this keyword's finished scans (set-aside ones are never offered). */
export function ScanCompare({ projectId, scans, onOpenTrend }: { projectId: string; scans: readonly GridScanRow[]; onOpenTrend?: () => void }) {
  const pair = React.useMemo(() => defaultPair(scans), [scans]);
  const [a, setA] = React.useState("");
  const [b, setB] = React.useState("");
  const [view, setView] = React.useState<View>("change");
  const wide = useMediaQuery(TABLE_MEDIA);
  // Start on the newest scan against the one before it (same grid); keep the choice while its scans are still listed.
  const listed = scans.map((s) => s.id).join("|");
  React.useEffect(() => {
    setA((cur) => (cur && scans.some((s) => s.id === cur) ? cur : pair?.a.id ?? ""));
    setB((cur) => (cur && scans.some((s) => s.id === cur) ? cur : pair?.b.id ?? scans[0]?.id ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed]);
  const sa = scans.find((s) => s.id === a) ?? null;
  const sb = scans.find((s) => s.id === b) ?? null;
  const da = useDetail(projectId, a);
  const db = useDetail(projectId, b);
  const verdict = sa && sb ? compareGrids(sa, sb) : null;

  if (scans.length < 2)
    return (
      <Section title="Compare two scans" description="Pick two scans of this keyword to see what moved.">
        <EmptyState icon={MapPin} title="Two scans needed" description="Compare opens once this keyword has two scans (RankLens’s own, or two imports of the same grid)." />
      </Section>
    );

  const ready = verdict?.ok && da && db && sa && sb;
  const moves = ready ? pointMoves(da.points, db.points) : [];
  const counts = moveCounts(moves);
  const size = db?.scan.size ?? sb?.size ?? 7;
  const spacing = db?.scan.spacingMiles ?? sb?.spacingMiles ?? 1;
  const nums = ready ? numberChanges(da.points, db.points) : null;
  const who = ready ? competitorChanges({ points: da.points, businesses: da.businesses, leaders: da.leaders, imported: da.scan.imported }, { points: db.points, businesses: db.businesses, leaders: db.leaders, imported: db.scan.imported }) : null;
  const imported = !!sb?.imported;

  return (
    <Section
      title="Compare two scans"
      description={sa && sb ? `A ${fmtDate(sa.startedAt)} → B ${fmtDate(sb.startedAt)} · ${scanLabel(sb)}${imported ? " (imported: only compared with imports of the same grid)" : ""}` : "Pick two scans of this keyword."}
      actions={<Segmented<View> options={VIEWS} value={view} onChange={setView} label="How to compare" />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="A (before)">
          <Select value={a} onChange={(e) => setA(e.target.value)} className="w-full">
            {scans.map((s) => (
              <option key={s.id} value={s.id}>
                {pickLabel(s, scans)}
                {sb && s.id !== sb.id && !compareGrids(s, sb).ok ? " · different grid" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="B (after)">
          <Select value={b} onChange={(e) => setB(e.target.value)} className="w-full">
            {scans.map((s) => (
              <option key={s.id} value={s.id}>
                {pickLabel(s, scans)}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {!pair && verdict?.ok !== false && (
        <Note tone="info">No two scans of this keyword share a grid yet, so nothing is compared by default. Pick any two, or read the trend.</Note>
      )}
      {verdict && !verdict.ok && (
        <Note
          tone="warning"
          actions={
            onOpenTrend && (
              <Button size="sm" variant="outline" onClick={onOpenTrend}>
                Show the trend
              </Button>
            )
          }
        >
          {verdict.reason}
        </Note>
      )}

      {verdict?.ok && !ready && <TableFrame rows={0} loading>{null}</TableFrame>}

      {ready && view === "side" && (
        <div className="grid gap-3 lg:grid-cols-2">
          {([[da, "A", sa], [db, "B", sb]] as const).map(([d, name, s]) => (
            <div key={name} className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">
                {name} · {fmtDateTime(s.startedAt)}
              </h3>
              <PinMap center={d.scan.center} zoom={12} height={MAP_H.panel} fitKey={d.scan.id} markers={gridMarkers(d, null, null, { size: d.scan.size, spacingMiles: d.scan.spacingMiles })} label={`Map grid ${name}: your rank from each of ${d.points.length} points`} />
            </div>
          ))}
          <div className="lg:col-span-2">
            <ColourKey items={[[BAND_COLOR.top3, "1–3"], [BAND_COLOR.top10, "4–10"], [BAND_COLOR.top20, "11–20"], [BAND_COLOR.none, "not in the top 20"]]} />
          </div>
        </div>
      )}

      {ready && view === "change" && (
        <div className="space-y-2">
          <PinMap center={db.scan.center} zoom={12} height={MAP_H.section} fitKey={`${da.scan.id}>${db.scan.id}`} markers={moveMarkers(moves, size, spacing)} label={`How your rank moved at each of ${moves.length} points, from A to B`} />
          <ColourKey items={[[DOT.good, "up (▲ places) or new"], [DOT.bad, "down (▼ places) or lost"], [DOT.muted, "same (=)"], [DOT.unknown, "left out (!)"]]} />
          <p className="text-xs text-muted-foreground">
            “new”: not found in A, found in B. “lost”: found in A, not found in B. Point at a dot for its move (“#7 → #2”) and where it is; a dot left out had no usable answer in one of the scans.
          </p>
        </div>
      )}

      {ready && (view === "change" || view === "numbers") && (
        <p className="text-sm" aria-live="polite">
          <span className="font-medium">{counts.up}</span> up · <span className="font-medium">{counts.down}</span> down · <span className="font-medium">{counts.same}</span> the same · <span className="font-medium">{counts.new}</span> new · <span className="font-medium">{counts.lost}</span> lost
          {counts.none ? ` · ${counts.none} left out` : ""}
        </p>
      )}

      {ready && view === "numbers" && nums && sa && sb && (
        <StatGrid cols={4}>
          <StatCard label="Average rank" value={nums.b.avgRank != null ? String(nums.b.avgRank) : "—"} meta={`was ${nums.a.avgRank ?? "—"} · ${signed(nums.delta?.avgRank)}`} tone={tone(nums.delta?.avgRank, "lower")} title="Where it was found (1 is best). Lower is better." />
          <StatCard label="Average total rank" value={nums.b.avgTotalRank != null ? String(nums.b.avgTotalRank) : "—"} meta={`was ${nums.a.avgTotalRank ?? "—"} · ${signed(nums.delta?.avgTotalRank)}`} tone={tone(nums.delta?.avgTotalRank, "lower")} title="Not found counts as 21. Lower is better." />
          <StatCard label="Share of top 3" value={nums.b.shareTop3 != null ? `${nums.b.shareTop3}%` : "—"} meta={`was ${nums.a.shareTop3 ?? "—"}% · ${signed(nums.delta?.shareTop3, " pts")}`} tone={tone(nums.delta?.shareTop3, "higher")} title="Share of the points ranked 1–3. Higher is better." />
          <StatCard label="Found at" value={nums.b.foundAt != null ? `${nums.b.foundAt}%` : "—"} meta={`was ${nums.a.foundAt ?? "—"}% · ${signed(nums.delta?.foundAt, " pts")}`} tone={tone(nums.delta?.foundAt, "higher")} title="Share of the points in the top 20. Higher is better." />
        </StatGrid>
      )}

      {ready && view === "who" && who && <Who who={who} wide={wide} />}
    </Section>
  );
}

/** "Who gained / lost": each business's share of the top 3 in A and in B (an import: the tool's printed average rank), the biggest movers first. */
function Who({ who, wide }: { who: ReturnType<typeof competitorChanges>; wide: boolean }) {
  const { gained, lost } = gainedAndLost(who);
  const unit = who.mode === "points" ? "%" : "";
  const shown = (v: number | null) => (v == null ? "—" : `${v}${unit}`);
  const col = (id: string, header: string, label: string, get: (r: CompetitorChange) => string, sort: (r: CompetitorChange) => number, cls?: (r: CompetitorChange) => string): ColumnDef<CompetitorChange, unknown> => ({
    id,
    header,
    size: COL_W.number,
    accessorFn: sort,
    cell: ({ row }) => <span className={cn("tabular-nums", cls?.(row.original))}>{get(row.original)}</span>,
    meta: { label, align: "right", exportValue: (r: CompetitorChange) => get(r) } satisfies ColumnMetaRL,
  });
  const good = (r: CompetitorChange) => (r.delta == null || r.delta === 0 ? "" : (who.better === "higher" ? r.delta > 0 : r.delta < 0) ? "text-good" : "text-bad");
  const columns = React.useMemo<ColumnDef<CompetitorChange, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Business",
        size: COL_W.primary,
        accessorFn: (r) => r.name,
        cell: ({ row }) => (
          <div className="truncate font-medium" title={row.original.name}>
            {row.original.you ? "You" : row.original.name}
          </div>
        ),
        meta: { label: "Business" } satisfies ColumnMetaRL,
      },
      col("a", "A", `A (${who.unit})`, (r) => shown(r.a), (r) => r.a ?? -1),
      col("b", "B", `B (${who.unit})`, (r) => shown(r.b), (r) => r.b ?? -1),
      col("delta", "Change", "Change from A to B", (r) => (r.delta == null ? "—" : signed(r.delta, who.mode === "points" ? " pts" : "")), (r) => r.delta ?? 0, good),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [who],
  );
  const youRow = who.rows.find((r) => r.you);
  const nGained = gained.filter((r) => !r.you).length;
  const nLost = lost.filter((r) => !r.you).length;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {who.mode === "points" ? "Share of the top 3 over the points" : "The tool’s printed average rank (it holds no per-point ranks, so only this is compared)"}: <span className="font-medium">{nGained}</span> business{nGained === 1 ? "" : "es"} gained, <span className="font-medium">{nLost}</span> lost
        {youRow && youRow.delta != null ? `; you ${youRow.delta === 0 ? "did not move" : `${(who.better === "higher" ? youRow.delta > 0 : youRow.delta < 0) ? "gained" : "lost"} ${signed(youRow.delta, who.mode === "points" ? " pts" : "")}`}` : ""}.
      </p>
      {wide ? (
        <TableFrame rows={who.rows.length} empty={{ icon: MapPin, title: "Nobody to compare", description: "No business showed up in either scan." }}>
          <DataTable<CompetitorChange> data={who.rows} columns={columns} getRowId={(r) => r.key} searchText={(r) => r.name} searchPlaceholder="Search businesses…" exportName="ranklens-grid-gained-lost" />
        </TableFrame>
      ) : (
        <PhoneCards
          rows={who.rows}
          getId={(r) => r.key}
          title={(r) => <span className="block truncate font-medium">{r.you ? "You" : r.name}</span>}
          stats={(r) => [
            { label: "A", value: shown(r.a) },
            { label: "B", value: shown(r.b) },
            { label: "Change", value: <span className={good(r)}>{r.delta == null ? "—" : signed(r.delta, who.mode === "points" ? " pts" : "")}</span> },
          ]}
        />
      )}
    </div>
  );
}

// --- the trend -------------------------------------------------------------------------------------------------------------------------

/** Measure an element's width, so the drawing is made at its real size (text stays 11 px on a phone). */
function useWidth() {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const PAD = { l: 34, r: 10, t: 10, b: 22 };

/** One metric over every scan of the keyword: RankLens's own scans and imports as two lines (an import is another tool's grid). A click opens the scan. */
export function ScanTrend({ scans, picked, onPick }: { scans: readonly GridScanRow[]; picked?: string; onPick?: (id: string) => void }) {
  const [metric, setMetric] = React.useState<TrendMetric>("shareTop3");
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [wrap, width] = useWidth();
  const m = TREND_METRICS.find((x) => x.key === metric)!;
  const series = React.useMemo(() => trendSeries(scans, metric), [scans, metric]);
  const all = React.useMemo(() => [...series.own, ...series.imported].sort((x, y) => x.at - y.at), [series]);
  const shown = all.filter((p) => !hidden.includes(p.imported ? "imported" : "own"));
  const h = CHART_H.panel;
  const W = Math.max(width, 200);
  const t0 = shown[0]?.at ?? 0;
  const t1 = shown[shown.length - 1]?.at ?? 1;
  const vals = shown.map((p) => p.value);
  // A percent axis starts at 0 and reaches 100 only when it must; a rank axis is inverted, 1 at the top.
  const lo = metric === "avgRank" ? 1 : 0;
  const hi = metric === "avgRank" ? Math.max(5, Math.ceil(Math.max(...vals, 5))) : Math.max(10, Math.ceil(Math.max(...vals, 10) / 10) * 10);
  const x = (t: number) => PAD.l + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (v: number) => (metric === "avgRank" ? PAD.t + ((v - lo) / (hi - lo)) * (h - PAD.t - PAD.b) : PAD.t + (1 - (v - lo) / (hi - lo)) * (h - PAD.t - PAD.b));
  const xs = shown.map((p) => x(p.at));
  const ptr = useChartPointer<SVGSVGElement>({
    count: shown.length,
    pick: (cx, _cy, el) => {
      const b = el.getBoundingClientRect();
      return nearestIndex(xs, toViewX(cx, b.left, b.width, W));
    },
    onActivate: onPick ? (i) => onPick(shown[i].id) : undefined,
  });
  const ticks = [0, 0.5, 1].map((f) => lo + f * (hi - lo));
  const a = ptr.active;
  const anchor = (() => {
    if (a == null || !ptr.ref.current || !shown[a]) return null;
    const b = ptr.ref.current.getBoundingClientRect();
    return { x: b.left + (xs[a] / W) * b.width, y: b.top + (y(shown[a].value) / h) * b.height };
  })();
  const line = (pts: TrendPoint[]) => pts.map((p) => `${x(p.at)},${y(p.value)}`).join(" ");
  // The last line shown can't be hidden.
  const toggle = (k: string) => setHidden((cur) => (cur.includes(k) ? cur.filter((c) => c !== k) : cur.length ? cur : [k]));
  const hasBoth = series.own.length > 0 && series.imported.length > 0;
  const fmt = (v: number) => `${v}${m.unit}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<TrendMetric> options={TREND_METRICS.map((t) => ({ value: t.key, label: t.label }))} value={metric} onChange={setMetric} label="Metric over time" />
        {hasBoth && (
          <ChartLegend
            items={[
              { key: "own", label: "RankLens scans", swatch: <span className="inline-block h-2 w-4 rounded-full bg-primary" aria-hidden />, hidden: hidden.includes("own") },
              { key: "imported", label: "Imported scans", swatch: <span className="inline-block h-2 w-4 rounded-full border-2 border-dashed border-muted-foreground" aria-hidden />, hidden: hidden.includes("imported") },
            ]}
            onToggle={toggle}
          />
        )}
      </div>
      <div ref={wrap} className="min-w-0">
        {all.length === 0 ? (
          <EmptyState icon={MapPin} title="Nothing to chart yet" description="The trend shows once this keyword has a finished scan." />
        ) : (
          <figure>
            <svg
              ref={ptr.ref}
              tabIndex={0}
              {...ptr.handlers}
              width={W}
              height={h}
              viewBox={`0 0 ${W} ${h}`}
              className="touch-pan-y rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{ cursor: onPick ? "pointer" : undefined }}
              role="img"
              aria-label={`${m.label} over ${all.length} scans, from ${fmt(all[0].value)} to ${fmt(all[all.length - 1].value)}. Use the arrow keys to read each scan.`}
            >
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="hsl(var(--border))" />
                  <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
                    {Math.round(t * 10) / 10}
                    {m.unit}
                  </text>
                </g>
              ))}
              <text x={PAD.l} y={h - 4} className="fill-muted-foreground text-[11px]">
                {fmtDate(t0)}
              </text>
              {t1 !== t0 && (
                <text x={W - PAD.r} y={h - 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
                  {fmtDate(t1)}
                </text>
              )}
              {a != null && shown[a] && <line x1={xs[a]} x2={xs[a]} y1={PAD.t} y2={h - PAD.b} stroke="currentColor" strokeOpacity="0.35" strokeDasharray="3 3" />}
              {!hidden.includes("own") && series.own.length > 1 && <polyline fill="none" stroke="hsl(var(--primary))" strokeWidth={2} points={line(series.own)} />}
              {!hidden.includes("imported") && series.imported.length > 1 && <polyline fill="none" stroke="hsl(var(--muted-foreground))" strokeWidth={2} strokeDasharray="4 3" points={line(series.imported)} />}
              {shown.map((p, i) => (
                <circle
                  key={p.id}
                  cx={x(p.at)}
                  cy={y(p.value)}
                  r={a === i || p.id === picked ? 6 : 4}
                  strokeWidth={p.imported ? 2 : p.id === picked ? 2 : 0}
                  fill={p.imported ? "hsl(var(--card))" : "hsl(var(--primary))"}
                  stroke={p.imported ? "hsl(var(--muted-foreground))" : "hsl(var(--primary-foreground))"}
                />
              ))}
            </svg>
            {a != null && shown[a] && (
              <FloatingTooltip anchor={anchor}>
                <ChartTooltipBox
                  title={dateWords(shown[a].at)}
                  rows={[{ label: m.label, value: m.key === "avgRank" ? String(shown[a].value) : `${shown[a].value}% of points`, swatchClass: shown[a].imported ? "bg-muted-foreground" : "bg-primary", strong: true, note: `${shown[a].imported ? "Imported · " : ""}${shown[a].grid}${shown[a].baseline ? " · the baseline scan" : ""}` }]}
                  footer={onPick ? (shown[a].id === picked ? "This scan is on the map." : "Click, Enter or tap again to open this scan.") : undefined}
                />
              </FloatingTooltip>
            )}
            <figcaption className="mt-1 text-xs text-muted-foreground">
              {m.label} ({m.better === "lower" ? "lower is better, 1 at the top" : "higher is better"}), {all.length} scan{all.length === 1 ? "" : "s"}.
              {series.imported.length ? " Dashed, hollow dots are scans imported from another tool: a different grid, so a different line." : ""}
              {series.gridChanges ? ` The grid changed ${series.gridChanges === 1 ? "once" : `${series.gridChanges} times`} along a line (a dot’s tooltip says which grid): a jump there can be the grid, not Google.` : ""}
            </figcaption>
          </figure>
        )}
      </div>
    </div>
  );
}
