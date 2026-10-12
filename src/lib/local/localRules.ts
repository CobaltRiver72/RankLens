import { db, type LocalPlace } from "@/lib/db";

/**
 * The place list as the Local grid actually reads it: the curated list when it has entries, else the older plain `cities`
 * list (see useLocalGrid). Anything that ADDS to the list has to start from this, not from `localPlaces` alone — a client
 * whose places live only in `cities` has an empty `localPlaces`, and saving [one new place] over it replaced all of them.
 */
export function effectiveLocalPlaces(project: { localPlaces?: LocalPlace[]; cities?: string[] } | undefined): LocalPlace[] {
  if (project?.localPlaces?.length) return project.localPlaces;
  return (project?.cities ?? [])
    .filter((c) => c && c.trim())
    .map((name) => ({ name: name.trim(), region: "", source: "manual" as const, addedAt: Date.now() }));
}

/** Add one place to the project's list, from the list the grid is really using, once (no duplicate of a place already there). */
export async function addLocalPlace(id: string, place: { name: string; region?: string }): Promise<void> {
  await db.transaction("rw", db.project, async () => {
    const project = await db.project.get(id);
    const existing = effectiveLocalPlaces(project);
    const region = (place.region ?? "").trim().toUpperCase();
    const same = (p: LocalPlace) => p.name.trim().toLowerCase() === place.name.trim().toLowerCase() && (p.region || "").toUpperCase() === region;
    if (existing.some(same)) return;
    await db.project.update(id, { localPlaces: [...existing, { name: place.name.trim(), region, source: "manual", addedAt: Date.now() }], updatedAt: Date.now() });
  });
}

/** Save the Local grid's curated place list — see Project.localPlaces. Distinct from setEnrichmentRules()'s `cities`, which keeps feeding the legacy geo stamp. */
export async function setLocalPlaces(id: string, places: LocalPlace[]): Promise<void> {
  await db.project.update(id, { localPlaces: places, updatedAt: Date.now() });
}

/** Save the competitor-name exclude list — see Project.competitorNames. */
export async function setCompetitorNames(id: string, names: string[]): Promise<void> {
  await db.project.update(id, { competitorNames: names, updatedAt: Date.now() });
}
