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

/**
 * The hosted app's 401. Through /api/companion the bearer is the server's own,
 * so a 401 there means the RankLens sign-in cookie lapsed — and telling the
 * user to paste a companion token sent them to a field that fixes nothing.
 */
export const SESSION_EXPIRED_HINT = "Your RankLens session expired — sign in again.";

/** Back to the sign-in page, returning here afterwards. For a button, never automatic: a background call must not yank someone out of a half-filled form. */
export function signInAgain(): void {
  window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}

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
  /**
   * How long to wait before asking again, in ms: the upstream provider's
   * Retry-After, or the hosted server's own rate limit.
   */
  readonly retryAfterMs?: number;
  /**
   * The machine-readable reason, when the responder sent one: "rate-limited" /
   * "spend-ceiling" / "unauthenticated" from the hosted server, NOT_CONNECTED /
   * AUTH_EXPIRED / RATE_LIMITED / UPSTREAM_ERROR from the GSC routes.
   */
  readonly code?: string;
  /**
   * Would the SAME request plausibly succeed later? True for a 429 that is a
   * rate limit (never for the daily spend ceiling, which is a budget, not a
   * blip) and for 5xx. False for 4xx, and for a 2xx whose body was unreadable
   * — that call ran to completion, and a paid one must not be silently bought
   * again. Callers still decide whether retrying is worth it for them.
   */
  readonly retryable: boolean;
  readonly body?: unknown;

  constructor(
    message: string,
    init: { status: number; upstreamStatus?: number; retryAfterMs?: number; code?: string; body?: unknown },
  ) {
    super(message);
    this.name = "CompanionHttpError";
    this.status = init.status;
    this.upstreamStatus = init.upstreamStatus;
    this.retryAfterMs = init.retryAfterMs;
    this.code = init.code;
    this.body = init.body;
    this.retryable = isRetryable(init.status, init.code, init.upstreamStatus);
  }
}

function isRetryable(status: number, code?: string, upstreamStatus?: number): boolean {
  if (code === "spend-ceiling") return false;
  if (upstreamStatus !== undefined) return upstreamStatus === 429 || upstreamStatus >= 500;
  return status === 429 || status === 408 || status >= 500;
}

interface CompanionErrorBody {
  error?: string;
  code?: string;
  upstreamStatus?: number;
  retryAfterMs?: number;
  retryAfterS?: number;
}

/** Retry-After in ms: the body's own number first, then the header (seconds or an HTTP date). */
function retryAfterFrom(resp: Response, body?: CompanionErrorBody): number | undefined {
  if (typeof body?.retryAfterMs === "number") return body.retryAfterMs;
  const header = resp.headers.get("Retry-After");
  if (header) {
    const s = Number(header);
    if (Number.isFinite(s)) return s * 1000;
    const at = Date.parse(header);
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  }
  if (typeof body?.retryAfterS === "number") return body.retryAfterS * 1000;
  return undefined;
}

/**
 * The error a refused companion call should raise — built, not thrown, so a
 * caller that wants to wait out a 429 can inspect it first.
 *
 * Three different 401s reach this, and only one is fixed by pasting a token:
 * the hosted server's (sign-in lapsed), a GSC route's (Google's side —
 * NOT_CONNECTED / AUTH_EXPIRED, with its own message), and the local
 * companion's bearer check (the token hint).
 */
export async function companionError(resp: Response, genericSuffix: string): Promise<CompanionHttpError> {
  let body: CompanionErrorBody | undefined;
  try {
    body = (await resp.json()) as CompanionErrorBody;
  } catch {
    /* keep generic */
  }
  const init = {
    status: resp.status,
    code: typeof body?.code === "string" ? body.code : undefined,
    upstreamStatus: typeof body?.upstreamStatus === "number" ? body.upstreamStatus : undefined,
    retryAfterMs: retryAfterFrom(resp, body),
    body,
  };
  if (resp.status === 401) {
    if (init.code === "unauthenticated") return new CompanionHttpError(SESSION_EXPIRED_HINT, init);
    if (!init.code || !body?.error) return new CompanionHttpError(`Companion rejected the request: ${TOKEN_HINT}.`, init);
  }
  return new CompanionHttpError(body?.error || `Companion ${genericSuffix} (HTTP ${resp.status}).`, init);
}

async function throwForResponse(resp: Response, genericSuffix: string): Promise<never> {
  throw await companionError(resp, genericSuffix);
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
