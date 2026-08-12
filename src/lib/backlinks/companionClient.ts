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

/**
 * A non-2xx companion response, carrying enough to decide whether RETRYING is
 * even sane — which a plain Error can't express.
 *
 * A bulk run has to tell an upstream 429 (wait and retry; nothing was charged)
 * apart from a 403 "API access requires a paid plan" (every remaining chunk
 * will fail identically; abort the whole run). Before this, the only signal was
 * the message text — `502 {error: "LinkDetective /api/v2/domains failed: HTTP
 * 429"}` — so classification meant string-matching a provider's prose.
 *
 * `message` is deliberately IDENTICAL to what the old plain Error carried, so
 * every existing `catch (err) { err.message }` call site in the app keeps
 * showing exactly the same text and needs no change.
 */
export class CompanionHttpError extends Error {
  /** The companion's own HTTP status (502 when it's relaying an upstream failure). */
  readonly status: number;
  /** The UPSTREAM provider's status when the companion could relay it — the one worth classifying on. */
  readonly upstreamStatus?: number;
  /** Parsed `Retry-After` from upstream, in ms, when the provider sent one. */
  readonly retryAfterMs?: number;
  readonly body?: unknown;

  constructor(
    message: string,
    init: { status: number; upstreamStatus?: number; retryAfterMs?: number; body?: unknown },
  ) {
    super(message);
    this.name = "CompanionHttpError";
    this.status = init.status;
    this.upstreamStatus = init.upstreamStatus;
    this.retryAfterMs = init.retryAfterMs;
    this.body = init.body;
  }
}

interface CompanionErrorBody {
  error?: string;
  upstreamStatus?: number;
  retryAfterMs?: number;
}

async function throwForResponse(resp: Response, genericSuffix: string): Promise<never> {
  if (resp.status === 401) {
    throw new CompanionHttpError(`Companion rejected the request: ${TOKEN_HINT}.`, { status: 401 });
  }
  let body: CompanionErrorBody | undefined;
  try {
    body = (await resp.json()) as CompanionErrorBody;
  } catch {
    /* keep generic */
  }
  throw new CompanionHttpError(body?.error || `Companion ${genericSuffix} (HTTP ${resp.status}).`, {
    status: resp.status,
    upstreamStatus: typeof body?.upstreamStatus === "number" ? body.upstreamStatus : undefined,
    retryAfterMs: typeof body?.retryAfterMs === "number" ? body.retryAfterMs : undefined,
    body,
  });
}

/** POST to a companion route and return its parsed JSON, with the standard 401/error handling. */
export async function companionPost<T>(path: string, body: unknown, timeoutMs = 15_000): Promise<T> {
  const resp = await timedFetch(
    companionBase() + path,
    { method: "POST", headers: authHeaders(), body: JSON.stringify(body) },
    timeoutMs,
  );
  if (!resp.ok) await throwForResponse(resp, "rejected the request");
  return (await readJsonBody<T>(resp, path)) as T;
}

/**
 * Parse a 2xx body, and raise a CompanionHttpError CARRYING THE 2xx STATUS if it
 * isn't JSON.
 *
 * The status matters: a bare SyntaxError from resp.json() is indistinguishable
 * from a network blip to a caller doing `catch (err)`, so a quota-spending bulk
 * run would classify "the provider answered and we mangled the reply" as
 * "nothing left our machine — retry", and re-charge for the batch. A 2xx status
 * on the error says exactly what happened: the call completed, the answer is
 * lost, do not silently buy it again.
 */
async function readJsonBody<T>(resp: Response, path: string): Promise<T> {
  try {
    return (await resp.json()) as T;
  } catch {
    throw new CompanionHttpError(
      `Companion returned HTTP ${resp.status} for ${path} with an unreadable body — the request completed but its answer was lost.`,
      { status: resp.status },
    );
  }
}

/** GET a companion route and return its parsed JSON, with the standard 401/error handling. */
export async function companionGet<T>(path: string): Promise<T> {
  const resp = await timedFetch(companionBase() + path, { method: "GET", headers: authHeaders() }, 15_000);
  if (!resp.ok) await throwForResponse(resp, "request failed");
  return readJsonBody<T>(resp, path);
}
