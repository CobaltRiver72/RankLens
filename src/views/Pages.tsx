import * as React from "react";
import { FileText, Upload, Ban } from "lucide-react";
import type { ScoredPage } from "@/lib/engine/opportunities";
import { PRESETS, PAGE_PRESET_KEYS } from "@/lib/engine/opportunities";
import {
  useProjectSnapshots,
  resolveCompareId,
  useScoredPages,
  useAllProjectPages,
  useExclusion,
  unionSnapshots,
} from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { isRangeId, useLiveGsc } from "@/lib/gsc/live";
import { GscReadError } from "@/components/GscReadError";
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

// Module-level so they keep their identity: DataTable's search memo keys on them.
const pageText = (r: ScoredPage) => pageSearchText(r.page);
// A regex is written against the URL, not the fuzzy-search text (see regexText).
const pageUrl = (r: ScoredPage) => r.page;
const rowId = (r: ScoredPage) => r.id;

/** Opportunity first, then a total order — see the same comparator in Keywords. */
function byOpportunity(a: ScoredPage, b: ScoredPage): number {
  return (
    b.opportunityScore - a.opportunityScore ||
    b.clicks - a.clicks ||
    b.impressions - a.impressions ||
    (a.page < b.page ? -1 : a.page > b.page ? 1 : 0)
  );
}

/** The stored cursor, trusted field by field: a non-string search would crash ranking on every load. */
function readCursor(raw: unknown): { preset: string | null; search: string; scope: Scope } {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    preset: typeof v.preset === "string" && PAGE_PRESET_KEYS.includes(v.preset) ? v.preset : null,
    search: typeof v.search === "string" ? v.search : "",
    scope: v.scope === "all" ? "all" : "active",
  };
}

// One empty list while "all" is still being read, so the memos below keep their identity.
const NO_ROWS: never[] = [];

export function Pages() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView, consumeNavPayload, filters, setFilter } =
    useAppState();
  const { open } = useDetail();
  const [saved] = React.useState(() => readCursor(filters.pages));
  const [search, setSearch] = React.useState(saved.search);
  const [preset, setPreset] = React.useState<string | null>(saved.preset);
  const [scopePref, setScope] = React.useState<Scope>(saved.scope);
  const [excludeOpen, setExcludeOpen] = React.useState(false);

  React.useEffect(() => {
    setFilter("pages", { preset, search, scope: scopePref });
  }, [preset, search, scopePref, setFilter]);

  const snapshots = useProjectSnapshots(projectId);
  // A saved "all" does not apply below two snapshots, where the toggle is disabled (see Keywords), except for a live client,
  // whose "all" is every stored day.
  const liveAll = useLiveGsc(projectId).mode === "live";
  const canAll = liveAll || snapshots.length >= 2;
  const scope: Scope = canAll ? scopePref : "active";
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const activeScored = useScoredPages(activeSnapshotId, compareId, { withLost: preset === "decaying" });
  const allScored = useAllProjectPages(scope === "all" ? projectId : null, activeSnapshotId);
  const allLoading = scope === "all" && allScored === undefined;
  const rawScored = scope === "all" ? allScored ?? NO_ROWS : activeScored;
  // URL exclusions only: this view never asks which keywords they hide.
  const { isExcluded } = useExclusion(projectId, activeSnapshotId, false);
  const scored = React.useMemo(() => rawScored.filter((p) => !isExcluded(p.page)), [rawScored, isExcluded]);
  const hidden = rawScored.length - scored.length;
  const inSnapshot = React.useMemo(() => scored.reduce((n, r) => (r.lost ? n : n + 1), 0), [scored]);
  const merged = React.useMemo(() => unionSnapshots(snapshots, activeSnapshotId).length, [snapshots, activeSnapshotId]);
  // Built once per row set, not on every render: the dialog scans it per keystroke.
  const allPageUrls = React.useMemo(() => rawScored.filter((p) => !p.lost).map((p) => p.page), [rawScored]);

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    // A deep link says exactly what to show — see Keywords.
    setSearch(p.search ?? "");
    setPreset(p.preset ?? null);
    setScope("active");
    if (p.focusValue) {
      const row = scored.find((r) => r.page === p.focusValue);
      if (row) open({ kind: "page", value: row.page });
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
            ? allLoading
              ? "Reading every page across the stored history…"
              : liveAll
              ? `${scored.length.toLocaleString()} unique pages across all stored history.`
              : `${scored.length.toLocaleString()} unique pages across ${merged} snapshot${merged === 1 ? "" : "s"}${merged < snapshots.length ? " of this one's length" : ""}.`
            : `${inSnapshot.toLocaleString()} pages in this ${isRangeId(activeSnapshotId) ? "date range" : "snapshot"}.`) +
          (hidden > 0 ? ` ${fmtInt(hidden)} hidden by exclusions.` : " Click a row for detail.")
        }
        actions={
          <>
            <Button variant="outline" onClick={() => setExcludeOpen(true)}>
              <Ban className="h-4 w-4" /> Exclude{hidden > 0 ? ` (${fmtInt(hidden)})` : ""}
            </Button>
            <ScopeToggle value={scope} onChange={setScope} disabled={!canAll} />
          </>
        }
      />
      <GscReadError projectId={projectId} ids={[activeSnapshotId, compareId]} />
      <div className="min-h-0 flex-1">
        <DataTable<ScoredPage>
          data={data}
          columns={pageColumns}
          getRowId={rowId}
          searchText={pageText}
          regexText={pageUrl}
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
        allPageUrls={allPageUrls}
        initialPattern={search}
      />
    </FillView>
  );
}
