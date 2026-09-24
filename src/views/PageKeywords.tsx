import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, FileText } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { db } from "@/lib/db";
import { computeOpp } from "@/lib/engine/opportunities";
import { hasPosition } from "@/lib/engine/ctrCurve";
import { monthlyFactor } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PositionBadge } from "@/components/PositionBadge";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { FillView } from "@/components/ViewContainer";
import { fmtInt, fmtPct, fmtPos } from "@/lib/utils";

interface PageKw {
  id: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  opportunityScore: number;
}

const gte = (row: { getValue: (id: string) => unknown }, id: string, v: unknown) =>
  v === "" || v == null ? true : Number(row.getValue(id)) >= Number(v);

// Module-level so DataTable's search memo keeps its identity (see Keywords).
const queryText = (r: PageKw) => r.query;
const rowId = (r: PageKw) => r.id;

const columns: ColumnDef<PageKw, unknown>[] = [
  {
    id: "query",
    accessorKey: "query",
    header: "Keyword",
    size: 340,
    meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => (
      <span className="truncate" title={getValue() as string}>
        {getValue() as string}
      </span>
    ),
  },
  {
    id: "clicks",
    accessorKey: "clicks",
    header: "Clicks",
    size: 96,
    filterFn: gte,
    meta: { label: "Clicks", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "impressions",
    accessorKey: "impressions",
    header: "Impr.",
    size: 100,
    filterFn: gte,
    meta: { label: "Impressions", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "ctr",
    accessorKey: "ctr",
    header: "CTR",
    size: 80,
    meta: { label: "CTR", align: "right", exportValue: (r: PageKw) => +r.ctr.toFixed(4) } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtPct(getValue() as number),
  },
  {
    id: "position",
    accessorKey: "position",
    header: "Position",
    size: 100,
    meta: {
      label: "Position",
      align: "right",
      exportValue: (r: PageKw) => (hasPosition(r.position) ? +r.position.toFixed(1) : undefined),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }) => (
      <div className="flex justify-end">
        <PositionBadge position={getValue() as number} />
      </div>
    ),
  },
  {
    id: "opportunityScore",
    accessorKey: "opportunityScore",
    header: "Opportunity",
    size: 110,
    meta: {
      label: "Opportunity",
      align: "right",
      exportValue: (r: PageKw) => Math.round(r.opportunityScore),
    } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = Math.round(getValue() as number);
      return v > 0 ? <span className="font-medium text-primary">+{fmtInt(v)}</span> : <span className="text-muted-foreground">—</span>;
    },
  },
  {
    id: "plan",
    header: "",
    size: 96,
    enableSorting: false,
    // A button, not data — kept out of the CSV.
    meta: { align: "right", exportSkip: true } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <AddToPlanButton kind="keyword" value={row.original.query} />
      </div>
    ),
  },
];

export function PageKeywords() {
  const { activeSnapshotId, focusedPage, setView } = useAppState();

  // Both through the `page` index: filtering the snapshot's whole table for one
  // page walked every row of it (the join table runs to hundreds of thousands).
  const pageRow = useLiveQuery(
    async () =>
      activeSnapshotId && focusedPage
        ? (await db.pageRow.where("page").equals(focusedPage).filter((r) => r.snapshotId === activeSnapshotId).first()) ??
          null
        : null,
    [activeSnapshotId, focusedPage],
  );

  const qpRows = useLiveQuery(
    async () =>
      activeSnapshotId && focusedPage
        ? await db.queryPageRow
            .where("page")
            .equals(focusedPage)
            .filter((r) => r.snapshotId === activeSnapshotId)
            .toArray()
        : [],
    [activeSnapshotId, focusedPage],
  );
  const snap = useLiveQuery(
    () => (activeSnapshotId ? db.snapshot.get(activeSnapshotId) : undefined),
    [activeSnapshotId],
  );
  const perMonth = monthlyFactor(snap);

  const rows = React.useMemo<PageKw[]>(
    () =>
      (qpRows ?? [])
        .map((r) => ({
          id: r.query,
          query: r.query,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
          opportunityScore: computeOpp(r, perMonth).opportunityScore,
        }))
        // Most clicks first, as Search Console lists them; the join comes back in
        // the order of its random UUIDs.
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || (a.query < b.query ? -1 : 1)),
    [qpRows, perMonth],
  );

  const path = focusedPage ? focusedPage.replace(/^https?:\/\/[^/]+/, "") || "/" : "";

  if (!focusedPage) {
    return (
      <FillView>
        <PageHeader title="Page keywords" subtitle="Open a page to see all the keywords it ranks for." />
        <EmptyState icon={FileText} title="No page selected" description="Go to Pages and open one." />
      </FillView>
    );
  }

  return (
    <FillView>
      <PageHeader
        title={path}
        subtitle={
          pageRow
            ? `${fmtInt(pageRow.clicks)} clicks · ${fmtInt(pageRow.impressions)} impr · ${fmtPct(pageRow.ctr)} CTR · pos ${fmtPos(pageRow.position)} · ${fmtInt(rows.length)} keywords`
            : `${fmtInt(rows.length)} keywords`
        }
        actions={
          <Button variant="outline" size="sm" onClick={() => setView("pages")}>
            <ArrowLeft className="h-4 w-4" /> Back to Pages
          </Button>
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No keyword data for this page"
          description="The keyword↔page join comes from a GSC API sync (coverage: “All keywords + keyword×page”). File imports don't include it."
        />
      ) : (
        <div className="min-h-0 flex-1">
          <DataTable<PageKw>
            data={rows}
            columns={columns}
            getRowId={rowId}
            searchText={queryText}
            searchPlaceholder="Search this page's keywords…"
            exportName={`ranklens-keywords-${path.replace(/[^a-z0-9]+/gi, "-")}`}
          />
        </div>
      )}
    </FillView>
  );
}
