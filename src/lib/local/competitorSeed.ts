// ---------------------------------------------------------------------------
// Competitor-name suggestions for the Local grid (Step 2) — from real data
// already in RankLens: db.serpCheck's local_pack items are the actual
// competing local businesses Google has shown for this client's own
// keywords. Never auto-applied; the operator confirms into
// Project.competitorNames (LocalPlacesDialog's sibling in
// EnrichmentRulesDialog) — same discipline as every other "proposed, not
// published" name in this codebase (proposeServiceName(), an unresolved
// place row).
//
// GBP-sourced competitor data is explicitly out of scope: no GBP
// integration exists anywhere in this codebase.
// ---------------------------------------------------------------------------

import type { SerpCheck } from "@/lib/serp/types";
import { normalizeDomain } from "@/lib/projectDomain";

/**
 * Distinct local-pack business names seen across `checks`, excluding the
 * client's own domain and anything already on `existing`. Sorted by how many
 * distinct checks each name appeared in — a name Google keeps showing is a
 * more useful suggestion than one seen once.
 */
export function suggestCompetitorNames(checks: SerpCheck[], ownDomain: string | undefined, existing: string[] = []): string[] {
  const own = normalizeDomain(ownDomain);
  const existingLower = new Set(existing.map((s) => s.toLowerCase().trim()));
  const counts = new Map<string, number>();

  for (const check of checks) {
    const seenInThisCheck = new Set<string>();
    for (const item of check.items) {
      if (item.type !== "local_pack") continue;
      const name = (item.title || "").trim();
      if (!name || existingLower.has(name.toLowerCase())) continue;
      const domain = normalizeDomain(item.domain);
      if (domain && own && domain === own) continue; // the client's own listing
      if (seenInThisCheck.has(name)) continue; // once per check, not once per item
      seenInThisCheck.add(name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }

  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}
