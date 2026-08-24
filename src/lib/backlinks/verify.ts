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
import { getCompanionToken, getVerifyConfig, isProxiedCompanion} from "@/lib/backlinks/verifyConfig";
import { authHeaders, companionBase as base, timedFetch, TOKEN_HINT } from "@/lib/backlinks/companionClient";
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
    if (!resp.ok) return { available: false, capabilities: [], hasToken, error: `HTTP ${resp.status}` };
    const body = (await resp.json()) as HealthResponse;
    if (body.app !== "ranklens-companion") {
      return { available: false, capabilities: [], hasToken, error: "Unexpected health response" };
    }
    return { available: true, capabilities: body.capabilities ?? [], hasToken, tokenValid: body.tokenValid };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Companion did not respond"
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
}

export interface VerifyRunOptions {
  /** Re-check pages even if a successful check is still fresh (paid again). */
  force?: boolean;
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
  const toCheck = opts.force ? pages.length : pages.length - cachedFresh;
  const estUsd = kind === "index" ? toCheck * indexQueryCost() : 0;

  return { uniquePages: pages.length, toCheck, cachedFresh: opts.force ? 0 : cachedFresh, estUsd };
}

// --- Verify -----------------------------------------------------------------

type ProgressFn = (pct: number, msg: string) => void;

/** Build the SERP provider block for an index-check job (undefined = no provider). */
function providerFromConfig(): JobProvider | undefined {
  const cfg = getVerifyConfig();
  if (cfg.provider === "dataforseo") {
    return {
      name: "dataforseo",
      login: cfg.dataforseoLogin ?? "",
      password: cfg.dataforseoPassword ?? "",
      mode: cfg.dataforseoMode ?? "standard",
    };
  }
  if (cfg.provider === "serper") return { name: "serper", apiKey: cfg.serperApiKey ?? "" };
  return undefined;
}

async function createJob(body: CreateJobBody): Promise<CreateJobResponse> {
  const resp = await timedFetch(
    base() + "/v1/jobs",
    { method: "POST", headers: authHeaders(), body: JSON.stringify(body) },
    15_000,
  );
  if (resp.status === 401) throw new Error(`Companion rejected the job: ${TOKEN_HINT}.`);
  if (!resp.ok) {
    // The companion sends {error} JSON — surface the real reason, not a bare code.
    let detail = "";
    try {
      detail = ((await resp.json()) as { error?: string }).error ?? "";
    } catch {
      /* keep generic */
    }
    throw new Error(detail ? `Companion rejected job: ${detail}` : `Companion rejected job (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as CreateJobResponse;
}

async function pollJob(jobId: string, onProgress?: ProgressFn, label = "Checking"): Promise<JobStatusResponse> {
  // Poll every 2s until the job is done or errors.
  for (;;) {
    const resp = await timedFetch(
      base() + `/v1/jobs/${encodeURIComponent(jobId)}`,
      { method: "GET", headers: authHeaders() },
      15_000,
    );
    if (resp.status === 401) throw new Error(`Lost access to the running job: ${TOKEN_HINT}.`);
    if (!resp.ok) throw new Error(`Companion job status failed (HTTP ${resp.status}).`);
    const status = (await resp.json()) as JobStatusResponse;

    if (status.total > 0) {
      const pct = Math.min(99, Math.round((status.done / status.total) * 100));
      onProgress?.(pct, `${label} ${status.done}/${status.total}…`);
    }
    if (status.status === "error") throw new Error(status.error || "Companion job failed.");
    if (status.status === "done") return status;

    await new Promise((r) => setTimeout(r, 2000));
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
): Promise<{ rows: VerificationResult[]; checked: number; errors: number; firstError?: string }> {
  const { verKind, ttl } = kindMeta(kind);
  const latest = await latestCheckedAt(projectId, verKind);
  const now = Date.now();

  const pages = uniquePages(entities).filter((p) => {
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
  const status = await pollJob(jobId, onProgress, label);

  const method = "serp:" + getVerifyConfig().provider;
  const rows: VerificationResult[] = [];
  let errors = 0;
  let firstError: string | undefined;
  for (const res of status.results) {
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
  return { rows, checked: rows.length, errors, firstError };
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
  for (const k of kinds) {
    const result = await runJob(projectId, entities, k, onProgress, opts);
    checked += result.checked;
    errors += result.errors;
    firstError ??= result.firstError;
  }

  onProgress?.(0, "Recomputing backlinks…");
  await recomputeBacklinks(projectId, onProgress);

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
  if (resp.status === 401) throw new Error(`Companion rejected the request: ${TOKEN_HINT}.`);
  if (!resp.ok) {
    let detail = "";
    try {
      detail = ((await resp.json()) as { error?: string }).error ?? "";
    } catch {
      /* keep generic */
    }
    throw new Error(detail || `Companion rejected the collect request (HTTP ${resp.status}).`);
  }
  const { jobId } = (await resp.json()) as CreateJobResponse;
  const status = await pollJob(jobId, onProgress, "Collecting");

  // The provider echoes the page URL it was asked about; map it back to the
  // subjectKey the rest of the app uses. Pages were submitted as
  // `displayUrl || sourceUrlKey`, so index both.
  const bySubmitted = new Map<string, string>();
  for (const p of uniquePages(entities)) {
    bySubmitted.set(p.pageUrl, p.id);
    bySubmitted.set(p.id, p.id);
  }

  const method = "serp:dataforseo";
  const rows: VerificationResult[] = [];
  let skipped = 0;
  for (const res of status.results) {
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
  return { collected: status.results.length, applied: rows.length, skipped };
}
