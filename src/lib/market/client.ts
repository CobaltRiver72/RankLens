// The app's reads of the server's market store and rank schedule (server/marketApi.mjs).
// docs/COMPETITOR-PLAN.md, Phase 1.

import { rosterKey } from "@/lib/rank/types";
import { toSerpLocation } from "@/lib/serp/location";
import type { RankedItem } from "@/lib/rank/competitors";

export interface MarketCheck {
  id: string;
  keyword: string;
  location: string;
  device: "desktop" | "mobile";
  depth: number;
  checkedAt: number;
  source: "schedule" | "manual" | "claude";
  items: RankedItem[];
  previous: Omit<MarketCheck, "previous"> | null;
  /** A newer check that looked broken and was set aside (kept, flagged): this good check still answers. */
  setAside?: { id: string; checkedAt: number; suspect?: string };
  /** Why a check was flagged (history only) and whether a later good check followed it. */
  suspect?: string;
  rechecked?: boolean;
  note?: string;
}

export interface ScheduleStatus {
  on: boolean;
  lastRunAt: number | null;
  lastRun: { ranAt: number; due: number; checked: number; failed: number; costUsd: number; mapsChecked?: number; stopped?: string; error?: string } | null;
  lastError: { at: number; message: string } | null;
  dataforseo: boolean;
}

async function get<T>(q: string): Promise<T> {
  const res = await fetch(`/api/market/${q}`, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Market store: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

export const latestChecks = (projectId: string) => get<{ checks: MarketCheck[] }>(`latest?client=${encodeURIComponent(projectId)}&items=20`).then((b) => b.checks);

/** The latest map pack check per keyword: Google Maps' businesses in order (kind "maps"). */
export const latestMapsChecks = (projectId: string, items = 20) => get<{ checks: MarketCheck[] }>(`latest?client=${encodeURIComponent(projectId)}&items=${items}&kind=maps`).then((b) => b.checks);

/** One keyword's stored checks, newest last, flagged ones included (`suspect`, `rechecked`). */
export const keywordHistory = (projectId: string, keyword: string, days = 60, location?: string) =>
  get<{ checks: Omit<MarketCheck, "previous">[] }>(
    `history?client=${encodeURIComponent(projectId)}&keyword=${encodeURIComponent(rosterKey(keyword))}&days=${days}${location ? `&location=${encodeURIComponent(location)}` : ""}`,
  ).then((b) => b.checks);

export const competitorPositions = (projectId: string, keyword: string, domains: string[], days = 90) =>
  get<{ points: { checkedAt: number; depth: number; location: string; device: string; positions: Record<string, number | null> }[] }>(
    `positions?client=${encodeURIComponent(projectId)}&keyword=${encodeURIComponent(rosterKey(keyword))}&domains=${encodeURIComponent(domains.join(","))}&days=${days}`,
  ).then((b) => b.points);

export const scheduleStatus = () => get<ScheduleStatus>("status");

export const duePreview = (projectId: string) => get<{ due: number; costUsd: number; mapsDue?: number }>(`preview?client=${encodeURIComponent(projectId)}`);

/** Check this client's due keywords now (force: every scheduled one). Spends. */
export async function runChecksNow(projectId: string, force = false) {
  const res = await fetch(`/api/market/run?client=${encodeURIComponent(projectId)}${force ? "&force=1" : ""}`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; run?: ScheduleStatus["lastRun"]; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `HTTP ${res.status}`);
  return body.run;
}

/** The check that answers for a tracked keyword: at its own location and device when there is one, else the newest. */
export function checkFor(checks: readonly MarketCheck[], k: { query: string; location?: string; device?: string }, defaultDevice = "desktop"): MarketCheck | null {
  const mine = checks.filter((c) => c.keyword === rosterKey(k.query));
  if (!mine.length) return null;
  const loc = toSerpLocation(k.location)?.locationName.toLowerCase();
  const dev = k.device ?? defaultDevice;
  return mine.find((c) => c.location.toLowerCase() === loc && c.device === dev) ?? mine.find((c) => c.location.toLowerCase() === loc) ?? [...mine].sort((a, b) => b.checkedAt - a.checkedAt)[0];
}
