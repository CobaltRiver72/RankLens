import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MapPin, Upload } from "lucide-react";
import { db } from "@/lib/db";
import { coreService } from "@/lib/engine/enrich";
import { hasPosition } from "@/lib/engine/ctrCurve";
import type { ScoredQuery } from "@/lib/engine/opportunities";
import { useProjectSnapshots, resolveCompareId, useScoredQueries, useExclusion } from "@/lib/useData";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PositionBadge } from "@/components/PositionBadge";
import { ScrollView } from "@/components/ViewContainer";
import { fmtInt, fmtPct } from "@/lib/utils";

interface CityAgg {
  geo: string;
  keywords: number;
  clicks: number;
  impressions: number;
  posW: number;
  w: number;
  opportunity: number;
}

function cityTerm(geo: string): string {
  return geo.split(",")[0].trim();
}

/**
 * The Keywords search for a drill-in, in quoted phrases, so the list holds
 * exactly the queries that contain them (see quotedPhrases in search.ts).
 * Unquoted, the typo-tolerant search let "keller" bring in "home seller tips"
 * and a service × city cell bring in every other city's queries for that
 * service. The city stays one phrase ("fort myers", "near me"); the service is
 * quoted word by word, because coreService() removes words from the MIDDLE of
 * a query ("ceramic coating cost keller" → "ceramic coating").
 */
function exactSearch(service: string | null, city: string): string {
  const words = service && service !== "(other)" ? service.split(/\s+/).filter(Boolean) : [];
  return [...words, city].map((w) => `"${w}"`).join(" ");
}

export function Locations() {
  const { projectId, activeSnapshotId, compareSnapshotId, setView } = useAppState();
  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const scored = useScoredQueries(activeSnapshotId, compareId);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const cityRules = project?.cities ?? [];
  const { isExcludedQuery } = useExclusion(projectId, activeSnapshotId);

  const located = React.useMemo(
    () => scored.filter((q) => q.geo && !isExcludedQuery(q.query)),
    [scored, isExcludedQuery],
  );

  const cities = React.useMemo(() => {
    const m = new Map<string, CityAgg>();
    for (const q of located) {
      const key = q.geo!;
      const a = m.get(key) ?? { geo: key, keywords: 0, clicks: 0, impressions: 0, posW: 0, w: 0, opportunity: 0 };
      a.keywords += 1;
      a.clicks += q.clicks;
      a.impressions += q.impressions;
      // A row with no position has nothing to add to the average (it was
      // counted as position 0, i.e. better than #1).
      if (hasPosition(q.position)) {
        const w = q.impressions > 0 ? q.impressions : 1;
        a.posW += q.position * w;
        a.w += w;
      }
      a.opportunity += q.opportunityScore;
      m.set(key, a);
    }
    return [...m.values()].sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions);
  }, [located]);

  // Service × City matrix (best position per cell).
  const matrix = React.useMemo(() => {
    const svcImpr = new Map<string, number>();
    const cityImpr = new Map<string, number>();
    const cell = new Map<string, { pos: number; clicks: number; q: ScoredQuery }>(); // key `${svc}|||${city}`
    for (const q of located) {
      const svc = coreService(q.query, cityRules);
      const city = q.geo!;
      svcImpr.set(svc, (svcImpr.get(svc) ?? 0) + q.impressions);
      cityImpr.set(city, (cityImpr.get(city) ?? 0) + q.impressions);
      const key = `${svc}|||${city}`;
      const cur = cell.get(key);
      // A missing position (0) is not the best one.
      const better = !cur || (hasPosition(q.position) && (!hasPosition(cur.pos) || q.position < cur.pos));
      if (better) cell.set(key, { pos: q.position, clicks: q.clicks, q });
    }
    const topServices = [...svcImpr.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map((e) => e[0]);
    const topCities = [...cityImpr.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map((e) => e[0]);
    return { topServices, topCities, cell };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [located, cityRules.join(",")]);

  if (!activeSnapshotId) {
    return (
      <ScrollView>
        <PageHeader title="Local" subtitle="Where you rank, city by city." />
        <EmptyState
          icon={MapPin}
          title="No data yet"
          description="Import or sync GSC data, then RankLens groups your local-intent keywords by city."
          action={<Button onClick={() => setView("imports")}><Upload className="h-4 w-4" /> Import data</Button>}
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Local"
        subtitle={`${fmtInt(located.length)} location keywords across ${cities.length} ${cities.length === 1 ? "city" : "cities"}. Click a city or cell to drill in.`}
      />

      {located.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No location keywords detected"
          description="No queries with a city, state, zip, or “near me” were found in this snapshot. Add your service areas under Local enrichment rules to catch more."
        />
      ) : (
        <>
          {/* By city */}
          <div>
            <h2 className="mb-2 text-sm font-semibold">By city</h2>
            <div className="overflow-hidden rounded-xl border bg-card shadow-soft">
              <div className="grid grid-cols-[1.4fr_repeat(5,minmax(0,1fr))] border-b px-4 py-2 text-xs font-medium text-muted-foreground">
                <span>City</span>
                <span className="text-right">Keywords</span>
                <span className="text-right">Clicks</span>
                <span className="text-right">Impr.</span>
                <span className="text-right">Avg pos</span>
                <span className="text-right">Opportunity</span>
              </div>
              {cities.map((c) => (
                <button
                  key={c.geo}
                  onClick={() => setView("keywords", { search: exactSearch(null, cityTerm(c.geo)) })}
                  className="grid w-full grid-cols-[1.4fr_repeat(5,minmax(0,1fr))] items-center border-b px-4 py-2.5 text-sm transition-colors last:border-0 hover:bg-accent"
                >
                  <span className="flex items-center gap-1.5 truncate font-medium capitalize">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> {c.geo}
                  </span>
                  <span className="text-right tabular-nums">{fmtInt(c.keywords)}</span>
                  <span className="text-right tabular-nums">{fmtInt(c.clicks)}</span>
                  <span className="text-right tabular-nums">{fmtInt(c.impressions)}</span>
                  <span className="flex justify-end">
                    <PositionBadge position={c.w > 0 ? c.posW / c.w : 0} />
                  </span>
                  <span className="text-right font-medium tabular-nums text-primary">+{fmtInt(c.opportunity)}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Service × City matrix */}
          {matrix.topServices.length > 0 && matrix.topCities.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-semibold">Service × City — best position</h2>
              <Card className="overflow-auto scrollbar-thin p-0">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="sticky left-0 bg-card px-3 py-2 text-left font-medium text-muted-foreground">Service</th>
                      {matrix.topCities.map((city) => (
                        <th key={city} className="px-3 py-2 text-center text-xs font-medium capitalize text-muted-foreground">
                          {city}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.topServices.map((svc) => (
                      <tr key={svc} className="border-b last:border-0">
                        <td className="sticky left-0 bg-card px-3 py-2 font-medium capitalize">{svc}</td>
                        {matrix.topCities.map((city) => {
                          const c = matrix.cell.get(`${svc}|||${city}`);
                          return (
                            <td key={city} className="px-3 py-2 text-center">
                              {c ? (
                                <button
                                  onClick={() => setView("keywords", { search: exactSearch(svc, cityTerm(city)) })}
                                  className="inline-flex"
                                  title={`${c.q.query} — ${fmtInt(c.clicks)} clicks, ${fmtPct(c.q.ctr)} CTR`}
                                >
                                  <PositionBadge position={c.pos} />
                                </button>
                              ) : (
                                <span className="text-muted-foreground">·</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <p className="mt-2 text-xs text-muted-foreground">
                Each cell is your best ranking position for that service in that city. Green ≤3 · blue 4–10 · amber 11–20 · red 20+.
              </p>
            </div>
          )}
        </>
      )}
    </ScrollView>
  );
}
