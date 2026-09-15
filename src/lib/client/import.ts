// ---------------------------------------------------------------------------
// Bulk-load client records from a JSON file.
//
// The records are real client data and therefore never live in this repository.
// The file is produced separately and handed over; this only knows how to read
// one.
//
// FILL-ONLY, never overwrite. A field you have already typed wins over anything
// in the file, and a profile row that exists is left exactly as it is. That
// makes a re-import safe to run at any time — it tops up what is missing and
// touches nothing else, which is the only behaviour that stays useful once the
// record has been edited by hand.
//
// Matching is by DOMAIN, not by name: project names drift ("Tint Pros
// Vancouver" vs "TintProsWA") while the domain is the thing both systems agree
// on.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import type { BusinessFacts, OwnerIdentity } from "@/lib/client/types";
import { platformKeyOf, profileEntryId, type ProfileEntry, type ProfileOwner, type ProfileStatus } from "@/lib/client/profiles";

export interface ClientImportRecord {
  /** Bare domain, e.g. "nvscustoms.com". */
  domain: string;
  business?: BusinessFacts;
  owner?: OwnerIdentity;
  profiles?: {
    platform: string;
    belongsTo: ProfileOwner;
    status?: ProfileStatus;
    profileUrl?: string;
    haveIt?: boolean;
  }[];
}

export interface ImportOutcome {
  matched: number;
  unmatched: string[];
  factsFilled: number;
  profilesAdded: number;
  profilesFilled: number;
}

function bareDomain(s: string | undefined): string {
  if (!s) return "";
  return s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

/** Copy only the keys the target has not got. Returns how many it filled. */
function fillInto<T extends object>(target: T, src: T | undefined): number {
  if (!src) return 0;
  let n = 0;
  for (const [k, v] of Object.entries(src)) {
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    const cur = (target as Record<string, unknown>)[k];
    if (cur === undefined || cur === null || cur === "" || (Array.isArray(cur) && cur.length === 0)) {
      (target as Record<string, unknown>)[k] = v;
      n += 1;
    }
  }
  return n;
}

export function parseClientImport(text: string): ClientImportRecord[] {
  const parsed = JSON.parse(text) as unknown;
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr.filter((r): r is ClientImportRecord => !!r && typeof (r as ClientImportRecord).domain === "string");
}

export async function importClientRecords(records: ClientImportRecord[]): Promise<ImportOutcome> {
  const projects = await db.project.toArray();
  const byDomain = new Map<string, string>();
  for (const p of projects) {
    const d = bareDomain(p.business?.website) || bareDomain(p.client);
    if (d && !byDomain.has(d)) byDomain.set(d, p.id);
  }

  const out: ImportOutcome = { matched: 0, unmatched: [], factsFilled: 0, profilesAdded: 0, profilesFilled: 0 };

  for (const rec of records) {
    const projectId = byDomain.get(bareDomain(rec.domain));
    if (!projectId) {
      out.unmatched.push(rec.domain);
      continue;
    }
    out.matched += 1;

    const project = projects.find((p) => p.id === projectId)!;
    const business: BusinessFacts = { ...(project.business ?? {}) };
    const owner: OwnerIdentity = { ...(project.owner ?? {}) };
    out.factsFilled += fillInto(business, rec.business);
    out.factsFilled += fillInto(owner, rec.owner);
    await db.project.update(projectId, { business, owner, updatedAt: Date.now() });

    if (rec.profiles?.length) {
      const existing = await db.profileEntry.where("projectId").equals(projectId).toArray();
      const byId = new Map(existing.map((e) => [e.id, e]));
      const writes: ProfileEntry[] = [];
      const now = Date.now();

      for (const p of rec.profiles) {
        const id = profileEntryId(projectId, p.platform, p.belongsTo);
        const cur = byId.get(id);
        if (!cur) {
          writes.push({
            id,
            projectId,
            platformKey: platformKeyOf(p.platform),
            platform: p.platform,
            belongsTo: p.belongsTo,
            status: p.status ?? (p.profileUrl ? "live" : "unknown"),
            profileUrl: p.profileUrl,
            haveIt: p.haveIt ?? !!p.profileUrl,
            updatedAt: now,
          });
          out.profilesAdded += 1;
        } else if (!cur.profileUrl && p.profileUrl) {
          // A row that exists but has no URL yet is the one case worth topping
          // up; its status and notes stay whatever the operator made them.
          writes.push({ ...cur, profileUrl: p.profileUrl, updatedAt: now });
          out.profilesFilled += 1;
        }
      }
      if (writes.length) await db.profileEntry.bulkPut(writes);
    }
  }

  return out;
}
