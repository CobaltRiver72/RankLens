// ---------------------------------------------------------------------------
// Step 1's "know the client's places" automation for the Local grid: build
// place suggestions from the business address, the site's own location
// pages, and the project's existing curated city list — reusing
// placesForProject() (src/lib/schema/places.ts) rather than re-deriving the
// same location-page-slug logic a second time.
//
// GBP service-area cities have no data source in this codebase today (no GBP
// integration exists) — there is deliberately no gbpAreas handling here; a
// future GBP integration is the thing that would add a "gbp" source, not
// this function pretending to have one. Tracked-keyword-derived suggestions
// need the browser-side gazetteer cache (not built in this pass) to run
// matchPlace() against arbitrary keyword text, so that source is deferred too
// — this only ever proposes, never writes, so nothing is lost by adding a
// source later.
// ---------------------------------------------------------------------------

import type { LocalPlace } from "@/lib/db";
import { db } from "@/lib/db";
import { placesForProject } from "@/lib/schema/places";

function key(name: string, region: string): string {
  return `${name.trim().toLowerCase()}|${region.trim().toLowerCase()}`;
}

/**
 * Places not already on `existing`, suggested from the client's curated
 * `cities` list and its site's own location pages. Source is "manual" for a
 * name that was already on `cities` (the operator vouched for it, just via
 * the older dialog) and "city-page" for one newly found only on a page —
 * never written directly; the caller (LocalPlacesDialog) shows these for the
 * operator to accept or drop.
 */
export async function suggestPlaces(projectId: string, existing: LocalPlace[]): Promise<LocalPlace[]> {
  const project = await db.project.get(projectId);
  const curated = new Set((project?.cities ?? []).map((c) => c.trim().toLowerCase()));
  const { written, region: clientRegion } = await placesForProject(projectId);
  const existingKeys = new Set(existing.map((p) => key(p.name, p.region)));
  const now = Date.now();
  const out: LocalPlace[] = [];
  const seen = new Set<string>();

  for (const entry of written) {
    // placesForProject() writes "Name" or "Name, Region".
    const m = /^(.*?),\s*([A-Za-z]{2})$/.exec(entry);
    const name = (m ? m[1] : entry).trim();
    const region = (m ? m[2] : clientRegion || "").toUpperCase();
    if (!name) continue;
    const k = key(name, region);
    if (existingKeys.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push({ name, region, source: curated.has(name.toLowerCase()) ? "manual" : "city-page", addedAt: now });
  }
  return out;
}
