// Position over time, one chart: Search Console's daily average, Google on a computer and on a phone, the Google Maps position, and the notes
// (a line and a dot per note day; click one for "What changed after"). The period follows the report period picker. The chart is the SERP
// Tracker's own (src/views/rank/PositionChart.tsx) with the Maps line added; this part reads what it draws from.

import * as React from "react";
import type { Project } from "@/lib/db";
import { keywordHistory, type LiveClient } from "@/lib/gsc/live";
import { projectDomain } from "@/lib/projectDomain";
import { rosterKey } from "@/lib/rank/types";
import { mapsIdentity, mapsPositionRead } from "@/lib/rank/mapsPosition";
import { PositionChart, type ChartPoint, type ScDay } from "@/views/rank/PositionChart";
import { InfoTip } from "@/components/ui/setting-row";
import { useAppState } from "@/store/appState";
import { Part } from "./Part";
import type { KeywordReads } from "./useKeywordReads";
import type { Period } from "./period";
import { useRead } from "./useRead";

/** The keyword's daily Search Console series over the period (position, clicks, impressions), from the stored days. */
export function useScSeries(client: LiveClient | null, query: string, period: Period | null) {
  const key = rosterKey(query);
  const on = !!client?.gscProperty && !!period;
  return useRead(on ? () => keywordHistory(client!, key, period!.start, period!.end).then((h) => h.series.map((d): ScDay => ({ date: d.date, position: d.position, clicks: d.clicks, impressions: d.impressions }))) : null, `sc|${client?.clientId ?? ""}|${key}|${period?.start ?? ""}|${period?.end ?? ""}`);
}

export function PositionOverTime({ project, query, reads, sc, period }: { project: Project; query: string; reads: KeywordReads; sc: ReturnType<typeof useScSeries>; period: Period | null }) {
  const { setView } = useAppState();
  const own = projectDomain(project);
  // The period's start bounds the checks; its end does not: Search Console's last days are settled three days late, and the newest Google checks are
  // the ones to see (the Search Console line ends where its data does).
  const from = period ? Date.parse(`${period.start}T00:00:00Z`) : -Infinity;
  const inPeriod = (at: number) => at >= from;
  const google = React.useMemo<ChartPoint[]>(
    () =>
      (reads.points.data ?? []).flatMap((pt) => {
        const position = own ? pt.positions[own] : undefined;
        return typeof position === "number" && inPeriod(pt.checkedAt) ? [{ at: pt.checkedAt, position, location: pt.location, device: pt.device === "mobile" ? "phone" : "computer" }] : [];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reads.points.data, own, from],
  );
  const maps = React.useMemo<ChartPoint[]>(() => {
    const id = mapsIdentity(project, own);
    return (reads.mapsHistory.data ?? []).flatMap((c) => {
      const r = mapsPositionRead({ items: c.items, depth: c.depth, checkedAt: c.checkedAt }, id);
      return r?.position != null && inPeriod(c.checkedAt) ? [{ at: c.checkedAt, position: r.position, location: c.location, device: c.device === "mobile" ? "phone" : "computer" }] : [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads.mapsHistory.data, project, own, from]);
  const scDays = (sc.data ?? []).filter((d) => d.position > 0);
  return (
    <Part
      id="chart"
      title="Position over time"
      description={
        <>
          Search Console over the report period, Google and Maps checks to the newest.{" "}
          <InfoTip>
            Search Console's number is an average over every search that showed this keyword's page. A Google check is where the client stood in one search, at one place, on one device (a computer and a phone are two lines). Maps is the client's place on Google Maps, 1 to 100.
            {period ? ` Search Console: ${period.start} to ${period.end}.` : ""}
          </InfoTip>
        </>
      }
      what="the positions over time"
      reads={[sc, reads.points, reads.mapsHistory]}
    >
      <PositionChart searchConsole={scDays} google={google} maps={maps} onGoogleClick={() => setView("serp", { search: query })} chartId="keyword-page-position" keyword={query} />
    </Part>
  );
}
