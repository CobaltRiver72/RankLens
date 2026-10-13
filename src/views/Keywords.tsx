import * as React from "react";
import { Search, Upload } from "lucide-react";
import type { ScoredQuery } from "@/lib/engine/opportunities";
import { PRESETS, KEYWORD_PRESET_KEYS } from "@/lib/engine/opportunities";
import {
  useProjectSnapshots,
  resolveCompareId,
  useScoredQueries,
  useAllProjectQueries,
  useExclusion,
  unionSnapshots,
} from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { isRangeId, rangeId, useLiveGsc } from "@/lib/gsc/live";
import { GscReadError } from "@/components/GscReadError";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { PresetChips } from "@/components/PresetChips";
import { ScopeToggle, type Scope } from "@/components/ScopeToggle";
import { FillView } from "@/components/ViewContainer";
import { keywordColumns } from "./columns";
import { useDetail } from "@/store/detail";

// Module-level so they keep their identity: DataTable's search memo keys on
// searchText, and an inline arrow re-ranked every row on every render.
const queryText = (r: ScoredQuery) => r.query;
const rowId = (r: ScoredQuery) => r.id;

/**
 * Opportunity first — what the subtitle promises — with a total order behind
 * it. Without a sort the rows arrived in index order, which for this table is
 * the order of their random UUIDs.
 */
function byOpportunity(a: ScoredQuery, b: ScoredQuery): number {
  return (
    b.opportunityScore - a.opportunityScore ||
    b.clicks - a.clicks ||
    b.impressions - a.impressions ||
    (a.query < b.query ? -1 : a.query > b.query ? 1 : 0)
  );
}

/** The stored cursor, trusted field by field: a non-string search would crash ranking on every load. */
function readCursor(raw: unknown): { preset: string | null; search: string; scope: Scope } {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    preset: typeof v.preset === "string" && KEYWORD_PRESET_KEYS.includes(v.preset) ? v.preset : null,
    search: typeof v.search === "string" ? v.search : "",
    scope: v.scope === "all" ? "all" : "active",
  };
}

// One empty list while "all" is still being read, so the memos below keep their identity.
const NO_ROWS: never[] = [];

export function Keywords() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView, consumeNavPayload, filters, setFilter } =
    useAppState();
  const { open } = useDetail();
  const [saved] = React.useState(() => readCursor(filters.keywords));
  const [search, setSearch] = React.useState(saved.search);
  const [preset, setPreset] = React.useState<string | null>(saved.preset);
  const [scopePref, setScope] = React.useState<Scope>(saved.scope);

  React.useEffect(() => {
    setFilter("keywords", { preset, search, scope: scopePref });
  }, [preset, search, scopePref, setFilter]);

  const snapshots = useProjectSnapshots(projectId);
  // "All snapshots" needs two to mean anything, and the toggle is disabled
  // below that — so a saved "all" must not apply, or a one-snapshot project is
  // stuck in a mode it cannot switch out of. The preference itself is kept.
  // For a live client "All snapshots" is every stored day (one range, no snapshots), so it is always there to pick: below two
  // snapshots it used to be disabled, which left it unreachable for exactly the clients with the most history.
  const liveAll = useLiveGsc(projectId).mode === "live";
  const canAll = liveAll || snapshots.length >= 2;
  const scope: Scope = canAll ? scopePref : "active";
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  // Keywords that vanished entirely are only wanted where decay is the question.
  const activeScored = useScoredQueries(activeSnapshotId, compareId, { withLost: preset === "decaying" });
  const allScored = useAllProjectQueries(scope === "all" ? projectId : null, activeSnapshotId);
  const allLoading = scope === "all" && allScored === undefined;
  const rawScored = scope === "all" ? allScored ?? NO_ROWS : activeScored;
  // For a live client "All snapshots" is every stored day, so which keywords an exclusion hides has to be worked out over
  // that same span — over the active range alone, a keyword that ranks only through an excluded page in older days showed.
  const liveAllScope = scope === "all" && liveAll && !!projectId;
  const { isExcludedQuery } = useExclusion(projectId, liveAllScope && projectId ? rangeId(projectId, { kind: "all" }) : activeSnapshotId);
  const scored = React.useMemo(() => rawScored.filter((q) => !isExcludedQuery(q.query)), [rawScored, isExcludedQuery]);
  const inSnapshot = React.useMemo(() => scored.reduce((n, r) => (r.lost ? n : n + 1), 0), [scored]);
  const merged = React.useMemo(() => unionSnapshots(snapshots, activeSnapshotId).length, [snapshots, activeSnapshotId]);
  const activeSnap = snapshots.find((s) => s.id === activeSnapshotId);

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    // A deep link says exactly what to show. Merged into whatever was left in
    // the box last time, "View all" on Today's Focus showed its preset AND an
    // old search — and in All-snapshots scope, where there is no momentum,
    // Decaying's "View all" opened an empty list under a card listing five.
    setSearch(p.search ?? "");
    setPreset(p.preset ?? null);
    setScope("active");
    if (p.focusValue) {
      const row = scored.find((r) => r.query === p.focusValue);
      if (row) open({ kind: "keyword", value: row.query });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeNavPayload]);

  const data = React.useMemo(() => {
    if (!preset || !PRESETS[preset]) return [...scored].sort(byOpportunity);
    const p = PRESETS[preset];
    return scored.filter(p.predicate).sort((a, b) => p.sortBy(a) - p.sortBy(b));
  }, [scored, preset]);

  if (!activeSnapshotId) {
    return (
      <FillView>
        <PageHeader title="Search Console keywords" subtitle="Every query in the active snapshot." />
        <EmptyState
          icon={Search}
          title="No keywords yet"
          description="Import a GSC Queries export to explore, search, and filter your keywords."
          action={
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          }
        />
      </FillView>
    );
  }

  return (
    <FillView>
      <PageHeader
        title="Search Console keywords"
        subtitle={
          scope === "all"
            ? allLoading
              ? "Reading every keyword across the stored history…"
              : liveAll
              ? `${scored.length.toLocaleString()} unique keywords across all stored history.`
              : `${scored.length.toLocaleString()} unique keywords across ${merged} snapshot${merged === 1 ? "" : "s"}${merged < snapshots.length ? " of this one's length" : ""} — newest metrics shown.`
            : `${inSnapshot.toLocaleString()} keywords in this ${isRangeId(activeSnapshotId) ? "date range" : "snapshot"}. Ranked by opportunity — presets, search, regex, filters. Click a row for detail.`
        }
        actions={<ScopeToggle value={scope} onChange={setScope} disabled={!canAll} />}
      />
      {scope === "active" && activeSnap?.queriesCapped && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Showing the top 1,000 queries of this snapshot — Google Search Console caps manual exports at 1,000 rows.
          Import more snapshots and switch to <span className="font-medium">All snapshots</span> to widen coverage, or
          connect the GSC API (v2) for the full set.
        </div>
      )}
      <GscReadError projectId={projectId} ids={[activeSnapshotId, compareId]} />
      <div className="min-h-0 flex-1">
        <DataTable<ScoredQuery>
          data={data}
          columns={keywordColumns}
          getRowId={rowId}
          searchText={queryText}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search keywords…"
          exportName="ranklens-keywords"
          totalCount={scored.length}
          toolbarLeft={<PresetChips keys={KEYWORD_PRESET_KEYS} active={preset} onChange={setPreset} />}
          onRowClick={(r) => open({ kind: "keyword", value: r.query })}
        />
      </div>
    </FillView>
  );
}
