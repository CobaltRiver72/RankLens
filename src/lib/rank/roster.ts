// ---------------------------------------------------------------------------
// The tracked-keyword roster, written from more than one place.
//
// SERP Tracker adds keywords by starring them; the Services tab adds them by
// naming what a page is meant to win. Both end up in the same table, so both go
// through here — a second writer that rebuilt the row from scratch would erase
// whatever the first one had set on it.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { rosterKey, trackedKeywordId, type TrackedKeyword } from "@/lib/rank/types";
import { clientKeywordLocation } from "@/lib/rank/keywordLocation";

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
 * reason retiring was chosen over deleting in the first place. The canonical
 * row keeps everything else it had too (its location, device, competitors,
 * schedule): rebuilt from scratch, a second star wiped them.
 *
 * A keyword with no location of its own is given the client's keyword location
 * (Client → Location; the business address's city until one is saved), so it
 * is checked locally instead of being skipped by every scheduled check.
 */
export async function trackKeyword(
  projectId: string,
  query: string,
  patch: Partial<Pick<TrackedKeyword, "tier" | "pageUrl" | "location">> = {},
  /** false: on the roster (its tier, page, location) but NOT tracked: tracking is the owner's switch (the Tracked button). A keyword
   *  already tracked stays tracked. */
  o: { track?: boolean } = {},
): Promise<void> {
  const key = rosterKey(query);
  if (!key) return;
  const fallback = clientKeywordLocation(await db.project.get(projectId))?.location;
  await db.transaction("rw", db.trackedKeyword, async () => {
    const rows = await rowsFor(projectId, key);
    const id = trackedKeywordId(projectId, key);
    const tier = patch.tier ?? rows.find((r) => r.tier)?.tier;
    const pageUrl = patch.pageUrl ?? rows.find((r) => r.pageUrl)?.pageUrl;
    const location = patch.location ?? rows.find((r) => r.location)?.location ?? fallback;
    const addedAt = rows.length > 0 ? Math.min(...rows.map((r) => r.addedAt)) : Date.now();
    const cur = rows.find((r) => r.id === id);
    const status: TrackedKeyword["status"] = o.track === false ? (rows.some((r) => r.status === "active") ? "active" : "retired") : "active";
    const next: TrackedKeyword[] = rows
      .filter((r) => r.id !== id)
      .map((r) => ({ ...r, status, tier, pageUrl, ...(location ? { location } : {}) }));
    next.push({ ...cur, id, projectId, query: key, addedAt, status, tier, pageUrl, ...(location ? { location } : {}) });
    await db.trackedKeyword.bulkPut(next);
  });
}

/**
 * Retire, never delete — a dropped keyword keeps its history so a past claim stays defensible. `stoppedAt` marks that it WAS tracked, so
 * it reads "Retired", not "Filed" (lib/rank/keywordState.ts). A row that was already not tracked is left as it is.
 */
export async function untrackKeyword(projectId: string, query: string): Promise<void> {
  await db.transaction("rw", db.trackedKeyword, async () => {
    const rows = await rowsFor(projectId, rosterKey(query));
    const now = Date.now();
    if (rows.length > 0) await db.trackedKeyword.bulkPut(rows.map((r) => (r.status === "active" ? { ...r, status: "retired" as const, stoppedAt: now } : r)));
  });
}

export async function setKeywordTier(
  projectId: string,
  query: string,
  tier: TrackedKeyword["tier"],
): Promise<void> {
  const rows = await rowsFor(projectId, rosterKey(query));
  if (rows.length > 0) await db.trackedKeyword.bulkPut(rows.map((r) => ({ ...r, tier })));
  // Marking a keyword money only labels it: it goes on the roster untracked; the Tracked button is the owner's switch.
  else await trackKeyword(projectId, query, { tier }, { track: false });
}

/**
 * Put a keyword on a page, or take it off its page (`pageUrl` undefined): every row of it, tracked or not; a keyword not on the roster
 * yet is filed untracked (Client → Service areas). Never starts or stops tracking.
 */
export async function setKeywordPage(projectId: string, query: string, pageUrl: string | undefined): Promise<void> {
  const rows = await rowsFor(projectId, rosterKey(query));
  if (rows.length > 0) {
    await db.trackedKeyword.bulkPut(
      rows.map((r) => {
        const { pageUrl: _drop, ...rest } = r;
        return pageUrl ? { ...rest, pageUrl } : rest;
      }),
    );
  } else if (pageUrl) await trackKeyword(projectId, query, { pageUrl }, { track: false });
}
