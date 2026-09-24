// ---------------------------------------------------------------------------
// LinkDetective's wire protocol: response shapes, the credential, the observed
// quota cache, the seller-contact merge, and ONE way to send a batch.
//
// Deliberately does NO database work and owns no multi-batch loop. It used to
// own both — `lookupDomains()` posted an arbitrary number of domains in a single
// request, and `upsertVendorsFromLinkDetective()` wrote its rows once at the
// end. That pairing is the bug that cost real quota for zero saved rows (see
// vendorRefresh.ts's header for the measured numbers), and the only way to
// guarantee it can't come back is for the unbounded entry point not to exist.
//
// Everything that spends quota now goes through lookupDomainsChunk() — one
// request, exactly one upstream call, no partial-charge window — and the two
// callers that batch (importRun.ts, vendorRefresh.ts) share chunkedLookup.ts.
// ---------------------------------------------------------------------------

import { uid } from "@/lib/db";
import { getVerifyConfig } from "@/lib/backlinks/verifyConfig";
import { companionPost } from "@/lib/backlinks/companionClient";
import type { VendorContact } from "@/lib/marketplace/types";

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

const foldKey = (s: string | null | undefined): string => (s ?? "").trim().toLowerCase();
const foldUrl = (u: string | null | undefined): string =>
  foldKey(u).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

/**
 * Whether two contacts are the same seller.
 *
 * Email and website are compared FOLDED — "John@Seller.com" and
 * "john@seller.com" are one inbox — and when either side has neither, the name
 * is all the identity there is. LinkDetective does return sellers with no email
 * and no website, and matching on those two fields alone meant every refresh,
 * retry or re-import appended the same name-only seller again: three lookups of
 * two sellers left five contacts on the row. Exported so the price-sheet
 * importer judges duplicates by the same rule.
 */
export function sameContact(a: VendorContact, b: VendorContact): boolean {
  const ae = foldKey(a.email);
  const be = foldKey(b.email);
  if (ae && ae === be) return true;
  const au = foldUrl(a.url);
  const bu = foldUrl(b.url);
  if (au && au === bu) return true;
  if ((!ae && !au) || (!be && !bu)) return foldKey(a.label) !== "" && foldKey(a.label) === foldKey(b.label);
  return false;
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
 * refreshes badge/label/email on a match (see sameContact for what matches),
 * appends anything new, and never drops a manually-added contact LinkDetective
 * doesn't know about (e.g. a direct relationship the agency has outside the
 * marketplace).
 */
export function mergeSellerContacts(
  existing: VendorContact[],
  sellers: LinkDetectiveSeller[] | undefined,
): VendorContact[] {
  if (!sellers || sellers.length === 0) return existing;
  const merged = existing.slice();
  for (const raw of sellers) {
    const incoming = contactFromSeller(raw);
    const i = merged.findIndex((c) => sameContact(c, incoming));
    if (i === -1) merged.push(incoming);
    else {
      const cur = merged[i];
      merged[i] = {
        ...cur,
        // Identity only ever GAINS a value. Now that a name-only seller matches
        // the contact on file, a response that withholds the email must not
        // erase the one already recorded for them.
        label: incoming.label ?? cur.label,
        email: incoming.email ?? cur.email,
        url: incoming.url ?? cur.url,
        // LinkDetective's own signals are taken as sent: a badge it has stopped
        // giving is news, not a gap to fill from the old answer.
        badge: incoming.badge,
        badgeReason: incoming.badgeReason,
        priceUpdatedAt: incoming.priceUpdatedAt,
      };
    }
  }
  return merged;
}

/**
 * The companion's own upstream batch size (MAX_DOMAINS_PER_CALL in
 * companion/providers/linkdetective.mjs). Mirrored here because the CLIENT's
 * chunk size and its per-request timeout both have to be derived from it — see
 * PRICING_CHUNK_SIZE in importRun.ts and lookupTimeoutMs below.
 */
export const LD_DOMAINS_PER_UPSTREAM_CALL = 100;

/**
 * Per-request timeout SIZED TO THE REQUEST, never a flat constant.
 *
 * The bug this replaces: one flat 60s abort covered an entire server-side loop
 * of sequential upstream calls, so a 25,000-domain request was guaranteed to
 * abort ~59 minutes early — after LinkDetective had already been paid for every
 * batch that completed. Written against ceil(n / per-call) rather than a
 * hardcoded number so raising the chunk size can't silently reintroduce that.
 *
 * 45s per upstream call is deliberately generous (LinkDetective aggregates
 * price/DR/traffic/sellers for 100 domains) because the cost of being wrong is
 * asymmetric: too long merely delays a failure report, while too short spends
 * quota and throws the answer away. The real distribution is unknown — measuring
 * it costs quota — so the runner records per-chunk elapsed ms into
 * `chunkMsSamples` and the progress panel surfaces p50/p95, to tune this from
 * evidence after the first run instead of from a guess.
 */
export function lookupTimeoutMs(domainCount: number): number {
  const upstreamCalls = Math.max(1, Math.ceil(domainCount / LD_DOMAINS_PER_UPSTREAM_CALL));
  return 5_000 + upstreamCalls * 45_000;
}

const QUOTA_STORAGE_KEY = "ranklens:linkdetective-quota";

export interface ObservedQuota {
  quota: LinkDetectiveQuota;
  observedAt: number;
}

/**
 * Remember the quota figure LinkDetective just reported.
 *
 * Their lookup response carries `quota` but nothing persisted it, so the import
 * confirm dialog had no honest way to say "you have N left" before spending.
 * localStorage, not Dexie: this is a cache of a remote counter, per-browser,
 * worthless if stale, and emphatically not something to mirror into the shared
 * vault where another browser would read it as current.
 *
 * Called from EVERY lookup path (the paste dialog, Refresh, and the bulk
 * runner) so the figure stays as fresh as the account's actual usage.
 */
export function recordObservedQuota(quota: LinkDetectiveQuota | null | undefined): void {
  if (!quota || typeof quota.remaining !== "number") return;
  try {
    localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify({ quota, observedAt: Date.now() }));
  } catch {
    // A full or blocked localStorage must never fail a lookup whose results we
    // already paid for. The dialog just says "never observed" instead.
  }
}

/**
 * The last quota figure actually SEEN, with when it was seen — or null if this
 * browser has never seen one. Null is a real answer the UI must show plainly:
 * a fabricated or stale-as-current remaining balance is how someone approves a
 * spend they can't cover.
 */
export function getObservedQuota(): ObservedQuota | null {
  try {
    const raw = localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ObservedQuota>;
    const q = parsed.quota;
    if (!q || typeof q.remaining !== "number" || typeof parsed.observedAt !== "number") return null;
    return { quota: q as LinkDetectiveQuota, observedAt: parsed.observedAt };
  } catch {
    return null;
  }
}

/**
 * One bulk-run chunk — a single request that maps to exactly ONE upstream
 * LinkDetective call.
 *
 * Distinct from lookupDomains() in two ways that matter to the runner:
 *
 *  - The domain array is passed through UNCHANGED (it arrives already
 *    normalized and deduped from the approved pricing queue). Re-deduping here
 *    could silently shrink a chunk, and then `cursor` would advance past
 *    domains that were never actually asked about.
 *  - The error is left to propagate as-is, so the caller can read
 *    CompanionHttpError's upstreamStatus/retryAfterMs and decide whether
 *    retrying is even sane. Wrapping it in a friendlier message here would
 *    reduce that back to a string.
 */
export async function lookupDomainsChunk(domains: string[]): Promise<LinkDetectiveLookupResponse> {
  const token = requireLinkDetectiveKey();
  if (domains.length === 0) return { results: [], notFound: [], count: 0, quota: null };
  if (domains.length > LD_DOMAINS_PER_UPSTREAM_CALL) {
    // A caller that oversends silently reintroduces the multi-batch
    // partial-charge window this whole design exists to close, so it's a
    // programming error, not something to paper over.
    throw new Error(
      `lookupDomainsChunk got ${domains.length} domains; the maximum that maps to one upstream call is ${LD_DOMAINS_PER_UPSTREAM_CALL}.`,
    );
  }
  const resp = await companionPost<LinkDetectiveLookupResponse>(
    "/v1/linkdetective/lookup",
    { token, domains },
    lookupTimeoutMs(domains.length),
  );
  recordObservedQuota(resp.quota);
  return resp;
}
