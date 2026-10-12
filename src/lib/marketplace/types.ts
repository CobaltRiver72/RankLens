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
  /** The prices' currency when a sheet said so ("€120", "GBP"): 3 letters. Absent: dollars, as before. */
  priceCurrency?: string;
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
  /**
   * When importDomainRating/importTraffic were observed — the export's own date
   * (from its Ahrefs filename) when it has one, else the moment it was imported.
   * A file only replaces those two numbers when it is at least this new, so
   * dropping a January export after a September one no longer rolls a vendor
   * back to January's figures. Absent on rows that predate it; the first file
   * to touch such a row sets it.
   */
  importMetricsAt?: number;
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
  /**
   * When LinkDetective was last ASKED about this domain — whatever it answered.
   * Stamped on found AND not-found alike, which is the entire point: "no
   * pricing on file" and "never asked" are different facts, and only a stored
   * event can tell them apart (see vendorPriceCheckedBefore below).
   *
   * Without this a bulk import re-asks every domain LinkDetective has already
   * answered "no pricing" for — 11,267 rows in the live database — spending
   * quota it can predict will return nothing. Same shape and same reasoning as
   * lastBacklinkScanAt: an event timestamp, not a status flag.
   */
  lastLinkDetectiveCheckAt?: number;
  /**
   * Free-text + preset segment labels (e.g. "PPF", "Ceramic Coating"), used to
   * re-segment a 14k-row directory by the service vertical a vendor is
   * relevant to. Deliberately un-indexed: filtering runs over the rows
   * useLiveQuery already holds in memory, so no Dexie index (and no version
   * bump) is needed — see VENDOR_TAG_PRESETS and lib/marketplace/tags.ts.
   */
  tags?: string[];
  contacts: VendorContact[];
  status: VendorStatus;
  /** The status a vendor had when it was rejected, so un-rejecting puts it back (Contacted stays Contacted), not always to Available. */
  statusBeforeReject?: VendorStatus;
  /** The prices were typed by hand (the detail sheet): a LinkDetective re-check, even forced, doesn't overwrite them. */
  pricesByHand?: boolean;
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

/**
 * Rejected — a permanent verdict, and the only status that hides a vendor from
 * every other view.
 *
 * Derived from `status` for the same reason as the star: one field, one write,
 * nothing to drift. But rejection carries two consequences the other statuses
 * don't, and both exist to kill the same recurring chore — junk sites coming
 * back to be re-judged after every import:
 *
 *   1. Rejected rows are excluded from All / Available / Shortlisted /
 *      Contacted / Purchased AND from the Needs-data queue. They live in the
 *      Rejected tab and nowhere else, so a working view never re-surfaces a
 *      site already ruled out.
 *   2. The importer never spends LinkDetective quota on them again, at any
 *      size of file, forever — see the rejected bucket in ahrefsRefDomains.ts.
 *      Re-dropping a report full of known junk therefore costs nothing.
 *
 * Reversible in one click: the row's star un-rejects (VendorStar's lock rule
 * treats "rejected" as togglable precisely so this verdict is never a trap).
 */
export function vendorIsRejected(v: LinkVendor): boolean {
  return v.status === "rejected";
}

/**
 * Legacy evidence that LinkDetective was already asked about a domain, for the
 * 11,267 real rows that predate lastLinkDetectiveCheckAt.
 *
 * Those rows were created BY a LinkDetective miss — `source` is
 * "lookup:linkdetective-not-found", "import:linkdetective-not-found.csv" or
 * "recovery:linkdetective-not-found-2026-08-11.txt" — so the source string is
 * the only evidence they carry that the question was ever put. Sniffing a
 * provenance string is not how a predicate should work, and a one-shot
 * backfillLinkDetectiveCheckedFromSource() (tags.ts) exists to normalize them
 * onto the real field. This fallback still has to exist, permanently: the
 * FIRST bulk import must be safe even if that backfill is never run, and a
 * fallback that quietly stops being consulted is a fallback that re-spends
 * 11,267 quota the day someone deletes it.
 *
 * Verified against the live database before shipping: 11,267 unpriced rows
 * match, and ZERO priced rows do — so this can't misclassify a vendor that
 * actually has pricing.
 */
const LEGACY_NOT_FOUND_SOURCE_RE = /not-?found/i;

/**
 * "LinkDetective has already answered for this domain" — whatever the answer
 * was. NOT the same question as vendorNeedsData(), and conflating the two is
 * what makes a 25k-row import re-buy answers it already owns.
 */
export function vendorPriceCheckedBefore(v: LinkVendor): boolean {
  return v.lastLinkDetectiveCheckAt != null || LEGACY_NOT_FOUND_SOURCE_RE.test(v.source ?? "");
}

/**
 * Asked, and the answer was "no pricing." Derived from the two predicates
 * above rather than stored, same rule as everything else in this file: there's
 * no third field to drift.
 *
 * This is the bucket a bulk import must NOT re-price by default. Re-asking is
 * still available as an explicit, separately-costed opt-in in the import
 * confirm dialog — prices do appear over time, so the answer isn't permanent,
 * it's just not worth 11,267 quota by accident.
 */
export function vendorConfirmedNoPricing(v: LinkVendor): boolean {
  return vendorPriceCheckedBefore(v) && vendorNeedsData(v);
}

/**
 * Untagged, for the "No tags" filter. Its own predicate rather than an inline
 * `!v.tags?.length` at each call site because "untagged" has three distinct
 * on-disk shapes — field absent (every row predating tags), `[]` (all tags
 * removed in the detail sheet), and `[""]`-style junk that normalizeTags would
 * have stripped — and a filter that misses any of them hides rows from someone
 * re-tagging 14k of them.
 */
export function vendorIsUntagged(v: LinkVendor): boolean {
  return !v.tags || v.tags.filter((t) => t && t.trim()).length === 0;
}

/**
 * Starting points for the tag picker, in the verticals this agency actually
 * sells. Presets exist to keep spelling consistent across 14k rows ("PPF" vs
 * "ppf" vs "Paint Protection Film" would fragment the filter) — free text is
 * still accepted for anything not listed, and normalizeTags() folds
 * case-insensitive duplicates either way.
 */
export const VENDOR_TAG_PRESETS = [
  "PPF",
  "Ceramic Coating",
  "Window Tinting",
  "Auto Detailing",
  "Car Wash",
  "Paint Correction",
  "Wraps / Vinyl",
  "Automotive (general)",
] as const;

/**
 * A resumable bulk LinkDetective pricing run.
 *
 * Lives in Dexie rather than localStorage for one reason that matters: it can
 * be written in the SAME transaction as the vendor rows a chunk produced, so
 * "rows committed" and "cursor advanced" are one atomic fact. Any store that
 * can't join that transaction leaves a window where a crash either re-spends a
 * chunk's quota or drops its results — and quota is real money.
 *
 * Excluded from vault sync on purpose (see syncTables() in lib/vault.ts): a
 * mirrored run record would be hydrated by a second browser, and both would
 * then offer to resume the same queue and double-spend it.
 */
export interface MarketplaceImportRun {
  id: string;
  createdAt: number;
  updatedAt: number;
  /**
   * "running" plus a stale heartbeatAt is how a CRASHED run is told from one
   * genuinely live in another tab — there is no other signal, since a closed
   * tab gets no chance to write "paused".
   */
  status: "running" | "paused" | "done";
  heartbeatAt: number;
  sourceFile: string;
  targetDomain?: string;
  tags: string[];
  /**
   * Whether LinkDetective's DR/Traffic beat what's already on the row.
   *
   * False (a file import): phase 1 has just written the user's own DATED Ahrefs
   * export, so LinkDetective only fills gaps — `existing ?? incoming`.
   * True (a toolbar Refresh / Look up): the user explicitly asked LinkDetective
   * for a fresh answer, so its answer wins — `incoming ?? existing`.
   *
   * Carried on the RECORD rather than passed as an argument because a resume
   * has only the record: without it, resuming a refresh would silently switch
   * precedence halfway through the same queue.
   *
   * Pricing and seller contacts are not affected either way — LinkDetective owns
   * those unconditionally.
   */
  incomingMetricsWin?: boolean;
  /**
   * Immutable, deduped, in chunk order — literally the array whose length the
   * user approved in the confirm dialog. The runner never recomputes it, so
   * the quota actually spent cannot drift from the quota that was shown.
   */
  pricingQueue: string[];
  /** Next index to send. One chunk = [cursor, cursor + PRICING_CHUNK_SIZE). */
  cursor: number;
  pricedCount: number;
  noPricingCount: number;
  /**
   * Domains LinkDetective actually ANSWERED for, cumulative across resumes —
   * which is not `cursor`. The cursor advances past a failed chunk too (a failed
   * chunk must never stall the run), so reporting `cursor` as "domains sent"
   * counts batches that never reached the API. This is the number to show.
   */
  deliveredCount?: number;
  /**
   * Domains dropped from a chunk just before it was sent, because another run
   * answered them after this one was approved (or they were rejected since).
   * Never sent, never charged: the only direction a run's spend may move from
   * the figure the user approved is down, and this counts that.
   */
  skippedCount?: number;
  /**
   * The chunk on the wire — written just before it is sent, cleared by the
   * checkpoint that commits its answers. Still set on a record that stopped
   * means the tab died mid-request: LinkDetective may have served and billed
   * those domains with nobody left to receive the answer. Resuming therefore
   * never re-sends them silently — see resumePricingRun.
   */
  inFlight?: { from: number; to: number; domains: string[]; sentAt: number };
  failed: MarketplaceImportRunFailure[];
  quotaAtStart?: LinkDetectiveQuotaSnapshot | null;
  quotaLatest?: LinkDetectiveQuotaSnapshot | null;
  /** Last 20 per-chunk elapsed times, so the timeout constant gets tuned from evidence instead of a guess. */
  chunkMsSamples: number[];
}

export interface MarketplaceImportRunFailure {
  from: number;
  to: number;
  reason: string;
  attempts: number;
  /**
   * True only when the call may already have been served and billed after we
   * stopped listening or stopped understanding it — a client-side abort/timeout,
   * or a 2xx whose body was unreadable. Retrying one of these can double-charge,
   * so it never happens automatically.
   */
  mayHaveCharged: boolean;
  /**
   * The domains in [from, to) that still have NO answer, when that's narrower
   * than the whole range — a partially-answered chunk (LinkDetective's own
   * `truncated`, or a response that simply omitted some of what was asked).
   *
   * Without this, "Retry N failed domains" re-sent all 100 of a chunk whose 60
   * answers were already committed and paid for, buying 60 of them twice. A
   * retry must only ever cover what is genuinely still missing.
   */
  missingDomains?: string[];
}

/**
 * Structurally identical to LinkDetectiveQuota in linkDetective.ts, redeclared
 * here so the persisted record type doesn't drag a network module into
 * anything that only wants the row shape (db.ts, the table columns).
 */
export interface LinkDetectiveQuotaSnapshot {
  used: number;
  limit: number;
  remaining: number;
  period: string;
}
