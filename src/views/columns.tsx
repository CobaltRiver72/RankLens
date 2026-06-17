import type { ColumnDef } from "@tanstack/react-table";
import type { QueryRow, PageRow, Intent } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { PositionBadge } from "@/components/PositionBadge";
import { fmtInt, fmtPct } from "@/lib/utils";
import type { ColumnMetaRL } from "@/components/DataTable";

// A numeric ">= min" filter for the toggleable column filters.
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

export const keywordColumns: ColumnDef<QueryRow, unknown>[] = [
  {
    id: "query",
    accessorKey: "query",
    header: "Query",
    size: 320,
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
  {
    id: "clicks",
    accessorKey: "clicks",
    header: "Clicks",
    size: 100,
    filterFn: gte,
    meta: { label: "Clicks", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "impressions",
    accessorKey: "impressions",
    header: "Impr.",
    size: 110,
    filterFn: gte,
    meta: { label: "Impressions", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "ctr",
    accessorKey: "ctr",
    header: "CTR",
    size: 90,
    meta: { label: "CTR", align: "right" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtPct(getValue() as number),
  },
  {
    id: "position",
    accessorKey: "position",
    header: "Position",
    size: 110,
    meta: { label: "Position", align: "right" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => (
      <div className="flex justify-end">
        <PositionBadge position={getValue() as number} />
      </div>
    ),
  },
  {
    id: "intent",
    accessorKey: "intent",
    header: "Intent",
    size: 130,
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
    size: 110,
    meta: { label: "Geo", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || "—"}</span>,
  },
  {
    id: "modifier",
    accessorKey: "modifier",
    header: "Modifier",
    size: 120,
    meta: { label: "Modifier", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || "—"}</span>,
  },
];

export const pageColumns: ColumnDef<PageRow, unknown>[] = [
  {
    id: "page",
    accessorKey: "page",
    header: "Page",
    size: 420,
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
  {
    id: "clicks",
    accessorKey: "clicks",
    header: "Clicks",
    size: 100,
    filterFn: gte,
    meta: { label: "Clicks", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "impressions",
    accessorKey: "impressions",
    header: "Impr.",
    size: 110,
    filterFn: gte,
    meta: { label: "Impressions", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "ctr",
    accessorKey: "ctr",
    header: "CTR",
    size: 90,
    meta: { label: "CTR", align: "right" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtPct(getValue() as number),
  },
  {
    id: "position",
    accessorKey: "position",
    header: "Position",
    size: 110,
    meta: { label: "Position", align: "right" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => (
      <div className="flex justify-end">
        <PositionBadge position={getValue() as number} />
      </div>
    ),
  },
];
