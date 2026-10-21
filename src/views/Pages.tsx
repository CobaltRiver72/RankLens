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
import { ScrollView } from "@/components/ViewContainer";
import { TableFrame } from "@/components/ui/table-frame";
import { PhoneCards } from "@/components/ui/phone-cards";
import { SearchInput } from "@/components/ui/toolbar";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { pageSearchText, pageSearchQuery, fmtInt } from "@/lib/utils";
import { pageColumns, metricStats, ShowMore, CARD_STEP } from "./columns";
import { useDetail } from "@/store/detail";
import { useGa4 } from "@/lib/ga4/client";
import { useGa4Period } from "@/views/ga4/usePeriod";
import { usePageNumbers, withGa4Columns, withPageOwners, ga4PageStats } from "@/views/ga4/pageNumbers";
import { Ga4Fine } from "@/views/ga4/bits";

// Module-level so they keep their identity: DataTable's search memo keys on them.
const pageText = (r: ScoredPage) => pageSearchText(r.page);
// A regex is written against the URL, not the fuzzy-search text (see regexText).
const pageUrl = (r: ScoredPage) => r.page;
const rowId = (r: ScoredPage) => r.id;
const urlOfRow = (r: ScoredPage) => r.page;
const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/, "") || "/";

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
  // Analytics beside Search Console (docs/GA4-PLAN.md F6): the same days as the rows, one request, absent for a client without Analytics.
  const ga = useGa4(projectId);
  const activePeriod = useGa4Period();
  const gaPeriod = React.useMemo(() => {
    if (scope !== "all") return activePeriod;
    return liveAll && ga.range?.from && ga.range?.through ? { start: ga.range.from, end: ga.range.through } : null;
  }, [scope, activePeriod, liveAll, ga.range?.from, ga.range?.through]);
  const read = usePageNumbers(ga.connected ? projectId : null, gaPeriod);
  // Analytics counts a page once: of the rows that are the same page (`/` and `/?utm_source=GBP`) one carries the numbers, the others say so.
  const nums = React.useMemo(() => withPageOwners(read, scored.map((r) => ({ url: r.page, impressions: r.impressions }))), [read, scored]);
  const columns = React.useMemo(() => withGa4Columns(pageColumns, urlOfRow, nums), [nums]);
  const cardStats = React.useMemo(() => (nums.ready ? (r: ScoredPage) => [...metricStats(r), ...ga4PageStats(nums, r.page)] : metricStats), [nums]);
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

  // Below 1100 px the table becomes cards, with the same search (a plain "contains" match) and a few at a time.
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardLimit, setCardLimit] = React.useState(CARD_STEP);
  const needle = pageSearchQuery(search).trim().toLowerCase();
  React.useEffect(() => setCardLimit(CARD_STEP), [needle, preset, scope]);
  const cardRows = React.useMemo(() => (needle ? data.filter((r) => pageText(r).toLowerCase().includes(needle)) : data), [data, needle]);

  if (!activeSnapshotId) {
    return (
      <ScrollView>
        <PageHeader title="Pages" subtitle="Every landing page in the active snapshot." />
        <EmptyState
          icon={FileText}
          title="No pages yet"
          description="Import a Search Console Pages export to explore your landing pages."
          action={
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          }
        />
      </ScrollView>
    );
  }

  // Nothing to draw yet: the frame says why (reading, or no pages at all). The Exclude button stays in the header either way.
  const stateOnly = allLoading || scored.length === 0;
  const emptyState =
    scored.length === 0
      ? {
          icon: FileText,
          title: hidden > 0 ? "Every page is hidden" : "No pages to show",
          description:
            hidden > 0
              ? `${fmtInt(hidden)} pages are hidden by exclusions. Open Exclude to restore them.`
              : "Import a Search Console Pages export, or sync Search Console, to see your pages here.",
          action:
            hidden > 0 ? undefined : (
              <Button onClick={() => setView("imports")}>
                <Upload className="h-4 w-4" /> Import data
              </Button>
            ),
        }
      : undefined;

  return (
    <ScrollView>
      <PageHeader
        title="Pages"
        subtitle={
          scope === "all"
            ? allLoading
              ? "Reading every page across the stored history…"
              : liveAll
              ? `${fmtInt(scored.length)} unique pages across all stored history.`
              : `${fmtInt(scored.length)} unique pages across ${merged} snapshot${merged === 1 ? "" : "s"}${merged < snapshots.length ? " of this one's length" : ""}.`
            : `${fmtInt(inSnapshot)} pages in this ${isRangeId(activeSnapshotId) ? "date range" : "snapshot"}, best opportunity first.`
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
      {wide || stateOnly ? (
        // As tall as its rows (up to 12), so a short list does not sit in a tall empty box.
        <TableFrame rows={data.length} loading={allLoading} empty={emptyState}>
          <DataTable<ScoredPage>
            data={data}
            columns={columns}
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
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <PresetChips keys={PAGE_PRESET_KEYS} active={preset} onChange={setPreset} />
          <SearchInput value={search} onChange={setSearch} placeholder="Search by slug or paste a full URL…" label="Search pages" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows.slice(0, cardLimit)}
            getId={rowId}
            title={(r) => (
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium" title={r.page}>
                  {pathOf(r.page)}
                </span>
                <AddToPlanButton kind="page" value={r.page} targetPage={r.page} targetPosition={r.targetPos} />
              </div>
            )}
            stats={cardStats}
            onOpen={(r) => open({ kind: "page", value: r.page })}
            empty={needle ? `No page matches “${search.trim()}”.` : "No pages match this filter."}
          />
          <ShowMore shown={Math.min(cardLimit, cardRows.length)} total={cardRows.length} onMore={() => setCardLimit((n) => n + CARD_STEP)} />
        </div>
      )}
      {!stateOnly && nums.ready && <Ga4Fine range={nums.range} approx={nums.approx} />}
      {!stateOnly && (
        <p className="text-xs text-muted-foreground">
          {wide ? "Click a row to open it." : "Press Open on a page to see it in full."}
          {hidden > 0 ? ` ${fmtInt(hidden)} pages are hidden by exclusions.` : ""}
        </p>
      )}
      <ExclusionManager
        projectId={projectId}
        open={excludeOpen}
        onOpenChange={setExcludeOpen}
        allPageUrls={allPageUrls}
        initialPattern={search}
      />
    </ScrollView>
  );
}
