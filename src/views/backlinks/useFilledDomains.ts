// The client's referring domains with the paid Ahrefs checks merged in for DISPLAY (DR, traffic and when each was checked live), as the
// Domains tab shows them. Shared with Links to a page (2026-10-16: "it should be on the links to a page tab as well, so I don't have to
// go back to the Domains tab"), so a site's numbers are the same on both.
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { DomainEntity } from "@/lib/backlinks/types";
import { fillMetricGaps, indexMetricRows } from "@/lib/metricsCache";
import { useDomainEntities } from "@/lib/useBacklinks";

export function useFilledDomains(projectId: string): DomainEntity[] {
  const rawDomains = useDomainEntities(projectId);
  /**
   * Every stored metric row, live-queried so a check that just finished lands in
   * the table without a reload.
   *
   * Read unfiltered rather than by host: this view holds every referring domain
   * for the project (1,067 for NVS Customs), so `.where("host").anyOf(...)` over
   * a thousand hosts is more work than one scan, and every row is needed anyway.
   */
  const metricRows = useLiveQuery(() => db.domainMetricsResult.toArray(), []) ?? [];
  /** Paid results merged in for DISPLAY only — see fillMetricGaps() for why. */
  return React.useMemo(
    () =>
      fillMetricGaps(
        rawDomains,
        indexMetricRows(metricRows),
        (d) => ({ host: d.displayHost || d.domainKey, dr: d.bestDomainRating, traffic: d.domainTraffic }),
        (d, fill) => ({
          ...d,
          ...(fill.dr ? { bestDomainRating: fill.dr.value, drLive: fill.dr.liveAt } : {}),
          ...(fill.traffic ? { domainTraffic: fill.traffic.value, trafficLive: fill.traffic.liveAt } : {}),
        }),
      ) as DomainEntity[],
    [rawDomains, metricRows],
  );
}
