// ---------------------------------------------------------------------------
// The tracked-keyword roster, written from more than one place.
//
// Rank Tracker adds keywords by starring them; the Services tab adds them by
// naming what a page is meant to win. Both end up in the same table, so both go
// through here — a second writer that rebuilt the row from scratch would erase
// whatever the first one had set on it.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { rosterKey, trackedKeywordId, type TrackedKeyword } from "@/lib/rank/types";

/**
 * Every roster row for one keyword, whatever case it was written in.
 *
 * Rows written before rosterKey existed keep their original ids ("p1|Window
 * Tint"). Deleting them would not stick — the vault restores by upsert and
 * never deletes — so every write below keeps them in step with the canonical
 * row instead, and any reader that finds either one sees the same answer. One
 * client's roster is small and hand-made, so reading all of it is cheap.
 */
async function rowsFor(projectId: string, key: string): Promise<TrackedKeyword[]> {
  return db.trackedKeyword
    .where("projectId")
    .equals(projectId)
    .filter((t) => rosterKey(t.query) === key)
    .toArray();
}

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
  const key = rosterKey(query);
  if (!key) return;
  await db.transaction("rw", db.trackedKeyword, async () => {
    const rows = await rowsFor(projectId, key);
    const id = trackedKeywordId(projectId, key);
    const tier = patch.tier ?? rows.find((r) => r.tier)?.tier;
    const pageUrl = patch.pageUrl ?? rows.find((r) => r.pageUrl)?.pageUrl;
    const addedAt = rows.length > 0 ? Math.min(...rows.map((r) => r.addedAt)) : Date.now();
    const next: TrackedKeyword[] = rows
      .filter((r) => r.id !== id)
      .map((r) => ({ ...r, status: "active" as const, tier, pageUrl }));
    next.push({ id, projectId, query: key, addedAt, status: "active", tier, pageUrl });
    await db.trackedKeyword.bulkPut(next);
  });
}

/** Retire, never delete — a dropped keyword keeps its history so a past claim stays defensible. */
export async function untrackKeyword(projectId: string, query: string): Promise<void> {
  await db.transaction("rw", db.trackedKeyword, async () => {
    const rows = await rowsFor(projectId, rosterKey(query));
    if (rows.length > 0) await db.trackedKeyword.bulkPut(rows.map((r) => ({ ...r, status: "retired" as const })));
  });
}

export async function setKeywordTier(
  projectId: string,
  query: string,
  tier: TrackedKeyword["tier"],
): Promise<void> {
  const rows = await rowsFor(projectId, rosterKey(query));
  if (rows.length > 0) await db.trackedKeyword.bulkPut(rows.map((r) => ({ ...r, tier })));
  else await trackKeyword(projectId, query, { tier });
}
