// ---------------------------------------------------------------------------
// LinkDetective live lookups — refreshes marketplace vendors (or adds new
// ones) straight from LinkDetective's own API (see companion/providers/
// linkdetective.mjs) instead of a manual CSV export. One companion round-trip
// returns price/DR/traffic AND up to 3 seller contacts (with responsiveness
// badges) per domain — richer than the CSV, which only ever carried a single
// seller-contact column.
//
// Shares the exact upsert-by-domain semantics as importCsv.ts (refresh
// pricing/metrics, preserve status/notes, merge-not-replace contacts) so a
// vendor behaves identically whether it arrived via CSV or via this API.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { getVerifyConfig } from "@/lib/backlinks/verifyConfig";
import { companionPost } from "@/lib/backlinks/companionClient";
import type { LinkVendor, VendorContact } from "@/lib/marketplace/types";

export interface LinkDetectiveSeller {
  name?: string;
  email?: string | null;
  websiteUrl?: string | null;
  price?: number;
  priceUpdatedAt?: string;
  badge?: string;
  badgeReason?: string;
}

export interface LinkDetectiveFlags {
  dnsError?: boolean;
  googleNews?: boolean;
}

export interface LinkDetectiveDomainResult {
  domain: string;
  price?: number;
  avg?: number;
  median?: number;
  sellerCount?: number;
  dr?: number;
  organicTraffic?: number;
  topTrafficCountry?: string;
  referringDomains?: number;
  backlinks?: number;
  organicKeywords?: number;
  flags?: LinkDetectiveFlags;
  sellers?: LinkDetectiveSeller[];
}

export interface LinkDetectiveQuota {
  used: number;
  limit: number;
  remaining: number;
  period: string;
}

export interface LinkDetectiveLookupResponse {
  results: LinkDetectiveDomainResult[];
  notFound: string[];
  count: number;
  quota: LinkDetectiveQuota | null;
  isPro?: boolean;
  /** If true, this batch response is incomplete per LinkDetective's own docs — never silently treat it as a full result set. */
  truncated?: boolean;
}

export function requireLinkDetectiveKey(): string {
  const key = getVerifyConfig().linkDetectiveApiKey?.trim();
  if (!key) {
    throw new Error(
      "No LinkDetective API token configured — open Verify settings and paste one from your LinkDetective Profile page.",
    );
  }
  return key;
}

function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

function sameContact(a: VendorContact, b: VendorContact): boolean {
  return (!!a.email && a.email === b.email) || (!!a.url && a.url === b.url);
}

function contactFromSeller(seller: LinkDetectiveSeller): VendorContact {
  return {
    id: uid(),
    label: seller.name,
    email: seller.email ?? undefined,
    url: seller.websiteUrl ?? undefined,
    badge: seller.badge,
    badgeReason: seller.badgeReason,
    priceUpdatedAt: seller.priceUpdatedAt,
  };
}

/**
 * Merge LinkDetective's sellers into a vendor's existing contact list —
 * refreshes badge/label/email on a match (by email or url), appends anything
 * new, and never drops a manually-added contact LinkDetective doesn't know
 * about (e.g. a direct relationship the agency has outside the marketplace).
 */
function mergeContacts(existing: VendorContact[], sellers: LinkDetectiveSeller[] | undefined): VendorContact[] {
  if (!sellers || sellers.length === 0) return existing;
  const merged = existing.slice();
  for (const raw of sellers) {
    const incoming = contactFromSeller(raw);
    const i = merged.findIndex((c) => sameContact(c, incoming));
    if (i === -1) merged.push(incoming);
    else merged[i] = { ...incoming, id: merged[i].id };
  }
  return merged;
}

/**
 * Raw companion call — dedup + chunking (100/domains per HTTP call to
 * LinkDetective) happens companion-side. 60s timeout: a large pasted list can
 * span several sequential upstream calls, well past the companion client's
 * usual 15s default for single-shot routes.
 */
export async function lookupDomains(domains: string[]): Promise<LinkDetectiveLookupResponse> {
  const token = requireLinkDetectiveKey();
  const clean = [...new Set(domains.map(normalizeDomain).filter(Boolean))];
  if (clean.length === 0) return { results: [], notFound: [], count: 0, quota: null };
  return companionPost<LinkDetectiveLookupResponse>("/v1/linkdetective/lookup", { token, domains: clean }, 60_000);
}

export interface LinkDetectiveUpsertResult {
  added: number;
  updated: number;
  /** Of `added`+`updated`, how many carry no LinkDetective pricing (notFound domains persisted as manual-outreach prospects, not just reported). */
  noData: number;
  notFound: string[];
  quota: LinkDetectiveQuota | null;
  truncated: boolean;
}

/**
 * Upsert-by-domain against the live API — same semantics as importVendorCsv:
 * refreshes pricing/metrics for domains already on file (preserving
 * status/notes), adds any domain not yet in the marketplace as a new vendor.
 * Used for BOTH "Refresh from LinkDetective" (pass existing vendors' domains)
 * and "Look up domains" (pass a pasted list of new ones) — same code path,
 * since upsert already does the right thing in either direction.
 *
 * Domains LinkDetective can't price are NOT discarded — they're persisted as
 * bare prospect rows (linkDetectiveNotFound: true, no fabricated pricing) so
 * the agency can run its own Ahrefs traffic check and add contacts manually,
 * instead of losing the list the moment the page reloads.
 */
export async function upsertVendorsFromLinkDetective(domains: string[]): Promise<LinkDetectiveUpsertResult> {
  const resp = await lookupDomains(domains);
  const existingRows = await db.linkVendor.toArray();
  const byDomain = new Map(existingRows.map((v) => [v.domain, v]));

  const now = Date.now();
  const toAdd: LinkVendor[] = [];
  let updated = 0;
  let noData = 0;

  for (const r of resp.results) {
    const domain = normalizeDomain(r.domain);
    const existing = byDomain.get(domain);
    if (existing) {
      const contacts = mergeContacts(existing.contacts, r.sellers);
      await db.linkVendor.update(existing.id, {
        minPrice: r.price ?? existing.minPrice,
        avgPrice: r.avg ?? existing.avgPrice,
        medianPrice: r.median ?? existing.medianPrice,
        sellersCount: r.sellerCount ?? existing.sellersCount,
        importDomainRating: r.dr ?? existing.importDomainRating,
        importTraffic: r.organicTraffic ?? existing.importTraffic,
        topTrafficCountry: r.topTrafficCountry ?? existing.topTrafficCountry,
        refDomains: r.referringDomains ?? existing.refDomains,
        backlinksCount: r.backlinks ?? existing.backlinksCount,
        keywordsCount: r.organicKeywords ?? existing.keywordsCount,
        dnsError: r.flags?.dnsError ?? existing.dnsError,
        googleNews: r.flags?.googleNews ?? existing.googleNews,
        contacts,
        linkDetectiveNotFound: false, // this lookup DID find it — clear any earlier not-found flag
        updatedAt: now,
      });
      updated += 1;
    } else {
      const vendor: LinkVendor = {
        id: uid(),
        domain,
        minPrice: r.price,
        avgPrice: r.avg,
        medianPrice: r.median,
        sellersCount: r.sellerCount,
        importDomainRating: r.dr,
        importTraffic: r.organicTraffic,
        topTrafficCountry: r.topTrafficCountry,
        refDomains: r.referringDomains,
        backlinksCount: r.backlinks,
        keywordsCount: r.organicKeywords,
        dnsError: r.flags?.dnsError,
        googleNews: r.flags?.googleNews,
        contacts: mergeContacts([], r.sellers),
        status: "available",
        source: "import:linkdetective-api",
        createdAt: now,
        updatedAt: now,
      };
      toAdd.push(vendor);
      byDomain.set(domain, vendor); // guards a duplicate domain within one pasted list
    }
  }

  for (const raw of resp.notFound) {
    const domain = normalizeDomain(raw);
    if (!domain) continue;
    const existing = byDomain.get(domain);
    if (existing) {
      // Already a vendor (e.g. from an earlier CSV import) — flag it, but
      // never touch its pricing/contacts just because THIS lookup missed it.
      if (!existing.linkDetectiveNotFound) {
        await db.linkVendor.update(existing.id, { linkDetectiveNotFound: true, updatedAt: now });
        updated += 1;
      }
      noData += 1;
    } else {
      const vendor: LinkVendor = {
        id: uid(),
        domain,
        contacts: [],
        status: "available",
        source: "lookup:linkdetective-not-found",
        linkDetectiveNotFound: true,
        createdAt: now,
        updatedAt: now,
      };
      toAdd.push(vendor);
      byDomain.set(domain, vendor);
      noData += 1;
    }
  }

  if (toAdd.length > 0) await db.linkVendor.bulkAdd(toAdd);

  return { added: toAdd.length, updated, noData, notFound: resp.notFound, quota: resp.quota, truncated: !!resp.truncated };
}
