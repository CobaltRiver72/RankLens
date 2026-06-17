import * as React from "react";
import { FileText, Upload } from "lucide-react";
import type { ScoredPage } from "@/lib/engine/opportunities";
import { PRESETS, PAGE_PRESET_KEYS } from "@/lib/engine/opportunities";
import { useProjectSnapshots, resolveCompareId, useScoredPages } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { PresetChips } from "@/components/PresetChips";
import { FillView } from "@/components/ViewContainer";
import { pageSearchText } from "@/lib/utils";
import { pageColumns } from "./columns";
import { useDetail } from "@/store/detail";

export function Pages() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView, consumeNavPayload, filters, setFilter } =
    useAppState();
  const { open } = useDetail();
  const saved = (filters.pages as { preset?: string | null; search?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [preset, setPreset] = React.useState<string | null>(saved.preset ?? null);

  React.useEffect(() => {
    setFilter("pages", { preset, search });
  }, [preset, search, setFilter]);

  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const scored = useScoredPages(activeSnapshotId, compareId);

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
        subtitle="Ranked by opportunity. Presets, search, regex, multi-sort, and column filters. Click a row for detail."
      />
      <div className="min-h-0 flex-1">
        <DataTable<ScoredPage>
          data={data}
          columns={pageColumns}
          getRowId={(r) => r.id}
          searchText={(r) => pageSearchText(r.page)}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search pages…"
          exportName="ranklens-pages"
          toolbarLeft={<PresetChips keys={PAGE_PRESET_KEYS} active={preset} onChange={setPreset} />}
          onRowClick={(r) => open({ kind: "page", value: r.page })}
        />
      </div>
    </FillView>
  );
}
