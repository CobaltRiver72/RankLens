import { KeywordLink } from "@/views/keyword/KeywordLink";
import type { ColumnDef } from "@tanstack/react-table";
import type { Intent } from "@/lib/db";
import type { ScoredQuery, ScoredPage } from "@/lib/engine/opportunities";
import type { ReactNode } from "react";
import { Chip } from "@/components/ui/chip";
import { Button } from "@/components/ui/button";
import { PositionBadge } from "@/components/PositionBadge";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { fmtInt, fmtPct, cn } from "@/lib/utils";
import type { ColumnMetaRL } from "@/components/DataTable";
import { hasPosition } from "@/lib/engine/ctrCurve";
import { Tip } from "@/components/charts/BarTip";
import { COL_W } from "@/lib/ui/sizes";

// CSV values (meta.exportValue). The accessors are shaped for sorting, and
// exported raw they wrote 0.034782608695652174 and 22.500000000000004. Ratios
// stay ratios — a spreadsheet formats them — just rounded; a missing position
// is an empty cell, not 0.
const round = (n: number, dp: number) => (Number.isFinite(n) ? +n.toFixed(dp) : undefined);
const exportPos = (n: number | undefined) => (n != null && hasPosition(n) ? +n.toFixed(1) : undefined);

const gte = (row: { getValue: (id: string) => unknown }, id: string, value: unknown) => {
  if (value === "" || value == null) return true;
  return Number(row.getValue(id)) >= Number(value);
};

const OPP_SCALE = 300; // clicks/mo that fills the bar

/** The opportunity number with its bar under it: the same look on Keywords, Pages and Page keywords. */
export function OpportunityCell({ value }: { value: number }) {
  const v = Math.round(value);
  if (v <= 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex w-full flex-col items-end gap-0.5">
      <span className="font-medium tabular-nums">+{fmtInt(v)}</span>
      <Tip
        className="h-1 w-full max-w-[90px] overflow-hidden rounded-full bg-secondary"
        label={`Opportunity: about ${fmtInt(v)} more clicks a month`}
        tip={{ title: "Opportunity", rows: [{ label: "More clicks a month", value: `+${fmtInt(v)}`, swatchClass: "bg-primary", strong: true }], footer: `The bar is full at ${fmtInt(OPP_SCALE)} or more.` }}
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (v / OPP_SCALE) * 100)}%` }} />
      </Tip>
    </div>
  );
}

function DeltaClicks({ value }: { value: number | undefined }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  if (value === 0) return <span className="text-muted-foreground">0</span>;
  const up = value > 0;
  return (
    <span className={cn("font-medium tabular-nums", up ? "text-good" : "text-bad")}>
      {up ? "+" : ""}
      {fmtInt(value)}
    </span>
  );
}

function DeltaPosition({ value }: { value: number | undefined }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  if (Math.abs(value) < 0.05) return <span className="text-muted-foreground">0</span>;
  // Negative delta = position number went down = improved = good (green).
  const improved = value < 0;
  return (
    <span className={cn("font-medium tabular-nums", improved ? "text-good" : "text-bad")}>
      {/* One decimal, not fmtPos: a move of under one place is real, and fmtPos reads anything under 1 as "no position". */}
      {improved ? "▲" : "▼"} {Math.abs(value).toFixed(1)}
    </span>
  );
}

/**
 * The five numbers every list of keywords or pages shows, in this order (Keywords, Pages and Page keywords share them): clicks,
 * impressions, CTR, position and the opportunity. Generic over the row, so cast it to the row's own column type.
 */
export const coreMetricColumns = [
  {
    id: "clicks",
    accessorKey: "clicks",
    header: "Clicks",
    size: COL_W.number,
    filterFn: gte,
    meta: { label: "Clicks", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => fmtInt(getValue() as number),
  },
  {
    id: "impressions",
    accessorKey: "impressions",
    header: "Impr.",
    size: COL_W.number,
    filterFn: gte,
    meta: { label: "Impressions", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => fmtInt(getValue() as number),
  },
  {
    id: "ctr",
    accessorKey: "ctr",
    header: "CTR",
    size: COL_W.number,
    meta: {
      label: "CTR",
      align: "right",
      exportValue: (r: { ctr: number }) => round(r.ctr, 4),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => fmtPct(getValue() as number),
  },
  {
    id: "position",
    // A keyword lost since the compare period has no position (0). As a number it sorted ABOVE #1; as undefined it sinks to
    // the bottom whichever way the column is sorted (sortUndefined "last").
    accessorFn: (r: { position: number }) => (hasPosition(r.position) ? r.position : undefined),
    header: "Position",
    size: COL_W.number,
    meta: {
      label: "Position",
      align: "right",
      exportValue: (r: { position: number }) => exportPos(r.position),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => (
      <div className="flex justify-end">
        <PositionBadge position={getValue() as number | undefined} />
      </div>
    ),
  },
  {
    id: "opportunityScore",
    accessorKey: "opportunityScore",
    header: "Opportunity",
    size: COL_W.number,
    meta: {
      label: "Opportunity",
      align: "right",
      exportValue: (r: { opportunityScore: number }) => round(r.opportunityScore, 0),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => <OpportunityCell value={getValue() as number} />,
  },
] as const;

const baseMetricColumns = [
  ...coreMetricColumns,
  {
    id: "ctrGap",
    accessorKey: "ctrGap",
    header: "CTR shortfall",
    size: COL_W.number,
    meta: {
      label: "CTR shortfall",
      align: "right",
      defaultHidden: true,
      exportValue: (r: { ctrGap: number }) => round(r.ctrGap, 4),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => {
      const g = getValue() as number;
      return <span className={cn(g > 0 ? "text-warning" : "text-muted-foreground")}>{fmtPct(g)}</span>;
    },
  },
  {
    id: "deltaClicks",
    accessorKey: "deltaClicks",
    header: "Clicks change",
    size: COL_W.number,
    meta: { label: "Clicks change vs compare", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => <DeltaClicks value={getValue() as number | undefined} />,
  },
  {
    id: "deltaPosition",
    accessorKey: "deltaPosition",
    header: "Position change",
    size: COL_W.number,
    meta: {
      label: "Position change vs compare",
      align: "right",
      defaultHidden: true,
      exportValue: (r: { deltaPosition?: number }) => (r.deltaPosition == null ? undefined : round(r.deltaPosition, 1)),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => <DeltaPosition value={getValue() as number | undefined} />,
  },
  {
    id: "seenIn",
    accessorKey: "seenIn",
    header: "In snapshots",
    size: COL_W.number,
    meta: { label: "Number of snapshots it appears in", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
] as const;

export const keywordColumns: ColumnDef<ScoredQuery, unknown>[] = [
  {
    id: "query",
    accessorKey: "query",
    header: "Keyword",
    size: COL_W.primary,
    meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue, row }) => (
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate" title={getValue() as string}>
          {getValue() as string}
        </span>
        {row.original.branded && (
          <Chip variant="neutral">Brand</Chip>
        )}
        {/* Everything about this keyword on one page (a click on the rest of the row opens the drawer). */}
        <KeywordLink query={row.original.query} className="shrink-0 text-xs text-primary hover:underline">
          Keyword page
        </KeywordLink>
      </div>
    ),
  },
  ...(baseMetricColumns as readonly ColumnDef<ScoredQuery, unknown>[]),
  {
    id: "intent",
    accessorKey: "intent",
    header: "Intent",
    size: COL_W.status,
    meta: { label: "Intent", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const intent = getValue() as Intent;
      if (!intent || intent === "unknown") return <span className="text-muted-foreground">—</span>;
      return <Chip variant="neutral">{intent.charAt(0).toUpperCase() + intent.slice(1)}</Chip>;
    },
  },
  {
    id: "geo",
    accessorKey: "geo",
    header: "Place",
    size: COL_W.number,
    meta: { label: "Place", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || "—"}</span>,
  },
  {
    id: "modifier",
    accessorKey: "modifier",
    header: "Extra word",
    size: COL_W.number,
    meta: { label: "Extra word", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || "—"}</span>,
  },
  {
    id: "plan",
    header: "",
    size: COL_W.number,
    enableSorting: false,
    // A button, not data: exported, it was a blank "plan" column on every file.
    meta: { align: "right", exportSkip: true } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <AddToPlanButton kind="keyword" value={row.original.query} targetPosition={row.original.targetPos} />
      </div>
    ),
  },
];

export const pageColumns: ColumnDef<ScoredPage, unknown>[] = [
  {
    id: "page",
    accessorKey: "page",
    header: "Page",
    size: COL_W.primary,
    meta: { label: "Page", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const url = getValue() as string;
      const path = url.replace(/^https?:\/\/[^/]+/, "") || "/";
      return (
        <span className="truncate" title={url}>
          {path}
        </span>
      );
    },
  },
  ...(baseMetricColumns as readonly ColumnDef<ScoredPage, unknown>[]),
  {
    id: "plan",
    header: "",
    size: COL_W.number,
    enableSorting: false,
    // A button, not data: exported, it was a blank "plan" column on every file.
    meta: { align: "right", exportSkip: true } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <AddToPlanButton
          kind="page"
          value={row.original.page}
          targetPage={row.original.page}
          targetPosition={row.original.targetPos}
        />
      </div>
    ),
  },
];

// ---- phone cards -----------------------------------------------------------------------------------------------------------------------
// Below 1100 px the three lists (Keywords, Pages, Page keywords) become cards (PhoneCards). They carry the same five numbers as the table.

/** How many cards to draw at first, and how many more each "Show more" adds (a list can run to thousands). */
export const CARD_STEP = 50;

/** The labelled numbers of a card, in the table's order. */
export function metricStats(r: { clicks: number; impressions: number; ctr: number; position: number; opportunityScore: number }): { label: string; value: ReactNode }[] {
  const opp = Math.round(r.opportunityScore);
  return [
    { label: "Clicks", value: <span className="tabular-nums">{fmtInt(r.clicks)}</span> },
    { label: "Impressions", value: <span className="tabular-nums">{fmtInt(r.impressions)}</span> },
    { label: "CTR", value: <span className="tabular-nums">{fmtPct(r.ctr)}</span> },
    { label: "Position", value: <PositionBadge position={hasPosition(r.position) ? r.position : undefined} /> },
    { label: "Opportunity", value: opp > 0 ? <span className="font-medium tabular-nums">+{fmtInt(opp)} a month</span> : <span className="text-muted-foreground">—</span> },
  ];
}

/** Under a list of cards that shows only the first few. */
export function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-1">
      <p className="text-xs text-muted-foreground">
        Showing {fmtInt(shown)} of {fmtInt(total)}.
      </p>
      <Button variant="outline" onClick={onMore}>
        Show {fmtInt(Math.min(CARD_STEP, total - shown))} more
      </Button>
    </div>
  );
}
