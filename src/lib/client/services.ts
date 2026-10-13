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
import { proposeServiceName } from "@/lib/local/serviceName";

export { proposeServiceName };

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
  /** False when the name was PROPOSED from a page's URL rather than typed.
   *  A slug is a hint about what a page sells and is not the name of the
   *  service — the generator refuses to publish an unconfirmed one, exactly as
   *  it refuses an unconfirmed page kind. Editing the name confirms it. */
  nameConfirmed?: boolean;
  /** The page that sells it. Optional: a service can exist before its page does. */
  url?: string;
  /** Canonical key of `url`, so backlinks can be joined without re-parsing. */
  urlKey?: string;
  /** Keywords this page is meant to win. The roster in SERP Tracker is separate. */
  keywords?: string[];
  brands?: string[];
  tiers?: ServiceTier[];
  /**
   * Alternate phrasings that mean this ONE service for the Local grid (round-5
   * rebuild) — e.g. PPF: "ppf", "clear bra", "paint protection film", "paint
   * protection". A query matching any of these rolls into this service's
   * cell, so it is never split across several near-duplicate rows. Distinct
   * from `keywords` above (the terms this page is meant to WIN) and `name`
   * (the operator's display name) — this is purely a matching alias list.
   */
  synonyms?: string[];
  /**
   * How long the job takes: "1 to 2 days", "2 hours". Recorded, NEVER
   * published.
   *
   * It is one of the most useful things a client tells you — it answers a
   * question every customer asks and it belongs in the page copy — but
   * schema.org has no honest home for it. Service has no turnaround property;
   * Offer.deliveryLeadTime is about shipping a good, and bending it to mean
   * "how long we keep your car" would be inventing a claim in a vocabulary
   * that does not make it. So it sits here for the operator to write with,
   * exactly like OwnerIdentity.gender: recorded because it was asked for,
   * published by nothing.
   */
  turnaround?: string;
  notes?: string;
  /**
   * A CORE service: one the client most wants to win (ceramic coating, PPF, window tinting…). Picked by the owner here or through the
   * MCP; LinkMap reads it (contract §16) to know which pages are core. Absent = not core.
   */
  core?: boolean;
  /** The service's main (money) keyword: a tracked keyword's query, the one its competitors are chosen on. Absent = none picked. */
  mainKeyword?: string;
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

/**
 * Add a service by name, or find it if it is already here.
 *
 * The id is derived from the name the service was CREATED with, and renaming
 * keeps it — so "Ceramic Coating" renamed to "Tint" still holds the id
 * `…|ceramic-coating`. Returning whatever held that id handed the renamed
 * service back as if it were a new "Ceramic Coating": the Add button opened
 * the wrong card, and the intake fill wrote coating tiers over the tint
 * service's own. An id held by a service with a DIFFERENT name is taken, and
 * the new one gets the next free id instead.
 */
export async function addService(projectId: string, name: string): Promise<string> {
  const base = serviceId(projectId, name);
  const same = (s: ServicePage) => s.name.trim().toLowerCase() === name.trim().toLowerCase();
  let id = base;
  for (let n = 2; ; n++) {
    const existing = await db.servicePage.get(id);
    if (!existing) break;
    if (same(existing)) return id;
    id = `${base}--${n}`;
  }
  const now = Date.now();
  await db.servicePage.put({ id, projectId, name: name.trim(), createdAt: now, updatedAt: now });
  return id;
}

/**
 * Create a service for every service page the crawl found that has none.
 *
 * The missing link in the chain. The inventory already knows which pages sell
 * something and what their URLs are — having classified six pages as service
 * pages, being made to type all six in again by hand is the tool asking for
 * what it already has.
 *
 * What it can supply is the MAPPING, which is a fact: this service is sold on
 * this page. What it cannot supply is the NAME. A slug like
 * "<service>-<town>-<state>" is a URL, and title-casing it into a display name
 * is the precise habit that published "Fortworth" as a city in the tool this
 * replaces.
 * So the name is proposed, marked unconfirmed, and no unconfirmed name reaches
 * the markup.
 *
 * Create-only: a page that already has a service is left entirely alone.
 */
export async function createServicesFromPages(
  projectId: string,
): Promise<{ created: number; skipped: number }> {
  const [pages, existing] = await Promise.all([
    db.sitePage.where("projectId").equals(projectId).toArray(),
    db.servicePage.where("projectId").equals(projectId).toArray(),
  ]);

  const taken = new Set(existing.map((s) => s.urlKey).filter(Boolean) as string[]);
  const wanted = pages.filter(
    (p) => p.kindConfirmed && (p.kind === "service" || p.kind === "serviceshub") && !taken.has(p.urlKey),
  );
  if (wanted.length === 0) return { created: 0, skipped: 0 };

  const now = Date.now();
  const rows: ServicePage[] = [];
  const usedIds = new Set(existing.map((s) => s.id));
  let skipped = 0;
  for (const p of wanted) {
    const proposed = proposeServiceName(p.url);
    if (!proposed) { skipped++; continue; }
    const id = serviceId(projectId, proposed);
    // Two pages can propose the same name; the second keeps its own identity
    // rather than overwriting the first. A THIRD page ending in the same twelve
    // characters — /ppf/window-tinting/, /tint/window-tinting/, … — collided
    // with the second, and the whole bulkAdd threw with nothing on screen.
    let unique = usedIds.has(id) ? `${id}--${p.urlKey.slice(-12)}` : id;
    for (let n = 2; usedIds.has(unique); n++) unique = `${id}--${p.urlKey.slice(-12)}-${n}`;
    usedIds.add(unique);
    rows.push({
      id: unique,
      projectId,
      name: proposed,
      nameConfirmed: false,
      url: p.url,
      urlKey: p.urlKey,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (rows.length > 0) await db.servicePage.bulkAdd(rows);
  return { created: rows.length, skipped };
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
