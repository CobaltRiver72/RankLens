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
  | { kind: "fatal"; reason: string };

function jitter(ms: number): number {
  const spread = ms * 0.25;
  return Math.max(0, Math.min(BACKOFF_CAP_MS, ms + (Math.random() * 2 - 1) * spread));
}

/**
 * How a failure is classified, and why the timeout row is different from all
 * the others:
 *
 *   upstream 429                → nothing charged  → retry (Retry-After honored)
 *   upstream 5xx                → nothing charged  → retry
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
    if (up === 429) return { retryable: true, fatal: false, mayHaveCharged: false, retryAfterMs: err.retryAfterMs, reason };
    if (up != null && up >= 500) return { retryable: true, fatal: false, mayHaveCharged: false, reason };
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
      if (!c.retryable || attempts >= MAX_CHUNK_ATTEMPTS) {
        return { kind: "failed", reason: c.reason, attempts, mayHaveCharged: c.mayHaveCharged };
      }
      const base = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
      const waitMs = Math.min(BACKOFF_CAP_MS, c.retryAfterMs ?? jitter(base));
      await onRetry?.({ attempt: attempts, maxAttempts: MAX_CHUNK_ATTEMPTS, waitMs, reason: c.reason });
      await sleep(waitMs);
      // A cancel raised while we were backing off shouldn't buy another attempt.
      if (cancelRequested) return { kind: "failed", reason: "cancelled during retry backoff", attempts, mayHaveCharged: false };
    }
  }
}
