// ---------------------------------------------------------------------------
// SERP Explorer → History: the stored checks grouped by search (keyword + place + device), one row each with the newest position, the
// 3-pack position, how it moved, a trend line, when it was last checked, how many checks there are and what they cost together.
// A DataTable in a TableFrame; below 1100 px (or in a box too narrow for its columns, like a side sheet) the same searches as phone cards.
// A row never expands in place: it opens that search's newest check in the detail sheet, which lists every check of the search (its
// position history, each one a click away) and carries the paid "Check again" for that one search. The page's toolbar carries the one
// "Check all again" for the rows shown. Nothing here spends anything by itself.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { MoveMark } from "@/components/ui/move";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { MiniSpark } from "@/views/rank/columns";
import { dateWords, posText } from "@/lib/charts/chartMath";
import { groupChecks, type GroupableCheck, type SerpGroup } from "@/lib/serp/groups";
import { localPackLabel, organicLabel, type SerpRunOutcome } from "@/lib/serp/serpCheck";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { CommonNote, commonSearch, deviceWord, fmtTime, fmtWhen, isCommon, useFits, type CommonSearch } from "@/views/serp/shared";

/** The visible columns' widths, plus the table's border: below this a table would scroll sideways in its box. */
const NEED_PX = COL_W.text + COL_W.status * 2 + COL_W.number * 3 + COL_W.narrow + 2;

const searchOf = (g: SerpGroup) => ({ place: g.locationName, device: g.device });

/** The Google position of a search's newest good check: "#3" and how it moved, "Snippet", "Not in top 20", or "Check failed" when none worked. */
function googleText(g: SerpGroup): React.ReactNode {
  if (!g.latestGood) return <span className="text-warning">Check failed</span>;
  if (g.position == null) return <span className="text-warning">{organicLabel(g.latestGood.items, undefined)}</span>;
  if (g.position === 0) return <span className="font-medium text-good">Snippet</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="font-medium tabular-nums text-good">#{g.position}</span>
      <MoveMark places={g.moved} />
    </span>
  );
}

function packText(g: SerpGroup): React.ReactNode {
  if (!g.latestGood) return <span className="text-muted-foreground">—</span>;
  if (g.mapPosition != null) return <span className="font-medium tabular-nums text-good">#{g.mapPosition}</span>;
  return <span className={g.packShown ? "text-warning" : "text-muted-foreground"}>{localPackLabel(g.latestGood.items, undefined)}</span>;
}

const trendOf = (g: SerpGroup) => <MiniSpark values={g.trend} labels={g.trendAt.map((t) => dateWords(t, { time: true }))} name="Google check" format={(v) => posText(v, 0)} />;

const costTitle = (g: SerpGroup) => (g.estimated ? "Includes list prices (~) for checks made before DataForSEO's own price was kept" : "What DataForSEO charged");
const costText = (g: SerpGroup) => `${g.estimated ? "~" : ""}${fmtMoney(g.usd)}`;

/** A search's keyword, and under it its place and device when they are not the ones said above the table. */
function SearchCell({ g, common }: { g: SerpGroup; common: CommonSearch | null }) {
  const where = `${g.locationName} · ${deviceWord(g.device)}`;
  return (
    <div className="min-w-0">
      <div className="truncate font-medium" title={g.keyword}>
        {g.keyword}
      </div>
      {!isCommon(common, searchOf(g)) && (
        <div className="truncate text-[11px] text-muted-foreground" title={where}>
          {where}
        </div>
      )}
    </div>
  );
}

function groupColumns(common: CommonSearch | null): ColumnDef<SerpGroup, unknown>[] {
  return [
    {
      id: "keyword",
      accessorFn: (g) => g.keyword,
      header: "Search",
      size: COL_W.text,
      meta: { label: "Search (keyword, place, device)", exportValue: (g: SerpGroup) => `${g.keyword} · ${g.locationName} · ${deviceWord(g.device)}` } satisfies ColumnMetaRL,
      cell: ({ row }) => <SearchCell g={row.original} common={common} />,
    },
    {
      id: "organic",
      // Undefined, never null, for "no position": sortUndefined only recognises undefined. A featured snippet is position zero.
      accessorFn: (g) => (g.latestGood ? g.position ?? undefined : undefined),
      header: "Google",
      size: COL_W.status,
      sortUndefined: "last",
      meta: {
        label: "Google position",
        align: "right",
        exportValue: (g: SerpGroup) => (!g.latestGood ? "check failed" : g.position === 0 ? "snippet" : g.position ?? organicLabel(g.latestGood.items, undefined)),
      } satisfies ColumnMetaRL,
      cell: ({ row }) => googleText(row.original),
    },
    {
      id: "localPack",
      // Your position first, then "shown, not you" (99), then "not shown" and failed (undefined, last).
      accessorFn: (g) => (g.latestGood ? g.mapPosition ?? (g.packShown ? 99 : undefined) : undefined),
      header: "3-pack",
      size: COL_W.status,
      sortUndefined: "last",
      meta: {
        label: "3-pack",
        align: "right",
        exportValue: (g: SerpGroup) => (!g.latestGood ? "check failed" : g.mapPosition ?? localPackLabel(g.latestGood.items, undefined)),
      } satisfies ColumnMetaRL,
      cell: ({ row }) => packText(row.original),
    },
    {
      id: "trend",
      accessorFn: (g) => g.trend.length,
      header: "Trend",
      size: COL_W.number,
      enableSorting: false,
      meta: { label: "Trend", exportSkip: true } satisfies ColumnMetaRL,
      cell: ({ row }) => trendOf(row.original),
    },
    {
      id: "checkedAt",
      accessorFn: (g) => g.newest.checkedAt,
      header: "Last checked",
      size: COL_W.number,
      meta: { label: "Last checked", exportValue: (g: SerpGroup) => fmtWhen(g.newest.checkedAt) } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="truncate">{fmtDate(row.original.newest.checkedAt)}</div>
          <div className="truncate text-[11px] text-muted-foreground">{fmtTime(row.original.newest.checkedAt)}</div>
        </div>
      ),
    },
    {
      id: "count",
      accessorFn: (g) => g.count,
      header: "Checks",
      size: COL_W.narrow,
      meta: { label: "Checks", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <div className="min-w-0">
          <div>{row.original.count}</div>
          {row.original.failed > 0 && <div className="truncate text-[11px] text-warning">{row.original.failed} failed</div>}
        </div>
      ),
    },
    {
      id: "usd",
      accessorFn: (g) => g.usd,
      header: "Cost",
      size: COL_W.number,
      meta: { label: "Cost", align: "right", exportValue: (g: SerpGroup) => costText(g) } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <span className="text-muted-foreground" title={costTitle(row.original)}>
          {costText(row.original)}
        </span>
      ),
    },
  ];
}

export function HistoryGroups({
  rows,
  search,
  onSearchChange,
  toolbarLeft,
  onOpenCheck,
  onVisible,
}: {
  rows: readonly GroupableCheck[];
  /** The search text. With `onSearchChange` the page owns it (and draws no search of its own); without it the list keeps its own. */
  search: string;
  onSearchChange?: (v: string) => void;
  /** The switch and "Check all again", left of the search in the table's toolbar (above the cards on a phone). */
  toolbarLeft?: React.ReactNode;
  /** A row was opened: the newest check of that search, for the detail sheet. */
  onOpenCheck: (c: GroupableCheck) => void;
  /** No longer used here: "Check again" for one search is in the detail sheet this opens. Kept so callers need no change. */
  onRan?: (o: SerpRunOutcome & { spentUsd?: number | null }) => void;
  /** The checks of the rows shown (after the search): "Check these again" re-runs those searches. */
  onVisible?: (rows: GroupableCheck[]) => void;
}) {
  const groups = React.useMemo(() => groupChecks(rows), [rows]);
  const common = React.useMemo(() => commonSearch(groups.map(searchOf)), [groups]);
  const columns = React.useMemo(() => groupColumns(common), [common]);
  const mq = useMediaQuery(TABLE_MEDIA);
  const [boxRef, fits] = useFits(NEED_PX);
  const wide = mq && fits === true;

  const controlled = !!onSearchChange;
  const [ownSearch, setOwnSearch] = React.useState("");
  const text = controlled ? search : ownSearch;
  const setText = onSearchChange ?? setOwnSearch;
  const q = text.trim().toLowerCase();
  const shown = React.useMemo(() => (q ? groups.filter((g) => `${g.keyword} ${g.locationName}`.toLowerCase().includes(q)) : groups), [groups, q]);
  // The table reports what it shows itself; as cards, what matched is what is shown.
  React.useEffect(() => {
    if (fits !== null && !wide) onVisible?.(shown.flatMap((g) => g.checks));
  }, [fits, wide, shown, onVisible]);

  const open = (g: SerpGroup) => onOpenCheck(g.newest);
  return (
    <div className="space-y-3">
      <CommonNote common={common} />
      <div ref={boxRef} className="min-w-0">
        {fits === null ? null : wide ? (
          // Sized to the rows (up to 12), so two searches do not sit in a tall empty box.
          <TableFrame rows={groups.length} density="twoLine">
            <DataTable<SerpGroup>
              data={groups}
              columns={columns}
              getRowId={(g) => g.key}
              searchText={(g) => `${g.keyword} ${g.locationName}`}
              search={controlled ? search : undefined}
              onSearchChange={onSearchChange}
              searchPlaceholder="Search by keyword or place…"
              exportName="ranklens-google-searches"
              totalCount={groups.length}
              density="twoLine"
              toolbarLeft={toolbarLeft}
              onVisibleRowsChange={onVisible ? (gs) => onVisible(gs.flatMap((g) => g.checks)) : undefined}
              onRowClick={open}
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            {toolbarLeft && <Toolbar left={toolbarLeft} />}
            {(controlled || groups.length > 5) && <SearchInput value={text} onChange={setText} placeholder="Search by keyword or place…" label="Search the history by keyword or place" className="sm:max-w-none" />}
            <PhoneCards
              rows={shown}
              getId={(g) => g.key}
              title={(g) => <SearchCell g={g} common={common} />}
              stats={(g) => [
                { label: "Google", value: googleText(g) },
                { label: "3-pack", value: packText(g) },
                { label: "Trend", value: trendOf(g) },
                { label: "Last checked", value: fmtWhen(g.newest.checkedAt) },
                {
                  label: "Checks · cost",
                  value: (
                    <span className="tabular-nums text-muted-foreground" title={costTitle(g)}>
                      {g.count}
                      {g.failed ? ` (${g.failed} failed)` : ""} · {costText(g)}
                    </span>
                  ),
                },
              ]}
              onOpen={open}
              empty={q ? `No search matches “${text.trim()}”.` : "No checks."}
            />
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">One row per search (keyword, place and device). Click a row to see every check of it and check it again.</p>
    </div>
  );
}
