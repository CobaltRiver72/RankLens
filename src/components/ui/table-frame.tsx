import * as React from "react";
import { Loader2, TriangleAlert, type LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { tableHeight, type RowDensity, ROW_H } from "@/lib/ui/sizes";

/**
 * The box a DataTable sits in (docs/DESIGN-SYSTEM.md §3.1 and §3.7). It gives the table the height rule — as tall as its rows
 * (at least 3, at most 12), then it scrolls INSIDE — and answers the three states, so no page writes its own:
 *
 *   loading  a skeleton of the table's rows (never an empty box, never "0 rows")
 *   error    one line saying what went wrong and what to do
 *   empty    an EmptyState with a way forward
 *
 * Only a loaded table with rows is drawn, and DataTable fills the box. Do not give a DataTable a bare `style={{ height }}`.
 *
 *   <TableFrame rows={rows.length} density="twoLine" groups={3} loading={!data} error={err} empty={{ icon: Search, title: "No checks yet" }}>
 *     <DataTable … rowHeight={ROW_H.twoLine} />
 *   </TableFrame>
 */
export function TableFrame({
  rows,
  density = "standard",
  groups = 0,
  maxRows,
  loading = false,
  error,
  empty,
  children,
}: {
  /** The rows the table will show (after any filter), for its height. */
  rows: number;
  density?: RowDensity;
  /** How many group headings (DataTable `groupBy`) it will draw. */
  groups?: number;
  maxRows?: number;
  loading?: boolean;
  error?: React.ReactNode;
  /** What to show when the table has no rows at all (not when a search matched none: the table says that itself). */
  empty?: { icon: LucideIcon; title: string; description?: string; action?: React.ReactNode };
  children: React.ReactNode;
}) {
  if (error) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-bad/30 bg-bad-soft p-3 text-sm text-bad" role="alert">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0">{error}</span>
      </p>
    );
  }
  if (loading) {
    return (
      <div className="rounded-xl border bg-card shadow-soft" role="status" aria-label="Loading">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 border-b px-3 last:border-b-0" style={{ height: ROW_H[density] }}>
            <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/5 animate-pulse rounded bg-muted" />
            <Loader2 className="ml-auto h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ))}
      </div>
    );
  }
  if (rows === 0 && empty) return <EmptyState {...empty} />;
  return <div style={{ height: tableHeight({ rows, rowHeight: ROW_H[density], groups, maxRows }) }}>{children}</div>;
}
