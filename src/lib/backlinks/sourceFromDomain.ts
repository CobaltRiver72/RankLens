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
import type { SourceCategory, SourceLibraryEntry } from "./types";

/** The categories worth offering from a one-click add, in the order they get used. */
export const QUICK_CATEGORIES: { value: SourceCategory; label: string }[] = [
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
  const key = input.domainKey.toLowerCase();
  const existing = (await db.sourceLibrary.toArray()).find((e) => e.domainKey.toLowerCase() === key);

  const payload: Omit<SourceLibraryEntry, "id" | "createdAt" | "updatedAt"> = {
    domainKey: key,
    aliases: existing?.aliases,
    name: existing?.name || input.host,
    category: input.category,
    appliesTo: existing?.appliesTo ?? "website",
    industryTags: existing?.industryTags ?? ["universal"],
    priority: existing?.priority ?? "recommended",
    submitUrl: existing?.submitUrl,
    homepageUrl: existing?.homepageUrl ?? `https://${input.host}`,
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
