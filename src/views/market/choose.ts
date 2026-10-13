// "Choose" a suggested competitor from the Market page: the same write the Competitors screen makes (add the domain to the tracked
// keywords of that market, and to the client's chosen competitors). Local only; it spends nothing.

import { db, type Project } from "@/lib/db";
import { projectDomain } from "@/lib/projectDomain";
import { withCompetitors } from "@/lib/rank/competitors";
import { rosterKey } from "@/lib/rank/types";

export async function chooseCompetitorForMarket(project: Project, marketKeywords: readonly string[], domain: string): Promise<void> {
  const own = projectDomain(project);
  const want = new Set(marketKeywords.map(rosterKey));
  const now = Date.now();
  await db.transaction("rw", db.trackedKeyword, db.project, async () => {
    const keywords = await db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray();
    for (const k of keywords.filter((x) => want.has(rosterKey(x.query)))) {
      const have = (k.competitors ?? []).map((c) => c.domain);
      if (have.includes(domain) || have.length >= 10) continue;
      await db.trackedKeyword.update(k.id, { competitors: withCompetitors(k.competitors, [...have, domain], "user", now, own), updatedAt: now });
    }
    const current = await db.project.get(project.id);
    const known = current?.competitorDomains ?? [];
    if (!known.includes(domain)) await db.project.update(project.id, { competitorDomains: [...known, domain], updatedAt: now });
  });
}
