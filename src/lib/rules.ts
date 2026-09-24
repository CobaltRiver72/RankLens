import { db, type Project } from "@/lib/db";
import { deriveBrandTerms, makeBrandMatcher, enrichQuery } from "@/lib/engine/enrich";

export interface ProjectRules {
  brandTerms: string[];
  services: string[];
  cities: string[];
}

/** Effective enrichment rules: explicit project rules, falling back to derived brand terms. */
export function rulesFor(p?: Partial<Project>): ProjectRules {
  return {
    brandTerms: p?.brandTerms?.length ? p.brandTerms : deriveBrandTerms(p?.name, p?.client),
    services: p?.serviceTerms ?? [],
    cities: p?.cities ?? [],
  };
}

export async function setEnrichmentRules(
  id: string,
  rules: { brandTerms?: string[]; serviceTerms?: string[]; cities?: string[] },
): Promise<void> {
  await db.project.update(id, { ...rules, updatedAt: Date.now() });
  // Live ranges classify keywords on the way out; drop the cached answers so
  // the next read uses the new rules. Dynamic: live.ts imports this file.
  void import("@/lib/gsc/live").then((m) => m.invalidateLive(id));
}

/**
 * Recompute branded / intent / geo / modifier for every keyword row in a project
 * using the current rules, so existing snapshots reflect edited rules immediately.
 */
export async function reEnrichProject(project: Project): Promise<number> {
  const rules = rulesFor(project);
  const isBranded = makeBrandMatcher(rules.brandTerms);
  const rows = await db.queryRow.where("projectId").equals(project.id).toArray();
  const updated = rows.map((r) => {
    const e = enrichQuery(r.query, isBranded(r.query), { cities: rules.cities, services: rules.services });
    return { ...r, branded: e.branded, intent: e.intent, geo: e.geo, modifier: e.modifier };
  });
  const CHUNK = 2000;
  for (let i = 0; i < updated.length; i += CHUNK) {
    await db.queryRow.bulkPut(updated.slice(i, i + CHUNK));
  }
  return updated.length;
}
