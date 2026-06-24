import * as React from "react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
  type ColumnFiltersState,
  type VisibilityState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Search, Regex, SlidersHorizontal, Columns3, ArrowUp, ArrowDown, X, Check, Download } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn, fmtInt } from "@/lib/utils";
import { rankStrings } from "@/lib/engine/search";
import { downloadCsv, type CsvColumn } from "@/lib/export";
import type { Column, Row } from "@tanstack/react-table";

/** Text column filter value: contains / doesn't-contain. */
interface TextFilterValue {
  text: string;
  negate: boolean;
}

function rlTextFilter(row: Row<unknown>, columnId: string, value: unknown): boolean {
  if (value == null) return true;
  const v: TextFilterValue = typeof value === "string" ? { text: value, negate: false } : (value as TextFilterValue);
  const needle = (v.text ?? "").trim().toLowerCase();
  if (!needle) return true;
  const cell = String(row.getValue(columnId) ?? "").toLowerCase();
  const has = cell.includes(needle);
  return v.negate ? !has : has;
}

function TextColumnFilter<T>({ column }: { column: Column<T, unknown> }) {
  const fv = column.getFilterValue();
  const v: TextFilterValue = typeof fv === "string" ? { text: fv, negate: false } : (fv as TextFilterValue) ?? { text: "", negate: false };
  const setVal = (text: string, negate: boolean) =>
    column.setFilterValue(!text.trim() && !negate ? undefined : { text, negate });
  return (
    <div className="mt-1 flex items-center gap-1">
      <Input
        value={v.text}
        onChange={(e) => setVal(e.target.value, v.negate)}
        placeholder={v.negate ? "doesn't contain" : "contains"}
        className="h-7 text-xs"
      />
      <button
        type="button"
        title="Toggle contains / doesn't contain"
        onClick={() => setVal(v.text, !v.negate)}
        className={cn(
          "h-7 shrink-0 rounded-md border px-1.5 text-[11px] font-medium transition-colors",
          v.negate ? "border-destructive/40 bg-destructive/10 text-destructive" : "text-muted-foreground hover:bg-accent",
        )}
      >
        {v.negate ? "≠" : "∋"}
      </button>
    </div>
  );
}

export interface ColumnMetaRL {
  /** Shown in the Columns toggle menu; omit to keep a column always-on + hidden from the menu. */
  label?: string;
  align?: "left" | "right";
  filterType?: "text" | "number";
  /** Hidden by default (shown via the Columns control). */
  defaultHidden?: boolean;
}

interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  getRowId: (row: T) => string;
  searchText: (row: T) => string;
  onRowClick?: (row: T) => void;
  searchPlaceholder?: string;
  toolbarLeft?: React.ReactNode;
  rowHeight?: number;
  /** Controlled search text (e.g. from the command bar / deep links). */
  search?: string;
  onSearchChange?: (v: string) => void;
  /** Base filename for CSV export of the current (filtered/sorted) rows. */
  exportName?: string;
  /** Total rows available before any preset/search/filter — shows "X of Y". */
  totalCount?: number;
  /** Transform the search query before ranking (e.g. full URL → path). Display is unchanged. */
  searchNormalize?: (q: string) => string;
}

export function DataTable<T>({
  data,
  columns,
  getRowId,
  searchText,
  onRowClick,
  searchPlaceholder = "Search… (exact + close matches)",
  toolbarLeft,
  rowHeight = 44,
  search: controlledSearch,
  onSearchChange,
  exportName,
  totalCount,
  searchNormalize,
}: DataTableProps<T>) {
  const [internalSearch, setInternalSearch] = React.useState("");
  const search = controlledSearch ?? internalSearch;
  const setSearch = onSearchChange ?? setInternalSearch;

  const [regexMode, setRegexMode] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);

  const initialVisibility = React.useMemo(() => {
    const v: VisibilityState = {};
    for (const c of columns) {
      const meta = c.meta as ColumnMetaRL | undefined;
      const id = (c.id ?? (c as { accessorKey?: string }).accessorKey) as string | undefined;
      if (id && meta?.defaultHidden) v[id] = false;
    }
    return v;
  }, [columns]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>(initialVisibility);

  // Regex validity (for the regex filter mode).
  const regex = React.useMemo(() => {
    if (!regexMode || !search) return null;
    try {
      return { re: new RegExp(search, "i"), error: "" };
    } catch (e) {
      return { re: null, error: e instanceof Error ? e.message : "Invalid regex" };
    }
  }, [regexMode, search]);

  // Apply the "match + close" search (or regex) before the table sees the data,
  // so search ranking is preserved when no column sort is active.
  const workingData = React.useMemo(() => {
    if (!search) return data;
    if (regexMode) {
      if (!regex?.re) return [];
      return data.filter((row) => regex.re!.test(searchText(row)));
    }
    const texts = data.map(searchText);
    const ranked = rankStrings(searchNormalize ? searchNormalize(search) : search, texts);
    return ranked.map((r) => data[r.index]);
  }, [data, search, regexMode, regex, searchText, searchNormalize]);

  const table = useReactTable({
    data: workingData,
    columns,
    state: { sorting, columnFilters, columnVisibility },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    getRowId: (row) => getRowId(row as T),
    defaultColumn: { filterFn: rlTextFilter as never },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    enableSortingRemoval: true,
    enableMultiSort: true,
  });

  const rows = table.getRowModel().rows;
  const visibleLeaf = table.getVisibleLeafColumns();
  const gridTemplate = visibleLeaf
    .map((c) => {
      const size = c.getSize();
      return size ? `${size}px` : "minmax(180px, 1.5fr)";
    })
    .join(" ");

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const anyFilterable = columns.some((c) => (c.meta as ColumnMetaRL | undefined)?.filterType);

  function exportCsv() {
    const cols: CsvColumn<(typeof rows)[number]>[] = visibleLeaf.map((c) => {
      const meta = c.columnDef.meta as ColumnMetaRL | undefined;
      return { key: c.id, label: meta?.label ?? c.id, value: (r) => r.getValue(c.id) };
    });
    downloadCsv(exportName ?? "ranklens-export", cols, rows);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        {toolbarLeft}
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={regexMode ? "Regular expression…" : searchPlaceholder}
            className="pl-8 pr-8"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <Button
          variant={regexMode ? "default" : "outline"}
          size="icon"
          title="Toggle regex search"
          onClick={() => setRegexMode((v) => !v)}
        >
          <Regex className="h-4 w-4" />
        </Button>

        {anyFilterable && (
          <Button
            variant={filtersOpen ? "default" : "outline"}
            size="sm"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <SlidersHorizontal className="h-4 w-4" /> Filters
          </Button>
        )}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="outline" size="sm">
              <Columns3 className="h-4 w-4" /> Columns
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 max-h-80 w-52 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
            >
              {table.getAllLeafColumns().map((col) => {
                const meta = col.columnDef.meta as ColumnMetaRL | undefined;
                if (!meta?.label) return null;
                return (
                  <DropdownMenu.CheckboxItem
                    key={col.id}
                    checked={col.getIsVisible()}
                    onCheckedChange={(v) => col.toggleVisibility(!!v)}
                    onSelect={(e) => e.preventDefault()}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                  >
                    <span className="flex h-4 w-4 items-center justify-center">
                      {col.getIsVisible() && <Check className="h-3.5 w-3.5 text-primary" />}
                    </span>
                    {meta.label}
                  </DropdownMenu.CheckboxItem>
                );
              })}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <Button variant="outline" size="sm" onClick={exportCsv} title="Export current rows to CSV">
          <Download className="h-4 w-4" /> Export
        </Button>
      </div>

      {/* Status line */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span>
          {fmtInt(rows.length)}
          {totalCount != null && totalCount !== rows.length ? ` of ${fmtInt(totalCount)}` : ""} rows
        </span>
        {totalCount != null && totalCount !== rows.length && (
          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-amber-700">filtered</span>
        )}
        {search && !regexMode && <span>· ranked by closeness to “{search}”</span>}
        {regexMode && regex?.error && <span className="text-destructive">· {regex.error}</span>}
        {sorting.length > 0 && (
          <button className="underline" onClick={() => setSorting([])}>
            clear sort
          </button>
        )}
        {columnFilters.length > 0 && (
          <button className="underline" onClick={() => setColumnFilters([])}>
            clear filters
          </button>
        )}
      </div>

      {/* Table */}
      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-card shadow-soft">
        <div ref={scrollRef} className="h-full overflow-auto scrollbar-thin">
          {/* Header */}
          <div className="sticky top-0 z-10 bg-card">
            <div
              className="grid items-stretch border-b text-xs font-medium text-muted-foreground"
              style={{ gridTemplateColumns: gridTemplate }}
            >
              {table.getHeaderGroups()[0].headers.map((header) => {
                const meta = header.column.columnDef.meta as ColumnMetaRL | undefined;
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                return (
                  <div key={header.id} className={cn("min-w-0 px-3 py-2", meta?.align === "right" && "text-right")}>
                    <button
                      disabled={!canSort}
                      onClick={(e) => header.column.toggleSorting(undefined, e.shiftKey)}
                      className={cn(
                        "inline-flex items-center gap-1",
                        meta?.align === "right" && "flex-row-reverse",
                        canSort && "hover:text-foreground",
                      )}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      {sorted === "asc" && <ArrowUp className="h-3 w-3" />}
                      {sorted === "desc" && <ArrowDown className="h-3 w-3" />}
                    </button>
                    {filtersOpen && header.column.getCanFilter() && meta?.filterType === "number" && (
                      <Input
                        value={(header.column.getFilterValue() as string) ?? ""}
                        onChange={(e) => header.column.setFilterValue(e.target.value)}
                        placeholder="≥ min"
                        className="mt-1 h-7 text-xs"
                        type="number"
                      />
                    )}
                    {filtersOpen && header.column.getCanFilter() && meta?.filterType === "text" && (
                      <TextColumnFilter column={header.column} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Body */}
          <div style={{ height: totalSize, position: "relative" }}>
            {virtualRows.map((vr) => {
              const row = rows[vr.index];
              return (
                <div
                  key={row.id}
                  onClick={() => onRowClick?.(row.original)}
                  className={cn(
                    "absolute left-0 grid w-full items-center border-b text-sm transition-colors hover:bg-accent/50",
                    onRowClick && "cursor-pointer",
                  )}
                  style={{
                    gridTemplateColumns: gridTemplate,
                    height: vr.size,
                    transform: `translateY(${vr.start}px)`,
                  }}
                >
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta as ColumnMetaRL | undefined;
                    return (
                      <div
                        key={cell.id}
                        className={cn(
                          "min-w-0 truncate px-3",
                          meta?.align === "right" && "text-right tabular-nums",
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          {rows.length === 0 && (
            <div className="p-10 text-center text-sm text-muted-foreground">No rows match.</div>
          )}
        </div>
      </div>
    </div>
  );
}
