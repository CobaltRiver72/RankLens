// ---------------------------------------------------------------------------
// Stable, human-readable client ids for the companion's data-access API
// (POST /v1/clients/sync, then curl-able as GET /v1/gsc/performance?client=...
// etc). Generated ONCE per project and persisted forever after — the API's
// own "stable field names forever" rule applies just as much to the client_id
// itself: a project rename must never change the id out from under a script
// that already has it saved.
// ---------------------------------------------------------------------------

import { db, type Project } from "@/lib/db";

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "") // strip accents (combining diacritical marks)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "client"
  );
}

/** Assign a project's apiClientId if it doesn't have one yet, deduped against every other project's. Idempotent — returns the existing id untouched if already set. */
export async function ensureApiClientId(project: Project, allProjects: Project[]): Promise<string> {
  if (project.apiClientId) return project.apiClientId;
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
