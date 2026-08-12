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
 * that outcome consistent regardless of what else happens to be on file.
 *
 * This is a statement about the DATA only, true at any status — a Purchased
 * vendor with no price on file is still a real gap worth flagging, so the
 * badge/banner that use this stay visible however far along the vendor is.
 * Which vendors get BUCKETED into the "Needs data" tab is a different (and
 * narrower) question — see vendorInResearchQueue below.
 */
export function vendorNeedsData(v: LinkVendor): boolean {
  return v.minPrice == null && v.avgPrice == null;
}

/**
 * The "Needs data" TAB's bucket: no pricing AND still sitting at the default
 * "available" status, i.e. the user hasn't made any call on it yet. That tab
 * is a to-research queue, and a queue is only meaningful while nothing has
 * been decided.
 *
 * Splitting this from vendorNeedsData fixes a real trap: bucketing the tab on
 * pricing alone meant an explicit user decision could be silently swallowed.
 * One-click shortlisting a no-pricing vendor wrote status="shortlisted" and
 * then the row still didn't show under Shortlisted (no price ⇒ still stuck in
 * Needs data), so the star looked like it did nothing. An explicit triage
 * decision beats automatic bucketing, always — once you've touched a vendor it
 * belongs in the tab you put it in, priced or not (the "needs data" badge
 * comes along with it so the gap is still visible there).
 *
 * The two predicates can't drift apart: this one is defined in terms of the
 * other, and both read straight off the record.
 */
export function vendorInResearchQueue(v: LinkVendor): boolean {
  return vendorNeedsData(v) && v.status === "available";
}

/**
 * The shortlist star is deliberately a VIEW of `status`, not a field of its
 * own — same rule as vendorNeedsData above, for the same reason. A stored
 * `starred` boolean would be a second place to record "I want this one," free
 * to disagree with the status dropdown that already records exactly that
 * (star it in the table, set it back to Available in the sidebar, and now two
 * fields say opposite things and nothing can adjudicate). Derived from the one
 * field there is, the table star and the sidebar dropdown are literally the
 * same state and the same write, so they cannot disagree.
 */
export function vendorIsStarred(v: LinkVendor): boolean {
  return v.status === "shortlisted";
}
