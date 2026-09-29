// ---------------------------------------------------------------------------
// The Local grid, wired to live app data — same shape as useScoredQueries()
// (src/lib/useData.ts:304): reads the active range's rows, memoizes the
// (pure) computation over them. buildLocalGrid() itself is shared, unchanged,
// with the MCP's local_grid tool.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useRows } from "@/lib/gsc/live";
import { useProjectSnapshots, resolveCompareId } from "@/lib/useData";
import { deriveBrandTerms, makeBrandMatcher } from "@/lib/engine/enrich";
import { stateAbbr } from "@/lib/geo/usStates";
import { buildLocalGrid, type LocalGridReport } from "@/lib/local/grid";
import { deriveOurPages } from "@/lib/local/ourPages";
import { useGazetteer } from "@/lib/local/useGazetteer";

export function useLocalGrid(
  projectId: string | null,
  activeSnapshotId: string | null,
  compareSnapshotId: string | null,
  minImpressions?: number,
): LocalGridReport | null {
  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const currentRows = useRows("queries", activeSnapshotId);
  const prevRows = useRows("queries", compareId);
  const queryPageRows = useRows("queryPages", activeSnapshotId);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const servicePages = useLiveQuery(() => (projectId ? db.servicePage.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const sitePages = useLiveQuery(() => (projectId ? db.sitePage.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const clientState = stateAbbr(project?.business?.addressRegion);
  const gazetteer = useGazetteer(clientState || undefined);

  return React.useMemo(() => {
    if (!currentRows || !project) return null;
    const services = servicePages.filter((s) => s.name).map((s) => ({ name: s.name, synonyms: s.synonyms?.length ? s.synonyms : [s.name] }));
    const curatedPlaces = (
      project.localPlaces?.length ? project.localPlaces : (project.cities ?? []).map((name) => ({ name, region: clientState }))
    )
      .filter((c) => c.name)
      .map((c) => ({ name: c.name, region: (c.region || "").toUpperCase() || undefined }));
    const ourPages = deriveOurPages(
      sitePages.map((p) => ({ url: p.url, kind: p.kind })),
      services,
      curatedPlaces.map((c) => ({ name: c.name, region: c.region ?? "" })),
    );
    const brandTerms = project.brandTerms !== undefined ? project.brandTerms : deriveBrandTerms(project.name, project.client);
    return buildLocalGrid(currentRows, prevRows ?? [], queryPageRows ?? [], ourPages, {
      curatedPlaces,
      gazetteer,
      clientState: clientState || undefined,
      services,
      competitorMatcher: makeBrandMatcher(project.competitorNames ?? []),
      brandMatcher: makeBrandMatcher(brandTerms),
      minImpressions,
    });
  }, [currentRows, prevRows, queryPageRows, project, servicePages, sitePages, gazetteer, clientState, minImpressions]);
}
