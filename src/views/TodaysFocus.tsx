import * as React from "react";
import { LayoutDashboard, Upload, Target, TrendingDown, EyeOff } from "lucide-react";
import { PRESETS } from "@/lib/engine/opportunities";
import {
  useProjectSnapshots,
  resolveCompareId,
  useScoredQueries,
  useSnapshotTotals,
  useExclusion,
  useDateRows,
  useDeviceRows,
  useCountryRows,
} from "@/lib/useData";
import { isRangeId, rangeLabel } from "@/lib/gsc/live";
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { PageHeader } from "@/components/PageHeader";
import { SyncGscButton } from "@/components/SyncGscButton";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { KpiCard } from "@/components/KpiCard";
import { Tip } from "@/components/charts/BarTip";
import { shareText } from "@/lib/charts/chartMath";
import { ActionCard, type ActionItem } from "@/components/ActionCard";
import { PerformanceChart } from "@/components/PerformanceChart";
import { Card } from "@/components/ui/card";
import { ScrollView } from "@/components/ViewContainer";
import { GscReadError } from "@/components/GscReadError";
import { SiteIntegrityCard } from "@/components/SiteIntegrityCard";
import { PlacementAlertsCard } from "@/components/PlacementAlertsCard";
import { AiAlertsCard } from "@/components/AiAlertsCard";
import { SpendAlertsCard } from "@/components/SpendAlertsCard";
import { fmtInt, fmtPos, fmtPct } from "@/lib/utils";

export function TodaysFocus() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView } = useAppState();
  const { open } = useDetail();

  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  // withLost: a keyword that fell out entirely is the worst decay there is.
  // Quick wins and zero-click need impressions, so the lost rows never reach them.
  const rawScored = useScoredQueries(activeSnapshotId, compareId, { withLost: true });
  // Exclusions "hide from every view" — this shortlist included. Without it a
  // keyword that ranks only through an excluded spam page led the Quick wins
  // card while the Keywords list it links to had already hidden it.
  const { isExcludedQuery } = useExclusion(projectId, activeSnapshotId);
  const scored = React.useMemo(() => rawScored.filter((q) => !isExcludedQuery(q.query)), [rawScored, isExcludedQuery]);
  const totals = useSnapshotTotals(activeSnapshotId, projectId);
  const prevTotals = useSnapshotTotals(compareId, projectId);

  const compareLabel = isRangeId(compareId) ? rangeLabel(compareId) : snapshots.find((s) => s.id === compareId)?.label;
  const activeLabel = isRangeId(activeSnapshotId) ? rangeLabel(activeSnapshotId) : "Active snapshot";

  const dates = useDateRows(activeSnapshotId);
  const devices = useDeviceRows(activeSnapshotId);
  const countries = useCountryRows(activeSnapshotId);
  const series = React.useMemo(() => {
    const sorted = [...(dates ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    return {
      days: sorted.map((d) => d.date),
      clicks: sorted.map((d) => d.clicks),
      impressions: sorted.map((d) => d.impressions),
      ctr: sorted.map((d) => (d.impressions ? d.clicks / d.impressions : 0)),
      // A day with no impressions has no position (stored as 0): a gap in the line, not a plunge to "#0".
      position: sorted.map((d) => (d.impressions > 0 && d.position >= 1 ? d.position : null)),
    };
  }, [dates]);

  // The full lists, not the top five: ActionCard renders five and counts
  // `items`, so pre-slicing here made every card's badge read "5".
  const quickWins = React.useMemo<ActionItem[]>(
    () =>
      scored
        .filter(PRESETS.quickwins.predicate)
        .sort((a, b) => b.opportunityScore - a.opportunityScore)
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
        <PageHeader
          title="Today's Focus"
          subtitle="The shortlist of what to work on — prioritized, not a wall of rows."
          actions={<SyncGscButton />}
        />
        {/* A client with no Search Console data yet can still have AI answers that changed. */}
        {projectId && <AiAlertsCard projectId={projectId} />}
        {projectId && <SpendAlertsCard projectId={projectId} />}
        {/* A read that failed is not "no data yet": say so, with a Retry, instead of asking for an import. */}
        <GscReadError projectId={projectId} ids={[activeSnapshotId, compareId]} />
        <EmptyState
          icon={LayoutDashboard}
          title="No data yet"
          description="Connect Search Console or import an export to see your KPIs and prioritized opportunities."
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
            ? `${activeLabel} vs ${compareLabel}. Click any item to open its detail.`
            : isRangeId(activeSnapshotId)
              ? `${activeLabel}. Pick a shorter range to compare it with the period before.`
              : "Import a second snapshot to unlock trends and decay detection."
        }
        actions={<SyncGscButton />}
      />

      <GscReadError projectId={projectId} ids={[activeSnapshotId, compareId]} />

      {/* Above the KPIs, because a compromised site makes every number below
          it meaningless — and because the last one went unnoticed for eight
          months while these same cards were being read every week. Renders
          nothing at all when there is nothing to say. */}
      {projectId && <SiteIntegrityCard projectId={projectId} snapshotId={activeSnapshotId ?? undefined} />}

      {/* Paid links and PR placements the weekly re-check says need a look. Nothing when there is nothing. */}
      {projectId && <PlacementAlertsCard projectId={projectId} />}

      {/* AI answers that stopped naming the client (or started), from the AI tracker. Nothing when tracking is off or nothing changed. */}
      {projectId && <AiAlertsCard projectId={projectId} />}

      {/* What DataForSEO charged over what RankLens expected (Costs → DataForSEO spend). Nothing when there is nothing. */}
      {projectId && <SpendAlertsCard projectId={projectId} />}

      {/* KPI cards */}
      {/* CTR is a KPI like the other three, with its own trend and change —
          it used to be a line of loose text under the cards. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Clicks" value={totals.clicks} prev={prevTotals?.clicks} spark={series.clicks} sparkLabels={series.days} format={fmtInt} />
        <KpiCard
          label="Impressions"
          value={totals.impressions}
          prev={prevTotals?.impressions}
          spark={series.impressions}
          sparkLabels={series.days}
          format={fmtInt}
        />
        <KpiCard label="CTR" value={totals.ctr} prev={prevTotals?.ctr} spark={series.ctr} sparkLabels={series.days} format={fmtPct} />
        <KpiCard
          label="Avg. position"
          value={totals.position}
          prev={prevTotals?.position}
          spark={series.position}
          sparkLabels={series.days}
          lowerIsBetter
          format={fmtPos}
        />
      </div>

      {dates && dates.length > 1 && <PerformanceChart projectId={projectId} dates={dates} />}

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

      {/* Audience: devices + countries (when present) */}
      {((devices && devices.length > 0) || (countries && countries.length > 0)) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {devices && devices.length > 0 && (
            <Card className="p-5">
              <h3 className="mb-3 text-sm font-semibold">Devices</h3>
              {(() => {
                const total = devices.reduce((s, d) => s + d.clicks, 0) || 1;
                return [...devices]
                  .sort((a, b) => b.clicks - a.clicks)
                  .map((d) => {
                    const share = (d.clicks / total) * 100;
                    return (
                      <div key={d.device} className="mb-2 last:mb-0">
                        <div className="mb-0.5 flex items-center justify-between text-xs">
                          <span className="font-medium capitalize">{d.device.toLowerCase()}</span>
                          <span className="text-muted-foreground">
                            {fmtInt(d.clicks)} clk · {fmtPct(d.ctr)} · pos {fmtPos(d.position)}
                          </span>
                        </div>
                        <Tip
                          className="h-2 w-full overflow-hidden rounded-full bg-secondary"
                          label={`${d.device.toLowerCase()}: ${shareText(d.clicks, total, "click")}`}
                          tip={{
                            title: d.device.charAt(0) + d.device.slice(1).toLowerCase(),
                            rows: [
                              { label: "Clicks", value: shareText(d.clicks, total, "click"), swatchClass: "bg-primary", strong: true },
                              { label: "CTR", value: fmtPct(d.ctr) },
                              { label: "Avg. position", value: fmtPos(d.position) },
                            ],
                          }}
                        >
                          <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
                        </Tip>
                      </div>
                    );
                  });
              })()}
            </Card>
          )}
          {countries && countries.length > 0 && (
            <Card className="p-5">
              <h3 className="mb-3 text-sm font-semibold">Top countries</h3>
              <div className="space-y-1.5">
                {[...countries]
                  .sort((a, b) => b.clicks - a.clicks)
                  .slice(0, 6)
                  .map((c) => (
                    <div key={c.country} className="flex items-center justify-between text-sm">
                      <span className="uppercase">{c.country}</span>
                      <span className="text-xs text-muted-foreground">
                        {fmtInt(c.clicks)} clk · {fmtInt(c.impressions)} impr · pos {fmtPos(c.position)}
                      </span>
                    </div>
                  ))}
              </div>
            </Card>
          )}
        </div>
      )}
    </ScrollView>
  );
}
