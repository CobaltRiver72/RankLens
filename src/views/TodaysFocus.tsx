import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { LayoutDashboard, Upload, Target, TrendingDown, EyeOff } from "lucide-react";
import { db } from "@/lib/db";
import { PRESETS } from "@/lib/engine/opportunities";
import { useProjectSnapshots, resolveCompareId, useScoredQueries, useSnapshotTotals } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { KpiCard } from "@/components/KpiCard";
import { ActionCard, type ActionItem } from "@/components/ActionCard";
import { ScrollView } from "@/components/ViewContainer";
import { fmtInt, fmtPos, fmtPct } from "@/lib/utils";

export function TodaysFocus() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView } = useAppState();
  const { open } = useDetail();

  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const scored = useScoredQueries(activeSnapshotId, compareId);
  const totals = useSnapshotTotals(activeSnapshotId);
  const prevTotals = useSnapshotTotals(compareId);

  const compareLabel = snapshots.find((s) => s.id === compareId)?.label;

  const dates = useLiveQuery(
    () => (activeSnapshotId ? db.dateRow.where("snapshotId").equals(activeSnapshotId).toArray() : []),
    [activeSnapshotId],
  );
  const series = React.useMemo(() => {
    const sorted = [...(dates ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    return {
      clicks: sorted.map((d) => d.clicks),
      impressions: sorted.map((d) => d.impressions),
      position: sorted.map((d) => d.position),
    };
  }, [dates]);

  const quickWins = React.useMemo<ActionItem[]>(
    () =>
      scored
        .filter(PRESETS.quickwins.predicate)
        .sort((a, b) => b.opportunityScore - a.opportunityScore)
        .slice(0, 5)
        .map((r) => ({
          value: r.query,
          label: r.query,
          position: r.position,
          secondary: <span className="text-primary">+{fmtInt(r.opportunityScore)}/mo</span>,
        })),
    [scored],
  );

  const decaying = React.useMemo<ActionItem[]>(
    () =>
      scored
        .filter((r) => (r.deltaClicks ?? 0) < 0)
        .sort((a, b) => (a.deltaClicks ?? 0) - (b.deltaClicks ?? 0))
        .slice(0, 5)
        .map((r) => ({
          value: r.query,
          label: r.query,
          position: r.position,
          secondary: <span className="text-red-600">{fmtInt(r.deltaClicks ?? 0)}</span>,
        })),
    [scored],
  );

  const zeroClick = React.useMemo<ActionItem[]>(
    () =>
      scored
        .filter(PRESETS.zeroclick.predicate)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 5)
        .map((r) => ({
          value: r.query,
          label: r.query,
          position: r.position,
          secondary: <span>{fmtInt(r.impressions)} impr</span>,
        })),
    [scored],
  );

  if (!activeSnapshotId || !totals) {
    return (
      <ScrollView>
        <PageHeader title="Today's Focus" subtitle="The shortlist of what to work on — prioritized, not a wall of rows." />
        <EmptyState
          icon={LayoutDashboard}
          title="No data yet"
          description="Import a Google Search Console export (or load the sample) to see your KPIs and prioritized opportunities."
          action={
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          }
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Today's Focus"
        subtitle={
          compareLabel
            ? `Active snapshot vs ${compareLabel}. Click any item to open its detail.`
            : "Import a second snapshot to unlock trends and decay detection."
        }
      />

      {/* KPI cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard label="Clicks" value={totals.clicks} prev={prevTotals?.clicks} spark={series.clicks} format={fmtInt} />
        <KpiCard
          label="Impressions"
          value={totals.impressions}
          prev={prevTotals?.impressions}
          spark={series.impressions}
          format={fmtInt}
        />
        <KpiCard
          label="Avg. position"
          value={totals.position}
          prev={prevTotals?.position}
          spark={series.position}
          lowerIsBetter
          format={fmtPos}
        />
      </div>

      <div className="text-sm text-muted-foreground">
        CTR this snapshot: <span className="font-medium text-foreground">{fmtPct(totals.ctr)}</span>
      </div>

      {/* Action cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <ActionCard
          icon={Target}
          title="Top quick wins"
          hint="Striking distance, most upside"
          accent="text-emerald-600"
          items={quickWins}
          emptyText="No striking-distance opportunities found."
          onItemClick={(v) => open({ kind: "keyword", value: v })}
          onViewAll={() => setView("keywords", { preset: "quickwins" })}
        />
        <ActionCard
          icon={TrendingDown}
          title="Decaying"
          hint="Lost clicks vs previous snapshot"
          accent="text-red-600"
          items={decaying}
          emptyText={compareId ? "Nothing is decaying — nice." : "Import a second snapshot to see decay."}
          onItemClick={(v) => open({ kind: "keyword", value: v })}
          onViewAll={() => setView("keywords", { preset: "decaying" })}
        />
        <ActionCard
          icon={EyeOff}
          title="Zero-click demand"
          hint="High impressions, ~no clicks"
          accent="text-amber-600"
          items={zeroClick}
          emptyText="No high-impression zero-click queries."
          onItemClick={(v) => open({ kind: "keyword", value: v })}
          onViewAll={() => setView("keywords", { preset: "zeroclick" })}
        />
      </div>
    </ScrollView>
  );
}
