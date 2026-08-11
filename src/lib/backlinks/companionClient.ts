// ---------------------------------------------------------------------------
// Shared browser-side HTTP client for the local companion — the bearer-token
// auth, base URL, and timeout logic are identical no matter which companion
// route is being called (index/live verification, Ahrefs domain metrics, …).
// Extracted from verify.ts so new companion-backed features don't re-implement
// (or subtly diverge on) the auth/timeout handling.
// ---------------------------------------------------------------------------

import { getCompanionToken, getVerifyConfig } from "@/lib/backlinks/verifyConfig";

/** Human message for a companion auth failure (token missing/rotated). */
export const TOKEN_HINT =
  "the companion token is missing or stale — the companion prints a NEW token each time it starts; open Verify settings and paste the latest one";

export function authHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: "Bearer " + getCompanionToken(),
  };
}

export function companionBase(): string {
  return getVerifyConfig().companionUrl.replace(/\/+$/, "");
}

/** fetch with a hard timeout so a stalled loopback connection can't park the UI forever. */
export async function timedFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** POST to a companion route and return its parsed JSON, with the standard 401/error handling. */
export async function companionPost<T>(path: string, body: unknown, timeoutMs = 15_000): Promise<T> {
  const resp = await timedFetch(
    companionBase() + path,
    { method: "POST", headers: authHeaders(), body: JSON.stringify(body) },
    timeoutMs,
  );
  if (resp.status === 401) throw new Error(`Companion rejected the request: ${TOKEN_HINT}.`);
  if (!resp.ok) {
    let detail = "";
    try {
      detail = ((await resp.json()) as { error?: string }).error ?? "";
    } catch {
      /* keep generic */
    }
    throw new Error(detail || `Companion rejected the request (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as T;
}

/** GET a companion route and return its parsed JSON, with the standard 401/error handling. */
export async function companionGet<T>(path: string): Promise<T> {
  const resp = await timedFetch(companionBase() + path, { method: "GET", headers: authHeaders() }, 15_000);
  if (resp.status === 401) throw new Error(`Companion rejected the request: ${TOKEN_HINT}.`);
  if (!resp.ok) {
    let detail = "";
    try {
      detail = ((await resp.json()) as { error?: string }).error ?? "";
    } catch {
      /* keep generic */
    }
    throw new Error(detail || `Companion request failed (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as T;
}
