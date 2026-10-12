// ---------------------------------------------------------------------------
// Deleting a project removes it from the server too, not just the vault.
//
// The vault's rows go by tombstone once the delete syncs (deleteProjectData).
// Three things live outside the vault and used to outlive the project:
//   its Search Console history in the lifetime store — unless another project
//     uses the same property, whose history it also is;
//   the companion's backlink cache for it (a file of tens of MB);
//   Claude's activity-log entries for it.
// purgeServerData removes those, BEFORE the local delete: it needs the
// project's client id, which the registry forgets once the project is gone.
//
// A server that is not there (a local-only setup, a store that is off, a
// client never registered) is nothing to delete, not an error. A failure that
// might have left something behind — signed out, offline, a server error —
// throws, and the caller deletes nothing, so a retry finds everything as it
// was instead of half a project.
//
// Before any of that, the server writes an archive of the client's data from every store to R2 (server/clientArchive.mjs) and reads it
// back; if it cannot, nothing is deleted.
//
// This only ever runs for a project that has already sat in trash past its
// purgeAt, or from an explicit "Delete permanently now" — never directly from
// the project switcher, which moves a project to trash instead (see
// src/lib/projects.ts's trashProject / appState.tsx's trashProject wrapper).
// The Search Console delete itself takes a dated backup, server-side, right
// before it runs (server/gscApi.mjs's DELETE /api/gsc/data) — this file does
// not need to ask for that separately.
// ---------------------------------------------------------------------------

import type { Project } from "@/lib/db";
import { companionBase, authHeaders, timedFetch } from "@/lib/backlinks/companionClient";
import { getCompanionToken, getVerifyConfig, isProxiedCompanion } from "@/lib/backlinks/verifyConfig";

export interface PurgeReport {
  /** The copy of the client's data from every store, saved off the server before anything was deleted. */
  archive: string;
  gsc: string;
  backlinks: string;
  activity: string;
}

export class PurgeError extends Error {}

/** Statuses that mean "there is nothing of this here", not "it failed". */
const NOTHING_HERE = new Set([400, 404, 405, 409, 503]);

async function call(label: string, url: string, init: RequestInit, timeoutMs = 60_000): Promise<{ status: number; body: Record<string, unknown> | null } | null> {
  let res: Response;
  try {
    res = await timedFetch(url, init, timeoutMs);
  } catch (e) {
    throw new PurgeError(`${label}: the server could not be reached (${e instanceof Error ? e.message : String(e)}). Nothing was deleted.`);
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok) return { status: res.status, body };
  if (res.status === 401 || res.status === 403) throw new PurgeError(`${label}: signed out (${res.status}). Sign in again, then delete. Nothing was deleted.`);
  if (NOTHING_HERE.has(res.status)) return null;
  throw new PurgeError(`${label}: the server answered ${res.status}${body?.error ? ` (${String(body.error)})` : ""}. Nothing was deleted.`);
}

function companionConfigured(): boolean {
  try {
    return !!getCompanionToken() || isProxiedCompanion(getVerifyConfig().companionUrl);
  } catch {
    return false;
  }
}

/**
 * Remove what the server keeps for `project` outside the vault.
 * @param others every OTHER project, to tell whether its Search Console property is shared
 * @param opts.now the explicit "Delete permanently now", before the purge date (the server refuses an early delete otherwise)
 */
export async function purgeServerData(project: Project, others: readonly Project[], opts: { now?: boolean } = {}): Promise<PurgeReport> {
  const report: PurgeReport = { archive: "not saved (no off-server backup on this server)", gsc: "none stored", backlinks: "none cached", activity: "none logged" };
  const clientId = project.apiClientId;

  // 0. The archive FIRST (docs/DATA-PLAN.md §2.5): the client's data from every store is written to R2 and read back, kept 13 months.
  // If the server is set up for it and it fails, nothing is deleted. A server with no off-server backup has nowhere to save to.
  // The server also checks ITS copy of the client is in the trash and due: a refusal stops the whole delete. Only "no off-server backup
  // here" (or no such route at all, a local setup) lets it go on without a copy; a 404/409/503 used to read as "nothing here" and
  // deleted with no archive.
  {
    const q = new URLSearchParams({ project: project.id, confirm: project.id, ...(opts.now ? { now: "1" } : {}) });
    const label = "Saving a copy before deleting";
    let res: Response;
    try {
      res = await timedFetch(`/api/backup/archive?${q}`, { method: "POST" }, 30 * 60_000);
    } catch (e) {
      throw new PurgeError(`${label}: the server could not be reached (${e instanceof Error ? e.message : String(e)}). Nothing was deleted.`);
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok) report.archive = `saved to the off-server backup (${Math.max(1, Math.round(Number(body?.bytes ?? 0) / 1e6))} MB), kept 13 months`;
    else if (res.status === 401 || res.status === 403) throw new PurgeError(`${label}: signed out (${res.status}). Sign in again, then delete. Nothing was deleted.`);
    else if (!(res.status === 409 && body?.code === "not-configured") && !((res.status === 404 || res.status === 405) && !body?.code)) {
      throw new PurgeError(`${label}: ${body?.message ? String(body.message) : `the server answered ${res.status}`}. Nothing was deleted.`);
    }
  }

  // 1. Search Console history — only when no other project shares the property.
  if (project.gscProperty && clientId) {
    const sharing = others.filter((p) => p.gscProperty === project.gscProperty).map((p) => p.name);
    if (sharing.length) {
      report.gsc = `kept: ${project.gscProperty} is also ${sharing.join(", ")}'s`;
    } else {
      const q = new URLSearchParams({ client: clientId, confirm: clientId });
      const r = await call("Search Console history", `/api/gsc/data?${q}`, { method: "DELETE" });
      if (r) report.gsc = `deleted ${Number(r.body?.deletedDays ?? 0)} stored days`;
    }
  }

  // 2. The companion's backlink cache for this client.
  if (clientId && companionConfigured()) {
    const r = await call("Backlink cache", `${companionBase()}/v1/clients/${encodeURIComponent(clientId)}/data`, { method: "DELETE", headers: authHeaders() });
    if (r) report.backlinks = r.body?.backlinksDeleted ? "deleted" : "none cached";
  }

  // 3. Claude's activity-log entries.
  {
    const q = new URLSearchParams({ project: project.id, confirm: project.id });
    const r = await call("Activity log", `/__vault/activity?${q}`, { method: "DELETE" });
    if (r) report.activity = `deleted ${Number(r.body?.removed ?? 0)} entries`;
  }
  return report;
}
