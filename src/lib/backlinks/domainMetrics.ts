// ---------------------------------------------------------------------------
// Live Ahrefs domain metrics — a free Domain Rating check and a paid traffic
// check, both run through the local companion (see companion/providers/ahrefs.mjs).
//
// Deliberately separate from verify.ts: that module verifies LINKS (is this
// page indexed / does it still carry the link); this one checks DOMAINS
// (authority + traffic), a different grain with a different cost model —
// Ahrefs bills in API units drawn from a shared monthly pool, not per-call USD.
//
// Results are written to db.domainMetricsResult, NEVER to DomainEntity's
// bestDomainRating/domainTraffic (those are import-derived — see the
// provenance note on DomainMetricsResult in types.ts).
//
// WHAT CHANGED WITH THE SHARED CACHE (lib/metricsCache.ts):
//
//   • Freshness reads are GLOBAL and keyed on the EXACT HOST, not on
//     (projectId, domainKey). A DR check paid for while working one client now
//     covers every other client and the Link Marketplace too — and a check on
//     mymotherlode.com no longer answers for money.mymotherlode.com, which the
//     old registrable-domain key silently allowed.
//   • Only `source: "live"` rows satisfy the window. An imported CSV number is
//     stored in the same table and readable in both modules, but can never stand
//     in for a check.
//   • Every result written here is ALSO denormalized onto any linkVendor row
//     with the same exact host, under the never-clobber rules in metricsCache.ts
//     — so a Backlinks check stops the Marketplace re-buying the same number.
// ---------------------------------------------------------------------------

import { getVerifyConfig } from "@/lib/backlinks/verifyConfig";
import { companionGet, companionPost, CompanionHttpError } from "@/lib/backlinks/companionClient";
import { domainKeys } from "@/lib/backlinks/canonical";
import type { DomainEntity, DomainMetricsResult } from "@/lib/backlinks/types";
import {
  METRIC_TTL_MS,
  UNITS_PER_TRAFFIC_CALL,
  appendMetricResults,
  applyLiveMetricsToVendors,
  cacheKey,
  indexMetricRows,
  isLiveFresh,
  metricsHost,
  metricValue,
  readMetricsCache,
  rowsForHost,
  unitsFor,
  unstampedRowsForDomain,
  type IncomingMetric,
  type MetricKind,
  type MetricWrite,
} from "@/lib/metricsCache";

export { METRIC_TTL_MS, UNITS_PER_TRAFFIC_CALL };

export interface AhrefsUsage {
  subscription: string | null;
  usageResetDate: string | null;
  unitsLimitWorkspace: number | null;
  unitsUsageWorkspace: number | null;
  unitsLimitApiKey: number | null;
  unitsUsageApiKey: number | null;
}

export type ProgressFn = (pct: number, msg: string) => void;

export interface DomainJobItem {
  id: string;
  domain: string;
}

export interface DomainJobResult {
  id: string;
  domain: string;
  kind: "dr-free" | "traffic";
  checkedAt: number;
  unitsUsed: number;
  domainRating?: number;
  orgTraffic?: number;
  orgKeywords?: number;
  paidTraffic?: number;
  error?: string;
}

/**
 * A companion job's progress, generic over what it produces.
 *
 * The poll loop below is the same for every job kind — it is the RESULT shape
 * that differs — and it carries hard-won behaviour (retry transient failures,
 * keep the last good snapshot, hand partial results back on give-up) that no
 * second copy should have to re-learn.
 */
export interface JobStatus<T> {
  status: "running" | "done" | "error";
  done: number;
  total: number;
  results: T[];
  error?: string;
}

export type DomainJobStatus = JobStatus<DomainJobResult>;

/** What a sweep actually did — including what it DIDN'T have to buy. */
export interface DomainMetricsRunResult {
  /** Domains a live Ahrefs call was made for. */
  checked: number;
  errors: number;
  firstError?: string;
  /**
   * Domains skipped because a LIVE result younger than METRIC_TTL_MS already
   * existed for that exact host — in ANY project, or from a Marketplace check.
   */
  reused: number;
  /** Ahrefs units those reuses avoided. 0 for the free DR check, 10/domain for traffic. */
  unitsSaved: number;
  /** linkVendor rows the fresh numbers were denormalized onto. */
  vendorsSynced: number;
}

export function requireApiKey(): string {
  const key = getVerifyConfig().ahrefsApiKey?.trim();
  if (!key) throw new Error("No Ahrefs API key configured — open Verify settings and paste one.");
  return key;
}

/** Fetch the connected Ahrefs account's plan + unit usage (free call). */
export async function getAhrefsUsage(): Promise<AhrefsUsage> {
  return companionPost<AhrefsUsage>("/v1/ahrefs/usage", { apiKey: requireApiKey() });
}

/**
 * Poll a companion job to completion. Exported so other Ahrefs-domain-check
 * consumers (see marketplace/vendorMetrics.ts) reuse the exact same job kinds
 * (domain-dr-free/domain-traffic are already generic {id,domain} pairs, not
 * coupled to DomainEntity) instead of re-implementing this loop a third time.
 */
/**
 * A poll that gave up, carrying the results ALREADY PAID FOR at that moment.
 *
 * Ahrefs bills per domain as the job runs, so an interrupted run is not a
 * no-op — it is a bill for everything completed before the interruption. The
 * caller has to be able to bank that, which a plain Error cannot express.
 */
export class PartialJobError<T = DomainJobResult> extends Error {
  constructor(
    message: string,
    readonly results: readonly T[],
    readonly total: number,
  ) {
    super(message);
    this.name = "PartialJobError";
  }
}

/** Transient failures tolerated before a poll gives up, ~2s apart plus backoff. */
const POLL_MAX_TRANSIENT = 8;

/**
 * Poll a companion job to completion. Exported so other Ahrefs-domain-check
 * consumers (see marketplace/vendorMetrics.ts) reuse the exact same job kinds
 * (domain-dr-free/domain-traffic are already generic {id,domain} pairs, not
 * coupled to DomainEntity) instead of re-implementing this loop a third time.
 *
 * Every poll returns the FULL accumulated results so far, and this loop used to
 * throw all of them away unless the final status was "done" — with no try at
 * all, so one 503 from a restarting host discarded a run that had already
 * charged for hundreds of domains. On a 464-domain traffic run that is 4,640
 * units bought and nothing kept, and because nothing was cached the next
 * attempt paid for all 464 again.
 *
 * So: transient failures are retried rather than fatal, the last good snapshot
 * is retained, and giving up throws a PartialJobError carrying it. A 404 is not
 * retried — the job is gone, and on a single-process host that means the
 * process restarted and took the server's copy with it; what this loop already
 * saw is then the only surviving record of the spend.
 */
export async function pollDomainJob<T = DomainJobResult>(
  jobId: string,
  onProgress?: ProgressFn,
  label = "Checking",
): Promise<JobStatus<T>> {
  let last: JobStatus<T> | undefined;
  let transient = 0;

  for (;;) {
    let status: JobStatus<T>;
    try {
      status = await companionGet<JobStatus<T>>(`/v1/jobs/${encodeURIComponent(jobId)}`);
    } catch (e) {
      const httpStatus = e instanceof CompanionHttpError ? e.status : undefined;
      // The job itself is gone; more polling cannot bring it back.
      const gone = httpStatus === 404;
      transient += gone ? POLL_MAX_TRANSIENT : 1;
      if (transient >= POLL_MAX_TRANSIENT) {
        const kept = last?.results?.length ?? 0;
        throw new PartialJobError(
          `${e instanceof Error ? e.message : String(e)}${kept ? ` — keeping the ${kept} result(s) already paid for.` : ""}`,
          last?.results ?? [],
          last?.total ?? 0,
        );
      }
      onProgress?.(
        last && last.total > 0 ? Math.min(99, Math.round((last.done / last.total) * 100)) : 1,
        `${label} — connection lost, retrying (${transient}/${POLL_MAX_TRANSIENT})…`,
      );
      await new Promise((r) => setTimeout(r, 2000 * transient));
      continue;
    }

    transient = 0;
    last = status;
    if (status.total > 0) {
      const pct = Math.min(99, Math.round((status.done / status.total) * 100));
      onProgress?.(pct, `${label} ${status.done}/${status.total}…`);
    }
    // An errored job still returns the results it completed before failing.
    if (status.status === "error") {
      throw new PartialJobError(status.error || "Companion job failed.", status.results ?? [], status.total);
    }
    if (status.status === "done") return status;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * One domain we are about to (or have decided not to) buy.
 *
 * `host` is the cache key AND the string sent to Ahrefs, which is the property
 * that matters: the value BILLED and the value CACHED cannot drift apart if
 * they're the same variable.
 *
 * `id` is a correlation token and nothing else — the companion echoes it back
 * on each result so writeResults() can find the candidate the answer belongs
 * to. It is therefore the HOST, which is unique per candidate by construction
 * (candidates are keyed by host). It used to be `domainKey`, which is NOT
 * unique per candidate: two hosts under one registrable domain
 * (money.mymotherlode.com, news.mymotherlode.com) got the same id, the byId
 * lookup collapsed them to one entry, and BOTH answers were then stored under
 * whichever host won the map — a paid-for DR attached to a domain it isn't
 * about. `domainKey` is still carried on the candidate for provenance; it just
 * isn't the identity any more.
 */
interface MetricCandidate {
  id: string;
  domain: string;
  domainKey: string;
  host: string;
}

/**
 * Collapse domains to one candidate per EXACT HOST, then drop the ones a live
 * result already covers (unless forced).
 *
 * Deduping by host rather than by domainKey is not cosmetic: two DomainEntity
 * rows that resolve to the same host would otherwise be sent — and billed —
 * twice in a single sweep for one number.
 */
async function candidates(
  domains: readonly DomainEntity[],
  kind: MetricKind,
  force: boolean,
  skipImported = false,
): Promise<{ items: MetricCandidate[]; reused: number; importOnly: number }> {
  const wanted = new Map<string, MetricCandidate>();
  // host → does this host already carry an IMPORTED figure for this metric?
  // Tracked apart from the live cache because the two are different claims: a
  // live row is proof a check was paid for, an imported one is a number of
  // unknown recency from a report. Only an explicit opt-in lets the second
  // suppress a spend.
  const imported = new Map<string, boolean>();
  for (const d of domains) {
    // displayHost is the exact host ("money.mymotherlode.com"); domainKey is the
    // registrable roll-up. The host is what Ahrefs was asked about and what the
    // answer is about, so it is what the cache is keyed on.
    const host = metricsHost(d.displayHost || d.domainKey);
    if (!host) continue;
    if (!wanted.has(host)) wanted.set(host, { id: host, domain: host, domainKey: d.domainKey, host });
    if (kind === "traffic" ? d.domainTraffic != null : d.bestDomainRating != null) imported.set(host, true);
  }
  const all = [...wanted.values()];
  if (force) return { items: all, reused: 0, importOnly: 0 };

  // GLOBAL read — no projectId filter. This is the whole point: a check is a
  // fact about a host, not about a client.
  const cache = await readMetricsCache(wanted.keys());
  const now = Date.now();
  const notLive = all.filter((c) => !isLiveFresh(cache.get(cacheKey(c.host, kind)), now));
  const reused = all.length - notLive.length;

  // Of what no live check covers, how many already carry an imported number —
  // the set the caller may additionally choose to skip.
  const importOnly = notLive.filter((c) => imported.get(c.host)).length;
  const items = skipImported ? notLive.filter((c) => !imported.get(c.host)) : notLive;
  return { items, reused, importOnly };
}

async function writeResults(
  projectId: string,
  kind: MetricKind,
  results: readonly DomainJobResult[],
  byId: ReadonlyMap<string, MetricCandidate>,
): Promise<{ checked: number; errors: number; firstError?: string; vendorsSynced: number }> {
  const method = kind === "dr-free" ? "ahrefs:domain-rating-free" : "ahrefs:site-explorer-metrics";
  const writes: MetricWrite[] = [];
  /** host → the result to denormalize onto a matching vendor row, if any. */
  const vendorSync = new Map<string, IncomingMetric>();

  for (const r of results) {
    const cand = byId.get(r.id);
    // A companion result whose id we never sent gets its host from the domain
    // the companion reported, and its domainKey derived from that — rather than
    // from an id we can't vouch for. If neither reduces to a host the row is
    // still appended, hostless: it is the receipt for a call that was made.
    const host = cand?.host ?? metricsHost(r.domain);
    const domainKey = cand?.domainKey ?? (host ? domainKeys(host).domainKey || host : r.id);
    writes.push({
      projectId,
      domainKey,
      host,
      kind,
      source: "live", // a real Ahrefs call, timed by us — the only thing that can satisfy the TTL
      checkedAt: r.checkedAt,
      method,
      domainRating: r.domainRating,
      orgTraffic: r.orgTraffic,
      orgKeywords: r.orgKeywords,
      paidTraffic: r.paidTraffic,
      unitsUsed: r.unitsUsed,
      error: r.error,
    });
    if (!r.error && host) {
      const value = kind === "traffic" ? r.orgTraffic : r.domainRating;
      if (value != null) {
        const prev = vendorSync.get(host);
        // Within one batch, keep the freshest observation per host — the same
        // never-clobber rule the vendor write itself applies, applied one step
        // earlier so a duplicate can't win by arriving last.
        if (!prev || r.checkedAt > prev.checkedAt) {
          vendorSync.set(host, {
            kind,
            source: "live",
            checkedAt: r.checkedAt,
            domainRating: kind === "dr-free" ? r.domainRating : undefined,
            traffic: kind === "traffic" ? r.orgTraffic : undefined,
          });
        }
      }
    }
  }

  await appendMetricResults(writes);
  // Two-way sync: a Backlinks check lands on the matching marketplace vendor
  // too, so the Marketplace never re-buys a number this project just paid for.
  // applyLiveMetricsToVendors() re-reads each row inside its own transaction and
  // refuses any write that would replace a newer value with an older one.
  const vendorsSynced = await applyLiveMetricsToVendors(vendorSync);

  const errors = writes.filter((w) => w.error).length;
  return { checked: writes.length, errors, firstError: writes.find((w) => w.error)?.error, vendorsSynced };
}

/** FREE — run immediately, no estimate/confirm needed (mirrors "Collect paid results"). */
export async function checkDomainRatingFree(
  projectId: string,
  domains: DomainEntity[],
  onProgress?: ProgressFn,
  opts: { force?: boolean; skipImported?: boolean } = {},
): Promise<DomainMetricsRunResult> {
  const apiKey = requireApiKey();
  const { items, reused } = await candidates(domains, "dr-free", !!opts.force, !!opts.skipImported);
  const unitsSaved = reused * unitsFor("dr-free");
  if (items.length === 0) return { checked: 0, errors: 0, reused, unitsSaved, vendorsSynced: 0 };

  onProgress?.(1, `Checking Domain Rating for ${items.length} domain(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-dr-free",
    items: items.map(({ id, domain }): DomainJobItem => ({ id, domain })),
    provider: { name: "ahrefs", apiKey },
  });
  // DR is free, but the same rule applies: a result already fetched should not
  // be fetched twice, and a partial run is still a run.
  const written = await pollAndBank(
    jobId,
    projectId,
    "dr-free",
    new Map(items.map((i) => [i.id, i])),
    onProgress,
    "Checking DR",
  );
  return { ...written, reused, unitsSaved };
}

export interface TrafficEstimate {
  uniqueDomains: number;
  toCheck: number;
  /** Covered by a live check younger than 30 days — in any project, or from the Marketplace. */
  cachedFresh: number;
  estUnits: number;
  /** What those cache hits are worth, so the confirm dialog can show the saving in the same units it charges in. */
  unitsSaved: number;
  /**
   * Of the domains no live check covers, how many already carry an IMPORTED
   * figure. Reported so the operator can choose to skip them too; never skipped
   * by default, because an imported number is not evidence a check was paid for
   * and its recency is unknown.
   */
  importOnly: number;
}

/** PAID — estimate before running (10 units/domain, drawn from the shared monthly pool). */
export async function estimateDomainTraffic(
  projectId: string,
  domains: DomainEntity[],
  opts: { force?: boolean; skipImported?: boolean } = {},
): Promise<TrafficEstimate> {
  void projectId; // kept for call-site symmetry; freshness is global, not per-project
  requireApiKey();
  const { items, reused, importOnly } = await candidates(domains, "traffic", !!opts.force, !!opts.skipImported);
  return {
    uniqueDomains: domains.length,
    toCheck: items.length,
    cachedFresh: reused,
    importOnly,
    estUnits: items.length * UNITS_PER_TRAFFIC_CALL,
    unitsSaved: reused * UNITS_PER_TRAFFIC_CALL,
  };
}

/**
 * Run the poll and ALWAYS persist whatever was paid for, success or not.
 *
 * The write is the only thing that turns a charge into something reusable: once
 * a host has a live result, candidates() skips it, so banking a partial run
 * makes the retry pay only for the remainder instead of the whole list again.
 * The failure is still raised — the operator needs to know it did not finish —
 * but never before the receipts are safely written.
 */
async function pollAndBank(
  jobId: string,
  projectId: string,
  kind: MetricKind,
  byId: ReadonlyMap<string, MetricCandidate>,
  onProgress: ProgressFn | undefined,
  label: string,
): Promise<{ checked: number; errors: number; firstError?: string; vendorsSynced: number }> {
  try {
    const status = await pollDomainJob(jobId, onProgress, label);
    return await writeResults(projectId, kind, status.results, byId);
  } catch (e) {
    if (e instanceof PartialJobError && e.results.length > 0) {
      const saved = await writeResults(projectId, kind, e.results, byId);
      throw new PartialJobError(
        `${e.message} Saved ${saved.checked} result(s) — re-running will only charge for the rest.`,
        e.results,
        e.total,
      );
    }
    throw e;
  }
}

/** PAID — actually run (call estimateDomainTraffic + get user confirmation first). */
export async function runDomainTraffic(
  projectId: string,
  domains: DomainEntity[],
  onProgress?: ProgressFn,
  opts: { force?: boolean; skipImported?: boolean } = {},
): Promise<DomainMetricsRunResult> {
  const apiKey = requireApiKey();
  const { items, reused } = await candidates(domains, "traffic", !!opts.force, !!opts.skipImported);
  const unitsSaved = reused * unitsFor("traffic");
  if (items.length === 0) return { checked: 0, errors: 0, reused, unitsSaved, vendorsSynced: 0 };

  onProgress?.(1, `Checking traffic for ${items.length} domain(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-traffic",
    items: items.map(({ id, domain }): DomainJobItem => ({ id, domain })),
    provider: { name: "ahrefs", apiKey },
  });
  const written = await pollAndBank(
    jobId,
    projectId,
    "traffic",
    new Map(items.map((i) => [i.id, i])),
    onProgress,
    "Checking traffic",
  );
  return { ...written, reused, unitsSaved };
}

/**
 * Latest result of each kind for one HOST (for the sidebar), read globally.
 *
 * Takes a host rather than (projectId, domainKey) since v9: the sidebar should
 * show the check that exists, wherever it was made — the Marketplace's check for
 * the same host is the same fact about the same domain.
 *
 * `legacy` is the (projectId, domainKey) of the DomainEntity this sidebar is
 * showing, and it is what keeps pre-v9 checks visible. Those rows carry no
 * `host`, so the host-keyed read cannot see them; without this the 454 checks
 * this user has already made would all read "Not checked yet" until someone
 * ran a devtools command. They are shown but never counted as fresh — see
 * unstampedRowsForDomain().
 */
export async function latestDomainMetrics(
  host: string,
  legacy?: { projectId?: string; domainKey?: string },
): Promise<{
  drFree?: DomainMetricsResult;
  traffic?: DomainMetricsResult;
  /** True when a live check exists and is young enough that a re-check would be re-buying it. */
  drFresh: boolean;
  trafficFresh: boolean;
  /**
   * When the value a reuse would actually hand back was checked — which is the
   * row freshness was computed from, not necessarily the row on display. The UI
   * must date its "already on file" line from this, or it can advertise one
   * check's age while offering to reuse a different one.
   */
  drFreshAt?: number;
  trafficFreshAt?: number;
}> {
  const key = metricsHost(host);
  const [stamped, unstamped] = await Promise.all([
    key ? rowsForHost(key) : Promise.resolve([]),
    legacy?.projectId && legacy?.domainKey
      ? unstampedRowsForDomain(legacy.projectId, legacy.domainKey)
      : Promise.resolve([]),
  ]);
  const rows = [...stamped, ...unstamped].sort((a, b) => b.checkedAt - a.checkedAt);
  if (rows.length === 0) return { drFresh: false, trafficFresh: false };

  // Displayed under a heading that says "Live Ahrefs data", so `source:
  // "import"` rows are excluded — an imported number is a different kind of
  // claim and the Backlinks module already surfaces those as DomainEntity's
  // "Best DR". `!== "import"` rather than `=== "live"` so the pre-v9 rows,
  // which have no source but were all real API calls, still show. (The
  // freshness cache keeps the stricter `=== "live"`: displaying an unsourced
  // row costs nothing, trusting one to stop a paid check would.)
  //
  // Prefer the newest row that actually CARRIES AN ANSWER, falling back to the
  // newest attempt so a domain whose only checks failed still reads "Check
  // failed". Without that preference a failure newer than a success displayed
  // "Check failed" while the buttons beside it offered a free reuse of the
  // older success — the panel and its own buttons disagreeing about whether
  // there is a number on file.
  const pick = (kind: MetricKind) => {
    const candidates = rows.filter((r) => r.kind === kind && r.source !== "import");
    return candidates.find((r) => !r.error && metricValue(r) !== undefined) ?? candidates[0];
  };
  const cache = indexMetricRows(rows);
  const now = Date.now();
  const drEntry = key ? cache.get(cacheKey(key, "dr-free")) : undefined;
  const trafficEntry = key ? cache.get(cacheKey(key, "traffic")) : undefined;
  const drFresh = isLiveFresh(drEntry, now);
  const trafficFresh = isLiveFresh(trafficEntry, now);
  return {
    drFree: pick("dr-free"),
    traffic: pick("traffic"),
    drFresh,
    trafficFresh,
    drFreshAt: drFresh ? drEntry?.live?.checkedAt : undefined,
    trafficFreshAt: trafficFresh ? trafficEntry?.live?.checkedAt : undefined,
  };
}
