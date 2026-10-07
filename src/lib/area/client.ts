// The app's reads and the one paid action of the All shops nearby tab (server/marketApi.mjs, /api/market/area/*).

import type { AreaConfig, AreaRow } from "./area";

export interface AreaShopsResponse {
  tracking: { on: boolean; radiusKm: number };
  firstPullAt: number | null;
  lastPullAt: number | null;
  pulls: { at: number; found: number; total: number | null; costUsd: number; radiusKm: number | null; categories: string[] }[];
  shops: AreaRow[];
}

export interface AreaPlanResponse {
  cfg: AreaConfig;
  home: { lat: number; lng: number } | null;
  categories: { ids: string[]; names: string[]; note?: string };
  costMaxUsd: number;
  costPerMonthUsd: number;
  lastPullAt: number | null;
  due: boolean;
  blocked: { code: string; reason: string } | null;
}

async function call<T>(method: "GET" | "POST", q: string): Promise<T> {
  const res = await fetch(`/api/market/area/${q}`, { method, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `All shops nearby: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}
const c = encodeURIComponent;

export const areaShops = (projectId: string) => call<{ ok: true } & AreaShopsResponse>("GET", `shops?client=${c(projectId)}`);
export const areaPlan = (projectId: string) => call<{ ok: true } & AreaPlanResponse>("GET", `plan?client=${c(projectId)}`);
/** What a pull would cost at most; nothing is called. */
export const areaPullEstimate = (projectId: string) => call<{ ok: true; dryRun: true; costMaxUsd: number; categories: string[]; radiusKm: number; lastPullAt: number | null }>("POST", `pull?client=${c(projectId)}`);
/** Pull now. SPENDS (at most about $0.07): call only after the second click. */
export const areaPullNow = (projectId: string) => call<{ ok: true; found: number; total: number | null; new: number; baseline: boolean; costUsd: number }>("POST", `pull?client=${c(projectId)}&confirm=1`);
