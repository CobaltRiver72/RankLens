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
import { LOCAL_MODIFIER_WORDS } from "@/lib/local/modifiers";
import { buildLocalGrid, type LocalGridReport } from "@/lib/local/grid";
import { deriveOurPages, deriveServiceAreaPlaces } from "@/lib/local/ourPages";
import { inferClientState } from "@/lib/local/inferState";
import { useGazetteer } from "@/lib/local/useGazetteer";
import { pickNichePack } from "@/lib/local/nichePacks";
import { deriveServicesFromPages } from "@/lib/local/deriveServices";
import { makeExcluder } from "@/lib/exclude";

/** The grid, and why the place list is missing when it is (see useGazetteer). */
export type LocalGridView = LocalGridReport & {
  placesError: string | null;
  retryPlaces: () => void;
  /** The cities the client targets now: its own list (Client → Local places, else its city list) and every city its site has a page for. */
  targetPlaces: TargetPlace[];
};
export interface TargetPlace {
  name: string;
  region?: string;
  /** "list": on the client's list; "site": a city the website has its own page for. */
  from: "list" | "site";
}

export function useLocalGrid(
  projectId: string | null,
  activeSnapshotId: string | null,
  compareSnapshotId: string | null,
  minImpressions?: number,
): LocalGridView | null {
  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const currentRows = useRows("queries", activeSnapshotId);
  const prevRows = useRows("queries", compareId);
  const queryPageRows = useRows("queryPages", activeSnapshotId);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const servicePages = useLiveQuery(() => (projectId ? db.servicePage.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const sitePages = useLiveQuery(() => (projectId ? db.sitePage.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const addressState = stateAbbr(project?.business?.addressRegion);
  // "" (no address on file) fetches the whole gazetteer — see useGazetteer.ts
  // — which is also exactly what inferring the state below needs to run on.
  const { map: gazetteer, error: placesError, retry: retryPlaces } = useGazetteer(addressState || undefined);

  const report = React.useMemo(() => {
    if (!currentRows || !project) return null;
    // Exclusions "hide from every view": an excluded page's rows leave the grid, and so does a keyword whose every ranking page
    // is excluded (the rule the Keywords list uses). Local demand counted them, so a hacked site's spam searches showed as demand.
    const ex = makeExcluder(project);
    let rows = currentRows;
    let prev = prevRows ?? [];
    let joined = queryPageRows ?? [];
    if (ex.active) {
      const byQuery = new Map<string, { total: number; excl: number }>();
      for (const r of joined) {
        const e = byQuery.get(r.query) ?? { total: 0, excl: 0 };
        e.total++;
        if (ex.isExcluded(r.page)) e.excl++;
        byQuery.set(r.query, e);
      }
      const hidden = new Set([...byQuery].filter(([, c]) => c.total > 0 && c.excl === c.total).map(([q]) => q));
      rows = rows.filter((r) => !hidden.has(r.query));
      prev = prev.filter((r) => !hidden.has(r.query));
      joined = joined.filter((r) => !ex.isExcluded(r.page));
    }
    const sitePageRows = sitePages.map((p) => ({ url: p.url, kind: p.kind }));

    // Services: the operator's own confirmed ServicePage rows always win on a
    // name collision; everything else is derived straight from the client's
    // own service pages (round-6 rule: zero manual setup), each enriched with
    // a matching niche pack's full synonym list.
    const manualServices = servicePages.filter((s) => s.name).map((s) => ({ name: s.name, synonyms: s.synonyms?.length ? s.synonyms : [s.name] }));
    const nichePack = pickNichePack(sitePageRows, rows);
    const autoServices = deriveServicesFromPages(sitePageRows, nichePack);
    const seenServiceNames = new Set(manualServices.map((s) => s.name.toLowerCase()));
    const services = [...manualServices, ...autoServices.filter((s) => !seenServiceNames.has(s.name.toLowerCase()))];
    const serviceSynonymWords = new Set(services.flatMap((s) => s.synonyms.flatMap((syn) => syn.toLowerCase().split(/\s+/).filter(Boolean))));

    // No address on file (the common case — round-5 report): infer the
    // client's own state from its city-page URLs, else from where its own
    // local demand actually clusters. Never overrides a real address.
    const clientState = addressState || inferClientState(sitePageRows, rows, gazetteer, serviceSynonymWords, LOCAL_MODIFIER_WORDS) || "";

    // Curated places: the new, richer list when the operator has filled it
    // in (LocalPlacesDialog), the older plain `cities` list, AND every place
    // named by one of the client's own city pages (round-5 rule 6 — a page
    // for a city is real evidence the business serves it, whether or not
    // anyone has ever added that city to a curated list by hand).
    const manualPlaces = (
      project.localPlaces?.length ? project.localPlaces : (project.cities ?? []).map((name) => ({ name, region: clientState }))
    )
      .filter((c) => c.name)
      .map((c) => ({ name: c.name, region: (c.region || "").toUpperCase() || undefined }));
    const autoPlaces = deriveServiceAreaPlaces(sitePageRows, gazetteer, clientState || undefined);
    const seen = new Set(manualPlaces.map((c) => `${c.name.toLowerCase()}|${(c.region || "").toLowerCase()}`));
    const curatedPlaces = [...manualPlaces, ...autoPlaces.filter((c) => !seen.has(`${c.name.toLowerCase()}|${(c.region ?? "").toLowerCase()}`))];

    const ourPages = deriveOurPages(
      sitePageRows,
      services,
      curatedPlaces.map((c) => ({ name: c.name, region: c.region ?? "" })),
    );
    const brandTerms = project.brandTerms !== undefined ? project.brandTerms : deriveBrandTerms(project.name, project.client);
    const targetPlaces: TargetPlace[] = [
      ...manualPlaces.map((c) => ({ name: c.name, region: c.region, from: "list" as const })),
      ...autoPlaces.filter((c) => !seen.has(`${c.name.toLowerCase()}|${(c.region ?? "").toLowerCase()}`)).map((c) => ({ name: c.name, region: c.region || undefined, from: "site" as const })),
    ];
    const grid = buildLocalGrid(rows, prev, joined, ourPages, {
      curatedPlaces,
      gazetteer,
      clientState: clientState || undefined,
      services,
      competitorMatcher: makeBrandMatcher(project.competitorNames ?? []),
      brandMatcher: makeBrandMatcher(brandTerms),
      minImpressions,
    });
    return { ...grid, targetPlaces };
  }, [currentRows, prevRows, queryPageRows, project, servicePages, sitePages, gazetteer, addressState, minImpressions]);
  return React.useMemo(() => (report ? { ...report, placesError, retryPlaces } : null), [report, placesError, retryPlaces]);
}
