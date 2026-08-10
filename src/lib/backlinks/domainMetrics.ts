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
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { getVerifyConfig } from "@/lib/backlinks/verifyConfig";
import { companionGet, companionPost } from "@/lib/backlinks/companionClient";
import type { DomainEntity, DomainMetricsResult } from "@/lib/backlinks/types";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Neither DR nor traffic moves hour to hour — 30 days matches the index-check TTL. */
const METRIC_TTL_MS = 30 * DAY_MS;

/** API units Ahrefs charges per site-explorer/metrics request. Mirrors the companion's constant for display before a call is made. */
export const UNITS_PER_TRAFFIC_CALL = 10;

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

export interface DomainJobStatus {
  status: "running" | "done" | "error";
  done: number;
  total: number;
  results: DomainJobResult[];
  error?: string;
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
export async function pollDomainJob(jobId: string, onProgress?: ProgressFn, label = "Checking"): Promise<DomainJobStatus> {
  for (;;) {
    const status = await companionGet<DomainJobStatus>(`/v1/jobs/${encodeURIComponent(jobId)}`);
    if (status.total > 0) {
      const pct = Math.min(99, Math.round((status.done / status.total) * 100));
      onProgress?.(pct, `${label} ${status.done}/${status.total}…`);
    }
    if (status.status === "error") throw new Error(status.error || "Companion job failed.");
    if (status.status === "done") return status;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** Collapse domains to {id, domain} + drop ones already fresh for this kind (unless forced). */
async function candidates(
  projectId: string,
  domains: DomainEntity[],
  kind: "dr-free" | "traffic",
  force: boolean,
): Promise<DomainJobItem[]> {
  const rows = await db.domainMetricsResult.where("projectId").equals(projectId).toArray();
  const latest = new Map<string, number>();
  for (const r of rows) {
    if (r.kind !== kind || r.error) continue;
    const prev = latest.get(r.domainKey);
    if (prev === undefined || r.checkedAt > prev) latest.set(r.domainKey, r.checkedAt);
  }
  const now = Date.now();
  return domains
    .filter((d) => force || !latest.has(d.domainKey) || now - (latest.get(d.domainKey) ?? 0) >= METRIC_TTL_MS)
    .map((d) => ({ id: d.domainKey, domain: d.displayHost || d.domainKey }));
}

async function writeResults(
  projectId: string,
  kind: "dr-free" | "traffic",
  results: DomainJobResult[],
): Promise<{ checked: number; errors: number; firstError?: string }> {
  const method = kind === "dr-free" ? "ahrefs:domain-rating-free" : "ahrefs:site-explorer-metrics";
  const rows: DomainMetricsResult[] = results.map((r) => ({
    id: uid(),
    projectId,
    domainKey: r.id,
    kind,
    checkedAt: r.checkedAt,
    method,
    domainRating: r.domainRating,
    orgTraffic: r.orgTraffic,
    orgKeywords: r.orgKeywords,
    paidTraffic: r.paidTraffic,
    unitsUsed: r.unitsUsed,
    error: r.error,
  }));
  if (rows.length > 0) await db.domainMetricsResult.bulkAdd(rows);
  const errors = rows.filter((r) => r.error).length;
  return { checked: rows.length, errors, firstError: rows.find((r) => r.error)?.error };
}

/** FREE — run immediately, no estimate/confirm needed (mirrors "Collect paid results"). */
export async function checkDomainRatingFree(
  projectId: string,
  domains: DomainEntity[],
  onProgress?: ProgressFn,
  opts: { force?: boolean } = {},
): Promise<{ checked: number; errors: number; firstError?: string }> {
  const apiKey = requireApiKey();
  const items = await candidates(projectId, domains, "dr-free", !!opts.force);
  if (items.length === 0) return { checked: 0, errors: 0 };

  onProgress?.(1, `Checking Domain Rating for ${items.length} domain(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-dr-free",
    items,
    provider: { name: "ahrefs", apiKey },
  });
  const status = await pollDomainJob(jobId, onProgress, "Checking DR");
  return writeResults(projectId, "dr-free", status.results);
}

export interface TrafficEstimate {
  uniqueDomains: number;
  toCheck: number;
  cachedFresh: number;
  estUnits: number;
}

/** PAID — estimate before running (10 units/domain, drawn from the shared monthly pool). */
export async function estimateDomainTraffic(
  projectId: string,
  domains: DomainEntity[],
  opts: { force?: boolean } = {},
): Promise<TrafficEstimate> {
  requireApiKey();
  const items = await candidates(projectId, domains, "traffic", !!opts.force);
  const toCheck = items.length;
  return {
    uniqueDomains: domains.length,
    toCheck,
    cachedFresh: opts.force ? 0 : domains.length - toCheck,
    estUnits: toCheck * UNITS_PER_TRAFFIC_CALL,
  };
}

/** PAID — actually run (call estimateDomainTraffic + get user confirmation first). */
export async function runDomainTraffic(
  projectId: string,
  domains: DomainEntity[],
  onProgress?: ProgressFn,
  opts: { force?: boolean } = {},
): Promise<{ checked: number; errors: number; firstError?: string }> {
  const apiKey = requireApiKey();
  const items = await candidates(projectId, domains, "traffic", !!opts.force);
  if (items.length === 0) return { checked: 0, errors: 0 };

  onProgress?.(1, `Checking traffic for ${items.length} domain(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-traffic",
    items,
    provider: { name: "ahrefs", apiKey },
  });
  const status = await pollDomainJob(jobId, onProgress, "Checking traffic");
  return writeResults(projectId, "traffic", status.results);
}

/** Latest live result of each kind for one domain (for the sidebar). */
export async function latestDomainMetrics(
  projectId: string,
  domainKey: string,
): Promise<{ drFree?: DomainMetricsResult; traffic?: DomainMetricsResult }> {
  const rows = await db.domainMetricsResult
    .where("projectId")
    .equals(projectId)
    .filter((r) => r.domainKey === domainKey)
    .toArray();
  const pick = (kind: "dr-free" | "traffic") =>
    rows.filter((r) => r.kind === kind).sort((a, b) => b.checkedAt - a.checkedAt)[0];
  return { drFree: pick("dr-free"), traffic: pick("traffic") };
}
