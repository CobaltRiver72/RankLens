// The app's side of the LinkMap queue (server/lmApi.mjs): the panel's queue, one result, cancel / retry / scan.
// docs/LINKMAP-API-CONTRACT.md §4, §5.

export type JobKind = "score_placement" | "score_page" | "compare_options" | "site_plan" | "gbp_decide";
export type JobStatus = "queued" | "claimed" | "done" | "failed" | "cancelled";

export interface LmJob {
  id: string;
  client: string;
  kind: JobKind;
  subject: { itemId?: string; stage?: "draft" | "live"; pageUrl?: string; keyword?: string; options?: unknown[]; pages?: string[]; pattern?: string; reason?: string; gap?: unknown };
  status: JobStatus;
  priority: number;
  attempts: number;
  createdAt: number;
  claimedAt: number | null;
  leaseUntil: number | null;
  finishedAt: number | null;
  notBefore: number | null;
  worker: string | null;
  error: string | null;
  resultId: string | null;
  trigger: string | null;
}

export interface LmFactor {
  verdict?: string | null;
  score?: number | null;
  by?: string;
  notRun?: boolean;
  notJudged?: boolean;
  [k: string]: unknown;
}

/** A score_placement result as LinkMap posts it (§5 plus additive fields). Everything but the numbers' meaning is optional. */
export interface PlacementScore {
  schemaVersion: 1;
  stage?: "draft" | "live";
  value: number | null;
  upperBound?: boolean;
  factors?: Record<string, LmFactor>;
  roi?: { valuePer100Usd?: number | null; priceUsd?: number | null; upperBound?: boolean };
  verdict?: "buy" | "improve-first" | "skip" | null;
  reasons?: string[];
  suggestions?: { what: string; why?: string }[];
  estimate?: boolean;
  jev?: { run: boolean; reason?: string };
}

export interface PageScore {
  schemaVersion: 1;
  page?: string;
  consensusType?: string;
  entityGaps?: { entity: string; inCompetitors?: number; onPage?: boolean }[];
  changes?: { type?: string; what: string; why?: string; evidence?: string[] }[];
  estimate?: boolean;
}

export interface LmResult<P = unknown> {
  id: string;
  jobId: string;
  kind: JobKind;
  subjectKey: string;
  scoredAt: number;
  linkmapVersion: string | null;
  costUsd: number | null;
  /** A hash of what was scored, and whether that differs from the record's content now (null: unknown). */
  contentHash?: string | null;
  stale?: boolean | null;
  payload: P;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/linkmap/${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !out?.ok) throw Object.assign(new Error(out?.message || `LinkMap queue: HTTP ${res.status}`), { code: out?.code });
  return out;
}

const q = encodeURIComponent;
export const lmQueue = (client: string) => call<{ on: boolean; since: number | null; counts: Record<JobStatus, number>; jobs: LmJob[] }>("GET", `queue?client=${q(client)}`);
export const lmCancel = (client: string, id: string) => call<{ job: LmJob }>("POST", `jobs/${q(id)}/cancel?client=${q(client)}`);
export const lmRetry = (client: string, id: string) => call<{ job: LmJob }>("POST", `jobs/${q(id)}/retry?client=${q(client)}`);
export const lmScanNow = (client: string) => call<{ queued: number; deduped: number }>("POST", `scan?client=${q(client)}`);

/** Ask for a score of one record now (only while the client's switch is on). */
export const lmRequest = (client: string, kind: JobKind, subject: LmJob["subject"]) => call<{ created: boolean; job: LmJob }>("POST", `jobs?client=${q(client)}`, { kind, subject });

export interface SubjectState<P> {
  on: boolean;
  result: LmResult<P> | null;
  pending: LmJob | null;
  failed: LmJob | null;
}
export const lmPlacementResult = (client: string, itemId: string, stage: "draft" | "live") => call<SubjectState<PlacementScore>>("GET", `result?client=${q(client)}&kind=score_placement&subject=${q(itemId)}&stage=${stage}`);
export const lmPageResult = (client: string, pageUrl: string, keyword?: string) => call<SubjectState<PageScore>>("GET", `result?client=${q(client)}&kind=score_page&subject=${q(pageUrl)}${keyword ? `&keyword=${q(keyword)}` : ""}`);
/** A main keyword's business-profile gap as Jev last answered it (the newest gbp_decide result), what is queued, a newer failure. */
export interface GbpDecideResult {
  schemaVersion: 1;
  /** "not_run": Jev was off in LinkMap, so nothing was decided. */
  jev?: "not_run";
  decisions?: { type: string; subject: string; answer: string; reason?: string; confidence?: number }[];
}
export const lmGbpResult = (client: string, keyword: string) => call<SubjectState<GbpDecideResult>>("GET", `result?client=${q(client)}&kind=gbp_decide&subject=${q(keyword)}`);
/** Queue the keyword's gap for Jev again, now. The owner's button: Jev's switch lives in LinkMap, so RankLens can't see it turn on. */
export const lmAskJevAgain = (client: string, keyword: string) => lmRequest(client, "gbp_decide", { keyword });
export const lmResults = <P>(client: string, kind: JobKind) => call<{ on: boolean; results: LmResult<P>[]; pending: { subjectKey: string; status: JobStatus }[] }>("GET", `results?client=${q(client)}&kind=${kind}`);

export const JOB_LABEL: Record<JobKind, string> = { score_placement: "Score a link", score_page: "Page changes", compare_options: "Compare options", site_plan: "Site plan", gbp_decide: "Business profile gap" };
export const STATUS_LABEL: Record<JobStatus, string> = { queued: "Waiting", claimed: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled" };

// --- the site plan (docs/LINKMAP-API-CONTRACT.md §10) ---------------------------------------------------------------------------------
import type { SitePlanCard } from "@/lib/siteplan/plan";
export interface SitePlanView {
  on: boolean;
  cards: SitePlanCard[];
  redirectLines: string[];
  plans: { subjectKey: string; scoredAt: number; pages: number; estimate: boolean }[];
  pending: { subjectKey: string; status: JobStatus }[];
}
export const lmSitePlan = (client: string) => call<SitePlanView>("GET", `site-plan?client=${q(client)}`);
/** Trace every approved 301 now (free, plain HTTP). */
export const lmVerifyRedirects = (client: string) => call<{ checked: number }>("POST", `site-plan/verify?client=${q(client)}`);

// --- the Planning workspace (docs/LINKMAP-API-CONTRACT.md §15; server/lmWorkspace.mjs) ----------------------------------------------------
/** A Google check LinkMap asked the owner for. Nothing runs until the owner presses Run in SERP Explorer. */
export interface LmSerpRequest {
  id: string;
  query: string;
  location: string | null;
  device: "desktop" | "mobile";
  why: string | null;
  page: string | null;
  state: "asked" | "run" | "declined";
  askedAt: string;
  decidedAt: string | null;
  checkId: string | null;
}
export const lmSerpRequests = (client: string) => call<{ on: boolean; open: LmSerpRequest[]; recent: LmSerpRequest[] }>("GET", `serp-requests?client=${q(client)}`);
export const lmDeclineSerpRequest = (client: string, id: string) => call<Record<string, never>>("POST", `serp-requests/${q(id)}/decline?client=${q(client)}`);

/** An edited backlink article LinkMap wrote back (§15.3): a new revision, never over the owner's article. */
export interface LmRevision {
  id: string;
  itemId: string;
  fromLinkmap: true;
  receivedAt: string;
  title: string;
  /** Absent in the list of open revisions; present for one item's. */
  text?: string;
  wordCount: number;
  anchor: string | null;
  note: string | null;
  scores: { before: number | null; after: number | null } | null;
  state: "open" | "accepted" | "dismissed";
  decidedAt: string | null;
  replaced?: { title: string; text: string };
}
export const lmRevisions = (client: string, itemId?: string) => call<{ revisions: LmRevision[] }>("GET", `revisions?client=${q(client)}${itemId ? `&item=${q(itemId)}` : ""}`);
export const lmDecideRevision = (client: string, id: string, state: "accepted" | "dismissed", replaced?: { title: string; text: string }) =>
  call<Record<string, never>>("POST", `revisions/${q(id)}/decision?client=${q(client)}`, { state, ...(replaced ? { replaced } : {}) });
