import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The phone form of a table (docs/DESIGN-SYSTEM.md §3.6): below 1100 px a table does not scroll sideways, it becomes a list of
 * cards, one per row, built the same way everywhere:
 *
 *   title line (the primary cell)
 *   a 2-column grid of labelled stats (the same columns the table had, in the same order)
 *   one full-width action at the foot, if the row opens something
 *
 * Group headings stay (`groupOf`), and the list wraps in a `<ul>`.
 *
 *   {wide ? <TableFrame>…</TableFrame> : <PhoneCards rows={rows} getId={…} title={(r) => …} stats={(r) => […]} onOpen={…} />}
 */
export function PhoneCards<T>({
  rows,
  getId,
  title,
  stats,
  groupOf,
  onOpen,
  openLabel = "Open",
  empty = "Nothing to show.",
}: {
  rows: readonly T[];
  getId: (r: T) => string;
  /** The primary cell: the name, and the line under it. */
  title: (r: T) => React.ReactNode;
  /** The labelled stats; a stat whose value is null is left out. */
  stats: (r: T) => readonly { label: string; value: React.ReactNode | null }[];
  groupOf?: (r: T) => string;
  onOpen?: (r: T) => void;
  openLabel?: string;
  empty?: React.ReactNode;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r, i) => {
        const g = groupOf?.(r);
        const prev = i > 0 && groupOf ? groupOf(rows[i - 1]) : undefined;
        return (
          <React.Fragment key={getId(r)}>
            {g != null && g !== prev && <li className="px-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</li>}
            <li className="rounded-xl border bg-card p-3 shadow-soft">
              <div className="min-w-0">{title(r)}</div>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
                {stats(r)
                  .filter((s) => s.value != null)
                  .map((s) => (
                    <div key={s.label} className="min-w-0">
                      <div className="text-[11px] text-muted-foreground">{s.label}</div>
                      <div className={cn("truncate text-sm")}>{s.value}</div>
                    </div>
                  ))}
              </div>
              {onOpen && (
                <button
                  type="button"
                  onClick={() => onOpen(r)}
                  className="mt-3 inline-flex h-8 w-full items-center justify-center rounded-md border border-input bg-card text-xs font-medium shadow-sm hover:bg-accent hover:text-accent-foreground"
                >
                  {openLabel}
                </button>
              )}
            </li>
          </React.Fragment>
        );
      })}
    </ul>
  );
}
