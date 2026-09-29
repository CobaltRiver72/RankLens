// ---------------------------------------------------------------------------
// What "delete permanently now" is about to remove, for real — read right
// before the confirm dialog shows it (see ProjectDialogs.tsx's
// PurgeProjectDialog), not cached, since trash can sit for up to
// TRASH_DAYS and the counts only get bigger while it waits.
//
// Cheap reads only: the GSC day count is already computed server-side
// (store.coverage), the backlink check is presence-only (the companion
// itself avoids parsing a client's whole cache — tens of MB — just to
// answer "is there one"), and the activity count is one bounded page.
// ---------------------------------------------------------------------------

import type { Project } from "@/lib/db";
import { companionBase, authHeaders, timedFetch } from "@/lib/backlinks/companionClient";
import { getCompanionToken, getVerifyConfig, isProxiedCompanion } from "@/lib/backlinks/verifyConfig";

export interface PurgePreview {
  gscDays: number | null; // null = could not be read (store unavailable, no property)
  backlinks: "present" | "none" | "unknown";
  activityCount: number | null; // null = could not be read
  activityAtLeast: boolean; // true: the real count may be higher (page was full)
}

function companionConfigured(): boolean {
  try {
    return !!getCompanionToken() || isProxiedCompanion(getVerifyConfig().companionUrl);
  } catch {
    return false;
  }
}

export async function fetchPurgePreview(project: Project): Promise<PurgePreview> {
  const preview: PurgePreview = { gscDays: null, backlinks: "unknown", activityCount: null, activityAtLeast: false };

  if (project.gscProperty) {
    try {
      const res = await timedFetch("/api/gsc/clients", {}, 15_000);
      const body = (await res.json().catch(() => null)) as { clients?: { projectId?: string; clientId?: string; stored?: { daysWithData?: number } }[] } | null;
      const c = body?.clients?.find((x) => x.projectId === project.id || x.clientId === project.apiClientId);
      if (c?.stored) preview.gscDays = c.stored.daysWithData ?? 0;
    } catch {
      // left null — the dialog says "could not be checked" rather than a false zero
    }
  } else {
    preview.gscDays = 0;
  }

  if (project.apiClientId && companionConfigured()) {
    try {
      const res = await timedFetch(`${companionBase()}/v1/health/clients`, { headers: authHeaders() }, 15_000);
      const body = (await res.json().catch(() => null)) as { clients?: { client_id?: string; sources?: { backlinks?: { connected?: boolean } } }[] } | null;
      const c = body?.clients?.find((x) => x.client_id === project.apiClientId);
      if (c) preview.backlinks = c.sources?.backlinks?.connected ? "present" : "none";
    } catch {
      // left "unknown"
    }
  } else {
    preview.backlinks = "none";
  }

  try {
    const q = new URLSearchParams({ project: project.id, limit: "2000" });
    const res = await timedFetch(`/__vault/activity?${q}`, {}, 15_000);
    const body = (await res.json().catch(() => null)) as { entries?: unknown[]; next?: string } | null;
    if (body?.entries) {
      preview.activityCount = body.entries.length;
      preview.activityAtLeast = !!body.next;
    }
  } catch {
    // left null
  }

  return preview;
}
