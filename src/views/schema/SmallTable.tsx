// ---------------------------------------------------------------------------
// The one list of the Schema page, drawn the way every table in the app is (docs/DESIGN-SYSTEM.md §3): a DataTable in a TableFrame from
// 1100 px up, PhoneCards below it. The page inventory, the live-schema verdicts, the generated blocks and the sitemap list all use it, so
// they share one row height, one header and one phone form. Search, Columns and Export come from the DataTable; on a phone the same
// search sits above the cards.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import type { LucideIcon } from "lucide-react";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { EmptyState } from "@/components/EmptyState";
import { ROW_H, TABLE_MEDIA, type RowDensity } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";

/** How many cards a phone draws before "Show more": a phone has no virtual list, and a site can have hundreds of pages. */
const CARD_PAGE = 40;

export function SmallTable<T>({
  rows,
  getId,
  columns,
  searchText,
  exportName,
  searchPlaceholder = "Search…",
  density = "standard",
  title,
  stats,
  onOpen,
  openLabel,
  openOnRowClick = true,
  toolbarLeft,
  groupBy,
  empty,
  noun = "rows",
  hint,
}: {
  /** The rows to show, already filtered by the caller's own filters. */
  rows: T[];
  getId: (r: T) => string;
  columns: ColumnDef<T, unknown>[];
  searchText: (r: T) => string;
  exportName: string;
  searchPlaceholder?: string;
  density?: RowDensity;
  /** The phone card's first line. */
  title: (r: T) => React.ReactNode;
  /** The phone card's labelled stats, the same columns the table has. */
  stats: (r: T) => readonly { label: string; value: React.ReactNode | null }[];
  /** A row that opens a drawer: clicking the table row, or the card's button. */
  onOpen?: (r: T) => void;
  openLabel?: string;
  /** False when the table row itself does something else (a drop-down in it): then only the card's button opens. */
  openOnRowClick?: boolean;
  /** Filters, on the left above the table and above the cards. */
  toolbarLeft?: React.ReactNode;
  groupBy?: { key: (r: T) => string; heading: (key: string, rows: T[]) => React.ReactNode };
  empty?: { icon: LucideIcon; title: string; description?: string; action?: React.ReactNode };
  /** What the rows are, for the line under a phone list ("pages"). */
  noun?: string;
  hint?: string;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [q, setQ] = React.useState("");
  const [shown, setShown] = React.useState(CARD_PAGE);
  React.useEffect(() => setShown(CARD_PAGE), [q, rows.length]);
  const cardRows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle ? rows.filter((r) => searchText(r).toLowerCase().includes(needle)) : rows;
    if (!groupBy) return list;
    // The table keeps each group together (groups in the order their first row comes); the cards do the same.
    const byGroup = new Map<string, T[]>();
    for (const r of list) {
      const k = groupBy.key(r);
      const bucket = byGroup.get(k);
      if (bucket) bucket.push(r);
      else byGroup.set(k, [r]);
    }
    return [...byGroup.values()].flat();
    // searchText and groupBy are fresh on every render; the rows and the text typed are what the cards depend on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q]);

  if (wide) {
    const groups = groupBy ? new Set(rows.map(groupBy.key)).size : 0;
    return (
      <div className="space-y-2">
        <TableFrame rows={rows.length} density={density} groups={groups} empty={rows.length === 0 ? empty : undefined}>
          <DataTable<T>
            data={rows}
            columns={columns}
            getRowId={getId}
            searchText={searchText}
            searchPlaceholder={searchPlaceholder}
            exportName={exportName}
            rowHeight={ROW_H[density]}
            onRowClick={openOnRowClick ? onOpen : undefined}
            toolbarLeft={toolbarLeft}
            groupBy={groupBy}
          />
        </TableFrame>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    );
  }

  if (rows.length === 0 && empty && !toolbarLeft) return <EmptyState {...empty} />;
  const visible = cardRows.slice(0, shown);
  return (
    <div className="space-y-2">
      {toolbarLeft && <div className="flex flex-wrap items-center gap-2">{toolbarLeft}</div>}
      {rows.length > 8 && <SearchInput value={q} onChange={setQ} placeholder={searchPlaceholder} className="sm:max-w-none" />}
      <PhoneCards
        rows={visible}
        getId={getId}
        groupOf={groupBy?.key}
        title={title}
        stats={stats}
        onOpen={onOpen}
        openLabel={openLabel}
        empty={q.trim() ? `Nothing matches “${q}”.` : "Nothing to show."}
      />
      {cardRows.length > visible.length && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Showing {fmtInt(visible.length)} of {fmtInt(cardRows.length)} {noun}.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setShown((n) => n + CARD_PAGE)}>
            Show more
          </Button>
        </div>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
