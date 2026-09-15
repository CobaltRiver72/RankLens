// ---------------------------------------------------------------------------
// A service the client sells, and the page that sells it.
//
// The thing that makes this worth a table rather than a note is that four
// separate facts about one service currently live in four places and never meet:
// the page URL, the keywords meant to rank for it, the backlinks pointing at
// that page, and what the client actually charges. Deciding whether Ceramic
// Coating is working means holding all four at once.
//
// Only the first two are stored here. The link count is DERIVED by joining the
// page's urlKey against the reconciled backlinks — the same join the Redirects
// tab already does — because a stored count would be wrong the moment an import
// lands. Rankings likewise come from the tracked-keyword roster rather than
// being copied in.
//
// Brands, tiers, pricing and warranty ARE stored, because nothing else knows
// them: they come out of the client's mouth, not out of a crawler.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { keysForUrl } from "@/lib/backlinks/canonical";
import type { LinkEntity } from "@/lib/backlinks/types";

/** One price point for a service — "Tier 2 / 5 year / $1,200". */
export interface ServiceTier {
  name: string;
  price?: string;
  /** Free text: "5 years", "lifetime", "no warranty". Not a number; nobody sells in numbers. */
  warranty?: string;
  notes?: string;
}

export interface ServicePage {
  id: string;
  projectId: string;
  /** "Ceramic Coating" — the operator's name for it, not a slug. */
  name: string;
  /** The page that sells it. Optional: a service can exist before its page does. */
  url?: string;
  /** Canonical key of `url`, so backlinks can be joined without re-parsing. */
  urlKey?: string;
  /** Keywords this page is meant to win. The roster in Rank Tracker is separate. */
  keywords?: string[];
  brands?: string[];
  tiers?: ServiceTier[];
  notes?: string;
  sortOrder?: number;
  createdAt: number;
  updatedAt: number;
}

export function serviceId(projectId: string, name: string): string {
  return `${projectId}|${name.toLowerCase().trim().replace(/\s+/g, "-")}`;
}

export async function upsertService(s: ServicePage): Promise<void> {
  const keys = s.url ? keysForUrl(s.url) : null;
  await db.servicePage.put({ ...s, urlKey: keys?.urlKey, updatedAt: Date.now() });
}

export async function addService(projectId: string, name: string): Promise<string> {
  const id = serviceId(projectId, name);
  const existing = await db.servicePage.get(id);
  if (existing) return id;
  const now = Date.now();
  await db.servicePage.put({ id, projectId, name: name.trim(), createdAt: now, updatedAt: now });
  return id;
}

export async function deleteService(id: string): Promise<void> {
  await db.servicePage.delete(id);
}

/**
 * How many backlinks point at each service page, and from how many domains.
 *
 * Derived, never stored. `targetUrlKey` is what the reconciler already records
 * for every link whose target it knows, so this is the same join the Redirects
 * tab does — which means a service page's link count and the redirect view can
 * never disagree about what points where.
 */
export function linkCountsByService(
  services: readonly ServicePage[],
  links: readonly LinkEntity[],
): Map<string, { links: number; refDomains: number }> {
  const byKey = new Map<string, { links: number; domains: Set<string> }>();
  for (const l of links) {
    if (!l.targetUrlKey) continue;
    let e = byKey.get(l.targetUrlKey);
    if (!e) {
      e = { links: 0, domains: new Set() };
      byKey.set(l.targetUrlKey, e);
    }
    e.links += 1;
    e.domains.add(l.sourceDomainKey);
  }
  const out = new Map<string, { links: number; refDomains: number }>();
  for (const s of services) {
    const e = s.urlKey ? byKey.get(s.urlKey) : undefined;
    out.set(s.id, { links: e?.links ?? 0, refDomains: e?.domains.size ?? 0 });
  }
  return out;
}
