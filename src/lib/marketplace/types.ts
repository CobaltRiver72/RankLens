// ---------------------------------------------------------------------------
// Link Marketplace — a GLOBAL vendor directory (domains you can buy links
// from: pricing, contacts, authority/traffic), deliberately NOT scoped to any
// one client project. Same reasoning as sourceLibrary in backlinks/types.ts:
// vendors don't belong to a client, they belong to the agency, and get reused
// across every client's link-building work.
// ---------------------------------------------------------------------------

export type VendorStatus = "available" | "shortlisted" | "contacted" | "purchased" | "rejected";

export const VENDOR_STATUS_LABEL: Record<VendorStatus, string> = {
  available: "Available",
  shortlisted: "Shortlisted",
  contacted: "Contacted",
  purchased: "Purchased",
  rejected: "Rejected",
};

export interface VendorContact {
  id: string; // uid()
  label?: string; // e.g. "Outreach Freaks", "John (Equote)"
  email?: string;
  url?: string; // website / contact form, whichever the provider gave
  // Responsiveness signal from LinkDetective's live API (v2 /domains) — not
  // present on CSV-imported or manually-added contacts.
  badge?: string; // e.g. "responsive"
  badgeReason?: string; // e.g. "Replies to most inquiries within 48 hours"
  /** When this seller's price was last updated, per LinkDetective (ISO-ish string, as they send it — not reformatted). */
  priceUpdatedAt?: string;
}

export interface LinkVendor {
  id: string; // uid()
  domain: string; // bare, lowercase, e.g. "automoli.com" — the dedupe key on import
  // Pricing (from a marketplace export like LinkDetective, or entered by hand):
  minPrice?: number;
  avgPrice?: number;
  medianPrice?: number;
  sellersCount?: number; // how many distinct sellers offer this domain
  // Link-profile metrics as exported (Ahrefs-sourced via the marketplace tool,
  // NOT independently verified by RankLens — see importDomainRating/Traffic
  // vs. liveDomainRating/Traffic below for why these stay separate fields).
  refDomains?: number;
  backlinksCount?: number;
  keywordsCount?: number;
  /** LinkDetective-only signal: the country most of this domain's organic traffic comes from. */
  topTrafficCountry?: string;
  /** LinkDetective-only quality/authority flags — worth a warning (dnsError) or a callout (googleNews) in the UI, not just discarded. */
  dnsError?: boolean;
  googleNews?: boolean;
  // Import-derived metrics (whatever the CSV said at import time):
  importDomainRating?: number;
  importTraffic?: number;
  // Live-checked metrics (via the same Ahrefs companion routes domainMetrics.ts
  // uses) — kept separate from the imported values on purpose, same rule as
  // DomainMetricsResult: a live check must never silently overwrite, or get
  // overwritten by, an imported number of unknown recency.
  liveDomainRating?: number;
  liveDrCheckedAt?: number;
  liveTraffic?: number;
  liveTrafficCheckedAt?: number;
  contacts: VendorContact[];
  status: VendorStatus;
  notes?: string;
  /** How this row entered the library: "manual" or "import:<filename>". Informational only. */
  source: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * "Needs data" is deliberately NOT a stored flag — it's derived fresh from
 * whatever fields are actually filled in, from ANY source (CSV row, live
 * LinkDetective lookup, or an Ahrefs check). That means:
 *   - a bare CSV row with only a domain name lands here with zero extra code
 *   - a LinkDetective "not found" domain lands here (it's a bare row too)
 *   - running an Ahrefs check on either one clears it the instant real data
 *     lands, with no flag to remember to update
 * A stored boolean would drift the moment data arrived through a DIFFERENT
 * path than whichever one last set it — this can't drift because there's
 * nothing to keep in sync.
 */
export function vendorNeedsData(v: LinkVendor): boolean {
  return (
    v.minPrice == null &&
    v.avgPrice == null &&
    v.medianPrice == null &&
    v.sellersCount == null &&
    v.refDomains == null &&
    v.backlinksCount == null &&
    v.keywordsCount == null &&
    v.topTrafficCountry == null &&
    v.dnsError == null &&
    v.googleNews == null &&
    v.importDomainRating == null &&
    v.importTraffic == null &&
    v.liveDomainRating == null &&
    v.liveTraffic == null
  );
}

/**
 * Outreach-ready, specifically: a vendor can have DR/traffic on file (from a
 * live Ahrefs check or an Ahrefs metrics import) and still have no min/avg
 * price at all — LinkDetective simply never found a priced, contactable
 * seller for it. That vendor is NOT "needs data" (vendorNeedsData is false —
 * it has real data), but there's nothing to act on: no price, no seller to
 * email. This is the narrower, pricing-specific check for "is there actually
 * something here to outreach on," independent of vendorNeedsData().
 */
export function vendorHasPricing(v: LinkVendor): boolean {
  return v.minPrice != null || v.avgPrice != null;
}
