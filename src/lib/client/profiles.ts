// ---------------------------------------------------------------------------
// The per-client profile inventory — what this business has, where, and whether
// anyone has looked lately.
//
// Modelled on the operator's own Airtable, column for column, because that
// table has already survived contact with 35 clients and its distinctions are
// load-bearing. Two of them are worth naming, since both look redundant and
// neither is:
//
//   haveIt vs status — a TrustPilot page can read "Live (verified)" while
//   haveIt is false: the page exists, the client does not control it. That is
//   the unclaimed-listing case, and collapsing the two would lose the only
//   signal that says "go claim this".
//
//   bioLinksToSite — whether the profile links BACK. A profile that names the
//   business is an assertion; a profile that links to it is a connection, and
//   it is the difference between a sameAs entry a search engine can corroborate
//   and one it cannot.
//
// Per-PROJECT, unlike the global sourceLibrary: "facebook.com is a link source"
// is true for everyone, but "this shop's Facebook Page, and separately the
// owner's personal Facebook" is one client's inventory. The library is keyed by
// registrable domain and so cannot hold the same domain twice under two roles.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

/** Who the profile belongs to. The same platform appears under two of these. */
export type ProfileOwner = "business" | "owner" | "ops";

/** The operator's own status vocabulary, kept verbatim. */
export type ProfileStatus = "live" | "not-created" | "unknown";

export const PROFILE_STATUS_LABEL: Record<ProfileStatus, string> = {
  live: "Live (verified)",
  "not-created": "Not created",
  unknown: "Unknown — needs check",
};

export const PROFILE_OWNER_LABEL: Record<ProfileOwner, string> = {
  business: "Business",
  owner: "Owner",
  ops: "Ops / Access",
};

export interface ProfileEntry {
  /** `${projectId}|${platformKey}|${belongsTo}` — re-seeding replaces, never stacks. */
  id: string;
  projectId: string;
  /** Slug of the platform name; the identity half of the key. */
  platformKey: string;
  /** As the operator writes it — "Facebook Page", "GSC Access Checklist". */
  platform: string;
  belongsTo: ProfileOwner;
  /** Does the CLIENT control it. Not the same question as `status`. */
  haveIt?: boolean;
  status: ProfileStatus;
  profileUrl?: string;
  /** The profile links back to the client's site — a two-way connection. */
  bioLinksToSite?: boolean;
  /** Already present in the site's live schema sameAs. */
  inLiveSchemaSameAs?: boolean;
  /** yyyy-mm-dd, self-attested. Shown beside the status, never instead of it. */
  lastVerified?: string;
  notes?: string;
  updatedAt: number;
}

export function platformKeyOf(platform: string): string {
  return platform.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function profileEntryId(projectId: string, platform: string, belongsTo: ProfileOwner): string {
  return `${projectId}|${platformKeyOf(platform)}|${belongsTo}`;
}

/**
 * The default inventory, derived from ten of the operator's own exported
 * clients rather than invented: every platform that appeared in at least seven
 * of the ten. The long tail he uses occasionally — Threads, CarFax, Reddit,
 * Yelp — is deliberately left out, because a wrong default is 35 clients'
 * worth of rows to delete and he said he would add those himself.
 */
export const PROFILE_SEED: { platform: string; belongsTo: ProfileOwner }[] = [
  { platform: "Google Business Profile", belongsTo: "business" },
  { platform: "Google Business Profile (CID)", belongsTo: "business" },
  { platform: "Google Knowledge Panel", belongsTo: "business" },
  { platform: "Facebook Page", belongsTo: "business" },
  { platform: "Instagram", belongsTo: "business" },
  { platform: "YouTube", belongsTo: "business" },
  { platform: "TikTok", belongsTo: "business" },
  { platform: "X (Twitter)", belongsTo: "business" },
  { platform: "LinkedIn Company Page", belongsTo: "business" },
  { platform: "Pinterest", belongsTo: "business" },
  { platform: "Blogger", belongsTo: "business" },
  { platform: "Mastodon", belongsTo: "business" },
  { platform: "TrustPilot", belongsTo: "business" },

  { platform: "Facebook", belongsTo: "owner" },
  { platform: "Instagram", belongsTo: "owner" },
  { platform: "LinkedIn", belongsTo: "owner" },
  { platform: "X (Twitter)", belongsTo: "owner" },
  { platform: "TikTok", belongsTo: "owner" },

  { platform: "Website", belongsTo: "ops" },
  { platform: "GMB Access Checklist", belongsTo: "ops" },
  { platform: "GSC Access Checklist", belongsTo: "ops" },
  { platform: "Slack Contact", belongsTo: "ops" },
  { platform: "Setup Kit Page", belongsTo: "ops" },
  { platform: "Setup Kit (Sent to Client)", belongsTo: "ops" },
];

/**
 * Add any missing seed rows, and touch nothing that already exists.
 *
 * Create-only on purpose: the rows carry hand-typed URLs, verification dates
 * and long notes, and a seed that "refreshes" them would erase exactly the work
 * that makes the table worth keeping. One read and one bulkPut, because at 35
 * clients a per-row await is ~840 sequential writes.
 */
export async function seedProfiles(projectId: string): Promise<{ added: number; kept: number }> {
  const existing = await db.profileEntry.where("projectId").equals(projectId).toArray();
  const have = new Set(existing.map((e) => e.id));
  const now = Date.now();

  const rows: ProfileEntry[] = [];
  for (const s of PROFILE_SEED) {
    const id = profileEntryId(projectId, s.platform, s.belongsTo);
    if (have.has(id)) continue;
    rows.push({
      id,
      projectId,
      platformKey: platformKeyOf(s.platform),
      platform: s.platform,
      belongsTo: s.belongsTo,
      // "unknown", not "not-created": on day one nobody has looked, and the
      // tracker's job is to say what has not been checked.
      status: "unknown",
      updatedAt: now,
    });
  }
  if (rows.length) await db.profileEntry.bulkPut(rows);
  return { added: rows.length, kept: existing.length };
}

export async function upsertProfile(entry: ProfileEntry): Promise<void> {
  await db.profileEntry.put({ ...entry, updatedAt: Date.now() });
}

/**
 * Add a platform the list does not have yet. Create-only, and says whether it
 * did.
 *
 * The "+ add" row used upsertProfile, and a name that slugs to one already in
 * the list — "instagram " beside the seeded "Instagram" — REPLACED that row
 * with a blank one: its URL, its live status and its tick gone, and with them
 * the profile's place in the business's sameAs. The read and the write share
 * one transaction because together they are the check.
 */
export async function addProfile(entry: ProfileEntry): Promise<boolean> {
  return db.transaction("rw", db.profileEntry, async () => {
    if (await db.profileEntry.get(entry.id)) return false;
    await db.profileEntry.add({ ...entry, updatedAt: Date.now() });
    return true;
  });
}

export async function deleteProfile(id: string): Promise<void> {
  await db.profileEntry.delete(id);
}
