// ---------------------------------------------------------------------------
// The tracked-keyword roster, written from more than one place.
//
// Rank Tracker adds keywords by starring them; the Services tab adds them by
// naming what a page is meant to win. Both end up in the same table, so both go
// through here — a second writer that rebuilt the row from scratch would erase
// whatever the first one had set on it.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { trackedKeywordId, type TrackedKeyword } from "@/lib/rank/types";

/**
 * Add or update a keyword in the roster, MERGING onto whatever is there.
 *
 * Re-tracking a retired keyword revives it and keeps its tier and page; it does
 * not start a fresh row, because the history hanging off the old one is the
 * reason retiring was chosen over deleting in the first place.
 */
export async function trackKeyword(
  projectId: string,
  query: string,
  patch: Partial<Pick<TrackedKeyword, "tier" | "pageUrl">> = {},
): Promise<void> {
  const q = query.trim();
  if (!q) return;
  const id = trackedKeywordId(projectId, q);
  const existing = await db.trackedKeyword.get(id);
  await db.trackedKeyword.put({
    id,
    projectId,
    query: q,
    addedAt: existing?.addedAt ?? Date.now(),
    status: "active",
    tier: patch.tier ?? existing?.tier,
    pageUrl: patch.pageUrl ?? existing?.pageUrl,
  });
}

/** Retire, never delete — a dropped keyword keeps its history so a past claim stays defensible. */
export async function untrackKeyword(projectId: string, query: string): Promise<void> {
  const existing = await db.trackedKeyword.get(trackedKeywordId(projectId, query));
  if (existing) await db.trackedKeyword.put({ ...existing, status: "retired" });
}

export async function setKeywordTier(
  projectId: string,
  query: string,
  tier: TrackedKeyword["tier"],
): Promise<void> {
  const id = trackedKeywordId(projectId, query);
  const existing = await db.trackedKeyword.get(id);
  if (existing) await db.trackedKeyword.put({ ...existing, tier });
  else await trackKeyword(projectId, query, { tier });
}
