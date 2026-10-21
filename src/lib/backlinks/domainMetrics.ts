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
import {
  authHeaders,
  companionBase,
  companionGet,
  companionPost,
  CompanionHttpError,
  timedFetch,
} from "@/lib/backlinks/companionClient";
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
  withoutLoggedObservations,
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
  /** Hosts left out because an earlier, still-running job is buying them right now. */
  inFlight?: number;
  /** Plain-language reports about earlier interrupted jobs — e.g. one the companion no longer has. */
  notices?: string[];
  /**
   * Hosts that needed a check but were not bought because they were not in the
   * estimate the operator confirmed — they arrived after it (an import finished
   * while the confirm panel was open). A run never spends past what was agreed.
   */
  notConfirmed?: number;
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
    /**
     * True when this poll gave up on a job that may still be RUNNING on the
     * companion (it stopped answering; it did not say the job was gone). The job
     * can still be billing and producing results, so whoever holds its record
     * must keep it for a later re-attach instead of forgetting it.
     */
    readonly jobMayStillRun = false,
  ) {
    super(message);
    this.name = "PartialJobError";
  }
}

/** Transient failures tolerated before a poll gives up, ~2s apart plus backoff. */
const POLL_MAX_TRANSIENT = 8;

export interface PollOptions<T> {
  /**
   * Called with every good snapshot, and awaited before the next poll — how a
   * caller banks results as they arrive instead of only once the job ends.
   */
  onSnapshot?: (status: JobStatus<T>) => void | Promise<void>;
  /** Checked after each snapshot. True tells the companion to stop the job and ends the poll with what was already returned. */
  shouldStop?: () => boolean;
}

/**
 * Tell the companion to stop a job — DELETE /v1/jobs/:id aborts a running job,
 * so no further upstream call is made. companionClient has no DELETE helper, so
 * this uses the same base URL, auth and timeout it does. True when the companion
 * confirmed, or already had no such job.
 */
async function stopJobOnCompanion(jobId: string): Promise<boolean> {
  try {
    const resp = await timedFetch(
      `${companionBase()}/v1/jobs/${encodeURIComponent(jobId)}`,
      { method: "DELETE", headers: authHeaders() },
      15_000,
    );
    return resp.ok || resp.status === 404;
  } catch {
    return false;
  }
}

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
  opts: PollOptions<T> = {},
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
          // Unreachable is not gone: the job may be running, and billing, still.
          !gone,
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
    await opts.onSnapshot?.(status);
    // An errored job still returns the results it completed before failing.
    if (status.status === "error") {
      throw new PartialJobError(status.error || "Companion job failed.", status.results ?? [], status.total);
    }
    if (status.status === "done") return status;
    if (opts.shouldStop?.()) {
      // Stopped right after a snapshot, so everything the job had returned is
      // already in hand; only an item mid-call at this instant can be lost.
      const stopped = await stopJobOnCompanion(jobId);
      const kept = status.results?.length ?? 0;
      throw new PartialJobError(
        stopped
          ? `Stopped on request — the companion was told to stop, and the ${kept} result(s) it had returned are kept.`
          : `Stop requested, but the companion could not be reached to stop the job — it may still be running; its results will be picked up the next time a check runs.`,
        status.results ?? [],
        status.total,
        !stopped,
      );
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// --- paid jobs that outlive the tab that started them ------------------------

/**
 * A domain-metrics job this browser POSTed and has not finished banking.
 *
 * The bug this exists for: results were banked only when a job ENDED, and the
 * jobId lived in one local variable — so closing or reloading the tab at 90% of
 * a 464-domain traffic sweep let the companion finish and bill all 4,640 units
 * while the browser kept none of it, and the re-run bought every domain again.
 * The companion keeps a finished job for 30 minutes; this record is what lets a
 * later check come back for it instead of paying twice.
 *
 * localStorage rather than Dexie: it's a per-browser note of work in flight on a
 * companion only this browser was talking to — and a Dexie table would need a
 * schema bump.
 */
interface PendingDomainJob {
  jobId: string;
  kind: MetricKind;
  projectId: string;
  startedAt: number;
  items: MetricCandidate[];
}

const PENDING_JOBS_KEY = "ranklens:ahrefs-pending-jobs";
/** Longer than any sweep plus the companion's 30-minute retention — past this a record can only be stale. */
const PENDING_JOB_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function readPendingJobs(): PendingDomainJob[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PENDING_JOBS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (j): j is PendingDomainJob =>
        !!j && typeof j.jobId === "string" && typeof j.startedAt === "number" && Array.isArray(j.items),
    );
  } catch {
    return [];
  }
}

function writePendingJobs(jobs: readonly PendingDomainJob[]): void {
  try {
    if (jobs.length) localStorage.setItem(PENDING_JOBS_KEY, JSON.stringify(jobs));
    else localStorage.removeItem(PENDING_JOBS_KEY);
  } catch {
    // A full or blocked localStorage costs the re-attach, never the check itself.
  }
}

function addPendingJob(job: PendingDomainJob): void {
  writePendingJobs([...readPendingJobs().filter((j) => j.jobId !== job.jobId), job]);
}

function removePendingJob(jobId: string): void {
  writePendingJobs(readPendingJobs().filter((j) => j.jobId !== jobId));
}

/** Jobs this tab is polling right now — their own poll banks them, so a reconcile must only hold their hosts back. */
const pollingHere = new Set<string>();

function lostJobNotice(job: PendingDomainJob): string {
  const what = job.kind === "traffic" ? "traffic" : "Domain Rating";
  return `An earlier ${what} check of ${job.items.length} domain(s), started ${new Date(job.startedAt).toLocaleString()}, was interrupted, and the companion no longer has it (it restarted, or the job finished more than 30 minutes ago). Whatever it had not handed back is lost — nothing was re-bought.`;
}

export interface PendingJobsReport {
  /** Hosts a still-running job is buying right now — a new run must not buy them too. */
  inFlight: Set<string>;
  /** Results newly written to the log from earlier, interrupted jobs. */
  banked: number;
  notices: string[];
}

/**
 * Bank whatever earlier, interrupted jobs already paid for, and report what is
 * still being bought — one GET per recorded job, never a new purchase.
 *
 * A job the companion no longer has (404: it restarted, or the job finished
 * more than 30 minutes ago) is dropped with a plain notice; its unreturned
 * results are gone and nothing is ever re-bought automatically. A companion
 * that can't be reached keeps the record for next time without holding its
 * hosts back, because a new run couldn't reach the companion either.
 */
export async function reconcilePendingDomainJobs(kind?: MetricKind): Promise<PendingJobsReport> {
  const report: PendingJobsReport = { inFlight: new Set(), banked: 0, notices: [] };
  for (const job of readPendingJobs()) {
    if (kind && job.kind !== kind) continue;
    if (pollingHere.has(job.jobId)) {
      for (const c of job.items) report.inFlight.add(c.host);
      continue;
    }
    if (Date.now() - job.startedAt > PENDING_JOB_MAX_AGE_MS) {
      removePendingJob(job.jobId);
      report.notices.push(lostJobNotice(job));
      continue;
    }
    let status: DomainJobStatus;
    try {
      status = await companionGet<DomainJobStatus>(`/v1/jobs/${encodeURIComponent(job.jobId)}`);
    } catch (e) {
      if (e instanceof CompanionHttpError && e.status === 404) {
        removePendingJob(job.jobId);
        report.notices.push(lostJobNotice(job));
      }
      continue;
    }
    const results = status.results ?? [];
    const written = await writeResults(job.projectId, job.kind, results, new Map(job.items.map((c) => [c.id, c])));
    report.banked += written.checked;
    if (status.status === "running") {
      const done = new Set(results.map((r) => r.id));
      for (const c of job.items) if (!done.has(c.id)) report.inFlight.add(c.host);
    } else {
      removePendingJob(job.jobId);
    }
  }
  for (const n of report.notices) console.warn("[domainMetrics]", n);
  return report;
}

// --- stop, and the close-tab guard -------------------------------------------

/**
 * Stop is a generation per kind, not one boolean. A run stops when its kind's
 * generation moves after the run began. The old flag was cleared by the NEXT
 * run's start, so pressing Stop and then starting any check — the free DR one
 * included — before the paid job's next poll (up to ~2 s) silently cancelled
 * the Stop, and the traffic job went on billing.
 */
const stopGen: Record<MetricKind, number> = { "dr-free": 0, traffic: 0 };

/**
 * Stop the domain-metrics jobs this tab is polling (of one kind, or all), after
 * their next snapshot: the companion is told to abort (no further Ahrefs
 * calls), and everything already returned is kept. For a Stop button on a
 * sweep. A check started after the Stop is not affected.
 */
export function stopDomainMetricsJobs(kind?: MetricKind): void {
  for (const k of Object.keys(stopGen) as MetricKind[]) if (!kind || k === kind) stopGen[k] += 1;
  for (const run of activeTraffic.values()) if (!kind || kind === "traffic") run.stopping = true;
  notifyTraffic();
}

// --- the traffic run a remounted view can re-attach to -----------------------

/** A paid traffic check in progress in this tab. */
export interface ActiveTrafficRun {
  projectId: string;
  pct: number;
  msg: string;
  stopping: boolean;
}

/**
 * The Domains tab unmounts when another Backlinks tab is opened, and the check
 * it started carries on without it — banking results, excluded from any new
 * check — but its progress and its Stop button went with the component. Kept
 * here, module-level, so the tab can show both again when it comes back.
 */
const activeTraffic = new Map<symbol, ActiveTrafficRun>();
const trafficListeners = new Set<() => void>();
let trafficVersion = 0;
function notifyTraffic(): void {
  trafficVersion += 1;
  for (const l of trafficListeners) l();
}

/** The paid traffic checks running in this tab for a project, oldest first. */
export function activeTrafficRuns(projectId: string): ActiveTrafficRun[] {
  return [...activeTraffic.values()].filter((r) => r.projectId === projectId);
}

/** Subscribe to changes in activeTrafficRuns(); returns the unsubscribe. */
export function subscribeTrafficRuns(listener: () => void): () => void {
  trafficListeners.add(listener);
  return () => void trafficListeners.delete(listener);
}

/** Changes whenever a run starts, progresses or ends — for useSyncExternalStore. */
export function trafficRunsVersion(): number {
  return trafficVersion;
}

let unloadHolds = 0;
function onBeforeUnload(e: BeforeUnloadEvent): void {
  e.preventDefault();
  e.returnValue = "";
}

/**
 * While a PAID job is being polled, closing the tab asks first. What was banked
 * survives anyway, and a later check re-attaches to the rest — but only within
 * the companion's 30-minute window, so an accidental close is still worth one
 * prompt. The free DR check doesn't take it.
 */
function holdUnloadGuard(): () => void {
  if (typeof window === "undefined") return () => {};
  if (unloadHolds++ === 0) window.addEventListener("beforeunload", onBeforeUnload);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--unloadHolds === 0) window.removeEventListener("beforeunload", onBeforeUnload);
  };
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
/** The exact host a DomainEntity is checked, billed and cached under. */
export function hostOfDomain(d: Pick<DomainEntity, "displayHost" | "domainKey">): string {
  return metricsHost(d.displayHost || d.domainKey);
}

async function candidates(
  domains: readonly DomainEntity[],
  kind: MetricKind,
  force: boolean,
  skipImported = false,
): Promise<{ items: MetricCandidate[]; reused: number; importOnly: number; inFlight: number; notices: string[] }> {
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
    const host = hostOfDomain(d);
    if (!host) continue;
    if (!wanted.has(host)) wanted.set(host, { id: host, domain: host, domainKey: d.domainKey, host });
    if (kind === "traffic" ? d.domainTraffic != null : d.bestDomainRating != null) imported.set(host, true);
  }

  // Bank what an earlier, interrupted job already paid for BEFORE deciding what
  // is left to buy — and never buy a host a still-running job is buying right
  // now, forced or not: force means "ignore the 30-day window", not "pay for it
  // twice this minute".
  const pending = await reconcilePendingDomainJobs(kind);
  const all = [...wanted.values()].filter((c) => !pending.inFlight.has(c.host));
  const inFlight = wanted.size - all.length;
  if (force) return { items: all, reused: 0, importOnly: 0, inFlight, notices: pending.notices };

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
  return { items, reused, importOnly, inFlight, notices: pending.notices };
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

  // The same paid call can now arrive twice — banked while the job ran, then
  // again by a re-attach after a reload — so an observation already in the log
  // is not appended a second time.
  const fresh = await withoutLoggedObservations(writes);
  await appendMetricResults(fresh);
  // Two-way sync: a Backlinks check lands on the matching marketplace vendor
  // too, so the Marketplace never re-buys a number this project just paid for.
  // applyLiveMetricsToVendors() re-reads each row inside its own transaction and
  // refuses any write that would replace a newer value with an older one.
  const vendorsSynced = await applyLiveMetricsToVendors(vendorSync);

  const errors = fresh.filter((w) => w.error).length;
  return { checked: fresh.length, errors, firstError: fresh.find((w) => w.error)?.error, vendorsSynced };
}

/** FREE — run immediately, no estimate/confirm needed (mirrors "Collect paid results"). */
export async function checkDomainRatingFree(
  projectId: string,
  domains: DomainEntity[],
  onProgress?: ProgressFn,
  opts: { force?: boolean; skipImported?: boolean } = {},
): Promise<DomainMetricsRunResult> {
  const apiKey = requireApiKey();
  const gen = stopGen["dr-free"];
  const { items, reused, inFlight, notices } = await candidates(domains, "dr-free", !!opts.force, !!opts.skipImported);
  const unitsSaved = reused * unitsFor("dr-free");
  if (items.length === 0) return { checked: 0, errors: 0, reused, unitsSaved, vendorsSynced: 0, inFlight, notices };
  if (stopGen["dr-free"] !== gen) throw new PartialJobError("Stopped before anything was checked.", [], items.length);

  onProgress?.(1, `Checking Domain Rating for ${items.length} domain(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-dr-free",
    items: items.map(({ id, domain }): DomainJobItem => ({ id, domain })),
    provider: { name: "ahrefs", apiKey },
  });
  addPendingJob({ jobId, kind: "dr-free", projectId, startedAt: Date.now(), items });
  // DR is free, but the same rule applies: a result already fetched should not
  // be fetched twice, and a partial run is still a run.
  const written = await pollAndBank(
    jobId,
    projectId,
    "dr-free",
    new Map(items.map((i) => [i.id, i])),
    onProgress,
    "Checking DR",
    gen,
  );
  return { ...written, reused, unitsSaved, inFlight, notices };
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
  /** Left out because an earlier job is still buying them — never counted twice. */
  inFlight?: number;
  /** Plain-language reports about earlier interrupted jobs. */
  notices?: string[];
  /**
   * The exact hosts `toCheck` counted. Passed back to runDomainTraffic() as
   * `only`, so the run buys these and nothing else — whatever the list has
   * become by the time Run is pressed.
   */
  hosts: string[];
  /** Every host this estimate looked at, bought or not — how a view tells what arrived after it. */
  consideredHosts: string[];
}

/** PAID — estimate before running (10 units/domain, drawn from the shared monthly pool). */
export async function estimateDomainTraffic(
  projectId: string,
  domains: DomainEntity[],
  opts: { force?: boolean; skipImported?: boolean } = {},
): Promise<TrafficEstimate> {
  void projectId; // kept for call-site symmetry; freshness is global, not per-project
  requireApiKey();
  const { items, reused, importOnly, inFlight, notices } = await candidates(
    domains,
    "traffic",
    !!opts.force,
    !!opts.skipImported,
  );
  return {
    uniqueDomains: domains.length,
    toCheck: items.length,
    cachedFresh: reused,
    importOnly,
    estUnits: items.length * UNITS_PER_TRAFFIC_CALL,
    unitsSaved: reused * UNITS_PER_TRAFFIC_CALL,
    inFlight,
    notices,
    hosts: items.map((c) => c.host),
    consideredHosts: [...new Set(domains.map(hostOfDomain).filter(Boolean))],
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
 *
 * Banked on EVERY poll, not once at the end: the companion hands back the full
 * result list each time, and whatever is new is written straight away. A reload
 * mid-sweep then loses at most the last two seconds, and the job's pending
 * record (addPendingJob) lets the next check collect the rest. The record is
 * dropped only once the job is finished or known to be gone — never while it
 * may still be running.
 */
async function pollAndBank(
  jobId: string,
  projectId: string,
  kind: MetricKind,
  byId: ReadonlyMap<string, MetricCandidate>,
  onProgress: ProgressFn | undefined,
  label: string,
  /** stopGen[kind] when the run began: a Stop after that ends this job. */
  gen: number,
): Promise<{ checked: number; errors: number; firstError?: string; vendorsSynced: number }> {
  const totals: { checked: number; errors: number; firstError?: string; vendorsSynced: number } = {
    checked: 0,
    errors: 0,
    vendorsSynced: 0,
  };
  let banked = 0;
  const bank = async (results: readonly DomainJobResult[]) => {
    if (results.length <= banked) return;
    const w = await writeResults(projectId, kind, results.slice(banked), byId);
    banked = results.length; // only once the write has landed
    totals.checked += w.checked;
    totals.errors += w.errors;
    totals.firstError ??= w.firstError;
    totals.vendorsSynced += w.vendorsSynced;
  };

  pollingHere.add(jobId);
  const releaseGuard = kind === "traffic" ? holdUnloadGuard() : () => {};
  let finished = false;
  try {
    const status = await pollDomainJob<DomainJobResult>(jobId, onProgress, label, {
      onSnapshot: (s) => bank(s.results ?? []),
      shouldStop: () => stopGen[kind] !== gen,
    });
    await bank(status.results ?? []);
    finished = true;
    return totals;
  } catch (e) {
    if (e instanceof PartialJobError) {
      await bank(e.results as readonly DomainJobResult[]);
      finished = !e.jobMayStillRun;
      throw new PartialJobError(
        `${e.message} Saved ${totals.checked} result(s) — re-running will only charge for the rest.`,
        e.results,
        e.total,
        e.jobMayStillRun,
      );
    }
    // Anything else (a failed write, most likely) leaves the record in place,
    // so the next check can still collect what this job paid for.
    throw e;
  } finally {
    pollingHere.delete(jobId);
    releaseGuard();
    if (finished) removePendingJob(jobId);
  }
}

/** PAID — actually run (call estimateDomainTraffic + get user confirmation first). */
export async function runDomainTraffic(
  projectId: string,
  domains: DomainEntity[],
  onProgress?: ProgressFn,
  opts: {
    force?: boolean;
    skipImported?: boolean;
    /**
     * The hosts the operator confirmed (TrafficEstimate.hosts). Nothing outside
     * them is bought. The list a view holds can grow between the estimate and
     * the click — an import that finishes while the confirm panel is open adds
     * its domains — and the run used to buy the grown list at the confirmed
     * price's back: "10 domains · 100 units" approved, 200 domains billed.
     */
    only?: ReadonlySet<string>;
  } = {},
): Promise<DomainMetricsRunResult> {
  const apiKey = requireApiKey();
  const gen = stopGen.traffic;
  const token = Symbol("traffic-run");
  const run: ActiveTrafficRun = { projectId, pct: 0, msg: "Preparing…", stopping: false };
  activeTraffic.set(token, run);
  notifyTraffic();
  const progress: ProgressFn = (pct, msg) => {
    run.pct = pct;
    run.msg = msg;
    notifyTraffic();
    onProgress?.(pct, msg);
  };
  try {
    const found = await candidates(domains, "traffic", !!opts.force, !!opts.skipImported);
    const { reused, inFlight, notices } = found;
    const items = opts.only ? found.items.filter((c) => opts.only!.has(c.host)) : found.items;
    const notConfirmed = found.items.length - items.length;
    const unitsSaved = reused * unitsFor("traffic");
    if (items.length === 0) {
      return { checked: 0, errors: 0, reused, unitsSaved, vendorsSynced: 0, inFlight, notices, notConfirmed };
    }
    // Stopped while the candidates were being worked out: nothing is bought.
    if (stopGen.traffic !== gen) throw new PartialJobError("Stopped before anything was bought.", [], items.length);

    progress(1, `Checking traffic for ${items.length} domain(s)…`);
    const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
      kind: "domain-traffic",
      items: items.map(({ id, domain }): DomainJobItem => ({ id, domain })),
      provider: { name: "ahrefs", apiKey },
      // Whose it is, for Costs → API usage (the job's units are logged against this client).
      meta: { client: projectId, action: "Domains traffic", label: `Domains traffic: ${items.length} domain${items.length === 1 ? "" : "s"}` },
    });
    // Recorded the moment the companion has the job: from here on it is billing,
    // and this record is the only way back to its results if this tab goes away.
    addPendingJob({ jobId, kind: "traffic", projectId, startedAt: Date.now(), items });
    const written = await pollAndBank(
      jobId,
      projectId,
      "traffic",
      new Map(items.map((i) => [i.id, i])),
      progress,
      "Checking traffic",
      gen,
    );
    return { ...written, reused, unitsSaved, inFlight, notices, notConfirmed };
  } finally {
    activeTraffic.delete(token);
    notifyTraffic();
  }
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
