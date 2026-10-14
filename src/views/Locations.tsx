import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin, Plus, Upload } from "lucide-react";
import { useAppState, useScreenTab } from "@/store/appState";
import { useLocalGrid } from "@/lib/local/useLocalGrid";
import { addLocalPlace } from "@/lib/local/localRules";
import type { LocalCell } from "@/lib/local/grid";
import { MapGrid } from "@/views/local/MapGrid";
import { LocalCellDrawer } from "@/views/local/LocalCellDrawer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { PositionBadge } from "@/components/PositionBadge";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs } from "@/components/ui/tabs";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";

const FLAG_LABEL: Record<string, string> = {
  "demand-no-page": "Demand, no page",
  "page-no-demand": "Page, no demand",
  "wrong-page": "Wrong page",
  cannibalised: "Cannibalised",
  "close-to-page1": "Close to page 1",
};

/** A score, rounded for reading. */
const score = (n: number) => String(Math.round(n * 10) / 10);
const placeOf = (c: LocalCell) => `${c.place}${c.region ? `, ${c.region}` : ""}`;
const pageOf = (c: LocalCell) => (c.ourPage ? (c.ourPage.matches ? "our page ranks" : "wrong page ranks") : c.rankingPage ? "no page yet" : "—");
const flagsOf = (c: LocalCell) => c.flags.map((f) => FLAG_LABEL[f.kind] ?? f.kind);

/** The impressions, with a small arrow when they moved since the period before (the words are in the title). */
function Impressions({ cell }: { cell: LocalCell }) {
  const { impressions, prevImpressions } = cell.demand;
  const up = impressions >= prevImpressions;
  return (
    <span className="tabular-nums" title={prevImpressions > 0 ? `${up ? "Up" : "Down"} from ${fmtInt(prevImpressions)} in the period before` : undefined}>
      {fmtInt(impressions)}
      {prevImpressions > 0 && <span className={`ml-1 text-xs ${up ? "text-good" : "text-bad"}`}>{up ? "▲" : "▼"}</span>}
    </span>
  );
}

/** The first flag in words, and "+2" when there are more (all of them in the title). */
function Flags({ cell }: { cell: LocalCell }) {
  const all = flagsOf(cell);
  if (!all.length) return <span className="text-muted-foreground">—</span>;
  return (
    <Chip variant="warning" title={all.join(", ")}>
      {all[0]}
      {all.length > 1 ? ` +${all.length - 1}` : ""}
    </Chip>
  );
}

function PlaceCell({ cell }: { cell: LocalCell }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="truncate font-medium" title={placeOf(cell)}>
        {placeOf(cell)}
      </span>
      {cell.isOutsideServiceArea && <Chip variant="warning">outside area</Chip>}
    </span>
  );
}

const COLUMNS: ColumnDef<LocalCell, unknown>[] = [
  {
    id: "place",
    header: "Place",
    size: COL_W.primary,
    accessorFn: (c) => placeOf(c),
    cell: ({ row }) => <PlaceCell cell={row.original} />,
    meta: { label: "Place" } satisfies ColumnMetaRL,
  },
  {
    id: "service",
    header: "Service",
    size: COL_W.text,
    accessorFn: (c) => c.service,
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.service}>
        {row.original.service}
      </span>
    ),
    meta: { label: "Service" } satisfies ColumnMetaRL,
  },
  {
    id: "impressions",
    header: "Impressions",
    size: COL_W.number,
    accessorFn: (c) => c.demand.impressions,
    cell: ({ row }) => <Impressions cell={row.original} />,
    meta: { label: "Impressions", align: "right", exportValue: (c: LocalCell) => c.demand.impressions } satisfies ColumnMetaRL,
  },
  {
    id: "position",
    header: "Position",
    size: COL_W.number,
    accessorFn: (c) => c.position.weighted,
    cell: ({ row }) => <PositionBadge position={row.original.position.weighted} />,
    meta: { label: "Position", align: "right", exportValue: (c: LocalCell) => c.position.weighted } satisfies ColumnMetaRL,
  },
  {
    id: "queries",
    header: "Queries",
    size: COL_W.narrow,
    accessorFn: (c) => c.queries.count,
    cell: ({ row }) => <span className="text-muted-foreground">{fmtInt(row.original.queries.count)}</span>,
    meta: { label: "Queries", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
  },
  {
    id: "page",
    header: "Page",
    size: COL_W.status,
    accessorFn: (c) => pageOf(c),
    cell: ({ row }) => <span className="text-xs text-muted-foreground">{pageOf(row.original)}</span>,
    meta: { label: "Page" } satisfies ColumnMetaRL,
  },
  {
    id: "flags",
    header: "Flags",
    size: COL_W.status,
    accessorFn: (c) => c.flags.length,
    cell: ({ row }) => <Flags cell={row.original} />,
    meta: { label: "Flags", exportValue: (c: LocalCell) => flagsOf(c).join("; ") } satisfies ColumnMetaRL,
  },
  {
    id: "score",
    header: "Score",
    size: COL_W.narrow,
    accessorFn: (c) => c.score,
    cell: ({ row }) => <span className="font-medium text-primary">{score(row.original.score)}</span>,
    meta: { label: "Score (what to do next)", align: "right", exportValue: (c: LocalCell) => score(c.score) } satisfies ColumnMetaRL,
  },
];

function LocalDemand() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView } = useAppState();
  const report = useLocalGrid(projectId, activeSnapshotId, compareSnapshotId);
  const wide = useMediaQuery(TABLE_MEDIA);
  const [selected, setSelected] = React.useState<LocalCell | null>(null);
  const [cardSearch, setCardSearch] = React.useState("");

  if (!activeSnapshotId) {
    return (
      <EmptyState
        icon={MapPin}
        title="No data yet"
        description="Import or sync GSC data, then RankLens builds the local grid: demand, rank and flags for each place and service."
        action={
          <Button onClick={() => setView("imports")}>
            <Upload aria-hidden /> Import data
          </Button>
        }
      />
    );
  }

  if (!report) return <TableFrame rows={0} loading>{null}</TableFrame>;

  const flagged = report.cells.filter((c) => c.flags.length > 0).length;
  const q = cardSearch.trim().toLowerCase();
  const cards = q ? report.cells.filter((c) => `${placeOf(c)} ${c.service}`.toLowerCase().includes(q)) : report.cells;

  return (
    <div className="space-y-6">
      {/* Without the place list few searches resolve to a place: what is missing below is missing because of that. */}
      {report.placesError && (
        <Note
          tone="warning"
          actions={
            <Button size="sm" variant="outline" onClick={report.retryPlaces}>
              Retry
            </Button>
          }
        >
          <span title={report.placesError}>Couldn&rsquo;t load the list of places, so most searches can&rsquo;t be matched to a city. The demand below is incomplete.</span>
        </Note>
      )}

      {report.outsideServiceArea.length > 0 && (
        <Card className="space-y-3 p-4">
          <div>
            <h2 className="text-sm font-semibold">Outside your service area</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Real demand found for places not yet on your Local grid places list. They are already in the table below, marked “outside area”. Add one to include it in your service area.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {report.outsideServiceArea.slice(0, 12).map((o) => (
              <Button
                key={`${o.place}|${o.region ?? ""}`}
                size="sm"
                variant="outline"
                title="Add to your service area"
                onClick={() => {
                  if (!projectId) return;
                  // From the list the grid is really using (it may be the older `cities` list), once, in one transaction.
                  void addLocalPlace(projectId, { name: o.place, region: o.region ?? "" });
                }}
              >
                <Plus aria-hidden /> {o.place}
                {o.region ? `, ${o.region}` : ""} · {fmtInt(o.impressions)} impressions
              </Button>
            ))}
          </div>
        </Card>
      )}

      {report.cells.length === 0 && report.placesError ? null : report.cells.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No local demand detected"
          description="No queries with a place or 'near me' were found in this range. Add service-area places under Local grid places to catch more."
        />
      ) : (
        <Section title="Where the demand is" description={`${fmtInt(report.cells.length)} places and services, ${fmtInt(flagged)} flagged. The ones to act on first are at the top.`}>
          {wide ? (
            <TableFrame rows={report.cells.length} density="standard">
              <DataTable<LocalCell>
                data={report.cells}
                columns={COLUMNS}
                getRowId={(c) => `${c.place}|${c.region ?? ""}|${c.service}`}
                searchText={(c) => `${placeOf(c)} ${c.service}`}
                searchPlaceholder="Search places and services…"
                exportName="ranklens-local-demand"
                density="standard"
                onRowClick={setSelected}
              />
            </TableFrame>
          ) : (
            <div className="space-y-2">
              <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search places and services…" className="sm:max-w-none" />
              <PhoneCards
                rows={cards}
                getId={(c) => `${c.place}|${c.region ?? ""}|${c.service}`}
                title={(c) => <PlaceCell cell={c} />}
                stats={(c) => [
                  { label: "Service", value: c.service },
                  { label: "Impressions", value: <Impressions cell={c} /> },
                  { label: "Position", value: <PositionBadge position={c.position.weighted} /> },
                  { label: "Page", value: pageOf(c) },
                  { label: "Flags", value: <Flags cell={c} /> },
                  { label: "Score", value: <span className="font-medium text-primary">{score(c.score)}</span> },
                ]}
                onOpen={setSelected}
                empty={`No place or service matches “${cardSearch}”.`}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">Click a row to open it.</p>
        </Section>
      )}

      <LocalCellDrawer projectId={projectId} cell={selected} onClose={() => setSelected(null)} onOpenKeywords={(search) => setView("keywords", { search })} />
    </div>
  );
}

type Tab = "demand" | "grid";
const TABS: { id: Tab; label: string }[] = [
  { id: "demand", label: "Demand" },
  { id: "grid", label: "Map grid" },
];

/** Local: the demand view (which places want which services) and the map grid (where the shop ranks on Google Maps, point by point). */
export function Locations() {
  const [tab, setTab] = useScreenTab<Tab>("demand", TABS.map((t) => t.id));
  return (
    <ScrollView>
      <PageHeader title="Local" subtitle="Which places want which of your services, and where you rank on Google Maps." />
      <Tabs label="Local" tabs={TABS} value={tab} onChange={setTab} />
      {tab === "demand" ? <LocalDemand /> : <MapGrid />}
    </ScrollView>
  );
}
