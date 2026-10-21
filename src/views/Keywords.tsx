import { KeywordLink } from "@/views/keyword/KeywordLink";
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
import { useAppState, useScreenTab } from "@/store/appState";
import { ByCity } from "@/views/keywords/ByCity";
import { DifficultyBoth, DifficultyControl, difficultyColumns } from "@/components/DifficultyControl";
import { useDifficulty } from "@/lib/difficulty/client";
import { Tabs } from "@/components/ui/tabs";
import { isRangeId, rangeId, useLiveGsc } from "@/lib/gsc/live";
import { GscReadError } from "@/components/GscReadError";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { PresetChips } from "@/components/PresetChips";
import { ScopeToggle, type Scope } from "@/components/ScopeToggle";
import { ScrollView } from "@/components/ViewContainer";
import { Note } from "@/components/ui/note";
import { Chip } from "@/components/ui/chip";
import { TableFrame } from "@/components/ui/table-frame";
import { PhoneCards } from "@/components/ui/phone-cards";
import { SearchInput } from "@/components/ui/toolbar";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";
import { keywordColumns, metricStats, ShowMore, CARD_STEP } from "./columns";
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

type Tab = "keywords" | "bycity";
const TABS: { id: Tab; label: string }[] = [
  { id: "keywords", label: "Keywords" },
  { id: "bycity", label: "By city" },
];

/** Search Console keywords: the list of every keyword, and By city (which cities search for which services; it was Local's Demand tab). */
export function Keywords() {
  const [tab, setTab] = useScreenTab<Tab>("keywords", TABS.map((t) => t.id));
  const tabs = <Tabs label="Search Console keywords" tabs={TABS} value={tab} onChange={setTab} />;
  if (tab === "bycity") {
    return (
      <ScrollView>
        <PageHeader title="Search Console keywords" subtitle="Which cities search for which of your services, from Search Console." />
        {tabs}
        <ByCity />
      </ScrollView>
    );
  }
  return <KeywordList tabs={tabs} />;
}

function KeywordList({ tabs }: { tabs: React.ReactNode }) {
  const { projectId, activeSnapshotId, compareSnapshotId, setView, consumeNavPayload, filters, setFilter } =
    useAppState();
  const { open } = useDetail();
  const difficulty = useDifficulty(projectId);
  const columns = React.useMemo(() => [...keywordColumns, ...difficultyColumns<ScoredQuery>((r) => r.query, difficulty.bySource)], [difficulty.bySource]);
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

  // Below 1100 px the table becomes cards. They take the same search box (a plain "contains" match: no regex there) and draw the
  // first few at a time, since this list can run to thousands.
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardLimit, setCardLimit] = React.useState(CARD_STEP);
  const needle = search.trim().toLowerCase();
  React.useEffect(() => setCardLimit(CARD_STEP), [needle, preset, scope]);
  const askList = React.useMemo(() => data.map((r) => r.query), [data]);
  const cardRows = React.useMemo(() => (needle ? data.filter((r) => r.query.toLowerCase().includes(needle)) : data), [data, needle]);

  if (!activeSnapshotId) {
    return (
      <ScrollView>
        <PageHeader title="Search Console keywords" subtitle="Every keyword in the active snapshot." />
        {tabs}
        <EmptyState
          icon={Search}
          title="No keywords yet"
          description="Import a Search Console Queries export to explore, search and filter your keywords."
          action={
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          }
        />
      </ScrollView>
    );
  }

  // Nothing to draw yet: the frame says why (reading, or no keywords at all), and the toolbar is not shown over a blank list.
  const stateOnly = allLoading || scored.length === 0;
  const emptyState =
    scored.length === 0
      ? {
          icon: Search,
          title: "No keywords to show",
          description: "Import a Search Console Queries export, or sync Search Console, to see your keywords here.",
          action: (
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          ),
        }
      : undefined;

  return (
    <ScrollView>
      <PageHeader
        title="Search Console keywords"
        subtitle={
          scope === "all"
            ? allLoading
              ? "Reading every keyword across the stored history…"
              : liveAll
              ? `${fmtInt(scored.length)} unique keywords across all stored history.`
              : `${fmtInt(scored.length)} unique keywords across ${merged} snapshot${merged === 1 ? "" : "s"}${merged < snapshots.length ? " of this one's length" : ""}.`
            : `${fmtInt(inSnapshot)} keywords in this ${isRangeId(activeSnapshotId) ? "date range" : "snapshot"}, best opportunity first.`
        }
        actions={<ScopeToggle value={scope} onChange={setScope} disabled={!canAll} />}
      />
      {tabs}
      {scope === "active" && activeSnap?.queriesCapped && (
        <Note tone="warning">
          Showing the top 1,000 keywords of this snapshot, because Search Console caps file exports at 1,000 rows. Import more snapshots and
          switch to <span className="font-medium">All snapshots</span>, or sync Search Console for the full list.
        </Note>
      )}
      <GscReadError projectId={projectId} ids={[activeSnapshotId, compareId]} />
      {!stateOnly && <DifficultyControl projectId={projectId} keywords={askList} available={difficulty.available} onDone={difficulty.reload} />}
      {wide || stateOnly ? (
        // As tall as its rows (up to 12), so a short list does not sit in a tall empty box.
        <TableFrame rows={data.length} loading={allLoading} empty={emptyState}>
          <DataTable<ScoredQuery>
            data={data}
            columns={columns}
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
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <PresetChips keys={KEYWORD_PRESET_KEYS} active={preset} onChange={setPreset} />
          <SearchInput value={search} onChange={setSearch} placeholder="Search keywords…" label="Search keywords" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows.slice(0, cardLimit)}
            getId={rowId}
            title={(r) => (
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate font-medium" title={r.query}>
                    {r.query}
                  </span>
                  {r.branded && <Chip variant="neutral">Brand</Chip>}
                  <KeywordLink query={r.query} className="shrink-0 text-xs text-primary hover:underline">
                    Keyword page
                  </KeywordLink>
                </div>
                <AddToPlanButton kind="keyword" value={r.query} targetPosition={r.targetPos} />
              </div>
            )}
            stats={(r) => [...metricStats(r), { label: "Difficulty", value: <DifficultyBoth keyword={r.query} bySource={difficulty.bySource} /> }]}
            onOpen={(r) => open({ kind: "keyword", value: r.query })}
            empty={needle ? `No keyword matches “${search.trim()}”.` : "No keywords match this filter."}
          />
          <ShowMore shown={Math.min(cardLimit, cardRows.length)} total={cardRows.length} onMore={() => setCardLimit((n) => n + CARD_STEP)} />
        </div>
      )}
      {!stateOnly && (
        <p className="text-xs text-muted-foreground">
          {wide ? "Click a row to open it." : "Press Open on a keyword to see it in full."}
          {scope === "all" && !liveAll ? " The newest numbers for each keyword are shown." : ""}
        </p>
      )}
    </ScrollView>
  );
}
