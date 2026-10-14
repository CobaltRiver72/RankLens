import type { ColumnDef } from "@tanstack/react-table";
import type { Intent } from "@/lib/db";
import type { ScoredQuery, ScoredPage } from "@/lib/engine/opportunities";
import { Badge } from "@/components/ui/badge";
import { PositionBadge } from "@/components/PositionBadge";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { fmtInt, fmtPct, cn } from "@/lib/utils";
import type { ColumnMetaRL } from "@/components/DataTable";
import { hasPosition } from "@/lib/engine/ctrCurve";
import { Tip } from "@/components/charts/BarTip";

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

const INTENT_VARIANT: Record<Intent, "default" | "secondary" | "success" | "warning" | "muted"> = {
  informational: "secondary",
  commercial: "warning",
  transactional: "success",
  local: "default",
  navigational: "muted",
  unknown: "muted",
};

const OPP_SCALE = 300; // clicks/mo that fills the bar

function OpportunityCell({ value }: { value: number }) {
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
    <span className={cn("font-medium tabular-nums", up ? "text-emerald-600" : "text-red-600")}>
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
    <span className={cn("font-medium tabular-nums", improved ? "text-emerald-600" : "text-red-600")}>
      {improved ? "▲" : "▼"} {Math.abs(value).toFixed(1)}
    </span>
  );
}

const baseMetricColumns = [
  {
    id: "clicks",
    accessorKey: "clicks",
    header: "Clicks",
    size: 96,
    filterFn: gte,
    meta: { label: "Clicks", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => fmtInt(getValue() as number),
  },
  {
    id: "impressions",
    accessorKey: "impressions",
    header: "Impr.",
    size: 100,
    filterFn: gte,
    meta: { label: "Impressions", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => fmtInt(getValue() as number),
  },
  {
    id: "ctr",
    accessorKey: "ctr",
    header: "CTR",
    size: 80,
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
    size: 100,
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
    size: 130,
    meta: {
      label: "Opportunity",
      align: "right",
      exportValue: (r: { opportunityScore: number }) => round(r.opportunityScore, 0),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => <OpportunityCell value={getValue() as number} />,
  },
  {
    id: "ctrGap",
    accessorKey: "ctrGap",
    header: "CTR gap",
    size: 100,
    meta: {
      label: "CTR gap",
      align: "right",
      defaultHidden: true,
      exportValue: (r: { ctrGap: number }) => round(r.ctrGap, 4),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => {
      const g = getValue() as number;
      return <span className={cn(g > 0 ? "text-amber-600" : "text-muted-foreground")}>{fmtPct(g)}</span>;
    },
  },
  {
    id: "deltaClicks",
    accessorKey: "deltaClicks",
    header: "Δ Clicks",
    size: 96,
    meta: { label: "Δ Clicks (vs compare)", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => <DeltaClicks value={getValue() as number | undefined} />,
  },
  {
    id: "deltaPosition",
    accessorKey: "deltaPosition",
    header: "Δ Pos",
    size: 90,
    meta: {
      label: "Δ Position (vs compare)",
      align: "right",
      defaultHidden: true,
      exportValue: (r: { deltaPosition?: number }) => (r.deltaPosition == null ? undefined : round(r.deltaPosition, 1)),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }: { getValue: () => unknown }) => <DeltaPosition value={getValue() as number | undefined} />,
  },
  {
    id: "seenIn",
    accessorKey: "seenIn",
    header: "Snapshots",
    size: 100,
    meta: { label: "Seen in N snapshots", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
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
    header: "Query",
    size: 300,
    meta: { label: "Query", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue, row }) => (
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate" title={getValue() as string}>
          {getValue() as string}
        </span>
        {row.original.branded && (
          <Badge variant="default" className="shrink-0 px-1.5 py-0 text-[10px]">
            brand
          </Badge>
        )}
      </div>
    ),
  },
  ...(baseMetricColumns as readonly ColumnDef<ScoredQuery, unknown>[]),
  {
    id: "intent",
    accessorKey: "intent",
    header: "Intent",
    size: 120,
    meta: { label: "Intent", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const intent = getValue() as Intent;
      return <Badge variant={INTENT_VARIANT[intent]}>{intent}</Badge>;
    },
  },
  {
    id: "geo",
    accessorKey: "geo",
    header: "Geo",
    size: 100,
    meta: { label: "Geo", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || "—"}</span>,
  },
  {
    id: "modifier",
    accessorKey: "modifier",
    header: "Modifier",
    size: 110,
    meta: { label: "Modifier", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || "—"}</span>,
  },
  {
    id: "plan",
    header: "",
    size: 96,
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
    size: 380,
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
    size: 96,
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
