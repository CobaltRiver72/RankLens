// ---------------------------------------------------------------------------
// Live Ahrefs checks for marketplace vendors — reuses the EXACT same companion
// job kinds (domain-dr-free / domain-traffic) that domainMetrics.ts built for
// backlinks' referring domains. Those job kinds were already generic
// {id, domain} pairs with no coupling to DomainEntity, so nothing new is
// needed companion-side; this just points the same machinery at vendor rows.
//
// --- THE LEAK THIS MODULE USED TO HAVE --------------------------------------
//
// Both checks fired UNCONDITIONALLY. There was no TTL anywhere in the
// Marketplace, so clicking "Check (10 units)" twice on one vendor billed 20
// Ahrefs units for one number that had not moved, and a check the Backlinks
// module had already paid for on the same host bought nothing here. It was the
// single largest live spend leak in the app.
//
// Both checks now go through the same 30-day window the Backlinks sweep uses,
// against the same shared, host-keyed cache (lib/metricsCache.ts): read the
// cache, and if a LIVE result younger than METRIC_TTL_MS exists for this exact
// host, apply it to the vendor row and spend nothing. `force` is the explicit
// re-check path, so a genuinely stale number can still be refreshed on demand —
// it is never the default, and the sidebar button spells out which of the two
// clicking will do.
//
// Every result — reused or freshly bought — is written to BOTH places: the
// append-only domainMetricsResult log (source "live", keyed on host) and the
// vendor row's denormalized liveDomainRating/liveTraffic. The vendor row keeps
// its copy because a 25,688-row table cannot do a cross-table lookup per render.
//
// The gate reads BOTH of those places, not just the cache. 42 vendors carry a
// live traffic check made before the cache existed and therefore have no cache
// row; treating the vendor row's own dated live* fields as what they are — a
// live observation — is what stops those 42 being re-bought at 10 units each,
// without depending on anyone first running the operator backfill.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { companionPost } from "@/lib/backlinks/companionClient";
import {
  requireApiKey,
  pollDomainJob,
  PartialJobError,
  reconcilePendingDomainJobs,
  type ProgressFn,
} from "@/lib/backlinks/domainMetrics";
import type { DomainJobResult } from "@/lib/backlinks/domainMetrics";
import { domainKeys } from "@/lib/backlinks/canonical";
import {
  METRIC_TTL_MS,
  UNITS_PER_TRAFFIC_CALL,
  appendMetricResults,
  applyLiveMetricToVendors,
  bestLiveObservation,
  cacheKey,
  isObservationFresh,
  metricsHost,
  readMetricsCache,
  unitsFor,
  type MetricKind,
} from "@/lib/metricsCache";
import type { LinkVendor } from "@/lib/marketplace/types";

export { UNITS_PER_TRAFFIC_CALL, METRIC_TTL_MS };

/** What one sidebar check actually did, so the UI can say so instead of looking inert. */
export interface VendorMetricCheck {
  /** "cache" = a live result younger than the TTL was reused and nothing was spent. */
  outcome: "cache" | "live";
  kind: MetricKind;
  /** Units this click actually cost. 0 on a cache hit, 0 for the free DR endpoint. */
  unitsSpent: number;
  /** Units the cache hit avoided. 0 when the call was actually made. */
  unitsSaved: number;
  /** When the number being shown was ORIGINALLY checked — not when it was reused. */
  checkedAt: number;
  domainRating?: number;
  traffic?: number;
  /**
   * False when the vendor row already carried a value checked at or after this
   * one, so the never-clobber rule refused the write. The number on screen is
   * still the right one; there was simply nothing to change.
   */
  vendorUpdated: boolean;
}

/** What the sidebar needs to label its buttons honestly, for one vendor. */
export interface VendorMetricFreshness {
  host: string;
  dr: { checkedAt?: number; value?: number; fresh: boolean };
  traffic: { checkedAt?: number; value?: number; fresh: boolean };
}

/**
 * The freshest live DR/traffic on file for one vendor, from BOTH places one can
 * be: the shared host-keyed cache, and the vendor row's own denormalized
 * liveDomainRating/liveTraffic (see vendorLiveObservation() for why the latter
 * is a legitimate live source and not a guess).
 *
 * Reads the vendor row from Dexie rather than trusting the caller's copy. Two
 * reasons: a React prop can be seconds stale, and a freshness answer that gates
 * a spend has to be about what is actually stored; and reading linkVendor here
 * is what makes the sidebar's useLiveQuery re-run when a Backlinks sweep
 * denormalizes onto this vendor, instead of showing a stale button until reload.
 */
async function readFreshness(
  vendor: Pick<LinkVendor, "id" | "domain">,
): Promise<{ host: string; stored?: LinkVendor; dr?: ReturnType<typeof bestLiveObservation>; traffic?: ReturnType<typeof bestLiveObservation> }> {
  const host = metricsHost(vendor.domain);
  if (!host) return { host: "" };
  const [cache, stored] = await Promise.all([readMetricsCache([host]), db.linkVendor.get(vendor.id)]);
  return {
    host,
    stored,
    dr: bestLiveObservation(cache.get(cacheKey(host, "dr-free")), stored, "dr-free"),
    traffic: bestLiveObservation(cache.get(cacheKey(host, "traffic")), stored, "traffic"),
  };
}

/**
 * Read what's on file for one vendor's exact host.
 *
 * The button label is derived from the SAME data and the SAME predicate the
 * spend gate uses, so a button that says "reuse" cannot be attached to a click
 * that spends, and vice versa.
 */
export async function vendorMetricFreshness(vendor: Pick<LinkVendor, "id" | "domain">): Promise<VendorMetricFreshness> {
  const empty = { checkedAt: undefined, value: undefined, fresh: false };
  const { host, dr, traffic } = await readFreshness(vendor);
  if (!host) return { host: "", dr: { ...empty }, traffic: { ...empty } };
  const now = Date.now();
  const read = (obs: ReturnType<typeof bestLiveObservation>) => ({
    checkedAt: obs?.checkedAt,
    value: obs?.value,
    fresh: isObservationFresh(obs, now),
  });
  return { host, dr: read(dr), traffic: read(traffic) };
}

/**
 * Checks in flight in this tab, by exact host and kind.
 *
 * The sheet's busy flag lives in a component that unmounts when the sheet
 * closes, so closing and reopening it mid-check showed an enabled "Check (10
 * units)" — no result was written yet — and a second click bought the same
 * number again. A second request for a host already being checked now joins the
 * one call instead of making another.
 */
const inFlight = new Map<string, Promise<VendorMetricCheck>>();

async function runVendorCheck(
  vendor: LinkVendor,
  kind: MetricKind,
  onProgress: ProgressFn | undefined,
  force: boolean,
): Promise<VendorMetricCheck> {
  const host = metricsHost(vendor.domain);
  if (!host) throw new Error(`"${vendor.domain}" doesn't reduce to a usable host — nothing to check.`);
  const key = cacheKey(host, kind);
  const running = inFlight.get(key);
  if (running) {
    const res = await running;
    // Joined, not bought: the call already on its way answers this click too.
    return res.outcome === "live" ? { ...res, outcome: "cache", unitsSaved: res.unitsSpent, unitsSpent: 0 } : res;
  }
  const once = checkOnce(vendor, host, kind, onProgress, force);
  inFlight.set(key, once);
  try {
    return await once;
  } finally {
    inFlight.delete(key);
  }
}

async function checkOnce(
  vendor: LinkVendor,
  host: string,
  kind: MetricKind,
  onProgress: ProgressFn | undefined,
  force: boolean,
): Promise<VendorMetricCheck> {
  // A Backlinks sweep that is buying this host right now (or was interrupted
  // with its answer still on the companion) is checked first: whatever it paid
  // for gets banked, and a host it is still buying is not bought twice.
  const pending = await reconcilePendingDomainJobs(kind);
  if (pending.inFlight.has(host)) {
    throw new Error(
      "A running Backlinks check is buying this domain's number right now — it will appear here when that lands. Nothing was spent.",
    );
  }

  // --- the gate: never spend for something already bought -------------------
  if (!force) {
    const { dr, traffic } = await readFreshness(vendor);
    const hit = kind === "dr-free" ? dr : traffic;
    if (isObservationFresh(hit, Date.now())) {
      const value = hit!.value;
      const incoming = {
        kind,
        source: "live" as const,
        checkedAt: hit!.checkedAt,
        domainRating: kind === "dr-free" ? value : undefined,
        traffic: kind === "traffic" ? value : undefined,
      };
      // No new domainMetricsResult row: nothing was observed, so there is
      // nothing to log. The log records spends, not reads. Only the vendor's
      // denormalized copy is brought up to date, and only if it's behind — when
      // the hit came FROM the vendor row it is already there, so this writes
      // nothing and reports vendorUpdated: false, which is the truth.
      const vendorUpdated = (await applyLiveMetricToVendors(host, incoming)) > 0;
      return {
        outcome: "cache",
        kind,
        unitsSpent: 0,
        unitsSaved: unitsFor(kind),
        checkedAt: hit!.checkedAt,
        domainRating: kind === "dr-free" ? value : undefined,
        traffic: kind === "traffic" ? value : undefined,
        vendorUpdated,
      };
    }
  }

  // --- the spend ------------------------------------------------------------
  const apiKey = requireApiKey();
  const jobKind = kind === "dr-free" ? "domain-dr-free" : "domain-traffic";
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: jobKind,
    // `host`, not vendor.domain: the string billed and the string cached must be
    // the same one, or a later read misses the row this call just paid for.
    items: [{ id: vendor.id, domain: host }],
    provider: { name: "ahrefs", apiKey },
  });
  // A single-domain job, so "partial" means the one result arrived before the
  // connection did not. Ten units are ten units — take it rather than re-buy it.
  let jobResults: readonly DomainJobResult[];
  try {
    jobResults = (await pollDomainJob(jobId, onProgress, kind === "dr-free" ? "Checking DR" : "Checking traffic")).results;
  } catch (e) {
    if (e instanceof PartialJobError && e.results.length > 0) jobResults = e.results;
    else throw e;
  }
  const r = jobResults[0];
  if (!r) throw new Error("The companion returned no result for this domain.");

  const method = kind === "dr-free" ? "ahrefs:domain-rating-free" : "ahrefs:site-explorer-metrics";
  // Logged BEFORE the throw below, deliberately: a failed check still happened,
  // and the append-only log is the record of what was attempted and when. It
  // carries no value, so it can never satisfy the TTL and stop a real check.
  await appendMetricResults([
    {
      // No projectId — a marketplace vendor belongs to the agency, not to a
      // client project (the same reasoning that makes linkVendor global).
      domainKey: domainKeys(host).domainKey,
      host,
      kind,
      source: "live",
      checkedAt: r.checkedAt,
      method,
      domainRating: r.domainRating,
      orgTraffic: r.orgTraffic,
      orgKeywords: r.orgKeywords,
      paidTraffic: r.paidTraffic,
      unitsUsed: r.unitsUsed,
      error: r.error,
    },
  ]);
  if (r.error) throw new Error(r.error);

  const incoming = {
    kind,
    source: "live" as const,
    checkedAt: r.checkedAt,
    domainRating: kind === "dr-free" ? r.domainRating : undefined,
    traffic: kind === "traffic" ? r.orgTraffic : undefined,
  };
  const vendorUpdated = (await applyLiveMetricToVendors(host, incoming)) > 0;
  return {
    outcome: "live",
    kind,
    unitsSpent: r.unitsUsed ?? unitsFor(kind),
    unitsSaved: 0,
    checkedAt: r.checkedAt,
    domainRating: incoming.domainRating,
    traffic: incoming.traffic,
    vendorUpdated,
  };
}

/**
 * FREE — 0 API units, but still cache-gated: a redundant call is a redundant
 * round trip through the companion and a second row in the log claiming a check
 * happened when nothing changed.
 */
export async function checkVendorDrFree(
  vendor: LinkVendor,
  onProgress?: ProgressFn,
  opts: { force?: boolean } = {},
): Promise<VendorMetricCheck> {
  return runVendorCheck(vendor, "dr-free", onProgress, !!opts.force);
}

/**
 * PAID — 10 units from the account's shared monthly pool, and only when the
 * cache genuinely can't answer. Cost is fixed and shown on the calling button;
 * no separate estimate step, same as the per-domain sidebar check in backlinks.
 */
export async function checkVendorTraffic(
  vendor: LinkVendor,
  onProgress?: ProgressFn,
  opts: { force?: boolean } = {},
): Promise<VendorMetricCheck> {
  return runVendorCheck(vendor, "traffic", onProgress, !!opts.force);
}
