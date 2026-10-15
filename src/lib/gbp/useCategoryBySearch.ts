// The category-by-search read for the app (src/lib/gbp/categoryBySearch.ts): the client's tracked keywords and services from the browser
// database, the newest good Google Maps check of each from the market store. Free: no new Google call.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project } from "@/lib/db";
import { latestMapsChecks } from "@/lib/market/client";
import { mapsIdentity } from "@/lib/rank/mapsPosition";
import { projectDomain } from "@/lib/projectDomain";
import { categoryBySearch, type CategoryBySearch, type CategoryCheck } from "./categoryBySearch";

export function useCategoryBySearch(project: Project | undefined): { data: CategoryBySearch | null; loading: boolean; error: string } {
  const id = project?.id;
  const keywords = useLiveQuery(() => (id ? db.trackedKeyword.where("projectId").equals(id).toArray() : []), [id]);
  const services = useLiveQuery(() => (id ? db.servicePage.where("projectId").equals(id).toArray() : []), [id]);
  const [checks, setChecks] = React.useState<CategoryCheck[] | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (!id) return;
    let live = true;
    setChecks(null);
    setError("");
    latestMapsChecks(id, 20).then(
      (cs) => live && setChecks(cs.map((c) => ({ keyword: c.keyword, location: c.location, checkedAt: c.checkedAt, items: c.items as never }))),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [id]);
  const saved = project?.business;
  const data = React.useMemo(() => {
    if (!project || !checks || !keywords || !services) return null;
    return categoryBySearch({
      checks,
      keywords,
      services,
      identity: mapsIdentity(project as never, projectDomain(project as never)),
      saved: { primary: saved?.gbpPrimaryCategory ?? null, additional: saved?.gbpAdditionalCategories ?? [] },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.name, saved?.gmbName, saved?.legalName, saved?.gbpPrimaryCategory, saved?.gbpAdditionalCategories, project?.homePoint?.cid, checks, keywords, services]);
  return { data, loading: !error && !data, error };
}
