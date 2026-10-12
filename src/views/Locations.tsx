import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { MapGrid } from "@/views/local/MapGrid";
import * as React from "react";
import { MapPin, Upload, AlertTriangle, Plus } from "lucide-react";
import { useAppState, useScreenTab } from "@/store/appState";
import { useLocalGrid } from "@/lib/local/useLocalGrid";
import { addLocalPlace } from "@/lib/local/localRules";
import type { LocalCell } from "@/lib/local/grid";
import { LocalCellDrawer } from "@/views/local/LocalCellDrawer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PositionBadge } from "@/components/PositionBadge";
import { ScrollView } from "@/components/ViewContainer";
import { fmtInt } from "@/lib/utils";

const FLAG_ICON_LABEL: Record<string, string> = {
  "demand-no-page": "Demand, no page",
  "page-no-demand": "Page, no demand",
  "wrong-page": "Wrong page",
  cannibalised: "Cannibalised",
  "close-to-page1": "Close to page 1",
};

function CellRow({ cell, onOpen }: { cell: LocalCell; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="grid w-full grid-cols-[1.4fr_1.2fr_1fr_0.9fr_0.7fr_1fr_1fr_0.7fr] items-center gap-2 border-b px-4 py-2.5 text-left text-sm transition-colors last:border-0 hover:bg-accent"
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">
          {cell.place}
          {cell.region ? `, ${cell.region}` : ""}
        </span>
        {cell.isOutsideServiceArea && <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[10px] font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">outside area</span>}
      </span>
      <span className="truncate">{cell.service}</span>
      <span className="text-right tabular-nums">
        {fmtInt(cell.demand.impressions)}
        {cell.demand.prevImpressions > 0 && (
          <span className={`ml-1 text-xs ${cell.demand.impressions >= cell.demand.prevImpressions ? "text-emerald-600" : "text-rose-600"}`}>
            {cell.demand.impressions >= cell.demand.prevImpressions ? "▲" : "▼"}
          </span>
        )}
      </span>
      <span className="flex justify-end">
        <PositionBadge position={cell.position.weighted} />
      </span>
      <span className="text-right tabular-nums text-muted-foreground">{fmtInt(cell.queries.count)}</span>
      <span className="truncate text-xs text-muted-foreground">
        {cell.ourPage ? (cell.ourPage.matches ? "our page ranks" : "wrong page ranks") : cell.rankingPage ? "no page yet" : "—"}
      </span>
      <span className="flex flex-wrap gap-1">
        {cell.flags.map((f, i) => (
          <span key={i} title={FLAG_ICON_LABEL[f.kind] ?? f.kind} className="rounded bg-amber-100 p-1 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
            <AlertTriangle className="h-3 w-3" />
          </span>
        ))}
      </span>
      <span className="text-right font-medium tabular-nums text-primary">{cell.score.toFixed(1)}</span>
    </button>
  );
}

function LocalDemand() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView } = useAppState();
  const report = useLocalGrid(projectId, activeSnapshotId, compareSnapshotId);
  const [selected, setSelected] = React.useState<LocalCell | null>(null);

  if (!activeSnapshotId) {
    return (
      <ScrollView>
        <PageHeader title="Local" subtitle="Which cities want which of your services, how well you rank, and what's next." />
        <EmptyState
          icon={MapPin}
          title="No data yet"
          description="Import or sync GSC data, then RankLens builds the local grid: place × service demand, rank, and flags."
          action={<Button onClick={() => setView("imports")}><Upload className="h-4 w-4" /> Import data</Button>}
        />
      </ScrollView>
    );
  }

  if (!report) {
    return (
      <ScrollView>
        <PageHeader title="Local" subtitle="Which cities want which of your services, how well you rank, and what's next." />
      </ScrollView>
    );
  }

  const flagged = report.cells.filter((c) => c.flags.length > 0).length;

  return (
    <ScrollView>
      <PageHeader
        title="Local"
        subtitle={`${fmtInt(report.cells.length)} place × service cells, ${fmtInt(flagged)} flagged. Sorted by what to do next.`}
      />

      {/* Without the place list few searches resolve to a place: what is missing below is missing because of that. */}
      {report.placesError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">Couldn&rsquo;t load the list of places ({report.placesError}), so most searches can&rsquo;t be matched to a city. The demand below is incomplete.</span>
          <Button size="sm" variant="outline" onClick={report.retryPlaces}>
            Retry
          </Button>
        </div>
      )}

      {report.outsideServiceArea.length > 0 && (
        <Card className="p-3">
          <h2 className="text-sm font-semibold">Outside your curated service area</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Real demand found for places not yet on your Local grid places list — already shown as cells below, marked "outside area".
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {report.outsideServiceArea.slice(0, 12).map((o) => (
              <button
                key={`${o.place}|${o.region ?? ""}`}
                onClick={() => {
                  if (!projectId) return;
                  // From the list the grid is really using (it may be the older `cities` list), once, in one transaction.
                  void addLocalPlace(projectId, { name: o.place, region: o.region ?? "" });
                }}
                title="Add to your curated service area"
                className="flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-xs hover:bg-accent"
              >
                <Plus className="h-3 w-3" /> {o.place}
                {o.region ? `, ${o.region}` : ""} · {fmtInt(o.impressions)} impr.
              </button>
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
        <div className="overflow-hidden rounded-xl border bg-card shadow-soft">
          <div className="grid grid-cols-[1.4fr_1.2fr_1fr_0.9fr_0.7fr_1fr_1fr_0.7fr] gap-2 border-b px-4 py-2 text-xs font-medium text-muted-foreground">
            <span>Place</span>
            <span>Service</span>
            <span className="text-right">Impr.</span>
            <span className="text-right">Position</span>
            <span className="text-right">Queries</span>
            <span>Page</span>
            <span>Flags</span>
            <span className="text-right">Score</span>
          </div>
          {report.cells.map((c) => (
            <CellRow key={`${c.place}|${c.region ?? ""}|${c.service}`} cell={c} onOpen={() => setSelected(c)} />
          ))}
        </div>
      )}

      <LocalCellDrawer
        projectId={projectId}
        cell={selected}
        onClose={() => setSelected(null)}
        onOpenKeywords={(search) => setView("keywords", { search })}
      />
    </ScrollView>
  );
}

/** Local: the demand view (which places want which services) and the map grid (where the shop ranks on Google Maps, point by point). */
export function Locations() {
  const [tab, setTab] = useScreenTab<"demand" | "grid">("demand", ["demand", "grid"]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-4 pt-3 sm:px-6">
        <div role="tablist" aria-label="Local" className={tabsListClass}>
          {(
            [
              ["demand", "Demand"],
              ["grid", "Map grid"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" type="button" aria-selected={tab === k} data-state={tab === k ? "active" : "inactive"} onClick={() => setTab(k)} className={tabsTriggerClass}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1">{tab === "demand" ? <LocalDemand /> : <MapGrid />}</div>
    </div>
  );
}
