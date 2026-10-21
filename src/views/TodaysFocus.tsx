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
import { StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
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
import { Ga4AlertsCard, Ga4Focus } from "@/views/ga4/FocusLeads";

// Search Console names a country by its three-letter code ("usa"); a file export may give two letters or the name. A name is shown
// as it is; a code becomes the country's name, and one this list does not know stays as the code.
const ALPHA3 =
  "USA:US GBR:GB CAN:CA AUS:AU IND:IN DEU:DE FRA:FR ESP:ES ITA:IT NLD:NL BRA:BR MEX:MX JPN:JP CHN:CN IRL:IE NZL:NZ ZAF:ZA SGP:SG ARE:AE SAU:SA PHL:PH PAK:PK NGA:NG KEN:KE POL:PL SWE:SE NOR:NO DNK:DK FIN:FI CHE:CH AUT:AT BEL:BE PRT:PT RUS:RU TUR:TR KOR:KR IDN:ID MYS:MY THA:TH VNM:VN ARG:AR COL:CO CHL:CL PER:PE ISR:IL EGY:EG UKR:UA ROU:RO CZE:CZ GRC:GR HKG:HK TWN:TW BGD:BD LKA:LK";
const ALPHA2_OF = new Map(ALPHA3.split(" ").map((p) => p.split(":") as [string, string]));
const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();
function countryName(code: string): string {
  const c = code.trim();
  const two = /^[A-Za-z]{2}$/.test(c) ? c.toUpperCase() : /^[A-Za-z]{3}$/.test(c) ? ALPHA2_OF.get(c.toUpperCase()) : undefined;
  if (!two) return /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : c;
  try {
    return regionNames?.of(two) ?? two;
  } catch {
    return two;
  }
}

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
          secondary: <span className="text-bad">{fmtInt(r.deltaClicks ?? 0)}</span>,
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
          secondary: <span>{fmtInt(r.impressions)} impressions</span>,
        })),
    [scored],
  );

  // `totals` is null both while the numbers are being read and when there are none: only the second is "no data yet".
  const reading = !!activeSnapshotId && dates === undefined;
  if (!activeSnapshotId || !totals) {
    return (
      <ScrollView>
        <PageHeader title="Today's Focus" subtitle="The few things most worth your time today." actions={<SyncGscButton />} />
        {/* A client with no Search Console data yet can still have AI answers that changed. */}
        {projectId && <AiAlertsCard projectId={projectId} />}
        {projectId && <SpendAlertsCard projectId={projectId} />}
        {projectId && <Ga4AlertsCard projectId={projectId} />}
        {/* A read that failed is not "no data yet": say so, with a Retry, instead of asking for an import. */}
        <GscReadError projectId={projectId} ids={[activeSnapshotId, compareId]} />
        {reading ? (
          <TableFrame rows={0} loading>
            {null}
          </TableFrame>
        ) : (
          <EmptyState
            icon={LayoutDashboard}
            title="No data yet"
            description="Connect Search Console or import a file to see your numbers and what to work on."
            action={
              <Button onClick={() => setView("imports")}>
                <Upload aria-hidden /> Import data
              </Button>
            }
          />
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Today's Focus"
        subtitle={
          compareLabel
            ? `${activeLabel} compared with ${compareLabel}.`
            : isRangeId(activeSnapshotId)
              ? `${activeLabel}. Pick a shorter range to see what changed.`
              : "Import a second snapshot to see what changed."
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

      {/* Google Analytics: tracking or leads that stopped, sync trouble. Nothing for a client without Analytics or with nothing to say. */}
      {projectId && <Ga4AlertsCard projectId={projectId} />}

      {/* KPI cards */}
      {/* CTR is a KPI like the other three, with its own trend and change —
          it used to be a line of loose text under the cards. */}
      <StatGrid cols={4}>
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
      </StatGrid>

      {dates && dates.length > 1 && <PerformanceChart projectId={projectId} dates={dates} />}

      {/* What happened after the click (Google Analytics): leads from Google, the pages that bring them, clicks but no leads. Absent without Analytics. */}
      {projectId && <Ga4Focus projectId={projectId} />}

      {/* Action cards */}
      <div className="grid items-stretch gap-3 lg:grid-cols-3">
        <ActionCard
          icon={Target}
          title="Top quick wins"
          hint="Striking distance, most upside"
          accent="text-good"
          items={quickWins}
          emptyText="No striking-distance opportunities found."
          onItemClick={(v) => open({ kind: "keyword", value: v })}
          onViewAll={() => setView("keywords", { preset: "quickwins" })}
        />
        <ActionCard
          icon={TrendingDown}
          title="Decaying"
          hint="Lost clicks vs previous snapshot"
          accent="text-bad"
          items={decaying}
          emptyText={compareId ? "Nothing is decaying — nice." : "Import a second snapshot to see decay."}
          onItemClick={(v) => open({ kind: "keyword", value: v })}
          onViewAll={() => setView("keywords", { preset: "decaying" })}
        />
        <ActionCard
          icon={EyeOff}
          title="Zero-click demand"
          hint="High impressions, ~no clicks"
          accent="text-warning"
          items={zeroClick}
          emptyText="No high-impression zero-click queries."
          onItemClick={(v) => open({ kind: "keyword", value: v })}
          onViewAll={() => setView("keywords", { preset: "zeroclick" })}
        />
      </div>

      {/* Audience: devices + countries (when present) */}
      {((devices && devices.length > 0) || (countries && countries.length > 0)) && (
        <div className="grid items-stretch gap-3 lg:grid-cols-2">
          {devices && devices.length > 0 && (
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-semibold">Devices</h3>
              {(() => {
                const total = devices.reduce((s, d) => s + d.clicks, 0) || 1;
                return [...devices]
                  .sort((a, b) => b.clicks - a.clicks)
                  .map((d) => {
                    const share = (d.clicks / total) * 100;
                    return (
                      <div key={d.device} className="mb-2 last:mb-0">
                        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
                          <span className="min-w-0 font-medium capitalize">{d.device.toLowerCase()}</span>
                          <span className="min-w-0 text-muted-foreground">
                            {fmtInt(d.clicks)} clicks · {fmtPct(d.ctr)} CTR · position {fmtPos(d.position)}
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
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-semibold">Top countries</h3>
              <div className="space-y-2">
                {[...countries]
                  .sort((a, b) => b.clicks - a.clicks)
                  .slice(0, 6)
                  .map((c) => (
                    <div key={c.country} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <span className="min-w-0 truncate" title={countryName(c.country)}>
                        {countryName(c.country)}
                      </span>
                      <span className="min-w-0 text-xs text-muted-foreground">
                        {fmtInt(c.clicks)} clicks · {fmtInt(c.impressions)} impressions · position {fmtPos(c.position)}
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
