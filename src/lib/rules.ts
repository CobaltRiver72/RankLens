import { identityClassifier, approvedNames } from "./identity/classifier.ts";
import { db, type Project } from "@/lib/db";
import { enrichQuery } from "@/lib/engine/enrich";

export interface ProjectRules {
  brandTerms: string[];
  services: string[];
  cities: string[];
}

/**
 * Effective enrichment rules: explicit project rules, falling back to derived
 * brand terms only when none were EVER saved. `[]` is a choice — "this client
 * has no brand searches worth flagging" — and used to be read as "unset", so
 * clearing the list re-derived the very term the user had just removed.
 */
export function rulesFor(p?: Partial<Project>): ProjectRules {
  return {
    brandTerms: p?.brandTerms !== undefined ? p.brandTerms : approvedNames({name:p?.name,domain:p?.domain??p?.client,business:p?.business,aiAliases:p?.aiAliases}),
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
 * Returns how many rows actually changed.
 *
 * One transaction, like writeParsedSnapshot. The chunks used to be separate
 * writes, so every 2,000 rows re-fired every live query on the table (the open
 * Keywords view re-read its whole snapshot per chunk), and a failure half-way
 * left the project tagged by two rule sets at once. Rows whose tags did not
 * change are not rewritten at all — for a one-word edit that is nearly all.
 */
export async function reEnrichProject(project: Project): Promise<number> {
  const rules = rulesFor(project);
  const classify=identityClassifier({...project,brandTerms:rules.brandTerms});
  const isBranded=(q:string)=>classify(q)==="brand";
  const opts = { cities: rules.cities, services: rules.services };
  return db.transaction("rw", db.queryRow, async () => {
    const rows = await db.queryRow.where("projectId").equals(project.id).toArray();
    const updated: typeof rows = [];
    for (const r of rows) {
      const e = enrichQuery(r.query, isBranded(r.query), opts);
      if (r.branded === e.branded && r.intent === e.intent && r.geo === e.geo && r.modifier === e.modifier) continue;
      updated.push({ ...r, branded: e.branded, intent: e.intent, geo: e.geo, modifier: e.modifier });
    }
    const CHUNK = 2000;
    for (let i = 0; i < updated.length; i += CHUNK) {
      await db.queryRow.bulkPut(updated.slice(i, i + CHUNK));
    }
    return updated.length;
  });
}
