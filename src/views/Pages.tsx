import * as React from "react";
import { FileText, Upload, Ban } from "lucide-react";
import type { ScoredPage } from "@/lib/engine/opportunities";
import { PRESETS, PAGE_PRESET_KEYS } from "@/lib/engine/opportunities";
import { useProjectSnapshots, resolveCompareId, useScoredPages, useAllProjectPages, useExclusion } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { isRangeId } from "@/lib/gsc/live";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { PresetChips } from "@/components/PresetChips";
import { ScopeToggle, type Scope } from "@/components/ScopeToggle";
import { ExclusionManager } from "@/components/ExclusionManager";
import { FillView } from "@/components/ViewContainer";
import { pageSearchText, pageSearchQuery, fmtInt } from "@/lib/utils";
import { pageColumns } from "./columns";
import { useDetail } from "@/store/detail";

export function Pages() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView, consumeNavPayload, filters, setFilter } =
    useAppState();
  const { open } = useDetail();
  const saved = (filters.pages as { preset?: string | null; search?: string; scope?: Scope } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [preset, setPreset] = React.useState<string | null>(saved.preset ?? null);
  const [scope, setScope] = React.useState<Scope>(saved.scope ?? "active");
  const [excludeOpen, setExcludeOpen] = React.useState(false);

  React.useEffect(() => {
    setFilter("pages", { preset, search, scope });
  }, [preset, search, scope, setFilter]);

  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const activeScored = useScoredPages(activeSnapshotId, compareId);
  const allScored = useAllProjectPages(scope === "all" ? projectId : null);
  const rawScored = scope === "all" ? allScored : activeScored;
  const { isExcluded } = useExclusion(projectId, activeSnapshotId);
  const scored = React.useMemo(() => rawScored.filter((p) => !isExcluded(p.page)), [rawScored, isExcluded]);
  const hidden = rawScored.length - scored.length;

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    if (p.search) setSearch(p.search);
    if (p.preset) setPreset(p.preset);
    if (p.focusValue) {
      const row = scored.find((r) => r.page === p.focusValue);
      if (row) open({ kind: "page", value: row.page });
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
        <PageHeader title="Pages" subtitle="Every landing page in the active snapshot." />
        <EmptyState
          icon={FileText}
          title="No pages yet"
          description="Import a GSC Pages export to explore your landing pages."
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
        title="Pages"
        subtitle={
          (scope === "all"
            ? `${scored.length.toLocaleString()} unique pages across all ${snapshots.length} snapshot${snapshots.length === 1 ? "" : "s"}.`
            : `${scored.length.toLocaleString()} pages in this ${isRangeId(activeSnapshotId) ? "date range" : "snapshot"}.`) +
          (hidden > 0 ? ` ${fmtInt(hidden)} hidden by exclusions.` : " Click a row for detail.")
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setExcludeOpen(true)}>
              <Ban className="h-4 w-4" /> Exclude{hidden > 0 ? ` (${fmtInt(hidden)})` : ""}
            </Button>
            <ScopeToggle value={scope} onChange={setScope} disabled={snapshots.length < 2} />
          </>
        }
      />
      <div className="min-h-0 flex-1">
        <DataTable<ScoredPage>
          data={data}
          columns={pageColumns}
          getRowId={(r) => r.id}
          searchText={(r) => pageSearchText(r.page)}
          searchNormalize={pageSearchQuery}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search by slug or paste a full URL…"
          exportName="ranklens-pages"
          totalCount={scored.length}
          toolbarLeft={<PresetChips keys={PAGE_PRESET_KEYS} active={preset} onChange={setPreset} />}
          onRowClick={(r) => open({ kind: "page", value: r.page })}
        />
      </div>
      <ExclusionManager
        projectId={projectId}
        open={excludeOpen}
        onOpenChange={setExcludeOpen}
        allPageUrls={rawScored.map((p) => p.page)}
        initialPattern={search}
      />
    </FillView>
  );
}
