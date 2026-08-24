// ---------------------------------------------------------------------------
// The link a domain row opens.
//
// The Referring domain column links to a real backlink rather than the site's
// homepage, which is what turned checking a link from a four-step copy-paste
// into one click. Which backlink it picks is derived — followed over nofollow,
// then shortest — and a derivation is a guess: on a directory with thirteen
// city pages it opens whichever one sorts first, not the one you actually care
// about.
//
// So this table stores the override, and only the override. Nothing is written
// here until you pin something, the derived pick keeps working everywhere else,
// and un-pinning restores it rather than leaving a stale copy behind.
//
// Per-project on purpose. A spam flag is a fact about a domain and is global;
// "the page worth opening on dexknows.com" is a fact about this client's
// listing and would be wrong for the next one.
//
// Synced: it is a hand-made choice, and re-importing cannot reproduce it.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

export interface DomainPrimary {
  /** `${projectId}|${domainKey}` — deterministic, so re-pinning replaces. */
  id: string;
  projectId: string;
  domainKey: string;
  /** The full URL to open. Stored as typed, not as a key: this is for a browser. */
  url: string;
  setAt: number;
}

export function primaryLinkId(projectId: string, domainKey: string): string {
  return `${projectId}|${domainKey}`;
}

export async function setPrimaryLink(projectId: string, domainKey: string, url: string): Promise<void> {
  await db.domainPrimary.put({
    id: primaryLinkId(projectId, domainKey),
    projectId,
    domainKey,
    url,
    setAt: Date.now(),
  });
}

export async function clearPrimaryLink(projectId: string, domainKey: string): Promise<void> {
  await db.domainPrimary.delete(primaryLinkId(projectId, domainKey));
}

/** domainKey → pinned URL, for the read-time merge in the Domains table. */
export async function primaryLinkMap(projectId: string): Promise<Map<string, string>> {
  const rows = await db.domainPrimary.where("projectId").equals(projectId).toArray();
  return new Map(rows.map((r) => [r.domainKey, r.url]));
}
