// "You against the chosen competitors", check by check: a table from 1100 px, cards below (a matrix of dates by sites). Lifted out of the SERP
// Tracker's keyword sheet (src/views/rank/CompetitorsSheet.tsx) so the Keyword page draws the same table from the same read.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { cn } from "@/lib/utils";
import { fmtDate, fmtDateTime, fmtWhenLines } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import type { competitorPositions } from "@/lib/market/client";

export const posText = (p: number | null | undefined, depth?: number) => (p == null ? (depth ? `>${depth}` : "—") : `#${p}`);

export type PosPoint = Awaited<ReturnType<typeof competitorPositions>>[number];

export function PositionsTable({ own, domains, points }: { own: string | null | undefined; domains: string[]; points: PosPoint[] }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  // Checks on both a computer and a phone are told apart under their time ("10:02 AM, phone"); one device keeps the plain time.
  const mixed = new Set(points.map((p) => p.device)).size > 1;
  const withDevice = (t: string | null | undefined, device: string) => (mixed ? [t, device === "mobile" ? "phone" : "computer"].filter(Boolean).join(" · ") : t);
  const rows = React.useMemo(() => [...points].reverse().slice(0, 30), [points]);
  const domainKey = domains.join("|");
  const columns = React.useMemo<ColumnDef<PosPoint, unknown>[]>(
    () => [
      {
        id: "checked",
        header: "Checked",
        size: COL_W.number,
        accessorFn: (pt) => pt.checkedAt,
        cell: ({ row }) => {
          const [d, t0] = fmtWhenLines(row.original.checkedAt);
          const t = withDevice(t0, row.original.device);
          return (
            <div className="min-w-0" title={`${d}${t ? `, ${t}` : ""}`}>
              <div className="truncate">{d}</div>
              {t && <div className="truncate text-[11px] text-muted-foreground">{t}</div>}
            </div>
          );
        },
        meta: { label: "Checked", sticky: true } satisfies ColumnMetaRL,
      },
      ...domains.map(
        (d): ColumnDef<PosPoint, unknown> => ({
          id: `site:${d}`,
          header: () => (
            <span className="block max-w-[5.25rem] truncate" title={d}>
              {d === own ? "You" : d}
            </span>
          ),
          size: COL_W.number,
          accessorFn: (pt) => pt.positions[d] ?? 999,
          cell: ({ row }) => <span className={cn(d === own && "font-medium")}>{posText(row.original.positions[d], row.original.depth)}</span>,
          meta: { label: d === own ? "You" : d, align: "right" } satisfies ColumnMetaRL,
        }),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [domainKey, own, mixed],
  );
  if (!wide) {
    const shown = rows.slice(0, 10);
    return (
      <div className="space-y-2">
        <PhoneCards
          rows={shown}
          getId={(pt) => `${pt.checkedAt}|${pt.device}`}
          title={(pt) => <span className="font-medium">{fmtDateTime(pt.checkedAt)}{mixed ? ` · ${pt.device === "mobile" ? "phone" : "computer"}` : ""}</span>}
          stats={(pt) => domains.map((d) => ({ label: d === own ? "You" : d, value: posText(pt.positions[d], pt.depth) }))}
        />
        {rows.length > shown.length && <p className="text-xs text-muted-foreground">Showing the latest {shown.length} of {rows.length} checks.</p>}
      </div>
    );
  }
  return (
    <TableFrame rows={rows.length} density="twoLine">
      <DataTable<PosPoint>
        data={rows}
        columns={columns}
        density="twoLine"
        getRowId={(pt) => `${pt.checkedAt}|${pt.device}`}
        searchText={(pt) => fmtDate(pt.checkedAt)}
        searchPlaceholder="Filter checks…"
        exportName="ranklens-competitor-positions"
      />
    </TableFrame>
  );
}
