import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, FileText, Upload } from "lucide-react";
import { db } from "@/lib/db";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import type { ColumnDef } from "@tanstack/react-table";
import { usePageRows, useQueryPageRows } from "@/lib/useData";
import { computeOpp } from "@/lib/engine/opportunities";
import { useMonthlyFactor } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { ScrollView } from "@/components/ViewContainer";
import { TableFrame } from "@/components/ui/table-frame";
import { PhoneCards } from "@/components/ui/phone-cards";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt, fmtPct, fmtPos } from "@/lib/utils";
import { coreMetricColumns, metricStats, ShowMore, CARD_STEP } from "./columns";

interface PageKw {
  id: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  opportunityScore: number;
}

// Module-level so DataTable's search memo keeps its identity (see Keywords).
const queryText = (r: PageKw) => r.query;
const rowId = (r: PageKw) => r.id;

const columns: ColumnDef<PageKw, unknown>[] = [
  {
    id: "query",
    accessorKey: "query",
    header: "Keyword",
    size: COL_W.primary,
    meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => (
      <span className="truncate" title={getValue() as string}>
        {getValue() as string}
      </span>
    ),
  },
  // The same five numbers as Keywords and Pages (clicks, impressions, CTR, position, opportunity), drawn the same way.
  ...(coreMetricColumns as readonly ColumnDef<PageKw, unknown>[]),
  {
    id: "plan",
    header: "",
    size: COL_W.number,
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
  const { activeSnapshotId, focusedPage: openedPage, projectId, setView } = useAppState();
  // The open page stays in app state across a client switch, so client B showed client A's URL (and an empty list for it).
  // A page on another site than this client's is not this client's page.
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const own = project && project.id === projectId ? projectDomain(project) : undefined;
  const host = normalizeDomain(openedPage);
  const focusedPage = openedPage && (!own || !host || host === own || host.endsWith(`.${own}`)) ? openedPage : null;

  // The page's own row, and its keyword × page rows: through the `page` index
  // for a stored snapshot (filtering the whole table for one page walked every
  // row of it; the join runs to hundreds of thousands), the server for a range.
  const pageRows = usePageRows(focusedPage ? activeSnapshotId : null, { pageExact: focusedPage ?? undefined });
  const pageRow = pageRows === undefined ? undefined : (pageRows[0] ?? null);

  const qpRows = useQueryPageRows(focusedPage ? activeSnapshotId : null, { pageExact: focusedPage ?? undefined });
  const perMonth = useMonthlyFactor(activeSnapshotId);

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

  // Below 1100 px the table becomes cards, with the same search (a plain "contains" match) and a few at a time.
  const wide = useMediaQuery(TABLE_MEDIA);
  const [search, setSearch] = React.useState("");
  const [cardLimit, setCardLimit] = React.useState(CARD_STEP);
  const needle = search.trim().toLowerCase();
  React.useEffect(() => setCardLimit(CARD_STEP), [needle, focusedPage]);
  const cardRows = React.useMemo(() => (needle ? rows.filter((r) => r.query.toLowerCase().includes(needle)) : rows), [rows, needle]);

  if (!focusedPage) {
    return (
      <ScrollView>
        <PageHeader title="Page keywords" subtitle="Every keyword one page ranks for." />
        <EmptyState
          icon={FileText}
          title="No page selected"
          description="Open a page from Pages to see its keywords."
          action={
            <Button onClick={() => setView("pages")}>
              <FileText className="h-4 w-4" /> Go to Pages
            </Button>
          }
        />
      </ScrollView>
    );
  }

  const loading = qpRows === undefined;
  // Nothing to draw yet: the frame says why (reading, or a page with no keyword data).
  const stateOnly = loading || rows.length === 0;

  return (
    <ScrollView>
      <PageHeader
        title="Page keywords"
        subtitle="Every keyword one page ranks for."
        actions={
          <Button variant="outline" onClick={() => setView("pages")}>
            <ArrowLeft className="h-4 w-4" /> Back to Pages
          </Button>
        }
      />
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium [overflow-wrap:anywhere]" title={focusedPage}>
          {path}
        </p>
        <p className="text-xs text-muted-foreground">
          {pageRow
            ? `${fmtInt(pageRow.clicks)} clicks from ${fmtInt(pageRow.impressions)} impressions, ${fmtPct(pageRow.ctr)} click rate, average position ${fmtPos(pageRow.position)}, ${fmtInt(rows.length)} keywords.`
            : `${fmtInt(rows.length)} keywords.`}
        </p>
      </div>
      {wide || stateOnly ? (
        // As tall as its rows (up to 12); while it is still reading, a skeleton, never "no keyword data".
        <TableFrame
          rows={rows.length}
          loading={loading}
          empty={{
            icon: FileText,
            title: "No keywords for this page yet",
            description: "Keywords for a page come from a Search Console sync. A file import does not include them.",
            action: (
              <Button onClick={() => setView("imports")}>
                <Upload className="h-4 w-4" /> Open Imports
              </Button>
            ),
          }}
        >
          <DataTable<PageKw>
            data={rows}
            columns={columns}
            getRowId={rowId}
            searchText={queryText}
            searchPlaceholder="Search this page's keywords…"
            exportName={`ranklens-keywords-${path.replace(/[^a-z0-9]+/gi, "-")}`}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Search this page's keywords…" label="Search this page's keywords" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows.slice(0, cardLimit)}
            getId={rowId}
            title={(r) => (
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium" title={r.query}>
                  {r.query}
                </span>
                <AddToPlanButton kind="keyword" value={r.query} />
              </div>
            )}
            stats={metricStats}
            empty={`No keyword matches “${search.trim()}”.`}
          />
          <ShowMore shown={Math.min(cardLimit, cardRows.length)} total={cardRows.length} onMore={() => setCardLimit((n) => n + CARD_STEP)} />
        </div>
      )}
    </ScrollView>
  );
}
