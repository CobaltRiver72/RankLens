// Choosing a recommended competitor (docs/PROMPT-COMP-RECOMMEND.md): the owner's own click, never automatic. It is the Competitors page's existing "Choose",
// for the two things a recommended business can be:
//   its organic SITE     adds the domain to the client's competitor list and to every active keyword it appears on (at most 10 per keyword);
//   its Google LISTING   adds the map-pack business (by its cid) to the keywords it appears on (at most MAX_MAP_COMPETITORS per keyword), what GBP tracking reads.
// Free, and undone by removing it from the keyword's competitors. Reads and writes this browser's vault (the same store the Choose button writes).

import { db, type Project } from "@/lib/db";
import { projectDomain } from "@/lib/projectDomain";
import { withCompetitors } from "@/lib/rank/competitors";
import { MAX_MAP_COMPETITORS, withMapCompetitors } from "@/lib/rank/mapCompetitors";
import { rosterKey } from "@/lib/rank/types";
import { clientCid } from "@/lib/client/listingId";

export interface ChoiceTarget {
  name: string;
  /** "site": add `domain`; "listing": add the Google listing `cid`. */
  kind: "site" | "listing";
  domain: string | null;
  cid: string | null;
  /** The keywords (as the roster keys them) it appears on: where it is added. */
  keywords: readonly string[];
}

export interface ChoiceResult {
  /** Competitors added across all keywords (a site on three keywords counts three). */
  added: number;
  /** Targets that could not be added, with why. */
  problems: string[];
}

const identityOf = (p: Project) => ({ domain: projectDomain(p) ?? null, names: [p.business?.gmbName, p.business?.legalName, p.name].filter(Boolean) as string[], cid: clientCid(p) });

export async function chooseTargets(project: Project, targets: readonly ChoiceTarget[]): Promise<ChoiceResult> {
  const own = projectDomain(project);
  const problems: string[] = [];
  let added = 0;
  const now = Date.now();
  await db.transaction("rw", db.trackedKeyword, db.project, async () => {
    const rows = await db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray();
    const fresh = (await db.project.get(project.id)) ?? project;
    let known = fresh.competitorDomains ?? [];
    let changed = false;
    for (const t of targets) {
      const on = new Set(t.keywords);
      try {
        if (t.kind === "site" && t.domain) {
          for (const k of rows.filter((x) => on.has(rosterKey(x.query)))) {
            const have = (k.competitors ?? []).map((c) => c.domain);
            if (have.includes(t.domain) || have.length >= 10) continue;
            const competitors = withCompetitors(k.competitors, [...have, t.domain], "user", now, own);
            await db.trackedKeyword.update(k.id, { competitors, updatedAt: now });
            k.competitors = competitors;
            added++;
          }
          if (!known.includes(t.domain)) {
            known = [...known, t.domain];
            changed = true;
          }
        } else if (t.kind === "listing" && t.cid) {
          for (const k of rows.filter((x) => on.has(rosterKey(x.query)))) {
            const have = k.mapCompetitors ?? [];
            if (have.some((c) => c.cid === t.cid) || have.length >= MAX_MAP_COMPETITORS) continue;
            const mapCompetitors = withMapCompetitors(have, [...have.map((c) => ({ cid: c.cid, name: c.name, domain: c.domain })), { cid: t.cid, name: t.name, domain: t.domain ?? undefined }], "user", now, identityOf(fresh));
            await db.trackedKeyword.update(k.id, { mapCompetitors, updatedAt: now });
            k.mapCompetitors = mapCompetitors;
            added++;
          }
        }
      } catch (e) {
        problems.push(`${t.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (changed) await db.project.update(project.id, { competitorDomains: known, updatedAt: now });
  });
  return { added, problems };
}
