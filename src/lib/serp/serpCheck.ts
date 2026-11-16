// ---------------------------------------------------------------------------
// SERP Explorer — browser-side client for paid Google checks (Check now, Check
// again, Check deeper, Checks for LinkMap). Always DataForSEO.
//
// The checks RUN ON THE SERVER (server/serpJobs.mjs, POST /api/market/serp-jobs/
// start, source "person"): the page only starts a job and follows it. The
// server writes every task id down the moment DataForSEO takes it, reads the
// answers whether or not a page is open, and stores each one in the market
// store AND the vault's serpCheck table once. Closing the tab, reloading or
// pressing Stop loses nothing that was paid for (2026-11-03: a browser-held job
// lost a paid answer for 407 Sunset Customs). Only when the server has no such
// route (a local dev run with just the companion, a 404) does the older
// companion path below run, as it always did.
//
// Deliberately reads dataforseoLogin/Password/Mode directly rather than
// gating on `VerifyConfig.provider === "dataforseo"`: `provider` selects
// which SERP source powers the unrelated index-check feature (a user may
// have switched that to "serper" while still holding valid DataForSEO
// credentials) — SERP Explorer has its own independent requirement on the
// same stored credentials, not on which one is "active" for index checks.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { credential, getVerifyConfig, isServerManaged } from "@/lib/backlinks/verifyConfig";
import {
  companionPost,
  companionGet,
  companionBase,
  authHeaders,
  timedFetch,
  CompanionHttpError,
} from "@/lib/backlinks/companionClient";
import type { SerpCheck, SerpCheckedFrom, SerpResultItem, SerpDevice, SerpLocationScope } from "@/lib/serp/types";
import { adaptDepths } from "@/lib/market/client";
import { DEFAULT_SERP_DEPTH, LEGACY_SERP_DEPTH, compactSerpItems, normalizeSerpDepth, serpCheckCost } from "@/lib/serp/depth";
import { projectDomain } from "@/lib/projectDomain";
import { pullVaultNow } from "@/lib/vault";
import { cityNameLabel } from "@/lib/serp/point";
import { wrappedDomain } from "@/lib/serp/goto";

export type ProgressFn = (pct: number, msg: string) => void;

const DEPTH_KEY = "ranklens:serp-depth";

/** The depth this browser last chose (a per-viewer preference); 100 until one is chosen. */
export function getSerpDepth(): number {
  try {
    const v = Number(localStorage.getItem(DEPTH_KEY));
    return v ? normalizeSerpDepth(v) : DEFAULT_SERP_DEPTH;
  } catch {
    return DEFAULT_SERP_DEPTH;
  }
}

export function setSerpDepth(depth: number): void {
  try {
    localStorage.setItem(DEPTH_KEY, String(normalizeSerpDepth(depth)));
  } catch {
    /* storage unavailable: the choice holds until the page is left */
  }
}

function requireDataForSeoCreds(): { login: string; password: string; mode: "standard" | "live" } {
  const cfg = getVerifyConfig();
  const mode = cfg.dataforseoMode ?? "standard";
  // Hosted, the server holds the DataForSEO login and writes it into every job
  // itself (withServerCreds in companion/server.mjs), exactly as it already
  // does for index checks. Demanding a second copy in this browser made SERP
  // Tracker refuse to run on the one deployment that had the credentials.
  // credential() sends a server-held value as nothing, never as its
  // placeholder string.
  if (isServerManaged("dataforseo")) {
    return { login: credential(cfg.dataforseoLogin), password: credential(cfg.dataforseoPassword), mode };
  }
  const login = credential(cfg.dataforseoLogin).trim();
  const password = credential(cfg.dataforseoPassword).trim();
  if (!login || !password) {
    throw new Error(
      "SERP Explorer needs a DataForSEO login/password — open Verify settings and add your DataForSEO credentials (the same ones used for index checks).",
    );
  }
  return { login, password, mode };
}

/** Per-keyword cost at a depth — no search-operator surcharge applies here
 *  (unlike index-check's `site:` queries): the standard/live rate per 10
 *  results read. */
export function serpCheckQueryCost(depth: number = DEFAULT_SERP_DEPTH): number {
  // The server buys the standard queue whatever this browser's Verify setting says (that setting is for index checks): with the server holding the
  // login the price shown is the standard one. Only a local run through the companion alone can read "live".
  if (isServerManaged("dataforseo")) return serpCheckCost(depth, "standard");
  return serpCheckCost(depth, getVerifyConfig().dataforseoMode === "live" ? "live" : "standard");
}

export interface SerpEstimate {
  count: number;
  estUsd: number;
}

export function estimateSerpRun(keywordCount: number, depth: number = DEFAULT_SERP_DEPTH): SerpEstimate {
  return { count: keywordCount, estUsd: +(keywordCount * serpCheckQueryCost(depth)).toFixed(4) };
}

export interface RunSerpChecksInput {
  projectId: string;
  keywords: string[];
  locationScope: SerpLocationScope;
  /** Exactly one of locationCode/locationName is sent per DataForSEO's own mutually-exclusive pair — see companion's serpTaskPayload(). */
  locationCode?: number;
  locationName: string;
  device: SerpDevice;
  /** Results to read, 10–100 (see serp/depth.ts). Default 100. */
  depth?: number;
  /**
   * Keywords checked from somewhere other than the city name: keyword → an exact coordinate (a point), or a ZIP location, and where it is.
   * A ZIP is asked by its DataForSEO location name; the location list turns it into its code, or back into the city when it has none.
   */
  points?: Record<string, { coordinate?: string; zip?: { zip: string; locationName: string }; from: SerpCheckedFrom }>;
  /** What the button was, for the spend ledger (Costs → DataForSEO spend): "Check now" (the default), "Check again", … */
  action?: string;
}

/** What the provider says about how a check was run (companion/providers/dataforseo.mjs `taskProof`, plus what we sent). */
interface RawProof {
  checkUrl?: string;
  resultsCount?: number;
  seDomain?: string;
  sent?: SerpCheck["askedLocation"];
  used?: SerpCheck["usedLocation"];
  /** What DataForSEO charged for this search, as it said. */
  costUsd?: number;
}

interface RawSerpResult {
  id: string;
  keyword: string;
  checkedAt: number;
  items: SerpResultItem[];
  itemTypes: string[];
  error?: string;
  proof?: RawProof;
  taskId?: string;
}

interface JobStatusResponse {
  status: "running" | "done" | "error";
  done: number;
  total: number;
  results: RawSerpResult[];
  error?: string;
}

/** What one job left behind. `stopped` when the operator ended it early; `aborted` when the companion confirmed it posted nothing more. */
export interface SerpRunOutcome {
  checked: number;
  errors: number;
  firstError?: string;
  stopped?: boolean;
  aborted?: boolean;
  /** Checks the server has paid for whose answers are not back yet: it stores each one when it comes (nothing to do here). */
  pending?: number;
  /** The run was on the server: Stop ended the watching only, and what was posted keeps running there. */
  onServer?: boolean;
}

// --- runs that outlive the page ---------------------------------------------
//
// A SERP job is billed as the companion posts it to DataForSEO, and the only
// record of it used to be a local variable. A reload, a closed tab, a single
// failed poll or a companion restart threw away results that were already paid
// for, while the job ran on — and the panel came back idle, inviting the same
// keywords to be bought again. So a job is written down the moment it exists
// and crossed off only once its rows are stored, and reopening SERP Explorer
// collects anything still written down. Collecting is a free GET: nothing in
// this file ever posts a paid job except runSerpChecks, on an explicit run.

/** A job the companion has accepted — and is billing for — whose rows are not stored yet. */
export interface InflightSerpJob {
  jobId: string;
  projectId: string;
  locationScope: SerpLocationScope;
  locationCode?: number;
  locationName: string;
  device: SerpDevice;
  keywordCount: number;
  startedAt: number;
  /** Absent on jobs started before depth was chosen: they read one page. */
  depth?: number;
  /** Where each keyword was checked from, by item id (a point, or the city's center). */
  origins?: Record<string, SerpCheckedFrom>;
  /** A job on the server (server/serpJobs.mjs): `jobId` is the server's, and the answers are stored there. Absent: a companion job held by this browser. */
  server?: boolean;
  /** The keywords it asked, so a drawer can tell it is waiting on this one. */
  keywords?: string[];
}

const INFLIGHT_KEY = "ranklens:serp-inflight";

/** Also kept in memory, so a browser that refuses storage still knows a run is in flight. */
const known = new Map<string, InflightSerpJob>();
const inflightListeners = new Set<() => void>();

function isInflightJob(v: unknown): v is InflightSerpJob {
  const j = v as Partial<InflightSerpJob> | null;
  return (
    !!j &&
    typeof j.jobId === "string" &&
    typeof j.projectId === "string" &&
    typeof j.locationName === "string" &&
    (j.locationScope === "local" || j.locationScope === "state") &&
    (j.device === "desktop" || j.device === "mobile")
  );
}

function readStored(): InflightSerpJob[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(INFLIGHT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isInflightJob) : [];
  } catch {
    return [];
  }
}

function writeStored(list: InflightSerpJob[]): void {
  try {
    if (list.length > 0) localStorage.setItem(INFLIGHT_KEY, JSON.stringify(list));
    else localStorage.removeItem(INFLIGHT_KEY);
  } catch {
    /* storage unavailable: the job still runs, it just cannot survive a reload */
  }
  for (const fn of inflightListeners) fn();
}

function remember(job: InflightSerpJob): void {
  known.set(job.jobId, job);
  writeStored([...readStored().filter((j) => j.jobId !== job.jobId), job]);
}

/** Cross a job off. Also what the panel's "forget it" does for a job that can no longer be collected. */
export function forgetSerpJob(jobId: string): void {
  known.delete(jobId);
  writeStored(readStored().filter((j) => j.jobId !== jobId));
}

/** Every job still waiting to be collected, from this tab or from before a reload. */
export function inflightSerpJobs(): InflightSerpJob[] {
  const out = new Map(readStored().map((j) => [j.jobId, j]));
  for (const j of known.values()) if (!out.has(j.jobId)) out.set(j.jobId, j);
  return [...out.values()];
}

export function subscribeInflightSerpJobs(fn: () => void): () => void {
  inflightListeners.add(fn);
  return () => inflightListeners.delete(fn);
}

/** The companion no longer has the job — it restarted, or the results sat uncollected past its 30-minute TTL. */
export class SerpJobLostError extends Error {
  constructor() {
    super(
      "The server no longer has this check in its list — it restarted, or the results waited more than 30 minutes to be collected. Whatever was already bought cannot be fetched from here, and nothing has been re-run.",
    );
    this.name = "SerpJobLostError";
  }
}

interface Collecting {
  promise: Promise<SerpRunOutcome>;
  listeners: Set<ProgressFn>;
  last?: { pct: number; msg: string };
  stop: boolean;
}
const collecting = new Map<string, Collecting>();

const POLL_MS = 2000;
/**
 * How long the companion may stay unreachable before a poll gives up. Long
 * enough to ride out a Wi-Fi drop or the host restarting its proxy; the job
 * keeps running meanwhile, and stays written down so it can be collected later.
 */
const POLL_OUTAGE_MS = 5 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** A failure of the link rather than of the job — worth asking again, since asking is free. */
function isTransient(e: unknown): boolean {
  if (!(e instanceof CompanionHttpError)) return true; // timeout, network drop, aborted fetch
  return e.status === 429 || e.status >= 500 || (e.status >= 200 && e.status < 300);
}

/** Ask the companion to post nothing more for this job. Best-effort: what was already fetched is stored either way. */
async function abortJob(jobId: string): Promise<boolean> {
  try {
    const resp = await timedFetch(
      `${companionBase()}/v1/jobs/${encodeURIComponent(jobId)}`,
      { method: "DELETE", headers: authHeaders() },
      15_000,
    );
    const body = (await resp.json().catch(() => null)) as { aborted?: boolean } | null;
    return body?.aborted === true;
  } catch {
    return false;
  }
}

async function pollSerpJob(
  jobId: string,
  entry: Collecting,
  report: ProgressFn,
): Promise<{ status: JobStatusResponse; stopped: boolean; aborted?: boolean }> {
  let last: JobStatusResponse | undefined;
  let failingSince = 0;
  let retryMs = POLL_MS;
  for (;;) {
    if (entry.stop) {
      // Read what has come back BEFORE the DELETE, which also discards the
      // companion's copy of it.
      const final = await companionGet<JobStatusResponse>(`/v1/jobs/${encodeURIComponent(jobId)}`).catch(() => last);
      const aborted = await abortJob(jobId);
      return { status: final ?? { status: "done", done: 0, total: 0, results: [] }, stopped: true, aborted };
    }
    let status: JobStatusResponse;
    try {
      status = await companionGet<JobStatusResponse>(`/v1/jobs/${encodeURIComponent(jobId)}`);
    } catch (e) {
      if (e instanceof CompanionHttpError && e.status === 404) throw new SerpJobLostError();
      if (!isTransient(e)) throw e;
      failingSince ||= Date.now();
      if (Date.now() - failingSince > POLL_OUTAGE_MS) {
        throw new Error(
          "Lost contact with the companion for five minutes. The check may still be running — reopen SERP Explorer to collect its results.",
        );
      }
      report(entry.last?.pct ?? 1, "The companion is not answering — still trying…");
      await sleep(retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
      continue;
    }
    last = status;
    failingSince = 0;
    retryMs = POLL_MS;
    if (status.total > 0) {
      const pct = Math.min(99, Math.round((status.done / status.total) * 100));
      // Google's queue answers all at once after a wait (usually 1–5 minutes, longer for top 100); then the count climbs fast.
      report(pct, status.done ? `Checking SERP ${status.done}/${status.total}…` : `Waiting for Google's answers (usually 1–5 minutes) · 0/${status.total}`);
    }
    if (status.status === "done" || status.status === "error") return { status, stopped: false };
    await sleep(POLL_MS);
  }
}

// --- checks that run on the server ---------------------------------------------

/** One check of a server job (server/serpJobs.mjs). */
interface ServerEntry {
  n: number;
  keyword: string;
  location: string;
  device: SerpDevice;
  status: "queued" | "posting" | "posted" | "answered" | "failed" | "reused";
  error?: string;
  checkId?: string;
}
/** A server job as GET /api/market/serp-jobs?job= returns it. */
interface ServerJob {
  id: string;
  client: string;
  kind: string;
  status: "running" | "waiting" | "done";
  depth: number;
  startedAt: number;
  source?: string;
  error?: string;
  checksBought?: number;
  entries: ServerEntry[];
}
/** One job of GET /api/market/serp-jobs?client= (the list: counts, not entries). */
interface ServerJobSummary {
  id: string;
  client: string;
  kind: string;
  status: "running" | "waiting" | "done";
  depth: number;
  startedAt: number;
  source?: string;
  checksBought?: number;
  open?: number;
  keywords?: string[];
  places?: string[];
}

/** A non-2xx from the server's own routes. `status` 404 on the start route means this server has no Google check jobs at all. */
class ServerHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ServerHttpError";
  }
}

async function serverCall<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/market/${path}`, {
    method,
    cache: "no-store",
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || out?.ok === false) throw new ServerHttpError(res.status, out?.message || `RankLens server: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`, out?.code);
  return out as T;
}

/** The server job's checks as the form reports them: the rows it has stored, the failures, and what is still on its way. */
function outcomeOfServerJob(j: ServerJob): SerpRunOutcome {
  const bought = j.entries.filter((e) => e.status !== "reused");
  const failed = bought.filter((e) => e.status === "failed");
  const stored = bought.filter((e) => e.checkId);
  const open = bought.filter((e) => e.status === "posted" || e.status === "queued" || e.status === "posting").length;
  return { checked: stored.length, errors: failed.length, firstError: failed.find((e) => e.error)?.error, ...(open ? { pending: open } : {}) };
}

/** Follow a server job until it is no longer running (every answer in, or the rest left to the server's own late sweep). Reads only. */
async function pollServerJob(jobId: string, entry: Collecting, report: ProgressFn): Promise<{ job: ServerJob | null; stopped: boolean }> {
  let last: ServerJob | null = null;
  let failingSince = 0;
  let retryMs = POLL_MS;
  for (;;) {
    // Stop only stops WATCHING: what was posted is paid for and keeps running here; the server stores each answer when Google gives it.
    if (entry.stop) return { job: last, stopped: true };
    try {
      last = (await serverCall<{ job: ServerJob }>("GET", `serp-jobs?job=${encodeURIComponent(jobId)}`)).job;
    } catch (e) {
      if (e instanceof ServerHttpError && e.status === 404) throw new SerpJobLostError();
      failingSince ||= Date.now();
      if (Date.now() - failingSince > POLL_OUTAGE_MS) {
        throw new Error("Lost contact with the RankLens server for five minutes. The check is still running there and its answers are stored as they arrive; reload to look again.");
      }
      report(entry.last?.pct ?? 1, "The server is not answering — still trying…");
      await sleep(retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
      continue;
    }
    failingSince = 0;
    retryMs = POLL_MS;
    const bought = last.entries.filter((e) => e.status !== "reused");
    const done = bought.filter((e) => e.status === "answered" || e.status === "failed").length;
    if (bought.length > 0) {
      const pct = Math.min(99, Math.round((done / bought.length) * 100));
      report(pct, done ? `Checking SERP ${done}/${bought.length}…` : `Waiting for Google's answers (usually 1–5 minutes) · 0/${bought.length}`);
    }
    if (last.status !== "running") return { job: last, stopped: false };
    await sleep(POLL_MS);
  }
}

/**
 * Jobs the server is still running that this browser does not know about (a reload, another tab or device, a job Claude started): written down here, so
 * the form says "waiting" and collects them instead of showing an idle panel that invites buying the same keywords again. Free GETs. Never throws.
 */
export async function adoptServerJobs(projectId: string): Promise<void> {
  try {
    const { jobs } = await serverCall<{ jobs: ServerJobSummary[] }>("GET", `serp-jobs?client=${encodeURIComponent(projectId)}`);
    for (const j of jobs) {
      if (j.status !== "running" || j.kind !== "check" || known.has(j.id)) continue;
      const [place, device] = String(j.places?.[0] ?? "|desktop").split("|");
      remember({
        jobId: j.id,
        projectId,
        server: true,
        locationScope: "local",
        locationName: place || "the saved place",
        device: device === "mobile" ? "mobile" : "desktop",
        keywordCount: j.checksBought ?? j.open ?? 0,
        startedAt: j.startedAt,
        depth: j.depth,
        keywords: j.keywords,
      });
    }
  } catch {
    /* the server's list is a convenience: the checks themselves are stored on the server either way */
  }
}

/** The client's own domain, phone and Business Profile name, so the server can keep the client's own result in full (as the tools' checks do). */
async function whoOf(projectId: string): Promise<{ domain: string | null; phone: string | null; name: string | null }> {
  const project = await db.project.get(projectId);
  return { domain: (project ? projectDomain(project) : undefined) ?? null, phone: project?.business?.telephone ?? null, name: project?.business?.gmbName ?? null };
}

/** Start the run on the server. Returns null when this server has no such route (404): the caller then uses the companion path. */
async function startServerJob(input: RunSerpChecksInput, keywords: string[], depth: number, cityFrom: SerpCheckedFrom): Promise<InflightSerpJob | null> {
  const action = input.action ?? "Check now";
  const entries = keywords.map((keyword) => {
    const pt = input.points?.[keyword];
    return {
      keyword,
      location: input.locationName,
      scope: input.locationScope,
      ...(input.locationCode != null ? { locationCode: input.locationCode } : {}),
      device: input.device,
      // A point asks for an exact spot; DataForSEO takes one location field, so the name and code stay home.
      ...(pt?.coordinate ? { coordinate: pt.coordinate } : {}),
      ...(pt?.zip ? { zip: pt.zip } : {}),
      from: pt?.from ?? cityFrom,
    };
  });
  let started: { job: ServerJob };
  try {
    started = await serverCall<{ job: ServerJob }>("POST", `serp-jobs/start?client=${encodeURIComponent(input.projectId)}`, {
      client: input.projectId,
      kind: "check",
      source: "person",
      action,
      label: `${action}: ${keywords.length} keyword${keywords.length === 1 ? "" : "s"}, ${input.locationName.split(",")[0]}`,
      depth,
      who: await whoOf(input.projectId),
      entries,
    });
  } catch (e) {
    if (e instanceof ServerHttpError && e.status === 404 && !e.code) return null;
    throw e;
  }
  const job: InflightSerpJob = {
    jobId: started.job.id,
    projectId: input.projectId,
    server: true,
    locationScope: input.locationScope,
    locationCode: input.locationCode,
    locationName: input.locationName,
    device: input.device,
    keywordCount: keywords.length,
    startedAt: started.job.startedAt ?? Date.now(),
    depth,
    keywords,
  };
  remember(job);
  return job;
}

async function storeResults(job: InflightSerpJob, results: RawSerpResult[]): Promise<SerpRunOutcome> {
  const now = Date.now();
  // Deeper pages kept as rank + domain (see compactSerpItems): the client's
  // own URL is kept, so its domain is looked up once for the whole job.
  const project = await db.project.get(job.projectId);
  const clientDomain = project ? projectDomain(project) : undefined;
  const rows: SerpCheck[] = results.map((r) => ({
    // Derived from the job rather than a fresh uuid: the same job collected
    // twice — two tabs, or a panel remounted mid-run — lands on the same rows
    // instead of doubling the history. Still never overwrites an earlier RUN.
    id: `${job.jobId}|${r.id}`,
    projectId: job.projectId,
    keyword: r.keyword,
    locationScope: job.locationScope,
    locationCode: job.locationCode,
    locationName: job.locationName,
    device: job.device,
    checkedAt: r.checkedAt || now,
    items: compactSerpItems(r.items ?? [], clientDomain),
    itemTypes: r.itemTypes ?? [],
    depth: job.depth ?? LEGACY_SERP_DEPTH,
    // The proof of how it was run (docs/LOCAL-AND-AI-PLAN.md, L0): the Google link to compare, what was asked, where it ran.
    ...(r.proof?.checkUrl ? { checkUrl: r.proof.checkUrl } : {}),
    ...(r.proof?.sent ? { askedLocation: r.proof.sent } : {}),
    ...(r.proof?.used ? { usedLocation: r.proof.used } : {}),
    ...(r.proof?.seDomain ? { seDomain: r.proof.seDomain } : {}),
    ...(r.proof?.resultsCount != null ? { resultsCount: r.proof.resultsCount } : {}),
    ...(r.proof?.costUsd != null ? { costUsd: r.proof.costUsd } : {}),
    ...(job.origins?.[r.id] ? { checkedFrom: job.origins[r.id] } : {}),
    ...(r.taskId ? { taskId: r.taskId } : {}),
    ...(r.error ? { error: r.error } : {}),
  }));
  if (rows.length > 0) await db.serpCheck.bulkPut(rows);
  const errors = rows.filter((r) => r.error).length;
  return { checked: rows.length, errors, firstError: rows.find((r) => r.error)?.error };
}

/**
 * Poll a job to the end and store its rows. Idempotent per job: a second call
 * while the first is still polling gets the same promise, so a remounted panel
 * attaches to the run instead of starting a second poller.
 */
export function collectSerpJob(job: InflightSerpJob): Promise<SerpRunOutcome> {
  const existing = collecting.get(job.jobId);
  if (existing) return existing.promise;

  const entry: Collecting = { listeners: new Set(), stop: false, promise: Promise.resolve({ checked: 0, errors: 0 }) };
  const report: ProgressFn = (pct, msg) => {
    entry.last = { pct, msg };
    for (const fn of entry.listeners) fn(pct, msg);
  };
  // Registered BEFORE the first poll goes out, so a Stop or a second collector
  // arriving while that request is in flight finds this entry, not nothing.
  collecting.set(job.jobId, entry);
  if (job.server) {
    entry.promise = (async () => {
      try {
        const { job: done, stopped } = await pollServerJob(job.jobId, entry, report);
        // Whatever the page does now, the server keeps the job and stores its answers. A watch that ended early (Stop) leaves it written down.
        if (!stopped) forgetSerpJob(job.jobId);
        // The answers were stored on the server (market store and vault): bring them into this browser now, so the screens show the new check at once.
        await pullVaultNow();
        const outcome = done ? outcomeOfServerJob(done) : { checked: 0, errors: 0 };
        if (done?.error && outcome.checked === 0 && outcome.errors === 0) throw new Error(done.error);
        return stopped ? { ...outcome, onServer: true, stopped, aborted: false } : { ...outcome, onServer: true };
      } catch (e) {
        if (e instanceof SerpJobLostError) forgetSerpJob(job.jobId);
        throw e;
      } finally {
        collecting.delete(job.jobId);
      }
    })();
    entry.promise.catch(() => {});
    return entry.promise;
  }
  entry.promise = (async () => {
    try {
      const { status, stopped, aborted } = await pollSerpJob(job.jobId, entry, report);
      // Stored before anything is thrown: a job that failed part-way still
      // returned rows it had paid for.
      const outcome = await storeResults(job, status.results ?? []);
      forgetSerpJob(job.jobId);
      if (status.status === "error") throw new Error(status.error || "Companion job failed.");
      return stopped ? { ...outcome, stopped, aborted } : outcome;
    } catch (e) {
      if (e instanceof SerpJobLostError) forgetSerpJob(job.jobId);
      throw e;
    } finally {
      collecting.delete(job.jobId);
    }
  })();
  // Marked handled here; every real caller still sees the rejection.
  entry.promise.catch(() => {});
  return entry.promise;
}

/** Progress for a job being collected in this tab. Replays the latest message at once. */
export function watchSerpJob(jobId: string, fn: ProgressFn): () => void {
  const entry = collecting.get(jobId);
  if (!entry) return () => {};
  entry.listeners.add(fn);
  if (entry.last) fn(entry.last.pct, entry.last.msg);
  return () => entry.listeners.delete(fn);
}

/** Stop a job: keep what has come back, and ask the companion to post nothing more. */
export function stopSerpJob(jobId: string): void {
  const entry = collecting.get(jobId);
  if (entry) entry.stop = true;
}

/** A check counts as fresh for this long: re-buying a SERP taken this morning is nearly always a slip, not a decision. */
export const SERP_FRESH_MS = 12 * 60 * 60 * 1000;

/**
 * Keywords already checked successfully at this exact location and device
 * within `withinMs`, lower-cased. Read through the checkedAt index so it only
 * touches recent rows, however long the history grows.
 */
export async function freshSerpKeywords(
  projectId: string,
  target: { locationScope: SerpLocationScope; locationCode?: number; locationName: string; device: SerpDevice; depth?: number },
  withinMs = SERP_FRESH_MS,
): Promise<Set<string>> {
  const since = Date.now() - withinMs;
  const rows = await db.serpCheck
    .where("checkedAt")
    .aboveOrEqual(since)
    .filter((c) => c.projectId === projectId)
    .toArray();
  const out = new Set<string>();
  for (const c of rows) {
    if (c.error || c.device !== target.device || c.locationScope !== target.locationScope) continue;
    // A shallower check does not answer a deeper question: this morning's top
    // 10 says nothing about #11–100.
    if ((c.depth ?? LEGACY_SERP_DEPTH) < normalizeSerpDepth(target.depth ?? DEFAULT_SERP_DEPTH)) continue;
    const sameLocation =
      target.locationCode != null
        ? c.locationCode === target.locationCode
        : c.locationCode == null && c.locationName.trim().toLowerCase() === target.locationName.trim().toLowerCase();
    if (sameLocation) out.add(c.keyword.trim().toLowerCase());
  }
  return out;
}

/**
 * Run one batch of keyword SERP checks at one location and write permanent
 * history rows — never overwrites a prior check for the same keyword, same
 * rule as verificationResult/domainMetricsResult. "Local" vs "state" is
 * purely which locationCode/locationName the caller passed; this function
 * treats every call identically.
 */
export async function runSerpChecks(input: RunSerpChecksInput, onProgress?: ProgressFn): Promise<SerpRunOutcome> {
  const keywords = [...new Set(input.keywords.map((k) => k.trim()).filter(Boolean))];
  if (keywords.length === 0) return { checked: 0, errors: 0 };
  const depth = normalizeSerpDepth(input.depth ?? DEFAULT_SERP_DEPTH);

  onProgress?.(1, `Checking ${keywords.length} keyword(s)…`);
  const cityFrom: SerpCheckedFrom = { kind: "city-name", label: cityNameLabel(input.locationName) };

  // The server runs it, writes its task ids down and stores its answers; this page only follows. null: this server has no such route.
  const onServer = await startServerJob(input, keywords, depth, cityFrom);
  if (onServer) {
    const collected = collectSerpJob(onServer);
    const unwatch = onProgress ? watchSerpJob(onServer.jobId, onProgress) : () => {};
    try {
      return await collected;
    } finally {
      unwatch();
    }
  }

  // No server route (a local run with only the companion): the companion job, held by this browser.
  const { login, password, mode } = requireDataForSeoCreds();
  const origins: Record<string, SerpCheckedFrom> = {};
  const items = keywords.map((keyword, i) => {
    const pt = input.points?.[keyword];
    origins[String(i)] = pt?.from ?? cityFrom;
    return {
      id: String(i),
      keyword,
      // A point asks for an exact spot; DataForSEO takes one location field, so the name and code stay home.
      ...(pt?.coordinate
        ? { locationCoordinate: pt.coordinate }
        : pt?.zip
          ? { locationName: pt.zip.locationName, zip: pt.zip.zip, zipFallback: input.locationCode != null ? { locationCode: input.locationCode, locationName: input.locationName } : { locationName: input.locationName } }
          : input.locationCode != null
            ? { locationCode: input.locationCode }
            : { locationName: input.locationName }),
      device: input.device,
      depth,
    };
  });

  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "serp-check",
    items,
    provider: { name: "dataforseo", login, password, mode },
    // Whose checks these are and what the button was: the spend ledger writes it beside what DataForSEO charged.
    meta: { client: input.projectId, action: input.action ?? "Check now", label: `${input.action ?? "Check now"}: ${keywords.length} keyword${keywords.length === 1 ? "" : "s"}, ${input.locationName.split(",")[0]}` },
  });

  const job: InflightSerpJob = {
    jobId,
    projectId: input.projectId,
    locationScope: input.locationScope,
    locationCode: input.locationCode,
    locationName: input.locationName,
    device: input.device,
    keywordCount: keywords.length,
    startedAt: Date.now(),
    depth,
    origins,
  };
  remember(job);
  const collected = collectSerpJob(job);
  const unwatch = onProgress ? watchSerpJob(jobId, onProgress) : () => {};
  try {
    const outcome = await collected;
    // The rows reach the server through the vault a few seconds later: then each keyword's depth follows what the check found (lib/rank/adaptiveDepth.ts).
    if (outcome.checked > 0) setTimeout(() => void adaptDepths(), 20_000);
    return outcome;
  } finally {
    unwatch();
  }
}

export interface DomainMatch {
  /** Position among the ORGANIC results only — DataForSEO's rank_group. */
  organicPosition?: number;
  localPackPosition?: number;
  /** The project holds the featured snippet: position zero, which Google usually drops from the organic list below it. */
  featuredSnippet?: boolean;
}

/**
 * Who the client is in a local pack. A pack listing is a Business Profile, not
 * a page: plenty carry no website button, and some link a different domain, so
 * the host alone read the client's own listing as "shown (not you)".
 */
export interface ListingIdentity {
  phone?: string;
  name?: string;
}

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

/** The last ten digits, so "+1 (303) 856-5983" and "+13038565983" agree. */
function phoneKey(raw: string | undefined): string {
  const digits = (raw ?? "").replace(/\D+/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

function nameKey(raw: string | undefined): string {
  return (raw ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Does one SERP item belong to the project's own domain? The host, or a
 * subdomain of it (shop.acme.com is acme.com's), the same rule as the Rank
 * Tracker's positionOf (lib/rank/competitors.ts). This used to be exact-host
 * only, so the same check read "#4" on SERP Tracker and "Not in top 20" here
 * when the result was on a subdomain.
 * A local-pack listing may also match on the client's phone number or its
 * exact Business Profile name — see ListingIdentity.
 * Exported so both the summary lookup below and the detail-sheet UI (which
 * highlights the matching item inline) share one matching rule.
 */
export function isDomainMatch(
  item: SerpResultItem,
  projectDomain: string | undefined,
  identity?: ListingIdentity,
): boolean {
  const target = projectDomain ? normalizeHost(projectDomain) : "";
  if (target) {
    // A result wrapped as google.com/goto?url=... is the site it points to (FIX 21).
    const wrapped = wrappedDomain(item);
    const host = wrapped ?? (item.domain ? normalizeHost(item.domain) : item.url ? normalizeHost(item.url) : undefined);
    if (host && (host === target || host.endsWith(`.${target}`))) return true;
  }
  if ((item.type === "local_pack" || item.type === "local_services") && identity) {
    const phone = phoneKey(identity.phone);
    if (phone && phoneKey(item.phone) === phone) return true;
    const name = nameKey(identity.name);
    if (name && nameKey(item.title) === name) return true;
  }
  return false;
}

/**
 * Does the project's own domain appear in this SERP snapshot, and at what
 * position? Pure/computed, never stored — the raw items array is the source
 * of truth (same "raw not aggregated" rule as everywhere else in this app);
 * this is just a display-time lookup over it.
 */
export function matchDomainInItems(
  items: SerpResultItem[],
  projectDomain: string | undefined,
  identity?: ListingIdentity,
): DomainMatch {
  if (!projectDomain && !identity?.phone && !identity?.name) return {};
  const out: DomainMatch = {};
  for (const it of items) {
    if (!isDomainMatch(it, projectDomain, identity)) continue;
    // rank_group, not rank_absolute. rank_absolute counts every element on the
    // page — each local-pack listing, the snippet, People Also Ask — so the #1
    // organic result under a 3-pack read as #4.
    const organicRank = it.rankGroup ?? it.rankAbsolute;
    if (it.type === "organic" && out.organicPosition === undefined && organicRank != null) {
      out.organicPosition = organicRank;
    }
    if (it.type === "featured_snippet") out.featuredSnippet = true;
    if (it.type === "local_pack" && out.localPackPosition === undefined && it.rankGroup != null) {
      out.localPackPosition = it.rankGroup;
    }
  }
  return out;
}

/**
 * How deep a check looked: the number of organic results it returned (their
 * highest rank_group). "Not in top N" says the client was looked for and not
 * found in those N, which a bare dash could not — it read like "no data".
 */
export function organicDepth(items: SerpResultItem[]): number {
  let n = 0;
  let max = 0;
  for (const it of items) {
    if (it.type !== "organic") continue;
    n++;
    if ((it.rankGroup ?? 0) > max) max = it.rankGroup ?? 0;
  }
  return Math.max(n, max);
}

/** The organic cell's words: "#7", or "Not in top 100" when looked for and not found (N is how deep the check actually got). */
export function organicLabel(items: SerpResultItem[], pos: number | undefined): string {
  if (pos != null) return `#${pos}`;
  const depth = organicDepth(items);
  return depth ? `Not in top ${depth}` : "No organic results";
}

/** The local-pack cell's words: "#2 in pack", "Not in pack" (a pack was shown), or "No pack shown". */
export function localPackLabel(items: SerpResultItem[], pos: number | undefined): string {
  if (pos != null) return `#${pos} in pack`;
  return items.some((it) => it.type === "local_pack") ? "Not in pack" : "No pack shown";
}
