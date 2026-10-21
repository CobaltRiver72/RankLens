// The app's reads and the one paid action of keyword difficulty (server/marketApi.mjs, /api/market/difficulty*; rules in ./difficulty.ts).

import * as React from "react";
import { byKeyword, bySource, keyOf, type DifficultyEstimate, type DifficultySource, type StoredDifficulty } from "./difficulty";

export interface DifficultyRow extends StoredDifficulty {
  word: "easy" | "medium" | "hard" | null;
}
export interface DifficultyReads {
  ok: true;
  reuseDays: number;
  available: Record<DifficultySource, boolean>;
  rows: DifficultyRow[];
}
/** What a read of some keywords would be, and what a confirmed one did. */
export interface DifficultyPlan {
  ok: boolean;
  dryRun: boolean;
  wrote: boolean;
  source: DifficultySource;
  asked: number;
  due: number;
  reused: number;
  estimate: DifficultyEstimate;
  read?: number;
  withNumber?: number;
  stopped?: string;
  left?: number;
  note?: string;
}

async function call<T>(method: "GET" | "POST", q: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/market/difficulty${q}`, { method, cache: "no-store", ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; stopped?: string; code?: string } & T) | null;
  // A read stopped at the daily ceiling answers 429 with what it has: that is a result, not a failure.
  if (!out || (!res.ok && !(out as { stopped?: string }).stopped)) throw new Error(out?.message || `Keyword difficulty: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
  return out;
}
const c = encodeURIComponent;

export const difficultyRows = (projectId: string) => call<DifficultyReads>("GET", `?client=${c(projectId)}`);

/** The plan and the price for these keywords. Spends nothing. */
export const difficultyPlan = (projectId: string, keywords: readonly string[], source: DifficultySource, force = false) =>
  call<DifficultyPlan>("POST", `/pull?client=${c(projectId)}&source=${source}${force ? "&force=1" : ""}`, { keywords });

/** Read them. SPENDS: call only after the second click. */
export const difficultyPull = (projectId: string, keywords: readonly string[], source: DifficultySource, force = false) =>
  call<DifficultyPlan>("POST", `/pull?client=${c(projectId)}&source=${source}${force ? "&force=1" : ""}&confirm=1`, { keywords });

/** A client's stored difficulty by keyword (roster key), and a way to read it again after a pull. */
export function useDifficulty(projectId: string | null) {
  const [reads, setReads] = React.useState<DifficultyReads | null>(null);
  const [error, setError] = React.useState("");
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    if (!projectId) return;
    let live = true;
    difficultyRows(projectId).then(
      (r) => live && (setReads(r), setError("")),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [projectId, tick]);
  const map = React.useMemo(() => byKeyword(reads?.rows ?? []), [reads]);
  // DataForSEO and Ahrefs side by side: each source's own newest number per keyword.
  const sources = React.useMemo(() => bySource(reads?.rows ?? []), [reads]);
  return { map, bySource: sources, available: reads?.available ?? null, reuseDays: reads?.reuseDays ?? 30, error, loaded: !!reads, reload: () => setTick((n) => n + 1) };
}

export { keyOf };
