// The app's reads and the one paid action of the Business profiles tab (server/marketApi.mjs, /api/market/gbp/*).

import type { GbpTable, FixItem } from "./compare";
import type { GbpProfile, GbpReview, GbpTracking, ReviewStats } from "./types";
import type { TrackingCost } from "./tracking";

export interface GbpCompareResponse {
  asOf: number;
  hasMaps: boolean;
  table: GbpTable;
  fixes: FixItem[];
  tracking: GbpTracking;
  trackedBusinesses: { cid: string; name: string; isYou: boolean; domain: string | null }[];
  cost: TrackingCost;
  runs: Record<string, { okAt: number | null; failAt: number | null; failReason: string | null }>;
}

export interface GbpPlanResponse {
  hasMaps: boolean;
  businesses: { cid: string; name: string; isYou: boolean; domain: string | null }[];
  cost: TrackingCost;
}

async function call<T>(method: "GET" | "POST", q: string): Promise<T> {
  const res = await fetch(`/api/market/gbp/${q}`, { method, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Business profiles: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

const c = (id: string) => encodeURIComponent(id);

export const gbpCompare = (projectId: string) => call<GbpCompareResponse & { ok: true }>("GET", `compare?client=${c(projectId)}`);

/** Who a switch would read and what it would cost a month, for a choice of options. Spends nothing. */
export const gbpPlan = (projectId: string, o: { reviews: boolean; posts: boolean; backfill: boolean }) =>
  call<GbpPlanResponse & { ok: true }>("GET", `plan?client=${c(projectId)}&reviews=${o.reviews ? 1 : 0}&posts=${o.posts ? 1 : 0}&backfill=${o.backfill ? 1 : 0}`);

export const gbpReviews = (projectId: string, cid: string, unansweredOnly = false) =>
  call<{ ok: true; stats: ReviewStats; reviews: GbpReview[] }>("GET", `reviews?client=${c(projectId)}&cid=${c(cid)}${unansweredOnly ? "&unansweredOnly=1" : ""}&limit=40`);

export const gbpHistory = (projectId: string, cid: string) => call<{ ok: true; snapshots: { day: string; at: number; profile: GbpProfile }[] }>("GET", `history?client=${c(projectId)}&cid=${c(cid)}`);

/** What reading everything due now would cost (nothing is read). */
export const gbpRunEstimate = (projectId: string) => call<{ ok: true; dryRun: true; costUsd: number; businesses: number; due: { profile: number; reviews: number; posts: number } }>("POST", `run?client=${c(projectId)}`);

/** Read everything due now. SPENDS: call only after the second click. */
export const gbpRunNow = (projectId: string) => call<{ ok: true; run: Record<string, number | string> | null }>("POST", `run?client=${c(projectId)}&confirm=1`);
