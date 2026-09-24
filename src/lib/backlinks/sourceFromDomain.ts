// ---------------------------------------------------------------------------
// Promoting a referring domain into the GLOBAL source library.
//
// The library is deliberately not project-scoped (sourceLibrary carries no
// projectId), and that is the whole value here: a placement proven on one
// client is a placement available to all 35. Finding a good directory while
// auditing NVS and having it appear as a known source when working the next
// client is the difference between a list that compounds and thirty-five lists
// that do not.
//
// What makes an entry hand-offable is exampleUrl. A VA given "get a link on
// tintingsource.com" has to guess what that means; a VA given a working example
// can copy its shape. So the example is carried across from the client where the
// link was actually found, along with which client that was.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { addSource } from "./sources";
import { keysForDomain } from "./canonical";
import type { SourceCategory, SourceLibraryEntry } from "./types";

/** The categories worth offering from a one-click add, in the order they get used. */
export const QUICK_CATEGORIES: { value: SourceCategory; label: string }[] = [
  { value: "pr", label: "PR (wire pickup)" },
  { value: "news", label: "News (earned coverage)" },
  { value: "citation", label: "Citation" },
  { value: "directory", label: "Directory" },
  { value: "social", label: "Social" },
  { value: "bio", label: "Bio / profile" },
  { value: "guest-post", label: "Guest post" },
  { value: "review", label: "Review" },
  { value: "industry", label: "Industry" },
  { value: "other", label: "Other" },
];

/**
 * Every domainKey already in the library, lowercased, INCLUDING aliases.
 *
 * Aliases matter: yellowpages.com and yp.com are one source, and an indicator
 * that ignored them would invite the same source being added twice under two
 * names — which is the exact duplication the library exists to prevent.
 */
export async function sourceKeySet(): Promise<Set<string>> {
  const rows = await db.sourceLibrary.toArray();
  const out = new Set<string>();
  for (const r of rows) {
    out.add(r.domainKey.toLowerCase());
    for (const a of r.aliases ?? []) out.add(a.toLowerCase());
  }
  return out;
}

/** The key a referring domain is stored under in the library — its ICANN registrable domain. */
export function libraryKeyFor(domainKey: string): string {
  return (keysForDomain(domainKey).regDomain || domainKey).toLowerCase();
}

/**
 * The library entry a referring domain belongs to, matched the way it was ADDED.
 *
 * addSourceFromDomain files a platform site under the platform
 * ("acme.blogspot.com" → "blogspot.com"), but the row buttons looked the entry
 * up by the site's own key, never found it, and kept offering "Add" — each click
 * quietly appending another category, with archive and remove out of reach.
 * An entry typed in under the exact site key still matches first.
 */
export function libraryEntryFor(rows: readonly SourceLibraryEntry[], domainKey: string): SourceLibraryEntry | undefined {
  const keys = [...new Set([domainKey.toLowerCase(), libraryKeyFor(domainKey)])];
  for (const key of keys) {
    const hit = rows.find(
      (e) => e.domainKey.toLowerCase() === key || (e.aliases ?? []).some((a) => a.toLowerCase() === key),
    );
    if (hit) return hit;
  }
  return undefined;
}

export interface AddFromDomainInput {
  domainKey: string;
  /** Display host, used as the source name when there is nothing better. */
  host: string;
  category: SourceCategory;
  /** A real live backlink on this source. */
  exampleUrl?: string;
  /** Name of the client the example came from. */
  exampleFrom?: string;
  free?: boolean;
}

/**
 * Add (or enrich) a library entry from a referring domain.
 *
 * addSource dedupes on domainKey and UPDATES in place, so adding the same
 * source from a second client does not duplicate it — it fills in whatever that
 * client can prove. Existing fields are preserved rather than blanked: a second
 * client's add must never wipe an example the first one established.
 */
export async function addSourceFromDomain(input: AddFromDomainInput): Promise<string> {
  // Same reduction as the paste path, so a domain added from a table row and one
  // pasted in a list land on the same library entry rather than two.
  const key = libraryKeyFor(input.domainKey);
  const existing = (await db.sourceLibrary.toArray()).find((e) => e.domainKey.toLowerCase() === key);

  /**
   * The primary is set ONCE, when the source first enters the library.
   *
   * Overwriting it here looked harmless and was not: bulkAddSources routes
   * through this function, so re-pasting a list under a different category would
   * silently rewrite the primary of every domain already in the library — and the
   * primary is what a thousand Domains rows display. A later category becomes an
   * ADDITIONAL one instead, which is the same rule the menu follows.
   */
  const alreadyHas = existing ? [existing.category, ...(existing.alsoCategories ?? [])] : [];
  const extras = existing
    ? alreadyHas.includes(input.category)
      ? (existing.alsoCategories ?? [])
      : [...(existing.alsoCategories ?? []), input.category]
    : undefined;

  const payload: Omit<SourceLibraryEntry, "id" | "createdAt" | "updatedAt"> = {
    domainKey: key,
    aliases: existing?.aliases,
    name: existing?.name || input.host,
    category: existing ? existing.category : input.category,
    alsoCategories: extras,
    appliesTo: existing?.appliesTo ?? "website",
    industryTags: existing?.industryTags ?? ["universal"],
    priority: existing?.priority ?? "recommended",
    submitUrl: existing?.submitUrl,
    // The platform's, not the host of whichever client added it first: the entry
    // is global, and "https://acme.blogspot.com" is one client's blog.
    homepageUrl: existing?.homepageUrl ?? `https://${key}`,
    // Keep the first proven example; only fill it when there isn't one.
    exampleUrl: existing?.exampleUrl ?? input.exampleUrl,
    exampleFrom: existing?.exampleUrl ? existing.exampleFrom : input.exampleFrom,
    free: input.free ?? existing?.free,
    defaultDr: existing?.defaultDr,
    notes: existing?.notes,
    origin: existing?.origin ?? "portfolio",
    active: existing?.active ?? true,
  };
  return addSource(payload);
}

/**
 * Add many sources at once from pasted text.
 *
 * A PR campaign syndicates to hundreds of news domains, and marking those one
 * row at a time is not a workflow anyone completes — the whole value of the
 * library is that it is marked ONCE, so the act of marking has to be bulk.
 *
 * Accepts anything paste-shaped: full URLs, bare hosts, one per line or
 * comma-separated. Each is reduced to its host, deduped, and run through
 * addSourceFromDomain, so re-pasting a list that overlaps an earlier one updates
 * rather than duplicating.
 */
export function parseHostList(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const t = raw.trim();
    if (!t) continue;
    // The app's own resolver, not string surgery: regDomain is the ICANN
    // registrable domain, which for a source library is the PLATFORM —
    // nvscustoms.github.io reduces to github.io, and lifestyle.celebhomes.net to
    // celebhomes.net. One entry then covers every client's page on that host,
    // which is the whole point of a shared library. The Domains tab is untouched
    // and still lists each subdomain as its own linking site.
    const keys = keysForDomain(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    const host = (keys.regDomain || keys.domainKey || "").toLowerCase();
    // A bare word with no dot is not a domain; silently importing it would put
    // junk in a library that gets handed to a VA.
    if (!host.includes(".")) continue;
    out.add(host);
  }
  return [...out];
}

export interface BulkAddResult {
  added: number;
  updated: number;
  hosts: string[];
}

export async function bulkAddSources(
  text: string,
  category: SourceCategory,
  opts: { free?: boolean; exampleFrom?: string } = {},
): Promise<BulkAddResult> {
  const hosts = parseHostList(text);
  const before = new Set((await db.sourceLibrary.toArray()).map((e) => e.domainKey.toLowerCase()));
  let added = 0;
  let updated = 0;
  for (const host of hosts) {
    const existed = before.has(host);
    await addSourceFromDomain({
      domainKey: host,
      host,
      category,
      free: opts.free,
      exampleFrom: opts.exampleFrom,
    });
    if (existed) updated += 1;
    else added += 1;
  }
  return { added, updated, hosts };
}

/**
 * Categories the operator has invented, discovered from the library itself.
 *
 * No table backs these: a category exists because a source uses it. That keeps
 * one source of truth, needs no migration, and lets a category the operator has
 * emptied disappear on its own — a category with nothing in it is not one anyone
 * needs offered in a picker.
 *
 * `builtins` is passed in rather than imported to keep this module free of a
 * dependency on the view layer, where the label maps live.
 */
export async function customCategories(builtins: readonly string[]): Promise<string[]> {
  const known = new Set(builtins);
  const seen = new Set<string>();
  for (const e of await db.sourceLibrary.toArray()) {
    // Every assigned category, not just the primary: one used only as a
    // secondary is still a category the operator invented, and leaving it out
    // would drop it from every picker the moment it stopped being anyone's
    // first choice.
    for (const c of [e.category, ...(e.alsoCategories ?? [])]) {
      if (c && !known.has(c)) seen.add(c);
    }
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

/** Trim a typed category name to something safe to store and show. */
export function normalizeCategoryName(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, " ");
  if (t.length < 2 || t.length > 40) return null;
  return t;
}

/** Primary first, then extras — the order they are listed in. */
export function allCategories(e: { category: string; alsoCategories?: string[] }): string[] {
  return [e.category, ...(e.alsoCategories ?? []).filter((c) => c !== e.category)];
}

export function hasCategory(e: { category: string; alsoCategories?: string[] }, cat: string): boolean {
  return allCategories(e).includes(cat);
}

/**
 * Add or remove one category on a source, leaving the primary alone.
 *
 * The primary is deliberately immovable here. It is what the Domains row shows,
 * and letting a click in a multi-select menu silently change what a thousand
 * table rows display is exactly the kind of surprise that makes people stop
 * trusting a control. Removing the source and re-adding it is the way to change
 * it — explicit, and hard to do by accident.
 */
export async function toggleSourceCategory(domainKey: string, category: string): Promise<"added" | "removed" | "primary"> {
  const entry = libraryEntryFor(await db.sourceLibrary.toArray(), domainKey);
  if (!entry) return "primary";
  if (entry.category === category) return "primary";

  const also = entry.alsoCategories ?? [];
  const has = also.includes(category);
  const next = has ? also.filter((c) => c !== category) : [...also, category];
  await db.sourceLibrary.put({ ...entry, alsoCategories: next, updatedAt: Date.now() });
  return has ? "removed" : "added";
}
