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
  /**
   * When you last pulled a full Ahrefs backlink-profile export (Referring
   * domains, etc.) for THIS domain as the target — logged from the filename
   * of an Ahrefs export you already downloaded, via
   * backlinkScanLog.ts. Independent of everything else on this record: a
   * vendor can be fully priced and still never have had its own backlink
   * profile pulled, or vice versa.
   */
  lastBacklinkScanAt?: number;
  /** The exact filename that produced lastBacklinkScanAt, for provenance/debugging. */
  lastBacklinkScanFile?: string;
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
 * whatever's actually on file, from ANY source (CSV row, live LinkDetective
 * lookup, an Ahrefs check, an Ahrefs metrics import). A stored boolean would
 * drift the moment data arrived through a DIFFERENT path than whichever one
 * last set it — this can't drift because there's nothing to keep in sync.
 *
 * The gate is specifically PRICING (min or avg price), not "any field at
 * all." A vendor can have DR/traffic on file (from a live Ahrefs check or an
 * Ahrefs metrics import) and still have no priced, contactable seller —
 * LinkDetective simply never found one. For outreach that vendor is exactly
 * as unactionable as one we know nothing about at all: no price, no one to
 * email, nothing to do but keep researching. Gating on pricing alone keeps
 * that outcome consistent regardless of what else happens to be on file, and
 * keeps every other tab (All/Available/Shortlisted/etc.) reading as "vendors
 * I can actually act on" without a second toggle layered on top to get there.
 */
export function vendorNeedsData(v: LinkVendor): boolean {
  return v.minPrice == null && v.avgPrice == null;
}
