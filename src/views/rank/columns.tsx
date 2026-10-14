import type { ColumnDef } from "@tanstack/react-table";
import { Star } from "lucide-react";
import { PositionBadge } from "@/components/PositionBadge";
import type { ColumnMetaRL } from "@/components/DataTable";
import type { KeywordCompare } from "@/lib/rank/series";
import { cn, fmtInt, fmtPos } from "@/lib/utils";
import { COL_W, ICON } from "@/lib/ui/sizes";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { dateWords, nearestIndex, posText, toViewX } from "@/lib/charts/chartMath";

/**
 * A dependency-free sparkline.
 *
 * Sparkline.tsx wraps recharts in a ResponsiveContainer, which measures its
 * parent on mount. Inside a virtualised table that parent is created and
 * destroyed as rows scroll, so every recycle pays a measure-and-layout pass —
 * enough to make a long table stutter. A static polyline needs no measurement
 * because the viewBox does the scaling.
 *
 * Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys show one point's position and its day (`labels`) with
 * a dot on it. It stays small: no axes, no range. A tap in a table row shows the tooltip without opening the row.
 */
export function MiniSpark({ values, labels, name = "Position", format = (v: number) => posText(v) }: { values: number[]; labels?: readonly string[]; name?: string; format?: (v: number) => string }) {
  const n = values.length;
  const xOf = (i: number) => (n > 1 ? (i / (n - 1)) * 60 : 30);
  const p = useChartPointer<SVGSVGElement>({
    count: n,
    pick: (clientX, _y, el) => {
      const r = el.getBoundingClientRect();
      return nearestIndex(
        values.map((_, i) => xOf(i)),
        toViewX(clientX, r.left, r.width, 60),
      );
    },
  });
  if (n < 2) return <span className="text-muted-foreground">—</span>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  // Positions are "lower is better", so the y axis is inverted: a rising line
  // means an improving rank, matching how everyone reads a trend line.
  const yOf = (v: number) => 16 - ((max - v) / span) * 14 - 1;
  const pts = values.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
  const improved = values[n - 1] <= values[0];
  const a = p.active;
  const anchor = (() => {
    if (a == null || !p.ref.current) return null;
    const r = p.ref.current.getBoundingClientRect();
    return { x: r.left + (xOf(a) / 60) * r.width, y: r.top + (yOf(values[a]) / 18) * r.height };
  })();
  return (
    <>
      <svg
        ref={p.ref}
        width="60"
        height="18"
        viewBox="0 0 60 18"
        role="img"
        tabIndex={0}
        aria-label={`${name} trend: ${format(values[0])} to ${format(values[n - 1])} over ${n} points`}
        className="touch-pan-y overflow-visible rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        {...p.handlers}
      >
        <polyline
          points={pts}
          fill="none"
          strokeWidth="1.5"
          className={improved ? "stroke-good" : "stroke-bad"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {a != null && <circle cx={xOf(a)} cy={yOf(values[a])} r="2.5" className={improved ? "fill-good" : "fill-bad"} />}
      </svg>
      {a != null && (
        <FloatingTooltip anchor={anchor}>
          <ChartTooltipBox title={labels?.[a] ? (/^\d{4}-\d{2}-\d{2}$/.test(labels[a]) ? dateWords(labels[a]) : labels[a]) : `Point ${a + 1} of ${n}`} rows={[{ label: name, value: format(values[a]), swatchClass: improved ? "bg-good" : "bg-bad" }]} />
        </FloatingTooltip>
      )}
    </>
  );
}

export function DeltaPos({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  if (Math.abs(value) < 0.05) return <span className="text-muted-foreground">0</span>;
  // Negative = the position number went down = ranked higher = good.
  const improved = value < 0;
  // A difference of positions, not a position: fmtPos would show a gap under 1 as a dash.
  const gap = Math.abs(value).toFixed(1);
  return (
    <span className={cn("font-medium tabular-nums", improved ? "text-good" : "text-bad")}>
      {improved ? "▲" : "▼"} {gap}
    </span>
  );
}

export function DeltaNum({ value }: { value: number }) {
  if (value === 0) return <span className="text-muted-foreground">0</span>;
  const up = value > 0;
  return (
    <span className={cn("font-medium tabular-nums", up ? "text-good" : "text-bad")}>
      {up ? "+" : "−"}
      {fmtInt(Math.abs(value))}
    </span>
  );
}

/**
 * `days` is shown next to every averaged position on purpose.
 *
 * An average over 2 days and an average over 28 look identical in a table, and
 * treating them as equivalent is the easiest way to overstate a movement. A
 * thin window should be visible at a glance rather than discoverable.
 */
export function DayCount({ n, of }: { n: number; of: number }) {
  const thin = n > 0 && n < Math.max(2, Math.round(of * 0.4));
  if (n === 0) return <span className="text-muted-foreground">none</span>;
  return (
    <span className={cn("tabular-nums text-xs", thin ? "text-warning" : "text-muted-foreground")}>
      {n}/{of}
    </span>
  );
}

/** The star that tracks or stops tracking a keyword: the same ★ in the main colour as everywhere a star is set by hand (docs/DESIGN-SYSTEM.md §13). */
export function TrackStar({ query, tracked, onToggle }: { query: string; tracked: boolean; onToggle: (query: string, next: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(query, !tracked);
      }}
      title={tracked ? "Stop tracking this keyword" : "Track this keyword"}
      aria-label={tracked ? `Stop tracking ${query}` : `Track ${query}`}
      aria-pressed={tracked}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary"
    >
      <Star className={cn(ICON.inline, tracked ? "fill-main text-main" : "text-muted-foreground/50")} />
    </button>
  );
}

/**
 * Every "no value" accessor below returns undefined, never the row's null.
 * sortUndefined:"last" only recognises undefined; a null went to the sorting
 * function, compared as 0, and put keywords with no position ABOVE #1.
 */
export function rankColumns(
  beforeLen: number,
  afterLen: number,
  onToggleTrack: (query: string, next: boolean) => void,
): ColumnDef<KeywordCompare, unknown>[] {
  return [
    {
      id: "tracked",
      accessorFn: (r) => (r.tracked ? 1 : 0),
      header: "",
      size: COL_W.narrow,
      enableSorting: true,
      meta: { label: "Tracked" } satisfies ColumnMetaRL,
      cell: ({ row }) => <TrackStar query={row.original.query} tracked={row.original.tracked} onToggle={onToggleTrack} />,
    },
    {
      id: "query",
      accessorKey: "query",
      header: "Keyword",
      size: COL_W.primary,
      meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.query}>
          {row.original.query}
        </span>
      ),
    },
    {
      id: "beforePos",
      accessorFn: (r) => r.beforePos ?? undefined,
      header: "Before",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Position before", align: "right", filterType: "number" } satisfies ColumnMetaRL,
      cell: ({ row }) => <PositionBadge position={row.original.beforePos} />,
    },
    {
      id: "beforeDays",
      accessorFn: (r) => r.beforeDays,
      header: "Days",
      size: COL_W.narrow,
      meta: { label: "Days with data (before)", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => <DayCount n={row.original.beforeDays} of={beforeLen} />,
    },
    {
      id: "afterPos",
      accessorFn: (r) => r.afterPos ?? undefined,
      header: "After",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Position after", align: "right", filterType: "number" } satisfies ColumnMetaRL,
      cell: ({ row }) => <PositionBadge position={row.original.afterPos} />,
    },
    {
      id: "afterDays",
      accessorFn: (r) => r.afterDays,
      header: "Days",
      size: COL_W.narrow,
      meta: { label: "Days with data (after)", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => <DayCount n={row.original.afterDays} of={afterLen} />,
    },
    {
      id: "deltaPos",
      accessorFn: (r) => r.deltaPos ?? undefined,
      header: "Position change",
      size: COL_W.status,
      sortUndefined: "last",
      meta: { label: "Position change", align: "right", filterType: "number" } satisfies ColumnMetaRL,
      cell: ({ row }) => <DeltaPos value={row.original.deltaPos} />,
    },
    {
      id: "trend",
      accessorFn: (r) => r.series.length,
      header: "Trend",
      size: COL_W.number,
      enableSorting: false,
      meta: { label: "Trend (after window)" } satisfies ColumnMetaRL,
      cell: ({ row }) => <MiniSpark values={row.original.series} labels={row.original.seriesDays} name="Search Console avg" />,
    },
    {
      id: "deltaClicks",
      accessorFn: (r) => r.deltaClicks,
      header: "Click change",
      size: COL_W.status,
      meta: { label: "Click change", align: "right", filterType: "number" } satisfies ColumnMetaRL,
      cell: ({ row }) => <DeltaNum value={row.original.deltaClicks} />,
    },
    {
      id: "afterClicks",
      accessorFn: (r) => r.afterClicks,
      header: "Clicks",
      size: COL_W.number,
      meta: { label: "Clicks after", align: "right", filterType: "number" } satisfies ColumnMetaRL,
      cell: ({ row }) => <span className="tabular-nums">{fmtInt(row.original.afterClicks)}</span>,
    },
    {
      id: "afterImpr",
      accessorFn: (r) => r.afterImpr,
      header: "Impressions",
      size: COL_W.number,
      meta: { label: "Impressions after", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <span className="tabular-nums">{fmtInt(row.original.afterImpr)}</span>,
    },
    {
      id: "bestAfter",
      accessorFn: (r) => r.bestAfter ?? undefined,
      header: "Best",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Best single day (after)", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => {
        const v = row.original.bestAfter;
        return v == null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="tabular-nums">{fmtPos(v)}</span>
        );
      },
    },
  ];
}
