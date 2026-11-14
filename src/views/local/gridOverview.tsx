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
import { Button } from "@/components/ui/button";
import type { GridOverviewRow, GridRunning } from "@/lib/grid/client";
import { BAND_COLOR, rankBand } from "@/lib/grid/metrics";
import { importLabel } from "@/lib/grid/import";
import { COL_W, ROW_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { dayInZone, fmtDate, fmtDateTime, fmtTime } from "@/lib/ui/format";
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

/** A row of the table: a keyword's newest scan, plus the scan running for it now (`scanning`), or, for a keyword whose very first scan is still running, a row with no numbers yet (`placeholder`). */
type Row = GridOverviewRow & { scanning?: GridRunning | null; placeholder?: boolean };

/** "Finished 6:42 PM", or with the day when it was not today. */
export const finishedText = (at: number | null | undefined, now: number = Date.now()) => (at == null ? "Finished" : `Finished ${dayInZone(at) === dayInZone(now) ? fmtTime(at) : fmtDateTime(at)}`);

/** The green "New" light: a scan finished that the owner has not opened yet. The tooltip says when it finished. */
export function NewLight({ at }: { at: number | null | undefined }) {
  const tip = finishedText(at);
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-good" title={tip} aria-label={`New. ${tip}`}>
      <span aria-hidden className="h-2 w-2 rounded-full bg-good" />
      New
    </span>
  );
}

/** "Scanning 23/81" and a thin bar: where a running scan of this keyword stands (the same numbers as the bar below the table). */
export function RowScanning({ s, align = "right" }: { s: GridRunning; align?: "left" | "right" }) {
  const pct = s.total ? Math.min(100, Math.round((s.answered / s.total) * 100)) : 0;
  return (
    <div className="w-full min-w-0" role="progressbar" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.answered} aria-label={`Scanning: ${s.answered} of ${s.total} points answered`} title={`Scanning: ${s.answered} of ${s.total} points answered${s.failed ? `, ${s.failed} couldn't be answered` : ""}`}>
      <div className={`whitespace-nowrap text-xs font-medium tabular-nums text-primary ${align === "right" ? "text-right" : ""}`}>
        Scanning {s.answered}/{s.total}
      </div>
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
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
export function GridOverview({ rows, loading, error, selected, onPick, noResults = [], running = [], onMarkAllSeen, markBusy = false }: { rows: readonly GridOverviewRow[] | null; loading: boolean; error?: string; selected: string; onPick: (keyword: string) => void; noResults?: readonly { keyword: string; text: string; at: number; until: number; retryDue: boolean }[]; running?: readonly GridRunning[]; onMarkAllSeen?: () => void; markBusy?: boolean }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const order = React.useRef<Row[]>([]);
  // "New first" sorts the keywords whose scan nobody has opened to the top (the order inside each group is kept). Remembered in this browser only.
  const [newFirst, setNewFirst] = React.useState(() => {
    try {
      return localStorage.getItem("rl-grid-new-first") === "1";
    } catch {
      return false;
    }
  });
  const toggleNewFirst = () =>
    setNewFirst((v) => {
      try {
        localStorage.setItem("rl-grid-new-first", v ? "0" : "1");
      } catch {
        /* the sort still works for this visit */
      }
      return !v;
    });
  const data = React.useMemo<Row[]>(() => {
    const by = new Map(running.map((r) => [r.keyword, r]));
    const real: Row[] = (rows ?? []).map((r) => ({ ...r, scanning: by.get(r.keyword) ?? null }));
    const have = new Set(real.map((r) => r.keyword));
    // A keyword whose first scan is still running has no row yet: give it one, so its bar shows where the others' do.
    const first: Row[] = running
      .filter((r) => !have.has(r.keyword))
      .map((r) => ({ keyword: r.keyword, scanId: r.scanId, startedAt: r.startedAt, imported: false, source: "manual", size: r.size, spacingMiles: r.spacingMiles, zoom: r.zoom, scans: 0, running: true, metrics: { points: 0, avgRank: null, avgTotalRank: null, shareTop3: null, foundAt: null }, cells: [], owner: null, scanning: r, placeholder: true }));
    const all = [...real, ...first];
    return newFirst ? [...all.filter((r) => r.isNew), ...all.filter((r) => !r.isNew)] : all;
  }, [rows, running, newFirst]);
  const newCount = data.filter((r) => r.isNew).length;
  if (!order.current.length) order.current = [...data];

  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(() => {
    const num = (id: string, header: string, label: string, get: (r: Row) => number | null | undefined, show: (r: Row) => React.ReactNode, size: number = COL_W.number): ColumnDef<Row, unknown> => ({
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
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium" title={r.keyword}>
                  {r.keyword}
                </span>
                {r.isNew && <NewLight at={r.finishedAt} />}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {r.placeholder ? `${r.size}×${r.size} · ${r.spacingMiles} mi · first scan running` : `${r.imported ? importLabel(r) : `${r.size}×${r.size} · ${r.spacingMiles} mi`} · ${r.scans} scan${r.scans === 1 ? "" : "s"}`}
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
        // While a scan of this keyword runs, the date gives way to its bar (the row keeps its two lines: nothing moves).
        cell: ({ row }) => (row.original.scanning ? <RowScanning s={row.original.scanning} /> : <span className="tabular-nums">{fmtDate(row.original.startedAt)}</span>),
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
        cell: ({ row }) => (row.original.cells.length ? <GridThumb cells={row.original.cells} size={row.original.size} /> : <span aria-hidden className="inline-block h-12 w-12 rounded-md border border-dashed" />),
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
    <Section
      title="All keywords"
      description="Every keyword with a scan, newest scan of each. Click a row (or use ↑ and ↓) to see its map below."
      actions={
        newCount > 0 && (
          <>
            <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={toggleNewFirst} aria-pressed={newFirst}>
              {newFirst ? "Original order" : "New first"}
            </Button>
            {onMarkAllSeen && (
              <Button type="button" variant="link" size="xs" className="h-auto px-0" disabled={markBusy} onClick={onMarkAllSeen}>
                Mark all seen
              </Button>
            )}
          </>
        )
      }
    >
      {error ? (
        <TableFrame rows={0} error={error}>{null}</TableFrame>
      ) : (
        <div onKeyDown={onKeyDown} className="min-w-0 outline-none">
          {wide ? (
            <TableFrame rows={data.length} density="twoLine" loading={loading && !rows} empty={{ icon: MapPin, title: "No scans yet", description: "A keyword shows here once it has a scan or an imported BrightLocal grid." }}>
              <DataTable<Row>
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
                  {r.cells.length ? <GridThumb cells={r.cells} size={r.size} /> : <span aria-hidden className="inline-block h-12 w-12 shrink-0 rounded-md border border-dashed" />}
                  <div className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`truncate font-medium ${r.keyword === selected ? "text-primary" : ""}`}>{r.keyword}</span>
                      {r.isNew && <NewLight at={r.finishedAt} />}
                    </span>
                    {r.scanning ? (
                      <RowScanning s={r.scanning} align="left" />
                    ) : (
                      <span className="block truncate text-xs text-muted-foreground">
                        {fmtDate(r.startedAt)} · {r.owner ? `owns it: ${r.owner.name}` : "no owner"}
                      </span>
                    )}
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
