// ---------------------------------------------------------------------------
// SERP Tracker — browser-side client for the companion's `serp-check` job
// kind (see companion/providers/dataforseo.mjs). Always DataForSEO — the
// companion itself rejects any other provider name for this job kind.
//
// Deliberately reads dataforseoLogin/Password/Mode directly rather than
// gating on `VerifyConfig.provider === "dataforseo"`: `provider` selects
// which SERP source powers the unrelated index-check feature (a user may
// have switched that to "serper" while still holding valid DataForSEO
// credentials) — SERP Tracker has its own independent requirement on the
// same stored credentials, not on which one is "active" for index checks.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { getVerifyConfig } from "@/lib/backlinks/verifyConfig";
import { companionPost, companionGet } from "@/lib/backlinks/companionClient";
import type { SerpCheck, SerpResultItem, SerpDevice, SerpLocationScope } from "@/lib/serp/types";

export type ProgressFn = (pct: number, msg: string) => void;

const COST_PER_QUERY_STANDARD = 0.0006;
const COST_PER_QUERY_LIVE = 0.002;

function requireDataForSeoCreds(): { login: string; password: string; mode: "standard" | "live" } {
  const cfg = getVerifyConfig();
  const login = cfg.dataforseoLogin?.trim();
  const password = cfg.dataforseoPassword?.trim();
  if (!login || !password) {
    throw new Error(
      "SERP Tracker needs a DataForSEO login/password — open Verify settings and add your DataForSEO credentials (the same ones used for index checks).",
    );
  }
  return { login, password, mode: cfg.dataforseoMode ?? "standard" };
}

/** Per-keyword cost — no search-operator surcharge applies here (unlike
 *  index-check's `site:` queries), so this is just the plain standard/live
 *  per-query rate. */
export function serpCheckQueryCost(): number {
  const cfg = getVerifyConfig();
  return cfg.dataforseoMode === "live" ? COST_PER_QUERY_LIVE : COST_PER_QUERY_STANDARD;
}

export interface SerpEstimate {
  count: number;
  estUsd: number;
}

export function estimateSerpRun(keywordCount: number): SerpEstimate {
  return { count: keywordCount, estUsd: +(keywordCount * serpCheckQueryCost()).toFixed(4) };
}

export interface RunSerpChecksInput {
  projectId: string;
  keywords: string[];
  locationScope: SerpLocationScope;
  /** Exactly one of locationCode/locationName is sent per DataForSEO's own mutually-exclusive pair — see companion's serpTaskPayload(). */
  locationCode?: number;
  locationName: string;
  device: SerpDevice;
}

interface RawSerpResult {
  id: string;
  keyword: string;
  checkedAt: number;
  items: SerpResultItem[];
  itemTypes: string[];
  error?: string;
}

interface JobStatusResponse {
  status: "running" | "done" | "error";
  done: number;
  total: number;
  results: RawSerpResult[];
  error?: string;
}

async function pollSerpJob(jobId: string, onProgress?: ProgressFn): Promise<JobStatusResponse> {
  for (;;) {
    const status = await companionGet<JobStatusResponse>(`/v1/jobs/${encodeURIComponent(jobId)}`);
    if (status.total > 0) {
      const pct = Math.min(99, Math.round((status.done / status.total) * 100));
      onProgress?.(pct, `Checking SERP ${status.done}/${status.total}…`);
    }
    if (status.status === "error") throw new Error(status.error || "Companion job failed.");
    if (status.status === "done") return status;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * Run one batch of keyword SERP checks at one location and write permanent
 * history rows — never overwrites a prior check for the same keyword, same
 * rule as verificationResult/domainMetricsResult. "Local" vs "state" is
 * purely which locationCode/locationName the caller passed; this function
 * treats every call identically.
 */
export async function runSerpChecks(
  input: RunSerpChecksInput,
  onProgress?: ProgressFn,
): Promise<{ checked: number; errors: number; firstError?: string }> {
  const { login, password, mode } = requireDataForSeoCreds();
  const keywords = [...new Set(input.keywords.map((k) => k.trim()).filter(Boolean))];
  if (keywords.length === 0) return { checked: 0, errors: 0 };

  onProgress?.(1, `Checking ${keywords.length} keyword(s)…`);
  const items = keywords.map((keyword, i) => ({
    id: String(i),
    keyword,
    ...(input.locationCode != null ? { locationCode: input.locationCode } : { locationName: input.locationName }),
    device: input.device,
  }));

  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "serp-check",
    items,
    provider: { name: "dataforseo", login, password, mode },
  });

  const status = await pollSerpJob(jobId, onProgress);

  const now = Date.now();
  const rows: SerpCheck[] = status.results.map((r) => ({
    id: uid(),
    projectId: input.projectId,
    keyword: r.keyword,
    locationScope: input.locationScope,
    locationCode: input.locationCode,
    locationName: input.locationName,
    device: input.device,
    checkedAt: r.checkedAt || now,
    items: r.items ?? [],
    itemTypes: r.itemTypes ?? [],
    ...(r.error ? { error: r.error } : {}),
  }));
  if (rows.length > 0) await db.serpCheck.bulkAdd(rows);

  const errors = rows.filter((r) => r.error).length;
  return { checked: rows.length, errors, firstError: rows.find((r) => r.error)?.error };
}

export interface DomainMatch {
  organicPosition?: number;
  localPackPosition?: number;
}

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

/**
 * Does one SERP item belong to the project's own domain? Exact-host match
 * only (no subdomain leniency) to match the precision the rest of the app's
 * domain matching already uses (see dataforseo.mjs's matchResult/normalizeUrl).
 * Exported so both the summary lookup below and the detail-sheet UI (which
 * highlights the matching item inline) share one matching rule.
 */
export function isDomainMatch(item: SerpResultItem, projectDomain: string | undefined): boolean {
  if (!projectDomain) return false;
  const target = normalizeHost(projectDomain);
  if (!target) return false;
  const host = item.domain ? normalizeHost(item.domain) : item.url ? normalizeHost(item.url) : undefined;
  return host === target;
}

/**
 * Does the project's own domain appear in this SERP snapshot, and at what
 * position? Pure/computed, never stored — the raw items array is the source
 * of truth (same "raw not aggregated" rule as everywhere else in this app);
 * this is just a display-time lookup over it.
 */
export function matchDomainInItems(items: SerpResultItem[], projectDomain: string | undefined): DomainMatch {
  if (!projectDomain) return {};
  const out: DomainMatch = {};
  for (const it of items) {
    if (!isDomainMatch(it, projectDomain)) continue;
    if (it.type === "organic" && out.organicPosition === undefined && it.rankAbsolute != null) {
      out.organicPosition = it.rankAbsolute;
    }
    if (it.type === "local_pack" && out.localPackPosition === undefined && it.rankGroup != null) {
      out.localPackPosition = it.rankGroup;
    }
  }
  return out;
}
