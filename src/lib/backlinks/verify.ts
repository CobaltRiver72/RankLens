// ---------------------------------------------------------------------------
// Verification orchestration — browser-side client for the local companion.
//
// The companion (companion/) is an optional loopback HTTP service the user runs
// on their own machine. It performs the two network-bound checks the browser
// can't do itself (CORS + SERP credentials):
//   • index-check → does the linking page appear in Google? (SERP provider)
//   • live-check  → fetch the linking page: HTTP status, meta/x-robots noindex,
//                   robots.txt, canonical, and whether the target link is present
//
// This module NEVER mutates the reconcile/classify rules. It only writes
// VerificationResult rows (the source of truth for a page's index/fetch status)
// and then calls recomputeBacklinks(), which re-reads those rows and upgrades
// crawler-only links into the crawler-indexed / crawler-not-indexed buckets
// automatically. Verification = write rows + recompute. That's it.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { recomputeBacklinks } from "@/lib/backlinks/importer";
import { getCompanionToken, getVerifyConfig, isProxiedCompanion, credential } from "@/lib/backlinks/verifyConfig";
import {
  authHeaders,
  companionBase as base,
  companionError,
  CompanionHttpError,
  SESSION_EXPIRED_HINT,
  timedFetch,
} from "@/lib/backlinks/companionClient";
import type { LinkEntity, VerificationResult } from "@/lib/backlinks/types";

// --- Freshness (skip re-checking a page verified recently) ------------------

const DAY_MS = 24 * 60 * 60 * 1000;
/** An index check stays fresh for 30 days; a live fetch for 14 days. */
const INDEX_TTL_MS = 30 * DAY_MS;
const LIVE_TTL_MS = 14 * DAY_MS;

// --- Cost model (per SERP query; live-check is free) ------------------------
// DataForSEO applies a ×5 surcharge to queries using search operators (our
// site: queries always do). With depth 10: standard 0.0006×5 = $0.003/query,
// live 0.002×5 = $0.01/query. The old constants ignored the surcharge and
// under-quoted every run by 5×.

const COST_DATAFORSEO_STANDARD = 0.003;
const COST_DATAFORSEO_LIVE = 0.01;
const COST_SERPER = 0.001;

function indexQueryCost(): number {
  const cfg = getVerifyConfig();
  if (cfg.provider === "dataforseo") {
    return cfg.dataforseoMode === "live" ? COST_DATAFORSEO_LIVE : COST_DATAFORSEO_STANDARD;
  }
  if (cfg.provider === "serper") return COST_SERPER;
  return 0;
}

// --- Companion wire types (must match the companion HTTP API) ---------------

interface HealthResponse {
  app?: string;
  version?: string;
  capabilities?: string[];
  /** Present only when we sent an Authorization header: does our token match? */
  tokenValid?: boolean;
}

interface JobItem {
  id: string;
  pageUrl: string;
  targetUrls?: string[];
}

type JobProvider =
  | { name: "dataforseo"; login: string; password: string; mode?: "standard" | "live" }
  | { name: "serper"; apiKey: string };

interface CreateJobBody {
  kind: "index-check" | "live-check";
  items: JobItem[];
  provider?: JobProvider;
  settings?: Record<string, unknown>;
}

interface CreateJobResponse {
  jobId: string;
  estimated?: { requests: number; usd: number };
}

interface IndexCheckResult {
  id: string;
  pageUrl: string;
  checkedAt: number;
  status: "indexed" | "not_found" | "error";
  matchedUrl?: string;
  queriesUsed: number;
  error?: string;
}

interface LiveCheckLink {
  targetUrl: string;
  found: boolean;
  rel: string[];
  anchorText?: string;
}

interface LiveCheckResult {
  id: string;
  pageUrl: string;
  fetchedAt: number;
  httpStatus: number | null;
  redirectedTo?: string;
  metaRobots?: string;
  xRobotsTag?: string;
  robotsTxtBlocked?: boolean;
  canonical?: string;
  error?: string;
  links: LiveCheckLink[];
}

interface JobStatusResponse {
  status: "running" | "done" | "error";
  done: number;
  total: number;
  results: Array<IndexCheckResult | LiveCheckResult>;
  error?: string;
}

// --- Companion availability -------------------------------------------------

export interface CompanionStatus {
  available: boolean;
  capabilities: string[];
  /** Is a companion token configured in this browser at all? */
  hasToken: boolean;
  /** undefined = no token configured (couldn't validate); true/false = companion's verdict. */
  tokenValid?: boolean;
  error?: string;
  /** Hosted only: the RankLens sign-in lapsed. Signing in again fixes it; companion settings cannot. */
  sessionExpired?: boolean;
}

/**
 * GET {companionUrl}/v1/health with a 3s timeout. `available` is true only when
 * the companion answers with a well-formed JSON health payload. When a token is
 * configured we send it so the companion can report `tokenValid` — reachability
 * alone is NOT proof the token works. Never throws — callers use this to decide
 * whether to offer verification at all.
 */
/**
 * How long to wait for the health probe.
 *
 * Was 3s, which is generous for a warm loopback companion and far too tight for
 * a cold one behind the hosted proxy, where the first request pays for importing
 * every provider module. That timeout turned "still starting up" into "Companion
 * did not respond", and the verify bar hides its controls on that — so an
 * available companion looked broken until something else happened to wake it.
 */
const HEALTH_TIMEOUT_MS = 10000;

export async function checkCompanion(): Promise<CompanionStatus> {
  const { companionUrl } = getVerifyConfig();
  const token = getCompanionToken();
  // Through the app server's proxy the bearer is injected server-side, so a
  // browser-held token is not a prerequisite — reporting hasToken:false there
  // gates every companion feature on a value the request never uses.
  const proxied = isProxiedCompanion(companionUrl);
  const hasToken = !!token || proxied;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const resp = await fetch(companionUrl.replace(/\/+$/, "") + "/v1/health", {
      method: "GET",
      headers: token ? { Authorization: "Bearer " + token } : undefined,
      signal: controller.signal,
    });
    if (!resp.ok) {
      const err = await companionError(resp, "health check failed");
      if (proxied && err.code === "unauthenticated") {
        return { available: false, capabilities: [], hasToken, error: SESSION_EXPIRED_HINT, sessionExpired: true };
      }
      return { available: false, capabilities: [], hasToken, error: `HTTP ${resp.status}` };
    }
    const body = (await resp.json()) as HealthResponse;
    if (body.app !== "ranklens-companion") {
      return { available: false, capabilities: [], hasToken, error: "Unexpected health response" };
    }
    return { available: true, capabilities: body.capabilities ?? [], hasToken, tokenValid: body.tokenValid };
  } catch (err) {
    // Hosted, there is no terminal to start anything in — the app server is
    // the companion, and "is it running?" pointed at the wrong machine.
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Companion did not respond"
        : proxied
          ? "Couldn't reach the RankLens server — check your connection and try again."
          : "Companion unreachable — is it running? Start it in a terminal: node companion/server.mjs";
    return { available: false, capabilities: [], hasToken, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

// --- Dedupe: entities → unique pages ----------------------------------------

interface UniquePage {
  id: string; // sourceUrlKey (the VerificationResult.subjectKey)
  pageUrl: string; // best display URL for the linking page
  targetUrls: string[]; // distinct target URL keys linked from this page
}

/** Collapse link entities to one entry per linking page (by sourceUrlKey). */
function uniquePages(entities: LinkEntity[]): UniquePage[] {
  const byKey = new Map<string, UniquePage>();
  for (const e of entities) {
    if (!e.sourceUrlKey) continue;
    let page = byKey.get(e.sourceUrlKey);
    if (!page) {
      page = { id: e.sourceUrlKey, pageUrl: e.displayUrl || e.sourceUrlKey, targetUrls: [] };
      byKey.set(e.sourceUrlKey, page);
    }
    if (e.targetUrlKey && !page.targetUrls.includes(e.targetUrlKey)) page.targetUrls.push(e.targetUrlKey);
  }
  return [...byKey.values()];
}

/**
 * subjectKey → most-recent SUCCESSFUL checkedAt for a verification kind.
 * Errored checks are excluded — a failed run must not mark a page "fresh"
 * (otherwise a retry would silently skip everything until the TTL expires).
 */
async function latestCheckedAt(projectId: string, kind: VerificationResult["kind"]): Promise<Map<string, number>> {
  const rows = await db.verificationResult.where("projectId").equals(projectId).toArray();
  const latest = new Map<string, number>();
  for (const r of rows) {
    if (r.kind !== kind || r.error) continue;
    const prev = latest.get(r.subjectKey);
    if (prev === undefined || r.checkedAt > prev) latest.set(r.subjectKey, r.checkedAt);
  }
  return latest;
}

function kindMeta(kind: "index" | "live"): { verKind: VerificationResult["kind"]; ttl: number } {
  return kind === "index"
    ? { verKind: "page-indexed", ttl: INDEX_TTL_MS }
    : { verKind: "page-fetch", ttl: LIVE_TTL_MS };
}

// --- Estimate ---------------------------------------------------------------

export interface VerifyEstimate {
  uniquePages: number;
  toCheck: number;
  cachedFresh: number;
  estUsd: number;
  /**
   * The exact pages `toCheck` counted. Passed back to verifyLinks() as `only`,
   * so the run checks these and nothing else — whatever the list has become by
   * the time Run is pressed.
   */
  pageKeys: string[];
  /** Every page this estimate looked at, checked or not — how a view tells what arrived after it. */
  consideredKeys: string[];
  /** A paid index check is already running for this client (this tab or another): a second one would buy the same pages. */
  running?: boolean;
}

export interface VerifyRunOptions {
  /** Re-check pages even if a successful check is still fresh (paid again). */
  force?: boolean;
  /**
   * The pages the operator confirmed (VerifyEstimate.pageKeys). Nothing outside
   * them is checked. An import finishing while the confirm panel is open grows
   * the list the view passes in, and the run used to bill the grown list
   * against the smaller estimate that was approved.
   */
  only?: ReadonlySet<string>;
}

// --- one paid index check per client at a time --------------------------------

/**
 * Paid index checks are exclusive per client, per BROWSER.
 *
 * Their results are written when the job ends, so until then nothing marks the
 * pages as checked: a second run — the same bar after leaving All Links and
 * coming back mid-run (the view unmounts; the job carries on), the detail sheet,
 * or another tab — found every one of them still unchecked and paid DataForSEO
 * for all of them again. A Web Lock is released the instant its tab dies, so a
 * crashed tab never blocks the next run.
 */
const indexRunsHere = new Set<string>();
const indexLockName = (projectId: string) => `ranklens:verify-index:${projectId}`;
const INDEX_RUNNING =
  "An indexation check is already running for this client (in this tab or another). It keeps going in the background and its results appear when it finishes — starting another would pay for the same pages twice.";

async function exclusiveIndexCheck<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  if (indexRunsHere.has(projectId)) throw new Error(INDEX_RUNNING);
  // Claimed before the first await, so a double click cannot start two.
  indexRunsHere.add(projectId);
  try {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (locks?.request) {
      return await locks.request(indexLockName(projectId), { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error(INDEX_RUNNING);
        return fn();
      });
    }
    return await fn();
  } finally {
    indexRunsHere.delete(projectId);
  }
}

/** Is a paid index check running for this client — here, or in another tab of this browser? */
export async function isIndexCheckRunning(projectId: string): Promise<boolean> {
  if (indexRunsHere.has(projectId)) return true;
  try {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    const state = locks?.query ? await locks.query() : undefined;
    return !!state?.held?.some((l) => l.name === indexLockName(projectId));
  } catch {
    return false;
  }
}

/**
 * Estimate the scope + cost of a verify run: unique linking pages, how many are
 * still fresh (skipped), how many will actually be checked, and the SERP spend.
 * live-check is free, so estUsd is 0 for kind === "live". With `force`, fresh
 * results are ignored and every page is (re-)checked.
 */
export async function estimateVerify(
  projectId: string,
  entities: LinkEntity[],
  kind: "index" | "live",
  opts: VerifyRunOptions = {},
): Promise<VerifyEstimate> {
  const pages = uniquePages(entities);
  const { verKind, ttl } = kindMeta(kind);
  const latest = await latestCheckedAt(projectId, verKind);
  const now = Date.now();

  let cachedFresh = 0;
  for (const page of pages) {
    const at = latest.get(page.id);
    if (at !== undefined && now - at < ttl) cachedFresh += 1;
  }
  const counted = opts.force
    ? pages
    : pages.filter((p) => {
        const at = latest.get(p.id);
        return at === undefined || now - at >= ttl;
      });
  const toCheck = counted.length;
  const estUsd = kind === "index" ? toCheck * indexQueryCost() : 0;

  return {
    uniquePages: pages.length,
    toCheck,
    cachedFresh: opts.force ? 0 : cachedFresh,
    estUsd,
    pageKeys: counted.map((p) => p.id),
    consideredKeys: pages.map((p) => p.id),
    running: kind === "index" ? await isIndexCheckRunning(projectId) : false,
  };
}

// --- Verify -----------------------------------------------------------------

type ProgressFn = (pct: number, msg: string) => void;

/** Build the SERP provider block for an index-check job (undefined = no provider). */
function providerFromConfig(): JobProvider | undefined {
  const cfg = getVerifyConfig();
  if (cfg.provider === "dataforseo") {
    return {
      name: "dataforseo",
      login: credential(cfg.dataforseoLogin),
      password: credential(cfg.dataforseoPassword),
      mode: cfg.dataforseoMode ?? "standard",
    };
  }
  if (cfg.provider === "serper") return { name: "serper", apiKey: credential(cfg.serperApiKey) };
  return undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The error a refused verify call shows. A 401 keeps the shared wording —
 * hosted it means the sign-in lapsed, and "paste the companion token" would
 * send the user to a field that fixes nothing.
 */
function refusal(err: CompanionHttpError, prefix: string): Error {
  if (err.status === 401) return err;
  const detail = (err.body as { error?: string } | undefined)?.error;
  return new Error(detail ? `${prefix}: ${detail}` : `${prefix} (HTTP ${err.status}).`);
}

async function createJob(body: CreateJobBody): Promise<CreateJobResponse> {
  for (let attempt = 0; ; attempt++) {
    const resp = await timedFetch(
      base() + "/v1/jobs",
      { method: "POST", headers: authHeaders(), body: JSON.stringify(body) },
      15_000,
    );
    if (resp.ok) return (await resp.json()) as CreateJobResponse;
    // The companion sends {error} JSON — surface the real reason, not a bare code.
    const err = await companionError(resp, "rejected the job");
    // The hosted server's per-minute limit answers before any job exists, so
    // nothing was submitted or charged: wait it out rather than fail a run the
    // user already confirmed. Never the daily spend ceiling (not retryable).
    if (err.status === 429 && err.retryable && attempt < 2) {
      await sleep(Math.min(60_000, err.retryAfterMs ?? 10_000));
      continue;
    }
    throw refusal(err, "Companion rejected job");
  }
}

/**
 * A poll that gave up, carrying the results the companion had finished by then.
 *
 * An index check is billed per page as the job runs, so an interrupted run is
 * not a no-op — it is a bill for everything already checked. Those results
 * used to be discarded with the poll; the caller now saves them.
 */
class PollInterruptedError extends Error {
  constructor(
    message: string,
    readonly results: JobStatusResponse["results"],
  ) {
    super(message);
    this.name = "PollInterruptedError";
  }
}

/** Transient poll failures tolerated in a row, with a growing wait, before giving up. */
const POLL_MAX_TRANSIENT = 8;

async function pollJob(jobId: string, onProgress?: ProgressFn, label = "Checking"): Promise<JobStatusResponse> {
  // Poll every 2s until the job is done or errors. One failed poll used to end
  // the run: a hosted restart, a laptop waking up, a brief network drop — and
  // every result paid for so far was thrown away with it.
  let last: JobStatusResponse | null = null;
  let transient = 0;
  for (;;) {
    let status: JobStatusResponse;
    try {
      const resp = await timedFetch(
        base() + `/v1/jobs/${encodeURIComponent(jobId)}`,
        { method: "GET", headers: authHeaders() },
        15_000,
      );
      if (!resp.ok) throw await companionError(resp, "job status failed");
      status = (await resp.json()) as JobStatusResponse;
    } catch (e) {
      // A 404 is not transient: the job is gone, and on a single-process host
      // that means the process restarted and took the job with it.
      const gone = e instanceof CompanionHttpError && e.status === 404;
      const retry = !gone && (!(e instanceof CompanionHttpError) || e.retryable) && transient < POLL_MAX_TRANSIENT;
      if (retry) {
        transient += 1;
        await sleep(2000 * Math.min(transient, 5));
        continue;
      }
      const reason = gone
        ? "the companion no longer has this job (it probably restarted)"
        : e instanceof Error
          ? e.message
          : String(e);
      if (last?.results.length) throw new PollInterruptedError(reason, last.results);
      if (gone) throw new Error(`Companion job status failed (HTTP 404) — ${reason}.`);
      throw e;
    }
    transient = 0;
    last = status;

    if (status.total > 0) {
      const pct = Math.min(99, Math.round((status.done / status.total) * 100));
      onProgress?.(pct, `${label} ${status.done}/${status.total}…`);
    }
    if (status.status === "error") {
      const reason = status.error || "Companion job failed.";
      if (status.results.length) throw new PollInterruptedError(reason, status.results);
      throw new Error(reason);
    }
    if (status.status === "done") return status;

    await sleep(2000);
  }
}

function isLiveResult(r: IndexCheckResult | LiveCheckResult): r is LiveCheckResult {
  return "links" in r;
}

function mapIndexResult(projectId: string, method: string, r: IndexCheckResult): VerificationResult {
  const row: VerificationResult = {
    id: uid(),
    projectId,
    kind: "page-indexed",
    subjectKey: r.id,
    checkedAt: r.checkedAt,
    method,
  };
  if (r.status === "error") row.error = r.error ?? "Index check failed";
  else row.indexed = r.status === "indexed";
  return row;
}

function mapLiveResult(projectId: string, r: LiveCheckResult): VerificationResult {
  // A FAILED fetch carries no signal: writing noindex=false/linkFound=false for
  // it would let a timeout silently erase a previously VERIFIED noindex (the
  // reconcile overlay takes the newest row). Record only the error envelope.
  if (r.error !== undefined) {
    const row: VerificationResult = {
      id: uid(),
      projectId,
      kind: "page-fetch",
      subjectKey: r.id,
      checkedAt: r.fetchedAt,
      method: "fetch:companion",
      error: r.error,
    };
    if (r.httpStatus !== null) row.httpStatus = r.httpStatus;
    return row;
  }

  const matched = r.links.find((l) => l.found);
  const row: VerificationResult = {
    id: uid(),
    projectId,
    kind: "page-fetch",
    subjectKey: r.id,
    checkedAt: r.fetchedAt,
    method: "fetch:companion",
    noindexMeta: r.metaRobots ? /noindex/i.test(r.metaRobots) : false,
    noindexHeader: r.xRobotsTag ? /noindex/i.test(r.xRobotsTag) : false,
    robotsBlocked: r.robotsTxtBlocked ?? false,
    linkFound: r.links.some((l) => l.found),
  };
  if (r.httpStatus !== null) row.httpStatus = r.httpStatus;
  if (matched) {
    row.linkRel = matched.rel;
    if (matched.anchorText !== undefined) row.anchorFound = matched.anchorText;
  }
  if (r.canonical !== undefined) row.canonicalUrl = r.canonical;
  return row;
}

/**
 * Run one companion job for a single kind: dedupe → skip fresh → POST → poll →
 * map results into VerificationResult rows → bulkAdd. Returns the mapped rows
 * plus a checked/errors tally. Does NOT recompute (the caller batches that).
 */
async function runJob(
  projectId: string,
  entities: LinkEntity[],
  kind: "index" | "live",
  onProgress?: ProgressFn,
  opts: VerifyRunOptions = {},
): Promise<{ rows: VerificationResult[]; checked: number; errors: number; firstError?: string; interrupted?: string }> {
  // Paid: exclusive, and the "still unchecked" filter runs INSIDE the lock — a
  // run that read the list before the previous one wrote its results would
  // otherwise re-buy them the moment the lock came free.
  if (kind === "index") return exclusiveIndexCheck(projectId, () => runJobInner(projectId, entities, kind, onProgress, opts));
  return runJobInner(projectId, entities, kind, onProgress, opts);
}

async function runJobInner(
  projectId: string,
  entities: LinkEntity[],
  kind: "index" | "live",
  onProgress?: ProgressFn,
  opts: VerifyRunOptions = {},
): Promise<{ rows: VerificationResult[]; checked: number; errors: number; firstError?: string; interrupted?: string }> {
  const { verKind, ttl } = kindMeta(kind);
  const latest = await latestCheckedAt(projectId, verKind);
  const now = Date.now();

  const pages = uniquePages(entities).filter((p) => {
    if (opts.only && !opts.only.has(p.id)) return false; // not in the estimate that was confirmed
    if (opts.force) return true; // user explicitly asked to re-check
    const at = latest.get(p.id);
    return at === undefined || now - at >= ttl;
  });
  if (pages.length === 0) return { rows: [], checked: 0, errors: 0 };

  const label = kind === "index" ? "Index check" : "Live check";
  onProgress?.(1, `${label}: preparing ${pages.length} page(s)…`);

  const items: JobItem[] = pages.map((p) => ({
    id: p.id,
    pageUrl: p.pageUrl,
    ...(kind === "live" && p.targetUrls.length > 0 ? { targetUrls: p.targetUrls } : {}),
  }));

  const body: CreateJobBody = {
    kind: kind === "index" ? "index-check" : "live-check",
    items,
    ...(kind === "index" ? { provider: providerFromConfig() } : {}),
  };

  const { jobId } = await createJob(body);
  let results: JobStatusResponse["results"];
  let interrupted: string | undefined;
  try {
    results = (await pollJob(jobId, onProgress, label)).results;
  } catch (e) {
    if (!(e instanceof PollInterruptedError)) throw e;
    // Keep what was finished (and, for index checks, billed) before it stopped.
    results = e.results;
    interrupted = e.message;
  }

  const method = "serp:" + getVerifyConfig().provider;
  const rows: VerificationResult[] = [];
  let errors = 0;
  let firstError: string | undefined;
  for (const res of results) {
    if (kind === "live" && isLiveResult(res)) {
      const row = mapLiveResult(projectId, res);
      if (row.error) {
        errors += 1;
        firstError ??= row.error;
      }
      rows.push(row);
    } else if (kind === "index" && !isLiveResult(res)) {
      const row = mapIndexResult(projectId, method, res);
      if (row.error) {
        errors += 1;
        firstError ??= row.error;
      }
      rows.push(row);
    }
  }

  if (rows.length > 0) await db.verificationResult.bulkAdd(rows);
  return { rows, checked: rows.length, errors, firstError, interrupted };
}

/**
 * Verify a set of link entities against the companion, then recompute the
 * project's backlink buckets. `kind` "both" runs the index check then the live
 * check. Writes VerificationResult rows and calls recomputeBacklinks() so the
 * crawler-indexed / crawler-not-indexed buckets update. Throws a clear Error on
 * companion/network failure (the UI surfaces the message).
 */
export async function verifyLinks(
  projectId: string,
  entities: LinkEntity[],
  kind: "index" | "live" | "both",
  onProgress?: ProgressFn,
  opts: VerifyRunOptions = {},
): Promise<{ checked: number; errors: number; firstError?: string }> {
  const kinds: Array<"index" | "live"> = kind === "both" ? ["index", "live"] : [kind];

  let checked = 0;
  let errors = 0;
  let firstError: string | undefined;
  let interrupted: string | undefined;
  for (const k of kinds) {
    const result = await runJob(projectId, entities, k, onProgress, opts);
    checked += result.checked;
    errors += result.errors;
    firstError ??= result.firstError;
    if (result.interrupted) {
      interrupted = `${k === "index" ? "Index check" : "Live check"} stopped after ${result.checked} page(s) — those results are saved: ${result.interrupted}`;
      break;
    }
  }

  onProgress?.(0, "Recomputing backlinks…");
  await recomputeBacklinks(projectId, onProgress);

  // Raised only after the saved rows are recomputed in, so the buckets already
  // reflect everything that was paid for.
  if (interrupted) throw new Error(interrupted);
  return { checked, errors, firstError };
}

/**
 * Pull down index-check results DataForSEO has ALREADY produced and billed for,
 * without spending another cent.
 *
 * DataForSEO charges on task_post; `tasks_ready` (free, lists completed tasks
 * for 3 days) and `task_get` (free, 30 days) exist precisely so a client that
 * crashed, timed out, or was refreshed can still fetch what it paid for. Any
 * run that was billed but never collected — e.g. because the old 60-second
 * client-side poll gave up while the task sat in DataForSEO's queue — is
 * recoverable here.
 *
 * Results whose page no longer matches a link in this project are ignored (they
 * belong to another project's run) but are still consumed from the ready queue.
 */
export async function collectPaidResults(
  projectId: string,
  entities: LinkEntity[],
  onProgress?: ProgressFn,
): Promise<{ collected: number; applied: number; skipped: number }> {
  const cfg = getVerifyConfig();
  if (cfg.provider !== "dataforseo") {
    throw new Error("Collecting already-paid results is only supported for DataForSEO.");
  }
  const provider = providerFromConfig();
  if (!provider) throw new Error("DataForSEO credentials are not configured.");

  onProgress?.(1, "Asking DataForSEO for completed tasks…");
  const resp = await timedFetch(
    base() + "/v1/collect",
    { method: "POST", headers: authHeaders(), body: JSON.stringify({ provider }) },
    15_000,
  );
  if (!resp.ok) {
    const err = await companionError(resp, "rejected the collect request");
    if (err.status === 401) throw err;
    throw new Error((err.body as { error?: string } | undefined)?.error || err.message);
  }
  const { jobId } = (await resp.json()) as CreateJobResponse;
  let results: JobStatusResponse["results"];
  let interrupted: string | undefined;
  try {
    results = (await pollJob(jobId, onProgress, "Collecting")).results;
  } catch (e) {
    if (!(e instanceof PollInterruptedError)) throw e;
    results = e.results;
    interrupted = e.message;
  }

  // The provider echoes the page URL it was asked about; map it back to the
  // subjectKey the rest of the app uses. Pages were submitted as
  // `displayUrl || sourceUrlKey`, so index both.
  //
  // Against EVERY page of this client, not only the list the caller shows.
  // Collected results leave DataForSEO's ready queue for good, and the bar's
  // list is "crawler-only, not yet checked": a page an import has moved since
  // (a GSC export now confirms it, say) was paid for, then dropped here as
  // "another project's" and could never be collected again.
  const allEntities = await db.linkEntity.where("projectId").equals(projectId).toArray();
  const bySubmitted = new Map<string, string>();
  for (const p of uniquePages([...entities, ...allEntities])) {
    bySubmitted.set(p.pageUrl, p.id);
    bySubmitted.set(p.id, p.id);
  }

  const method = "serp:dataforseo";
  const rows: VerificationResult[] = [];
  let skipped = 0;
  for (const res of results) {
    if (isLiveResult(res)) continue;
    const subjectKey = bySubmitted.get(res.pageUrl);
    if (!subjectKey) {
      skipped += 1; // belongs to a different project
      continue;
    }
    rows.push(mapIndexResult(projectId, method, { ...res, id: subjectKey }));
  }

  if (rows.length > 0) {
    await db.verificationResult.bulkAdd(rows);
    onProgress?.(0, "Recomputing backlinks…");
    await recomputeBacklinks(projectId, onProgress);
  }
  if (interrupted) throw new Error(`Collecting stopped after ${rows.length} result(s) — those are saved: ${interrupted}`);
  return { collected: results.length, applied: rows.length, skipped };
}
