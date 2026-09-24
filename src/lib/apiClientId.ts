// ---------------------------------------------------------------------------
// Stable, human-readable client ids for the companion's data-access API
// (POST /v1/clients/sync, then curl-able as GET /v1/gsc/performance?client=...
// etc). Generated ONCE per project and persisted forever after — the API's
// own "stable field names forever" rule applies just as much to the client_id
// itself: a project rename must never change the id out from under a script
// that already has it saved.
// ---------------------------------------------------------------------------

import { db, type Project } from "@/lib/db";

/** The companion's own CLIENT_ID_RE (companion/server.mjs). An id it rejects is never registered at all. */
const CLIENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$|^[a-z0-9]$/;

/** Room inside the companion's 64 characters for a "-NNN" dedupe suffix. */
const MAX_SLUG = 56;

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "") // strip accents (combining diacritical marks)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      // Capped: a long client name made an id the companion refuses, so that
      // client was silently never registered and its backlinks never pushed.
      .slice(0, MAX_SLUG)
      .replace(/-+$/, "") || "client"
  );
}

/** Does an OLDER project already hold this id? Then this one must not — the oldest keeps it. */
function heldByOlder(project: Project, id: string, allProjects: Project[]): boolean {
  return allProjects.some(
    (p) =>
      p.id !== project.id &&
      p.apiClientId === id &&
      (p.createdAt < project.createdAt || (p.createdAt === project.createdAt && p.id < project.id)),
  );
}

/**
 * Assign a project's apiClientId if it doesn't have a usable one yet, deduped
 * against every other project's. Idempotent — an existing id is returned
 * untouched, unless the companion would refuse it or an older project already
 * holds it. Both used to be kept forever: two same-named clients shared one id
 * (so one client's backlinks overwrote the other's and the API answered with
 * the first one's Search Console property), and an over-long id was never
 * accepted at all. Neither could ever have served its own client, so neither
 * breaks a script that works today.
 */
export async function ensureApiClientId(project: Project, allProjects: Project[]): Promise<string> {
  const existing = project.apiClientId;
  if (existing && CLIENT_ID_RE.test(existing) && !heldByOlder(project, existing, allProjects)) return existing;
  // project.name is the human-facing display name (what the sidebar bolds);
  // project.client is actually a domain/website field despite its name (its
  // own "Client (optional)" placeholder is literally "acme.com") — slugifying
  // THAT produced ids like "https-nvscustoms-com" instead of "nvs-customs".
  const base = slugify(project.name);
  const taken = new Set(
    allProjects
      .filter((p) => p.id !== project.id)
      .map((p) => p.apiClientId)
      .filter((id): id is string => !!id),
  );
  let candidate = base;
  let n = 2;
  while (taken.has(candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  await db.project.update(project.id, { apiClientId: candidate });
  return candidate;
}
