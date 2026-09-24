import * as React from "react";
import { Search, Upload } from "lucide-react";
import type { ScoredQuery } from "@/lib/engine/opportunities";
import { PRESETS, KEYWORD_PRESET_KEYS } from "@/lib/engine/opportunities";
import { useProjectSnapshots, resolveCompareId, useScoredQueries, useAllProjectQueries, useExclusion } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { isRangeId } from "@/lib/gsc/live";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { PresetChips } from "@/components/PresetChips";
import { ScopeToggle, type Scope } from "@/components/ScopeToggle";
import { FillView } from "@/components/ViewContainer";
import { keywordColumns } from "./columns";
import { useDetail } from "@/store/detail";

export function Keywords() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView, consumeNavPayload, filters, setFilter } =
    useAppState();
  const { open } = useDetail();
  const saved = (filters.keywords as { preset?: string | null; search?: string; scope?: Scope } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [preset, setPreset] = React.useState<string | null>(saved.preset ?? null);
  const [scope, setScope] = React.useState<Scope>(saved.scope ?? "active");

  React.useEffect(() => {
    setFilter("keywords", { preset, search, scope });
  }, [preset, search, scope, setFilter]);

  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const activeScored = useScoredQueries(activeSnapshotId, compareId);
  const allScored = useAllProjectQueries(scope === "all" ? projectId : null);
  const rawScored = scope === "all" ? allScored : activeScored;
  const { isExcludedQuery } = useExclusion(projectId, activeSnapshotId);
  const scored = React.useMemo(() => rawScored.filter((q) => !isExcludedQuery(q.query)), [rawScored, isExcludedQuery]);
  const activeSnap = snapshots.find((s) => s.id === activeSnapshotId);

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    if (p.search) setSearch(p.search);
    if (p.preset) setPreset(p.preset);
    if (p.focusValue) {
      const row = scored.find((r) => r.query === p.focusValue);
      if (row) open({ kind: "keyword", value: row.query });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeNavPayload]);

  const data = React.useMemo(() => {
    if (!preset || !PRESETS[preset]) return scored;
    const p = PRESETS[preset];
    return scored.filter(p.predicate).sort((a, b) => p.sortBy(a) - p.sortBy(b));
  }, [scored, preset]);

  if (!activeSnapshotId) {
    return (
      <FillView>
        <PageHeader title="Keywords" subtitle="Every query in the active snapshot." />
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
        title="Keywords"
        subtitle={
          scope === "all"
            ? `${scored.length.toLocaleString()} unique keywords across all ${snapshots.length} snapshot${snapshots.length === 1 ? "" : "s"} — newest metrics shown.`
            : `${scored.length.toLocaleString()} keywords in this ${isRangeId(activeSnapshotId) ? "date range" : "snapshot"}. Ranked by opportunity — presets, search, regex, filters. Click a row for detail.`
        }
        actions={<ScopeToggle value={scope} onChange={setScope} disabled={snapshots.length < 2} />}
      />
      {scope === "active" && activeSnap?.queriesCapped && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Showing the top 1,000 queries of this snapshot — Google Search Console caps manual exports at 1,000 rows.
          Import more snapshots and switch to <span className="font-medium">All snapshots</span> to widen coverage, or
          connect the GSC API (v2) for the full set.
        </div>
      )}
      <div className="min-h-0 flex-1">
        <DataTable<ScoredQuery>
          data={data}
          columns={keywordColumns}
          getRowId={(r) => r.id}
          searchText={(r) => r.query}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search keywords… (typo-tolerant)"
          exportName="ranklens-keywords"
          totalCount={scored.length}
          toolbarLeft={<PresetChips keys={KEYWORD_PRESET_KEYS} active={preset} onChange={setPreset} />}
          onRowClick={(r) => open({ kind: "keyword", value: r.query })}
        />
      </div>
    </FillView>
  );
}
