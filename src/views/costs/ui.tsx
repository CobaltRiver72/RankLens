// Small pieces the Costs screen shares: month words, a two-line cell, and CostTable, which draws every list on this screen the one way the
// design guide says (DataTable in TableFrame, phone cards below 1100 px). It adds nothing of its own: it only maps one column list onto the shared parts.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import type { LucideIcon } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA, type ColWidth, type RowDensity } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

export const monthShort = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
export const monthLong = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** "Oct 2026": a month inside a table cell. */
export const monthMid = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** The look of a page that is still loading: the table skeleton, never a bare spinner. */
export function Loading() {
  return (
    <TableFrame rows={5} loading>
      {null}
    </TableFrame>
  );
}

/** A name with one line under it (a twoLine row): both truncate; the full text is in the title. */
export function TwoLines({ top, bottom, title, bottomTone = "muted" }: { top: React.ReactNode; bottom?: React.ReactNode; title?: string; bottomTone?: "muted" | "bad" | "warning" }) {
  return (
    <div className="min-w-0" title={title}>
      <div className="truncate font-medium">{top}</div>
      {bottom != null && bottom !== "" && <div className={cn("truncate text-xs", bottomTone === "bad" ? "text-bad" : bottomTone === "warning" ? "text-warning" : "text-muted-foreground")}>{bottom}</div>}
    </div>
  );
}

/** One column of a Costs list. The same list draws the table columns and the phone card. */
export interface CostCol<T> {
  id: string;
  header: string;
  /** What the header says when it hovers (a column whose name is too long for its width). */
  hint?: string;
  width: ColWidth;
  /** A number or a price: right-aligned, and everything in the column with it. */
  right?: boolean;
  cell: (r: T) => React.ReactNode;
  /** What the column sorts and exports by; without it the column is neither (a button, a link). */
  value?: (r: T) => string | number | null;
  /** What the CSV gets instead of `value` (a formatted price). */
  csv?: (r: T) => unknown;
  /** "hide": left off the phone card. The first column that is not hidden is the card's title. */
  phone?: "hide";
}

export function CostTable<T>({
  rows,
  cols,
  getId,
  searchText,
  density = "compact",
  exportName,
  empty,
  loading = false,
  error,
  onRowClick,
  highlightId,
  openLabel,
  phoneTitle,
  toolbarLeft,
}: {
  rows: T[];
  cols: CostCol<T>[];
  getId: (r: T) => string;
  searchText: (r: T) => string;
  density?: RowDensity;
  exportName: string;
  empty: { icon: LucideIcon; title: string; description?: string; action?: React.ReactNode };
  loading?: boolean;
  error?: React.ReactNode;
  /** A row that opens something: desktop rows are clickable, a phone card gets an "Open" button (`openLabel`). */
  onRowClick?: (r: T) => void;
  highlightId?: string | null;
  openLabel?: string;
  /** The card's title line, when the first column is not enough (a title with a button). */
  phoneTitle?: (r: T) => React.ReactNode;
  toolbarLeft?: React.ReactNode;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [q, setQ] = React.useState("");
  const defs = React.useMemo(
    () =>
      cols.map((c): ColumnDef<T, unknown> => {
        const meta: ColumnMetaRL = { label: c.header };
        if (c.right) meta.align = "right";
        if (!c.value) meta.exportSkip = true;
        const csv = c.csv;
        if (csv) meta.exportValue = (r: never) => csv(r as T);
        return {
          id: c.id,
          header: c.hint ? () => <span title={c.hint}>{c.header}</span> : c.header,
          size: COL_W[c.width],
          accessorFn: (r: T) => c.value?.(r) ?? undefined,
          enableSorting: !!c.value,
          cell: ({ row }) => c.cell(row.original),
          meta,
        };
      }),
    [cols],
  );

  // Loading, a failed read and "nothing yet" are the frame's own: the same skeleton, red line and empty state on every list.
  if (error || loading || rows.length === 0) {
    return (
      <TableFrame rows={rows.length} loading={loading} error={error} empty={empty}>
        {null}
      </TableFrame>
    );
  }
  if (wide) {
    return (
      <TableFrame rows={rows.length} density={density}>
        <DataTable<T>
          data={rows}
          columns={defs}
          getRowId={getId}
          searchText={searchText}
          density={density}
          exportName={exportName}
          toolbarLeft={toolbarLeft}
          onRowClick={onRowClick}
          highlightRowId={highlightId}
        />
      </TableFrame>
    );
  }
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => searchText(r).toLowerCase().includes(needle)) : rows;
  const onCard = cols.filter((c) => c.phone !== "hide");
  const titleCol = onCard[0] ?? cols[0];
  const statCols = onCard.filter((c) => c !== titleCol);
  return (
    <div className="space-y-3">
      <Toolbar left={toolbarLeft} right={<SearchInput value={q} onChange={setQ} placeholder="Search…" />} />
      <PhoneCards
        rows={shown}
        getId={getId}
        title={phoneTitle ?? ((r) => titleCol.cell(r))}
        stats={(r) => statCols.map((c) => ({ label: c.header, value: c.cell(r) }))}
        onOpen={onRowClick}
        openLabel={openLabel}
        empty="Nothing matches."
      />
    </div>
  );
}
