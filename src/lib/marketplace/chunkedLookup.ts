// ---------------------------------------------------------------------------
// The one place a LinkDetective batch is sent, classified, and retried.
//
// Extracted from importRun.ts because it turned out to have TWO callers, and the
// second one was the bug. The bulk importer was rewritten to chunk, checkpoint,
// and retry; the toolbar's "Refresh from LinkDetective" / "Look up domains" path
// was left posting every domain in a single request — 11,834 domains in one POST
// under an 89-minute abort, against a companion that loops 119 sequential
// upstream calls inside it and discards everything it has accumulated the moment
// one of them throws. Same original bug, same money, different button.
//
// Two implementations of "send a batch and decide what its failure means" is how
// that happens. There is now one.
// ---------------------------------------------------------------------------

import { CompanionHttpError } from "@/lib/backlinks/companionClient";
import {
  lookupDomainsChunk,
  LD_DOMAINS_PER_UPSTREAM_CALL,
  type LinkDetectiveLookupResponse,
} from "@/lib/marketplace/linkDetective";

/**
 * Client chunk size, deliberately EQUAL to the companion's own upstream batch
 * size — the only value at which the partial-charge window is zero.
 *
 * lookupDomainsV2 discards its accumulated results if any sub-batch throws. At
 * a chunk of 500 (5 sub-batches) a 429 on the 5th throws away 400 domains of
 * results LinkDetective already served and billed — the same failure this
 * module exists to eliminate, merely smaller. At 100, one client request maps to
 * exactly one upstream call: it either succeeds (results committed immediately)
 * or fails (a rejected call serves nothing and bills nothing). No in-between
 * state can cost money.
 *
 * The price is 250 loopback round-trips for 25k instead of 50. Loopback RTT is
 * sub-millisecond against chunks that each wait seconds on LinkDetective —
 * rounding error against the guarantee.
 */
export const PRICING_CHUNK_SIZE = LD_DOMAINS_PER_UPSTREAM_CALL;

/**
 * Deliberate pacing between chunks. Not politeness theatre: 250 back-to-back
 * requests is exactly the shape that earns a 429, and a 429 costs a retry cycle
 * far longer than the pause.
 */
export const CHUNK_PACING_MS = 250;

/** Attempts per chunk, initial included. Bounded so a permanently-broken upstream can't spin for hours. */
export const MAX_CHUNK_ATTEMPTS = 4;
const BACKOFF_MS = [1_000, 4_000, 12_000];
const BACKOFF_CAP_MS = 60_000;

/**
 * The gap between chunk STARTS once a run has been rate-limited.
 *
 * The hosted server allows 10 lookup POSTs a minute per IP, and a run left to
 * its natural 3–10s pace sends 6–20: ten chunks, then a wall. Spacing starts
 * 6.1s apart is exactly under that ceiling, so after the first refusal (retried
 * after its own Retry-After) the run stops walking into the next one. It is only
 * switched on by an actual 429 — a local companion never sends one, so a local
 * run keeps its full speed.
 */
export const RATE_LIMITED_CHUNK_SPACING_MS = 6_100;

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Split a queue into chunks that each map to exactly one upstream call. */
export function chunkDomains(domains: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < domains.length; i += PRICING_CHUNK_SIZE) out.push(domains.slice(i, i + PRICING_CHUNK_SIZE));
  return out;
}

// --- cooperative cancellation ----------------------------------------------

/**
 * Cancellation is COOPERATIVE and between chunks only, and the UI says exactly
 * that ("Stop after the current batch").
 *
 * The in-flight chunk is deliberately NOT aborted. Aborting is the one action
 * that reliably pays for results and then discards them — the original bug, in
 * miniature, triggered on purpose. Waiting out one ~3s chunk is strictly better
 * than binning up to 100 domains of paid-for data.
 *
 * Module-level rather than per-run because there is only ever one run in flight
 * (the view's shared `busy` gate), and because both the bulk importer and the
 * toolbar refresh have to answer the same Stop button.
 */
let cancelRequested = false;
export function requestCancel(): void {
  cancelRequested = true;
}
export function clearCancel(): void {
  cancelRequested = false;
}
export function isCancelRequested(): boolean {
  return cancelRequested;
}

// --- send + classify + retry ------------------------------------------------

export type ChunkOutcome =
  | { kind: "ok"; resp: LinkDetectiveLookupResponse; attempts: number; elapsedMs: number }
  | { kind: "failed"; reason: string; attempts: number; mayHaveCharged: boolean }
  | { kind: "fatal"; reason: string }
  /**
   * Told to wait longer than any backoff here may sleep (a Retry-After past
   * BACKOFF_CAP_MS), or refused for rate limiting on every attempt. Nothing was
   * charged for a refused call, so the run stops right here, cursor NOT
   * advanced, and is resumable — instead of failing this chunk and sending the
   * next one straight into the same refusal, which is how one wait used to turn
   * into a run of failed batches.
   */
  | { kind: "paused"; reason: string; retryAfterMs?: number };

function jitter(ms: number): number {
  const spread = ms * 0.25;
  return Math.max(0, Math.min(BACKOFF_CAP_MS, ms + (Math.random() * 2 - 1) * spread));
}

/**
 * The wait a 429 asks for, from wherever this build of the client carried it: a
 * parsed Retry-After on the error, or the hosted server's own JSON body, which
 * states it in both ms and seconds.
 */
function retryAfterOf(err: CompanionHttpError): number | undefined {
  if (typeof err.retryAfterMs === "number") return err.retryAfterMs;
  const body = err.body as { retryAfterMs?: unknown; retryAfterS?: unknown } | undefined;
  if (typeof body?.retryAfterMs === "number") return body.retryAfterMs;
  if (typeof body?.retryAfterS === "number") return body.retryAfterS * 1000;
  return undefined;
}

function waitLabel(ms: number): string {
  const mins = Math.round(ms / 60_000);
  return mins >= 1 ? `${mins} minute${mins === 1 ? "" : "s"}` : `${Math.max(1, Math.round(ms / 1000))} seconds`;
}

/**
 * How a failure is classified, and why the timeout row is different from all
 * the others:
 *
 *   upstream 429                → nothing charged  → retry (Retry-After honored)
 *   hosted server's own 429     → nothing charged  → retry (Retry-After honored)
 *   hosted "spend-ceiling" 429  → nothing charged  → abort the WHOLE run
 *   Retry-After past the cap    → nothing charged  → PAUSE the run, resumable
 *   upstream 5xx                → nothing charged  → retry
 *   gateway 502/504, not JSON   → CHARGE UNKNOWN   → no auto-retry, ever.
 *   companion unreachable       → nothing charged  → retry
 *   upstream 400 (bad request)  → nothing charged  → fatal for this chunk
 *   upstream 401/403 (token/no plan) → abort the WHOLE run: every remaining
 *                                 chunk fails identically, and 250 doomed
 *                                 attempts is just a slower way to fail.
 *   upstream 2xx, body unusable → CHARGE LIKELY    → no auto-retry, ever.
 *   client-side abort/timeout   → CHARGE UNKNOWN   → no auto-retry, ever.
 *
 * A client abort means LinkDetective may have served and billed the call after
 * we stopped listening. Auto-retrying would silently double-charge up to 100
 * domains. So the timeout is sized generously enough that hitting it means
 * something is genuinely wrong (see lookupTimeoutMs), and it surfaces as an
 * explicit "retry these — it may re-charge" decision instead of a quiet one.
 *
 * The 2xx-with-an-unusable-body row is the same judgement for a different cause:
 * a 2xx means the call COMPLETED — it was served, and therefore billed — and we
 * merely failed to read the answer. Left in the retryable fallthrough (where a
 * bare SyntaxError used to land) it would re-buy the batch silently.
 *
 * The retryable rows keep `mayHaveCharged: false` knowingly. A socket reset
 * after LinkDetective served but before the bytes came back is indistinguishable
 * from one before it was served, so the choice is which way to be wrong: never
 * retrying turns every loopback blip into a permanent hole the user then retries
 * BY HAND (same double-charge risk, now across many chunks), while retrying
 * risks at most one 100-domain batch. Bounded exposure beats unbounded.
 */
export function classify(err: unknown): {
  retryable: boolean;
  fatal: boolean;
  mayHaveCharged: boolean;
  retryAfterMs?: number;
  /** A 429 — from LinkDetective or from the hosted server's own limiter. Nothing was charged. */
  rateLimited?: boolean;
  reason: string;
} {
  const reason = err instanceof Error ? err.message : String(err);
  if (err instanceof DOMException && err.name === "AbortError") {
    return { retryable: false, fatal: false, mayHaveCharged: true, reason: `timed out — ${reason}` };
  }
  if (err instanceof Error && err.name === "AbortError") {
    return { retryable: false, fatal: false, mayHaveCharged: true, reason: `timed out — ${reason}` };
  }
  if (err instanceof CompanionHttpError) {
    const up = err.upstreamStatus;
    if (err.status === 401) return { retryable: false, fatal: true, mayHaveCharged: false, reason };
    if (up === 401 || up === 403) return { retryable: false, fatal: true, mayHaveCharged: false, reason };
    // The hosted app server's OWN 429s carry no upstreamStatus: no provider was
    // called, so nothing was charged. They used to fall through to the final
    // "not retryable" line below, which marked the chunk failed and sent the
    // next one 250ms later into the same limiter — 20 of 30 chunks failed inside
    // eleven seconds. The spend ceiling is the one 429 no wait can clear.
    if (err.status === 429 && up == null) {
      if ((err.code ?? (err.body as { code?: unknown } | undefined)?.code) === "spend-ceiling") {
        return { retryable: false, fatal: true, mayHaveCharged: false, reason };
      }
      return { retryable: true, fatal: false, mayHaveCharged: false, rateLimited: true, retryAfterMs: retryAfterOf(err), reason };
    }
    if (up === 429) {
      return { retryable: true, fatal: false, mayHaveCharged: false, rateLimited: true, retryAfterMs: retryAfterOf(err), reason };
    }
    if (up != null && up >= 500) return { retryable: true, fatal: false, mayHaveCharged: false, reason };
    // A 502/504 whose body isn't the companion's JSON came from a proxy in front
    // of it — every companion error is JSON — and a gateway giving up is exactly
    // when the call behind it may still have completed and been billed. Same
    // judgement as our own timeout: report it, never retry it silently.
    if ((err.status === 502 || err.status === 504) && (typeof err.body !== "object" || err.body === null)) {
      return { retryable: false, fatal: false, mayHaveCharged: true, reason };
    }
    if (up === 400) return { retryable: false, fatal: false, mayHaveCharged: false, reason };
    // LinkDetective answered 2xx and we couldn't use it (unreadable body, or a
    // payload with neither results nor notFound). Served ⇒ billed.
    if (up != null && up >= 200 && up < 300) return { retryable: false, fatal: false, mayHaveCharged: true, reason };
    // The companion answered 2xx and ITS body was unreadable — same conclusion:
    // the upstream call ran to completion behind it.
    if (err.status >= 200 && err.status < 300) return { retryable: false, fatal: false, mayHaveCharged: true, reason };
    // The companion itself failed (502 with no relayed upstream status, 503, …).
    if (err.status >= 500) return { retryable: true, fatal: false, mayHaveCharged: false, reason };
    return { retryable: false, fatal: false, mayHaveCharged: false, reason };
  }
  // A bare TypeError is fetch's "network request failed" — the companion isn't
  // listening yet, or the loopback blipped. Nothing left our machine.
  return { retryable: true, fatal: false, mayHaveCharged: false, reason };
}

/**
 * Told about each backoff, BEFORE the wait starts.
 *
 * Two jobs, and the second is not cosmetic: the panel can say "retrying in 12s"
 * instead of freezing for 12s, and the caller gets a point at which no
 * transaction is open to write a heartbeat from. Awaited so a caller that
 * persists something there is guaranteed to have finished before the next
 * attempt goes out.
 */
export type RetryNotice = (info: {
  attempt: number;
  maxAttempts: number;
  waitMs: number;
  reason: string;
  /** The refusal was a rate limit — the caller's cue to slow its own pace down. */
  rateLimited?: boolean;
}) => void | Promise<void>;

export async function sendChunkWithRetry(chunk: string[], onRetry?: RetryNotice): Promise<ChunkOutcome> {
  let attempts = 0;
  for (;;) {
    attempts += 1;
    const startedAt = Date.now();
    try {
      const resp = await lookupDomainsChunk(chunk);
      return { kind: "ok", resp, attempts, elapsedMs: Date.now() - startedAt };
    } catch (err) {
      const c = classify(err);
      if (c.fatal) return { kind: "fatal", reason: c.reason };
      // Asked to wait longer than a backoff may sleep: stop the run here rather
      // than sleep through a quota reset, or cap the wait and send every
      // remaining chunk into the same refusal.
      if (c.retryable && c.retryAfterMs != null && c.retryAfterMs > BACKOFF_CAP_MS) {
        return {
          kind: "paused",
          reason: `${c.reason} — asked to wait ${waitLabel(c.retryAfterMs)} before trying again`,
          retryAfterMs: c.retryAfterMs,
        };
      }
      if (!c.retryable || attempts >= MAX_CHUNK_ATTEMPTS) {
        // Rate-limited on every attempt means the limiter, not this chunk, is
        // the problem. Failing it would advance the cursor past domains that
        // were never asked about; pausing leaves them first in line.
        if (c.rateLimited) return { kind: "paused", reason: `${c.reason} — still rate-limited after ${attempts} attempts` };
        return { kind: "failed", reason: c.reason, attempts, mayHaveCharged: c.mayHaveCharged };
      }
      const base = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
      const waitMs = Math.min(BACKOFF_CAP_MS, c.retryAfterMs ?? jitter(base));
      await onRetry?.({ attempt: attempts, maxAttempts: MAX_CHUNK_ATTEMPTS, waitMs, reason: c.reason, rateLimited: c.rateLimited });
      await sleep(waitMs);
      // A cancel raised while we were backing off shouldn't buy another attempt.
      if (cancelRequested) return { kind: "failed", reason: "cancelled during retry backoff", attempts, mayHaveCharged: false };
    }
  }
}
