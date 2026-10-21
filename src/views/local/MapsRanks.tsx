// Local → Profile: where the client ranks on Google Maps for each keyword it tracks, from the stored map checks (and the "More businesses" list
// when that check is on). Reads only: a map check is bought and priced on SERP Tracker → Tracking setup.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { latestFinderChecks, latestMapsChecks } from "@/lib/market/client";
import { mapsPositionText } from "@/lib/rank/mapsPosition";
import { rosterKey } from "@/lib/rank/types";
import { DEVICE_NAME, DEVICES, finderNow, mapsNow } from "@/views/keyword/derive";
import { useRead } from "@/views/keyword/useRead";
import { KeywordLink } from "@/views/keyword/KeywordLink";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { MoveMark } from "@/components/ui/move";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { POSITION_BAND_CLASSES, cn, positionBand } from "@/lib/utils";

interface RankRow {
  keyword: string;
  /** Computer, then Phone. */
  maps: { device: string; position: number | null; moved: number | null; text: string }[];
  finder: { position: number | null; moved: number | null; depth: number } | null;
  /** The newest map check of the keyword (ms). */
  checkedAt: number | null;
}

/** A whole place on a list ("#3") in the position bands' colours (PositionBadge shows averages with a decimal). */
function PlaceBadge({ position }: { position: number }) {
  const c = POSITION_BAND_CLASSES[positionBand(position)];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums", c.bg, c.text)} title={c.label}>
      <span className={cn("h-1.5 w-1.5 rounded-full", c.dot)} />#{position}
    </span>
  );
}

function Rank({ position, moved, text }: { position: number | null; moved: number | null; text: string }) {
  return position != null ? (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <PlaceBadge position={position} />
      <MoveMark places={moved} />
    </span>
  ) : (
    <span className="text-xs text-muted-foreground">{text}</span>
  );
}

const mapsCell = (r: RankRow, i: number) => {
  const m = r.maps[i];
  return m ? <Rank position={m.position} moved={m.moved} text={m.text} /> : <span className="text-muted-foreground">—</span>;
};
const finderCell = (r: RankRow) => (r.finder ? <Rank position={r.finder.position} moved={r.finder.moved} text={`not in the top ${r.finder.depth}`} /> : <span className="text-muted-foreground">—</span>);

const KeywordCell = ({ r }: { r: RankRow }) => (
  <div className="min-w-0">
    <KeywordLink query={r.keyword} className="block truncate font-medium hover:underline" title={r.keyword}>
      {r.keyword}
    </KeywordLink>
    <div className="truncate text-xs text-muted-foreground" title={r.checkedAt ? fmtDateTime(r.checkedAt) : undefined}>
      {r.checkedAt ? `Checked ${fmtAgo(r.checkedAt)}` : "No Google Maps check yet"}
    </div>
  </div>
);

/** One row per active tracked keyword: its Google Maps rank on each device from the latest map check, and its More businesses rank. */
export function rankRows(project: Project, keywords: readonly TrackedKeyword[], maps: Parameters<typeof mapsNow>[3], finder: Parameters<typeof finderNow>[2]): RankRow[] {
  const seen = new Set<string>();
  const rows: RankRow[] = [];
  for (const k of keywords) {
    if (k.status !== "active" || seen.has(rosterKey(k.query))) continue;
    seen.add(rosterKey(k.query));
    const now = mapsNow(project, k.query, k, maps);
    const f = finderNow(project, k.query, finder);
    rows.push({
      keyword: k.query,
      maps: now.map((m) => ({ device: DEVICE_NAME[m.device], position: m.read?.position ?? null, moved: m.read?.moved ?? null, text: m.read ? mapsPositionText(m.read) : "no check yet" })),
      finder: f ? { position: f.position, moved: f.position != null && typeof f.previous === "number" ? f.previous - f.position : null, depth: f.check.depth } : null,
      checkedAt: Math.max(0, ...now.map((m) => m.check?.checkedAt ?? 0)) || null,
    });
  }
  // Ranked first, then checked but not found, then not checked yet.
  const order = (r: RankRow) => r.maps[0]?.position ?? (r.checkedAt ? 500 : 999);
  return rows.sort((a, b) => order(a) - order(b) || a.keyword.localeCompare(b.keyword));
}

export function MapsRanks({ project }: { project: Project }) {
  const { setView } = useAppState();
  const wide = useMediaQuery(TABLE_MEDIA);
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).toArray(), [project.id]);
  const maps = useRead(() => latestMapsChecks(project.id, 100), `maps|${project.id}`);
  const finderOn = !!project.finderSchedule?.on;
  const finder = useRead(finderOn ? () => latestFinderChecks(project.id, 100) : null, `finder|${project.id}|${finderOn ? 1 : 0}`);
  const rows = React.useMemo(() => (keywords && maps.data ? rankRows(project, keywords, maps.data, finder.data) : null), [project, keywords, maps.data, finder.data]);
  const columns = React.useMemo<ColumnDef<RankRow, unknown>[]>(
    () => [
      { id: "keyword", header: "Keyword", size: COL_W.primary, accessorFn: (r) => r.keyword, cell: ({ row }) => <KeywordCell r={row.original} />, meta: { label: "Keyword" } satisfies ColumnMetaRL },
      ...DEVICES.map((d, i) => ({
        id: `maps-${d}`,
        header: `Google Maps · ${DEVICE_NAME[d]}`,
        size: COL_W.status,
        accessorFn: (r: RankRow) => r.maps[i]?.position ?? 999,
        cell: ({ row }: { row: { original: RankRow } }) => mapsCell(row.original, i),
        meta: { label: `Google Maps rank, ${DEVICE_NAME[d].toLowerCase()}`, align: "right", exportValue: (r: RankRow) => r.maps[i]?.position ?? undefined } satisfies ColumnMetaRL,
      })),
      ...(finderOn
        ? [
            {
              id: "finder",
              header: "More businesses",
              size: COL_W.status,
              accessorFn: (r: RankRow) => r.finder?.position ?? 999,
              cell: ({ row }: { row: { original: RankRow } }) => finderCell(row.original),
              meta: { label: "More businesses rank", align: "right", exportValue: (r: RankRow) => r.finder?.position ?? undefined } satisfies ColumnMetaRL,
            } as ColumnDef<RankRow, unknown>,
          ]
        : []),
    ],
    [finderOn],
  );
  return (
    <Section
      title="Where you rank on Google Maps"
      description="Your Google Maps rank for each keyword you track, read 100 deep, and how it moved since the check before."
      actions={
        <Button size="sm" variant="outline" onClick={() => void setView("ranktracker", { tab: "setup" })} title="Map checks are switched on and priced in SERP Tracker → Tracking setup">
          Tracking setup
        </Button>
      }
    >
      {maps.error && <Note tone="warning">The map checks couldn&rsquo;t be read ({maps.error}). Reload to try again.</Note>}
      {maps.loading || !rows ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : rows.length === 0 ? (
        <EmptyState compact icon={MapPin} title="No tracked keywords yet" description="Track keywords in SERP Tracker and switch on Google Maps rank; this fills in from those checks." />
      ) : wide ? (
        <TableFrame rows={rows.length} density="twoLine">
          <DataTable<RankRow> data={rows} columns={columns} getRowId={(r) => r.keyword} searchText={(r) => r.keyword} searchPlaceholder="Search keywords…" exportName="ranklens-maps-ranks" density="twoLine" />
        </TableFrame>
      ) : (
        <PhoneCards
          rows={rows}
          getId={(r) => r.keyword}
          title={(r) => <KeywordCell r={r} />}
          stats={(r) => [...DEVICES.map((d, i) => ({ label: `Google Maps · ${DEVICE_NAME[d]}`, value: mapsCell(r, i) })), ...(finderOn ? [{ label: "More businesses", value: finderCell(r) }] : [])]}
        />
      )}
    </Section>
  );
}
