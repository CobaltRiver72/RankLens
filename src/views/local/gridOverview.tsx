// Map grid → "All keywords": one row per keyword that has a scan, so the whole picture reads without paging through keywords one at a time.
// Each row: the newest scan's date, the client's average rank, share of top 3 and found-at with ▲▼ against the scan before (same grid), a tiny heat
// thumbnail of the grid, and who owns the map. Sortable; a click (or ↑/↓ then Enter-free: the arrows move the selection) loads that keyword's
// map below without moving the page. Phone: cards.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import type { GridOverviewRow } from "@/lib/grid/client";
import { BAND_COLOR, rankBand } from "@/lib/grid/metrics";
import { importLabel } from "@/lib/grid/import";
import { COL_W, ROW_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { DOT } from "@/views/local/gridParts";

/** The grid as a small square of coloured cells (the same bands as the map's dots); a cell with no usable answer is faint. */
export function GridThumb({ cells, size, className }: { cells: readonly number[]; size: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label={`The grid at a glance: ${cells.filter((c) => c >= 1 && c <= 3).length} of ${cells.length} points in the top 3`}
      className={className ?? "inline-grid h-12 w-12 shrink-0 gap-px overflow-hidden rounded-md border bg-card"}
      style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
    >
      {cells.map((c, i) => (
        <span key={i} style={{ background: c < 0 ? DOT.unknown : c === 0 ? BAND_COLOR.none : BAND_COLOR[rankBand(c)] }} />
      ))}
    </span>
  );
}

/** A rank's move from the scan before: a lower number is better, so what was gained is before − now. */
const rankMove = (change: number | null | undefined) => (change == null ? null : -change);

/** ▲ / ▼ in the good and bad tokens for a number that moved since the scan before (`gain` is positive when it got better); nothing when it did not move. */
function Mark({ gain, unit }: { gain: number | null | undefined; unit: "rank" | "pts" }) {
  if (!gain || !Number.isFinite(gain)) return null;
  const up = gain > 0;
  const n = Math.round(Math.abs(gain) * 10) / 10;
  return (
    <span className={`ml-0.5 text-[11px] tabular-nums ${up ? "text-good" : "text-bad"}`} title={`${up ? "Better" : "Worse"} by ${n}${unit === "pts" ? " points" : ""} since the scan before`}>
      {up ? "▲" : "▼"}
      {n}
    </span>
  );
}

/** The overview of every keyword. `selected` is the keyword on the map; `onPick` loads another. */
export function GridOverview({ rows, loading, error, selected, onPick, noResults = [] }: { rows: readonly GridOverviewRow[] | null; loading: boolean; error?: string; selected: string; onPick: (keyword: string) => void; noResults?: readonly { keyword: string; text: string; at: number; until: number; retryDue: boolean }[] }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const order = React.useRef<GridOverviewRow[]>([]);
  const data = React.useMemo(() => [...(rows ?? [])], [rows]);
  if (!order.current.length) order.current = [...data];

  const columns = React.useMemo<ColumnDef<GridOverviewRow, unknown>[]>(() => {
    const num = (id: string, header: string, label: string, get: (r: GridOverviewRow) => number | null | undefined, show: (r: GridOverviewRow) => React.ReactNode, size: number = COL_W.number): ColumnDef<GridOverviewRow, unknown> => ({
      id,
      header,
      size,
      accessorFn: (r) => get(r) ?? 9999,
      cell: ({ row }) => <span className="tabular-nums">{show(row.original)}</span>,
      meta: { label, align: "right" } satisfies ColumnMetaRL,
    });
    return [
      {
        id: "keyword",
        header: "Keyword",
        size: COL_W.text,
        accessorFn: (r) => r.keyword,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-0">
              <div className="truncate font-medium" title={r.keyword}>
                {r.keyword}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {r.imported ? importLabel(r) : `${r.size}×${r.size} · ${r.spacingMiles} mi`} · {r.scans} scan{r.scans === 1 ? "" : "s"}
              </div>
            </div>
          );
        },
        meta: { label: "Keyword" } satisfies ColumnMetaRL,
      },
      {
        id: "when",
        header: "Latest scan",
        size: COL_W.status,
        accessorFn: (r) => r.startedAt,
        cell: ({ row }) => <span className="tabular-nums">{fmtDate(row.original.startedAt)}</span>,
        meta: { label: "Latest scan", align: "right" } satisfies ColumnMetaRL,
      },
      num("avg", "Avg rank", "Average rank (where found)", (r) => r.metrics.avgRank, (r) => (
        <>
          {r.metrics.avgRank ?? "—"}
          <Mark gain={rankMove(r.change?.avgRank)} unit="rank" />
        </>
      )),
      num("top3", "Top 3", "Share of the top 3", (r) => r.metrics.shareTop3, (r) => (
        <>
          {r.metrics.shareTop3 != null ? `${r.metrics.shareTop3}%` : "—"}
          <Mark gain={r.change?.shareTop3} unit="pts" />
        </>
      )),
      num("found", "Found at", "Found at (share of points)", (r) => r.metrics.foundAt, (r) => (
        <>
          {r.metrics.foundAt != null ? `${r.metrics.foundAt}%` : "—"}
          <Mark gain={r.change?.foundAt} unit="pts" />
        </>
      )),
      {
        id: "thumb",
        header: "The grid",
        size: COL_W.narrow,
        enableSorting: false,
        accessorFn: () => 0,
        cell: ({ row }) => <GridThumb cells={row.original.cells} size={row.original.size} />,
        meta: { label: "The grid at a glance" } satisfies ColumnMetaRL,
      },
      {
        id: "owner",
        header: "Owns the map",
        size: COL_W.status,
        accessorFn: (r) => r.owner?.name ?? "",
        cell: ({ row }) => {
          const o = row.original.owner;
          return o ? (
            <div className="min-w-0">
              <div className={`truncate ${o.you ? "font-medium text-good" : ""}`} title={o.name}>
                {o.name}
              </div>
              {(o.shareTop3 != null || o.avgRank != null) && <div className="text-xs text-muted-foreground">{o.shareTop3 != null ? `${o.shareTop3}% in the top 3` : `average rank ${o.avgRank}`}</div>}
            </div>
          ) : (
            "—"
          );
        },
        meta: { label: "Owns the map" } satisfies ColumnMetaRL,
      },
    ];
  }, []);

  // ↑ / ↓ move between keywords in the order the table shows them (sorted, filtered).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if ((e.target as HTMLElement).closest("input, select, textarea, [role=menu]")) return;
    const list = order.current.length ? order.current : [...data];
    if (!list.length) return;
    e.preventDefault();
    const i = list.findIndex((r) => r.keyword === selected);
    const next = list[Math.min(list.length - 1, Math.max(0, i < 0 ? 0 : i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next && next.keyword !== selected) onPick(next.keyword);
  };

  return (
    <Section title="All keywords" description="Every keyword with a scan, newest scan of each. Click a row (or use ↑ and ↓) to see its map below.">
      {error ? (
        <TableFrame rows={0} error={error}>{null}</TableFrame>
      ) : (
        <div onKeyDown={onKeyDown} className="min-w-0 outline-none">
          {wide ? (
            <TableFrame rows={data.length} density="twoLine" loading={loading && !rows} empty={{ icon: MapPin, title: "No scans yet", description: "A keyword shows here once it has a scan or an imported BrightLocal grid." }}>
              <DataTable<GridOverviewRow>
                data={data}
                columns={columns}
                getRowId={(r) => r.keyword}
                searchText={(r) => r.keyword}
                searchPlaceholder="Search keywords…"
                exportName="ranklens-map-grid-keywords"
                density="twoLine"
                rowHeight={ROW_H.twoLine}
                highlightRowId={selected}
                onRowClick={(r) => onPick(r.keyword)}
                onVisibleRowsChange={(list) => (order.current = list)}
              />
            </TableFrame>
          ) : loading && !rows ? (
            <TableFrame rows={0} loading>{null}</TableFrame>
          ) : (
            <PhoneCards
              rows={data}
              getId={(r) => r.keyword}
              title={(r) => (
                <div className="flex items-center gap-3">
                  <GridThumb cells={r.cells} size={r.size} />
                  <div className="min-w-0">
                    <span className={`block truncate font-medium ${r.keyword === selected ? "text-primary" : ""}`}>{r.keyword}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {fmtDate(r.startedAt)} · {r.owner ? `owns it: ${r.owner.name}` : "no owner"}
                    </span>
                  </div>
                </div>
              )}
              stats={(r) => [
                { label: "Avg rank", value: <>{r.metrics.avgRank ?? "—"}<Mark gain={rankMove(r.change?.avgRank)} unit="rank" /></> },
                { label: "Top 3", value: <>{r.metrics.shareTop3 != null ? `${r.metrics.shareTop3}%` : "—"}<Mark gain={r.change?.shareTop3} unit="pts" /></> },
                { label: "Found at", value: <>{r.metrics.foundAt != null ? `${r.metrics.foundAt}%` : "—"}<Mark gain={r.change?.foundAt} unit="pts" /></> },
              ]}
              onOpen={(r) => onPick(r.keyword)}
              openLabel="Show its map"
            />
          )}
        </div>
      )}
      {/* A keyword Google Maps lists no businesses for: a real, kept answer, said in plain words (it has no row: there is no rank to show). */}
      {noResults.length > 0 && (
        <div className="mt-3 space-y-2">
          {noResults.map((n) => (
            <Note key={n.keyword} tone="info">
              <span className="font-medium">“{n.keyword}”</span>: {n.text} {n.retryDue ? "The schedule tries it again on its next pass." : `The schedule tries it again after ${fmtDate(n.until)}.`}
            </Note>
          ))}
        </div>
      )}
    </Section>
  );
}
