// One Analytics read for a screen, kept apart per client and per question: switching client (or period) mid-load never shows the other
// client's numbers (the answer is returned only while its key is the current one), and the same question asked twice shares one request.

import * as React from "react";
import { useGa4 } from "@/lib/ga4/client";

export interface Ga4Result<T> {
  /** The client has Analytics connected (false while that is still being asked: show what you showed before Analytics existed). */
  connected: boolean;
  /** An answer for exactly this client and question has arrived. */
  ready: boolean;
  data: T | null;
  error: string | null;
}

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value?: unknown; error?: string; inflight?: Promise<void> }>();

/** Forget every remembered answer (after the owner changes what counts as a lead, or connects a property). */
export function forgetGa4Reads(): void {
  cache.clear();
}

/**
 * `key` must name the client and every parameter of the question (the fetcher's inputs); `fetcher` is only called for a connected client.
 * Pass `enabled: false` (no period, nothing to ask) to stay quiet: the result is then not ready and not connected-dependent.
 */
export function useGa4Read<T>(projectId: string | null | undefined, key: string | null, fetcher: () => Promise<T>, enabled = true): Ga4Result<T> {
  const ga = useGa4(projectId);
  const fullKey = projectId && key ? `${projectId}|${key}` : null;
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  const fetchRef = React.useRef(fetcher);
  fetchRef.current = fetcher;
  const want = !!fullKey && enabled && ga.connected;
  React.useEffect(() => {
    if (!want || !fullKey) return;
    const hit = cache.get(fullKey);
    if (hit && (hit.inflight || (Date.now() - hit.at < TTL_MS && !hit.error))) {
      if (hit.inflight) void hit.inflight.then(bump, bump);
      return;
    }
    const entry: { at: number; value?: unknown; error?: string; inflight?: Promise<void> } = { at: Date.now() };
    entry.inflight = fetchRef
      .current()
      .then((v) => {
        entry.value = v;
        entry.error = undefined;
      })
      .catch((e) => {
        entry.error = String((e as Error)?.message || e);
      })
      .finally(() => {
        entry.at = Date.now();
        entry.inflight = undefined;
      });
    cache.set(fullKey, entry);
    void entry.inflight.then(bump, bump);
  }, [want, fullKey]);
  const hit = want && fullKey ? cache.get(fullKey) : undefined;
  const value = hit && !hit.inflight && !hit.error ? (hit.value as T) : null;
  return { connected: ga.connected, ready: value !== null, data: value, error: hit && !hit.inflight ? hit.error ?? null : null };
}

/** The part of an answer a screen shows: only an answer that says `connected: true`. */
export function connectedOnly<T extends { connected: boolean }>(r: T | null): Extract<T, { connected: true }> | null {
  return r && r.connected ? (r as Extract<T, { connected: true }>) : null;
}
