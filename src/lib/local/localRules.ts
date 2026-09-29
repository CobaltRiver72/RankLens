import { db, type LocalPlace } from "@/lib/db";

/** Save the Local grid's curated place list — see Project.localPlaces. Distinct from setEnrichmentRules()'s `cities`, which keeps feeding the legacy geo stamp. */
export async function setLocalPlaces(id: string, places: LocalPlace[]): Promise<void> {
  await db.project.update(id, { localPlaces: places, updatedAt: Date.now() });
}

/** Save the competitor-name exclude list — see Project.competitorNames. */
export async function setCompetitorNames(id: string, names: string[]): Promise<void> {
  await db.project.update(id, { competitorNames: names, updatedAt: Date.now() });
}
