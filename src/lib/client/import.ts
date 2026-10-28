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
import { WEEKDAYS, type BusinessFacts, type BusinessKind, type DayHours, type OwnerIdentity } from "@/lib/client/types";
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
  /** Matched on the domain — the reliable half. */
  matchedByDomain: number;
  /** Matched on the business name because no project carried the domain. Listed
   *  separately because a name match is a guess and deserves to be eyeballed. */
  matchedByName: { domain: string; project: string }[];
  unmatched: string[];
  /** Projects carrying no domain at all — the usual reason a record misses. */
  projectsWithoutDomain: string[];
  factsFilled: number;
  profilesAdded: number;
  profilesFilled: number;
  /** Values in the file that were not the shape their field holds, and so
   *  were not written: "example.com: business.hours (…)". */
  rejected: string[];
}

// --- shapes ------------------------------------------------------------------
//
// Every field is checked against what it holds BEFORE anything is filled.
// The file comes from another tool, and this used to copy whatever it carried:
// `hours: "Mon-Fri 9-5"` would be stored as a string, and the Client tab — the
// only place hours can be edited — then crashed on it every time it opened,
// while a string in `alternateNames` was published one character per name. A
// value of the wrong shape is refused and named in the report, exactly like
// the intake importer's rule: refuse rather than coerce.

/** What a field must be, to be taken. */
type Shape = "text" | "number" | "texts" | "hours" | { limit: number } | { oneOf: readonly string[] };

const KINDS: readonly BusinessKind[] = ["auto-detailing", "window-tint", "ppf", "auto-body", "car-wash", "auto-repair", "other"];

/** Keyed by every field of the type, so a field added there and not here is a
 *  compile error rather than a silently refused column. */
const BUSINESS_SHAPE: Record<keyof BusinessFacts, Shape> = {
  legalName: "text", gmbName: "text", alternateNames: "texts", businessKind: { oneOf: KINDS }, gbpPrimaryCategory: "text", gbpAdditionalCategories: "texts",
  description: "text", gbpDescription: "text", disambiguatingDescription: "text", website: "text",
  streetAddress: "text", addressLine2: "text", addressLocality: "text", addressRegion: "text",
  postalCode: "text", addressCountry: "text",
  latitude: { limit: 90 }, longitude: { limit: 180 }, hasMap: "text",
  telephone: "text", email: "text", priceRange: "text", foundingDate: "text",
  employeesMin: "number", employeesMax: "number", schemaVars: { oneOf: ["rankmath"] },
  serviceRadiusM: "number", hours: "hours", logoUrl: "text", imageUrls: "texts",
};

const OWNER_SHAPE: Record<keyof OwnerIdentity, Shape> = {
  firstName: "text", lastName: "text", displayName: "text", role: { oneOf: ["owner", "founder", "ceo", "other"] },
  roleLabel: "text", telephone: "text", email: "text", imageUrl: "text", bio: "text",
  disambiguatingDescription: "text", occupation: "text", gender: "text", birthDate: "text", education: "text",
};

/** "HH:MM", the form the hours editor writes and generate.ts publishes. */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

function expected(s: Shape): string {
  if (s === "text") return "text expected";
  if (s === "number") return "a number expected";
  if (s === "texts") return "a list of text expected";
  if (s === "hours") return "a list of {day, opens, closes} with HH:MM times expected";
  if ("limit" in s) return `a number between -${s.limit} and ${s.limit} expected`;
  return `one of ${s.oneOf.join(", ")} expected`;
}

/** Opening hours, whole or not at all: half a week read as the whole one is a
 *  claim about the days that fell out. */
function readHours(v: unknown): DayHours[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: DayHours[] = [];
  for (const h of v) {
    if (!h || typeof h !== "object") return undefined;
    const r = h as Record<string, unknown>;
    const said = typeof r.day === "string" ? r.day.trim().toLowerCase() : "";
    const day = WEEKDAYS.find((d) => d.toLowerCase() === said);
    if (!day) return undefined;
    if (r.closed !== undefined && typeof r.closed !== "boolean") return undefined;
    const times = [r.opens, r.closes];
    if (times.some((t) => t !== undefined && (typeof t !== "string" || !HHMM.test(t)))) return undefined;
    const row: DayHours = { day };
    if (typeof r.opens === "string") row.opens = r.opens;
    if (typeof r.closes === "string") row.closes = r.closes;
    if (r.closed === true) row.closed = true;
    out.push(row);
  }
  return out;
}

function accept(s: Shape, v: unknown): unknown {
  if (s === "text") return typeof v === "string" ? v : undefined;
  if (s === "number") return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  if (s === "texts") return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : undefined;
  if (s === "hours") return readHours(v);
  if ("limit" in s) return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= s.limit ? v : undefined;
  return typeof v === "string" && s.oneOf.includes(v) ? v : undefined;
}

/** The fields of `src` that are the shape their field holds. Everything else
 *  is named in `rejected`. Own keys only: "__proto__" in a parsed file is an
 *  own key, and writing it onto a plain object would replace its prototype. */
function shaped<T extends object>(src: unknown, shape: Record<string, Shape>, where: string, rejected: string[]): Partial<T> | undefined {
  if (src === undefined || src === null) return undefined;
  if (typeof src !== "object" || Array.isArray(src)) {
    rejected.push(`${where} (not an object)`);
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (v === undefined || v === null || v === "") continue;
    if (!Object.prototype.hasOwnProperty.call(shape, k)) {
      rejected.push(`${where}.${k} (not a field of this record)`);
      continue;
    }
    const ok = accept(shape[k], v);
    if (ok === undefined) {
      rejected.push(`${where}.${k} (${expected(shape[k])})`);
      continue;
    }
    out[k] = ok;
  }
  return out as Partial<T>;
}

const OWNERS: readonly ProfileOwner[] = ["business", "owner", "ops"];
const STATUSES: readonly ProfileStatus[] = ["live", "not-created", "unknown"];

type ImportProfile = NonNullable<ClientImportRecord["profiles"]>[number];

/** A profile row from the file, or nothing when it is not one. */
function shapedProfile(p: unknown): ImportProfile | undefined {
  if (!p || typeof p !== "object") return undefined;
  const r = p as Record<string, unknown>;
  if (typeof r.platform !== "string" || !r.platform.trim()) return undefined;
  if (!OWNERS.includes(r.belongsTo as ProfileOwner)) return undefined;
  if (r.status !== undefined && !STATUSES.includes(r.status as ProfileStatus)) return undefined;
  if (r.profileUrl !== undefined && typeof r.profileUrl !== "string") return undefined;
  if (r.haveIt !== undefined && typeof r.haveIt !== "boolean") return undefined;
  return {
    platform: r.platform,
    belongsTo: r.belongsTo as ProfileOwner,
    status: r.status as ProfileStatus | undefined,
    profileUrl: r.profileUrl as string | undefined,
    haveIt: r.haveIt as boolean | undefined,
  };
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
function fillInto<T extends object>(target: T, src: Partial<T> | undefined): number {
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

/** Letters and digits only, so "Fick\'s Auto Detailing" and "ficks auto detailing" agree. */
function nameKey(s: string | undefined): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export async function importClientRecords(records: ClientImportRecord[]): Promise<ImportOutcome> {
  const projects = await db.project.toArray();
  const byDomain = new Map<string, string>();
  for (const p of projects) {
    const d = bareDomain(p.business?.website) || bareDomain(p.client);
    if (d && !byDomain.has(d)) byDomain.set(d, p.id);
  }

  const out: ImportOutcome = {
    matched: 0,
    matchedByDomain: 0,
    matchedByName: [],
    unmatched: [],
    projectsWithoutDomain: projects
      .filter((p) => !bareDomain(p.business?.website) && !bareDomain(p.client))
      .map((p) => p.name),
    factsFilled: 0,
    profilesAdded: 0,
    profilesFilled: 0,
    rejected: [],
  };

  for (const rec of records) {
    let projectId = byDomain.get(bareDomain(rec.domain));
    let byName = false;

    /**
     * Fall back to the business name when no project carries the domain.
     *
     * Most projects were created before there was anywhere to put a website, so
     * the domain field is often empty and a perfectly good record misses. Only
     * accepted when EXACTLY ONE project matches — an ambiguous name is worse
     * than no match, because it writes a client's address onto the wrong client.
     */
    if (!projectId) {
      const wanted = [rec.business?.gmbName, rec.business?.legalName, rec.domain.split(".")[0]]
        .map(nameKey)
        .filter(Boolean);
      const hits = projects.filter((p) => {
        const pk = nameKey(p.name);
        return !!pk && wanted.some((w) => w === pk || w.startsWith(pk) || pk.startsWith(w));
      });
      if (hits.length === 1) {
        projectId = hits[0].id;
        byName = true;
      }
    }

    if (!projectId) {
      out.unmatched.push(rec.domain);
      continue;
    }
    out.matched += 1;
    if (byName) out.matchedByName.push({ domain: rec.domain, project: projects.find((p) => p.id === projectId)!.name });
    else out.matchedByDomain += 1;

    // Read NOW, not from the list taken before the loop. Two records for one
    // client in one file — the apex and the www spelling of its domain — each
    // merged into that same stale copy, so the second write put back the
    // blanks the first had just filled.
    const project = await db.project.get(projectId);
    if (!project) continue;
    const business: BusinessFacts = { ...(project.business ?? {}) };
    const owner: OwnerIdentity = { ...(project.owner ?? {}) };
    out.factsFilled += fillInto(business, shaped<BusinessFacts>(rec.business, BUSINESS_SHAPE, `${rec.domain}: business`, out.rejected));
    out.factsFilled += fillInto(owner, shaped<OwnerIdentity>(rec.owner, OWNER_SHAPE, `${rec.domain}: owner`, out.rejected));
    // Backfill the project's own domain when it had none, so the NEXT import
    // matches on the domain instead of guessing at the name again.
    const backfillDomain = !bareDomain(project.client) && rec.domain ? { client: rec.domain } : {};
    await db.project.update(projectId, { business, owner, updatedAt: Date.now(), ...backfillDomain });

    if (Array.isArray(rec.profiles) && rec.profiles.length) {
      const existing = await db.profileEntry.where("projectId").equals(projectId).toArray();
      const byId = new Map(existing.map((e) => [e.id, e]));
      const writes: ProfileEntry[] = [];
      const now = Date.now();

      for (const raw of rec.profiles) {
        const p = shapedProfile(raw);
        if (!p) {
          out.rejected.push(`${rec.domain}: a profile row (needs a platform and belongsTo of ${OWNERS.join("/")})`);
          continue;
        }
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
