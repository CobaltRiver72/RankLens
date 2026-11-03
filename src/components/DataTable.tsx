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
import { Chip } from "@/components/ui/chip";
import { GROUP_HEAD_H, ROW_H, type RowDensity } from "@/lib/ui/sizes";
import { cn, fmtInt } from "@/lib/utils";
import { rankStrings, regexSearch } from "@/lib/engine/search";
import { downloadCsv, type CsvColumn } from "@/lib/export";
import type { Column, Row } from "@tanstack/react-table";

/** Text column filter: multiple terms, contains-any / excludes-any. */
interface TextFilterValue {
  terms: string[];
  negate: boolean;
}
const MAX_TERMS = 15;

function asFilterValue(fv: unknown): TextFilterValue {
  if (fv == null) return { terms: [], negate: false };
  if (typeof fv === "string") return { terms: fv ? [fv] : [], negate: false };
  const v = fv as Partial<TextFilterValue> & { text?: string };
  if (Array.isArray(v.terms)) return { terms: v.terms, negate: !!v.negate };
  if (typeof v.text === "string") return { terms: v.text ? [v.text] : [], negate: !!v.negate };
  return { terms: [], negate: !!v.negate };
}

function rlTextFilter(row: Row<unknown>, columnId: string, value: unknown): boolean {
  const v = asFilterValue(value);
  if (v.terms.length === 0) return true;
  const cell = String(row.getValue(columnId) ?? "").toLowerCase();
  const anyHit = v.terms.some((t) => cell.includes(t));
  return v.negate ? !anyHit : anyHit;
}

function TextColumnFilter<T>({ column }: { column: Column<T, unknown> }) {
  const v = asFilterValue(column.getFilterValue());
  const [draft, setDraft] = React.useState("");

  const commit = (terms: string[], negate: boolean) =>
    column.setFilterValue(terms.length === 0 && !negate ? undefined : { terms, negate });

  function addTerms(raw: string) {
    const parts = raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    setDraft("");
    if (!parts.length) return;
    const next = Array.from(new Set([...v.terms, ...parts])).slice(0, MAX_TERMS);
    commit(next, v.negate);
  }

  return (
    <div className="mt-1 flex items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 rounded-md border border-input bg-card px-1.5 py-1">
        {v.terms.map((t) => (
          <span key={t} className="flex max-w-full items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[11px]">
            <span className="truncate">{t}</span>
            <button
              onClick={() => commit(v.terms.filter((x) => x !== t), v.negate)}
              className="text-muted-foreground hover:text-destructive"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {v.terms.length < MAX_TERMS && (
          <input
            value={draft}
            onChange={(e) => {
              const val = e.target.value;
              if (val.includes(",")) addTerms(val);
              else setDraft(val);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTerms(draft);
              } else if (e.key === "Backspace" && !draft && v.terms.length) {
                commit(v.terms.slice(0, -1), v.negate);
              }
            }}
            onBlur={() => addTerms(draft)}
            placeholder={v.terms.length ? "add…" : v.negate ? "doesn't contain…" : "contains…"}
            className="min-w-[5rem] flex-1 bg-transparent text-xs outline-none"
          />
        )}
      </div>
      <button
        type="button"
        title={`Toggle contains-any / excludes-any (${v.terms.length}/${MAX_TERMS})`}
        onClick={() => commit(v.terms, !v.negate)}
        className={cn(
          "mt-0.5 h-6 shrink-0 rounded-md border px-1.5 text-[11px] font-medium transition-colors",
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
  /** Stays in place while the table scrolls sideways (a name column: without it the rows can't be read once scrolled away from it). Use on the first column. */
  sticky?: boolean;
  /**
   * Include in the CSV even while the column is hidden.
   *
   * The inverse of exportSkip, for the case where a value is essential to the
   * FILE but ruinous in the table: the Domains export was a list of bare
   * hostnames because the backlink URL lives only in the row's href, and a
   * 360px URL column next to every domain would wreck a table whose whole job
   * is scanning domains. The column stays off by default and can still be
   * toggled on; the export never omits it.
   */
  exportAlways?: boolean;
  /**
   * Leave this column out of the CSV export.
   *
   * For columns whose accessor exists to drive SORTING, not to be read — e.g.
   * the marketplace's shortlist star, whose accessor is a 0/1 sort key (0 =
   * starred, so an asc sort puts the shortlist on top). Exported raw, that
   * lands an inverted, legend-less "1 = not shortlisted" column in a file
   * someone else filters on, right next to a Status column that already says
   * "Shortlisted" in words. The column still sorts and still toggles; it just
   * doesn't claim to be data.
   */
  exportSkip?: boolean;
  /**
   * What the CSV gets for this column, instead of the raw accessor value.
   *
   * The accessor is shaped for sorting, and exported as-is it wrote CTR as
   * 0.034782608695652174, opportunity as 22.500000000000004 and timestamps as
   * epoch milliseconds. Receives the row's original object. Omitted = the
   * accessor value, exactly as before.
   */
  exportValue?: (row: never) => unknown;
}

interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  getRowId: (row: T) => string;
  searchText: (row: T) => string;
  onRowClick?: (row: T) => void;
  searchPlaceholder?: string;
  toolbarLeft?: React.ReactNode;
  /** The row height in px; prefer `density` (docs/DESIGN-SYSTEM.md §3.2). */
  rowHeight?: number;
  /** The row height by name: compact 44, standard 56, twoLine 74. Default compact. Give the same `density` to the TableFrame around it. */
  density?: RowDensity;
  /** Controlled search text (e.g. from the command bar / deep links). */
  search?: string;
  onSearchChange?: (v: string) => void;
  /** Base filename for CSV export of the current (filtered/sorted) rows. */
  exportName?: string;
  /** Total rows available before any preset/search/filter — shows "X of Y". */
  totalCount?: number;
  /** Transform the search query before ranking (e.g. full URL → path). Display is unchanged. */
  searchNormalize?: (q: string) => string;
  /**
   * Collapse to one representative row per key, applied AFTER search + column
   * filters + sort — so filtering for a specific row can never hide it behind a
   * losing representative. Highest score wins; display order is preserved.
   */
  collapse?: { key: (row: T) => string; score: (row: T) => number };
  /**
   * Opt-in external filter UI, rendered as its own row under the toolbar.
   *
   * Passing this ALSO asserts that the caller has already filtered `data`, so
   * this component stands down its own filter affordances: the "Filters" toggle
   * and both in-header filter inputs. One prop rather than a separate
   * `headerFilters` boolean on purpose — two props can disagree, and "external
   * bar live AND header inputs live" would be two filter systems writing two
   * different states into one table.
   *
   * Omitted by Keywords, Pages, PageKeywords, SerpTracker and LinkMarketplace,
   * whose 41 `filterType` column declarations keep working exactly as before.
   */
  filterBar?: React.ReactNode;
  /**
   * The text regex mode tests, when it should differ from `searchText`.
   *
   * searchText is shaped for fuzzy ranking — Pages gives it the path twice
   * over, once with its separators turned into spaces — and a regex written
   * against a URL cannot match that: `\.pdf$` and `^https:` never did.
   * Omitted = searchText.
   */
  regexText?: (row: T) => string;
  /**
   * Told the rows on screen — after search, column filters, sort and collapse —
   * whenever that set changes (not on every render). For callers that act on
   * "what I'm looking at", e.g. refreshing only the filtered rows.
   */
  onVisibleRowsChange?: (rows: T[]) => void;
  /**
   * A row to scroll to and highlight — a deep link ("open this record") landing
   * on the table. Scrolled to once when it first appears in the rows.
   */
  highlightRowId?: string | null;
  /**
   * Headings between groups of rows (SERP Tracker: one per service). Shown only in the table's own order: once a column is sorted
   * the rows are one sorted list and the headings step aside. Rows keep the caller's order inside a group; groups come in the order
   * their first row does.
   */
  groupBy?: { key: (row: T) => string; heading: (key: string, rows: T[]) => React.ReactNode };
}

export function DataTable<T>({
  data,
  columns,
  getRowId,
  searchText,
  onRowClick,
  searchPlaceholder = "Search…",
  toolbarLeft,
  rowHeight: rowHeightProp,
  density,
  search: controlledSearch,
  onSearchChange,
  exportName,
  totalCount,
  searchNormalize,
  collapse,
  filterBar,
  regexText,
  onVisibleRowsChange,
  highlightRowId,
  groupBy,
}: DataTableProps<T>) {
  const rowHeight = rowHeightProp ?? ROW_H[density ?? "compact"];
  // An external filter bar owns filtering for this table; the in-header inputs
  // would be a second, competing filter state. See the prop's doc comment.
  const headerFilterUi = !filterBar;

  if (import.meta.env.DEV) {
    // TanStack keeps only the LAST column for a duplicated id, which makes
    // columnVisibility, getValue(id) and the React keys silently ambiguous
    // rather than throwing. Cheap to assert, near-impossible to spot by eye.
    const ids = columns.map((c) => (c.id ?? (c as { accessorKey?: string }).accessorKey) as string);
    const dup = Array.from(new Set(ids.filter((x, i) => x && ids.indexOf(x) !== i)));
    if (dup.length) console.error("DataTable: duplicate column id(s)", dup);
  }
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

  // Regex validity (for the regex filter mode). Compiling cannot hang; only
  // running the pattern can, which is why that happens in a worker below.
  const regex = React.useMemo(() => {
    if (!regexMode || !search) return null;
    try {
      return { re: new RegExp(search, "i"), error: "" };
    } catch (e) {
      return { re: null, error: e instanceof Error ? e.message : "Invalid regex" };
    }
  }, [regexMode, search]);

  // The regex result, keyed to the data and pattern it was computed for, so a
  // stale answer is never applied to a different row array.
  const [regexRun, setRegexRun] = React.useState<{
    data: T[];
    pattern: string;
    hits: number[] | null;
    error: string;
  } | null>(null);
  // Read through a ref: callers often pass an inline function, and restarting
  // the worker on every parent render would mean it never finishes.
  const regexTextRef = React.useRef(regexText ?? searchText);
  regexTextRef.current = regexText ?? searchText;
  React.useEffect(() => {
    if (!regexMode || !search || !regex?.re) return;
    const pattern = search;
    let cancel = () => {};
    // A short pause first: each keystroke would otherwise start (and kill) a
    // worker and copy every row's text to it.
    const start = setTimeout(() => {
      const texts = data.map((row) => regexTextRef.current(row));
      cancel = regexSearch(pattern, texts, (o) =>
        setRegexRun({ data, pattern, hits: "hits" in o ? o.hits : null, error: "error" in o ? o.error : "" }),
      );
    }, 150);
    return () => {
      clearTimeout(start);
      cancel();
    };
  }, [regexMode, search, regex, data]);
  const regexCurrent = !!regexRun && regexRun.data === data && regexRun.pattern === search;

  // Fuzzy ranking walks every row (a quarter-second at 200k keywords), so it
  // runs on a deferred copy of the query: the box echoes each keystroke first.
  const deferredSearch = React.useDeferredValue(search);

  // Apply the "match + close" search (or regex) before the table sees the data,
  // so search ranking is preserved when no column sort is active. Two memos, so
  // a keystroke in regex mode never re-ranks, and the fuzzy ranking keys only
  // on the deferred query.
  const regexData = React.useMemo(() => {
    if (!regexMode) return null;
    if (!search) return data;
    if (!regex?.re) return [];
    // Until this pattern's answer arrives, keep the last answer for the same
    // rows (typing "ab" → "abc" shows "ab"'s matches), else everything.
    if (regexRun && regexRun.data === data && (regexRun.hits || regexCurrent)) {
      return regexRun.hits ? regexRun.hits.map((i) => data[i]) : [];
    }
    return data;
  }, [data, search, regexMode, regex, regexRun, regexCurrent]);
  const fuzzyData = React.useMemo(() => {
    if (regexMode) return null;
    if (!deferredSearch) return data;
    const texts = data.map(searchText);
    const ranked = rankStrings(searchNormalize ? searchNormalize(deferredSearch) : deferredSearch, texts);
    return ranked.map((r) => data[r.index]);
  }, [data, deferredSearch, regexMode, searchText, searchNormalize]);
  const workingData = regexData ?? fuzzyData ?? data;

  const table = useReactTable({
    data: workingData,
    columns,
    state: { sorting, columnFilters, columnVisibility },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    getRowId: (row) => getRowId(row as T),
    // sortUndefined "last": rows with no value ("—") always sink to the bottom,
    // regardless of sort direction — otherwise desc sorts float them to the top.
    defaultColumn: { filterFn: rlTextFilter as never, sortUndefined: "last" },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    enableSortingRemoval: true,
    enableMultiSort: true,
  });

  const modelRows = table.getRowModel().rows;
  // Post-filter collapse (one representative per key, best score, order kept).
  const rows = React.useMemo(() => {
    if (!collapse) return modelRows;
    const best = new Map<string, (typeof modelRows)[number]>();
    for (const r of modelRows) {
      const k = collapse.key(r.original as T);
      const cur = best.get(k);
      if (!cur || collapse.score(r.original as T) > collapse.score(cur.original as T)) best.set(k, r);
    }
    return modelRows.filter((r) => best.get(collapse.key(r.original as T)) === r);
  }, [modelRows, collapse]);

  // onVisibleRowsChange: fires when the SET of rows on screen changes. `rows`
  // is rebuilt on every render when a caller passes an inline `collapse`, so
  // identity alone would fire constantly; compare element-wise with the last
  // set sent instead. Nothing runs at all for tables that don't ask.
  const visibleRowsCb = React.useRef(onVisibleRowsChange);
  visibleRowsCb.current = onVisibleRowsChange;
  const lastVisible = React.useRef<T[] | null>(null);
  const wantsVisible = !!onVisibleRowsChange;
  React.useEffect(() => {
    if (!wantsVisible) return;
    const next = rows.map((r) => r.original as T);
    const prev = lastVisible.current;
    if (prev && prev.length === next.length && prev.every((x, i) => x === next[i])) return;
    lastVisible.current = next;
    visibleRowsCb.current?.(next);
  }, [rows, wantsVisible]);

  const visibleLeaf = table.getVisibleLeafColumns();
  const gridTemplate = visibleLeaf
    .map((c) => {
      const size = c.getSize();
      return size ? `${size}px` : "minmax(180px, 1.5fr)";
    })
    .join(" ");

  // The rows as drawn: with a heading before each group when grouped (and not sorted by a column).
  type Item = { head: string; count: number; rows: T[] } | { row: (typeof rows)[number] };
  const items: Item[] = React.useMemo(() => {
    if (!groupBy || sorting.length > 0) return rows.map((row) => ({ row }));
    const order = new Map<string, number>();
    for (const r of rows) {
      const k = groupBy.key(r.original as T);
      if (!order.has(k)) order.set(k, order.size);
    }
    const sorted = rows.map((r, i) => ({ r, i, g: order.get(groupBy.key(r.original as T)) ?? 0 })).sort((a, b) => a.g - b.g || a.i - b.i);
    const out: Item[] = [];
    let last: string | null = null;
    for (const { r } of sorted) {
      const k = groupBy.key(r.original as T);
      if (k !== last) {
        const members = sorted.filter((x) => groupBy.key(x.r.original as T) === k).map((x) => x.r.original as T);
        out.push({ head: k, count: members.length, rows: members });
        last = k;
      }
      out.push({ row: r });
    }
    return out;
  }, [rows, groupBy, sorting]);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => ("head" in items[i] ? GROUP_HEAD_H : rowHeight),
    overscan: 12,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  // Deep link: bring the requested row on screen once, whatever the scroll.
  const scrolledTo = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!highlightRowId || scrolledTo.current === highlightRowId) return;
    const i = items.findIndex((it) => "row" in it && it.row.id === highlightRowId);
    if (i < 0) return;
    scrolledTo.current = highlightRowId;
    virtualizer.scrollToIndex(i, { align: "center" });
  }, [highlightRowId, items, virtualizer]);

  const anyFilterable = columns.some((c) => (c.meta as ColumnMetaRL | undefined)?.filterType);

  function exportCsv() {
    // Visible columns, plus any hidden one marked exportAlways. Column ORDER is
    // the table's, so an always-exported column lands where it would sit if you
    // switched it on rather than being appended somewhere unrelated.
    const seen = new Set(visibleLeaf.map((c) => c.id));
    const forExport = table
      .getAllLeafColumns()
      .filter((c) => {
        const meta = c.columnDef.meta as ColumnMetaRL | undefined;
        if (meta?.exportSkip) return false;
        return seen.has(c.id) || meta?.exportAlways === true;
      });
    const cols: CsvColumn<(typeof rows)[number]>[] = forExport.map((c) => {
      const meta = c.columnDef.meta as ColumnMetaRL | undefined;
      const exportValue = meta?.exportValue;
      return {
        key: c.id,
        label: meta?.label ?? c.id,
        value: (r) => (exportValue ? exportValue(r.original as never) : r.getValue(c.id)),
      };
    });
    // Every filtered row, not the on-screen collapse (one representative per group): a grouped view (All Links by page or domain)
    // exported one row per group and dropped the rest (audit #57).
    downloadCsv(exportName ?? "ranklens-export", cols, modelRows);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        {toolbarLeft}
        {/* Search and the table's own buttons are ONE group, so a toolbar too
            long for its row wraps them to the next line together — each used
            to wrap on its own, leaving a lone Export button on a line of its
            own under the rest. */}
        <div className="flex min-w-[min(100%,30rem)] flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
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
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* The table's own buttons stay together: on a narrow screen they
              wrap below the search as one row, and wrap among themselves only
              when even that row is too narrow (a table in a padded card on a
              phone, where they ran out of the card). */}
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <Button
              variant={regexMode ? "default" : "outline"}
              size="icon"
              title="Search with a regular expression"
              aria-label="Search with a regular expression"
              aria-pressed={regexMode}
              onClick={() => setRegexMode((v) => !v)}
            >
              <Regex className="h-4 w-4" />
            </Button>

            {anyFilterable && headerFilterUi && (
              <Button
                variant={filtersOpen ? "default" : "outline"}
                onClick={() => setFiltersOpen((v) => !v)}
              >
                <SlidersHorizontal className="h-4 w-4" /> Filters
              </Button>
            )}

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="outline">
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

            <Button variant="outline" onClick={exportCsv} title="Export current rows to CSV">
              <Download className="h-4 w-4" /> Export
            </Button>
          </div>
        </div>
      </div>

      {filterBar}

      {/* Status line */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        {/* aria-live: the row count is the only feedback a filter change gives. */}
        <span aria-live="polite">
          {fmtInt(rows.length)}
          {totalCount != null && totalCount !== rows.length ? ` of ${fmtInt(totalCount)}` : ""} {rows.length === 1 ? "row" : "rows"}
        </span>
        {totalCount != null && totalCount !== rows.length && (
          <Chip variant="warning">filtered</Chip>
        )}
        {search && !regexMode && <span>· best matches for “{search}” first</span>}
        {regexMode && regex?.error && <span className="text-destructive">· {regex.error}</span>}
        {regexMode && regex?.re && regexCurrent && regexRun?.error && (
          <span className="text-destructive">· {regexRun.error}</span>
        )}
        {regexMode && regex?.re && !regexCurrent && <span>· matching…</span>}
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
          {/* Header — width:max-content + min-width:100% so the background and
              border span the FULL grid width when columns overflow horizontally
              (a viewport-wide box let rows scroll visibly through the header). */}
          <div className="sticky top-0 z-10 bg-card" style={{ width: "max-content", minWidth: "100%" }}>
            <div
              className="grid items-stretch border-b text-xs font-medium text-muted-foreground"
              style={{ gridTemplateColumns: gridTemplate }}
            >
              {table.getHeaderGroups()[0].headers.map((header) => {
                const meta = header.column.columnDef.meta as ColumnMetaRL | undefined;
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                return (
                  <div key={header.id} className={cn("min-w-0 px-3 py-2", meta?.align === "right" && "text-right", meta?.sticky && "sticky left-0 z-[2] border-r bg-card")}>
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
                    {filtersOpen && headerFilterUi && header.column.getCanFilter() && meta?.filterType === "number" && (
                      <Input
                        value={(header.column.getFilterValue() as string) ?? ""}
                        onChange={(e) => header.column.setFilterValue(e.target.value)}
                        placeholder="≥ min"
                        className="mt-1 h-7 text-xs"
                        type="number"
                      />
                    )}
                    {filtersOpen && headerFilterUi && header.column.getCanFilter() && meta?.filterType === "text" && (
                      <TextColumnFilter column={header.column} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Body */}
          <div style={{ height: totalSize, position: "relative", width: "max-content", minWidth: "100%" }}>
            {virtualRows.map((vr) => {
              const item = items[vr.index];
              if ("head" in item)
                return (
                  <div
                    key={`head:${item.head}`}
                    className="absolute left-0 flex items-end border-b bg-muted/40 px-3 pb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                    style={{ height: vr.size, transform: `translateY(${vr.start}px)`, width: "max-content", minWidth: "100%" }}
                  >
                    {groupBy?.heading(item.head, item.rows) ?? item.head}
                  </div>
                );
              const row = item.row;
              return (
                <div
                  key={row.id}
                  onClick={() => onRowClick?.(row.original)}
                  // A row that opens something is a button for the keyboard too.
                  {...(onRowClick
                    ? {
                        role: "button",
                        tabIndex: 0,
                        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            onRowClick(row.original);
                          }
                        },
                      }
                    : {})}
                  className={cn(
                    // width:max-content (inline below), NOT w-full — w-full resolved
                    // to the viewport width, so row borders/hover/background ended
                    // mid-table once the columns overflowed horizontally.
                    "absolute left-0 grid items-center border-b text-sm transition-colors hover:bg-accent/50",
                    onRowClick && "cursor-pointer",
                    highlightRowId && row.id === highlightRowId && "bg-primary/10 outline outline-2 -outline-offset-2 outline-primary",
                  )}
                  style={{
                    gridTemplateColumns: gridTemplate,
                    height: vr.size,
                    transform: `translateY(${vr.start}px)`,
                    width: "max-content",
                    minWidth: "100%",
                  }}
                >
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta as ColumnMetaRL | undefined;
                    return (
                      <div
                        key={cell.id}
                        className={cn(
                          // max-h-full: a cell taller than its row is clipped to it, never drawn over the next row (2026-11-03).
                          "min-w-0 max-h-full truncate px-3",
                          meta?.align === "right" && "text-right tabular-nums",
                          meta?.sticky && "sticky left-0 z-[1] flex items-center self-stretch border-r bg-card",
                        )}
                      >
                        {meta?.sticky ? <div className="min-w-0 truncate">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div> : flexRender(cell.column.columnDef.cell, cell.getContext())}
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
