// The app's reads and the one paid action of keyword volumes (server/marketApi.mjs, /api/market/volumes*).

import type { MonthlyCost } from "./types";

export interface VolumeRow {
  keyword: string;
  /** The keyword's own city ("Naples,Florida,United States"): the same keyword in two cities has two rows. Empty on numbers read before the place was kept. */
  place?: string;
  volume: number | null;
  cpc: number | null;
  /** The area the number is for: "Naples", or "Florida" when the city had none. */
  area: string;
  areaName: string;
  level: "city" | "county" | "state";
  fetchedAt: number;
  /** What #1 is worth a month: searches × 28% × CPC. An ESTIMATE. */
  worth: number | null;
}

export interface VolumesResponse {
  on: boolean;
  /** The switch reads once (no monthly refresh): the cost is a one-time cost, for the keywords with no number yet. */
  once?: boolean;
  pending: number;
  lastAt: number | null;
  due: boolean;
  places: { place: string; keywords: number }[];
  noPlace: string[];
  cost: MonthlyCost;
  tasks: { id: string; place: string; level: string; status: string; postedAt: number; error: string | null }[];
  volumes: VolumeRow[];
}

async function call<T>(method: "GET" | "POST", q: string): Promise<T> {
  const res = await fetch(`/api/market/volumes${q}`, { method, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Keyword volumes: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}
const c = encodeURIComponent;

export const keywordVolumes = (projectId: string) => call<{ ok: true } & VolumesResponse>("GET", `?client=${c(projectId)}`);
/** What a refresh would cost; nothing is posted. */
export const volumesEstimate = (projectId: string) => call<{ ok: true; dryRun: true; places: { place: string; keywords: number }[]; cost: MonthlyCost; pending: number }>("POST", `/pull?client=${c(projectId)}`);
/** Post a month's tasks now. SPENDS ($0.06 a place, up to two more if a small city falls back): only after the second click. */
export const volumesPullNow = (projectId: string) => call<{ ok: true; posted: number; costUsd: number; unknown?: string[]; tooLong?: string[] }>("POST", `/pull?client=${c(projectId)}&confirm=1`);
