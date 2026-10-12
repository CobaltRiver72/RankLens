// ---------------------------------------------------------------------------
// The unified Ahrefs ref-domains importer: a free metrics+tags phase, then a
// resumable, checkpointed, chunked LinkDetective pricing phase.
//
// THE BUG THIS EXISTS TO FIX. The previous path posted every domain in one HTTP
// request under a flat 60s abort, while the companion looped ~250 sequential
// upstream calls inside that single request. A 25,000-domain import therefore
// aborted at 60s, threw before its one write-at-the-end, and saved NOTHING —
// after LinkDetective had already charged for every batch that completed. Quota
// spent, zero rows to show for it.
//
// The invariant that replaces it, and the one to preserve above all others:
// QUOTA ALREADY SPENT IS ALWAYS REFLECTED IN THE DATABASE. Every chunk commits
// its own results in its own transaction before the next one is sent. There is
// no state in which money has been spent and the answer is only in memory.
//
// Ordering, and why nothing can be lost or duplicated:
//
//   DROP → parse + classify + CONFIRM (nothing is written until Run)
//   1. suspendSync()                    — try/finally from here
//   2. scan-log the file's own target domain (match-only)
//   3. PHASE 1, free: write CSV DR/Traffic + tags for EVERY usable row,
//      batched, network-free — so it cannot be aborted by a timeout, a 429, or
//      a LinkDetective miss. The three buckets differ only in what happens
//      AFTER this.
//   4. create the run record (only now — so a resumable run always has all its
//      free work already done, and the record stays small)
//   5. PHASE 2, paid: chunks of 100. Network OUTSIDE any transaction, then one
//      rw transaction that commits the rows AND advances the cursor together.
//   6. finally { release(); flushSync(); }
//
// Phase 1 is the only code path here that CREATES a vendor row, which is what
// makes duplicates structurally impossible: phase 2 works from a pre-computed
// queue, reads rows fresh inside its own transaction, and merges. (Its one
// exception — re-creating a row deleted mid-run — is called out at the site.)
//
// The toolbar's live paths — "Refresh from LinkDetective" and "Look up domains"
// — run through this same phase 2 (see startVendorRefresh below). They used to
// have their own single-request implementation, which is where the bug above
// survived being fixed here: 11,834 domains in one POST, no confirm, no
// checkpoint. There is now exactly one place that spends quota.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import type {
  LinkVendor,
  MarketplaceImportRun,
  MarketplaceImportRunFailure,
} from "@/lib/marketplace/types";
import { vendorIsRejected, vendorNeedsData, vendorPriceCheckedBefore } from "@/lib/marketplace/types";
import { suspendSync, flushSync } from "@/lib/vault";
import { mergeTags, normalizeTags } from "@/lib/marketplace/tags";
import {
  requireLinkDetectiveKey,
  getObservedQuota,
  // Same seller-contact merge the paste/refresh path uses (refresh on a match by
  // email or url, append anything new, never drop a manually-added contact) —
  // imported rather than reimplemented so the two paths cannot drift.
  mergeSellerContacts,
  type LinkDetectiveDomainResult,
} from "@/lib/marketplace/linkDetective";
// Sending, classifying, and retrying a batch is shared with the toolbar refresh
// path — see chunkedLookup.ts's header for why having two copies of it was the
// bug rather than a duplication smell.
import {
  PRICING_CHUNK_SIZE,
  CHUNK_PACING_MS,
  RATE_LIMITED_CHUNK_SPACING_MS,
  sleep,
  sendChunkWithRetry,
  isCancelRequested,
  clearCancel,
  requestCancel,
} from "@/lib/marketplace/chunkedLookup";
import { logBacklinkScansFromFilenames } from "@/lib/marketplace/backlinkScanLog";
import { domainKeys } from "@/lib/backlinks/canonical";
import {
  appendMetricResults,
  canonicalHost,
  forBacklinkHosts,
  indexMetricRows,
  metricsHost,
  planImportAppends,
  vendorRowsByHost,
  type MetricWrite,
} from "@/lib/metricsCache";
import type { ImportPlan, RefDomainRow } from "@/lib/marketplace/ahrefsRefDomains";
import { isVendorDomain, normalizeVendorDomain, toAsciiHost } from "@/lib/marketplace/ahrefsRefDomains";

export { PRICING_CHUNK_SIZE, requestCancel, clearCancel, isCancelRequested };

/** Rows per phase-1 transaction. One transaction per 1000 rows, not per row. */
const METRICS_BATCH_SIZE = 1000;

/**
 * Vault mirror cadence during a run. NOT once per checkpoint.
 *
 * Measured: the live snapshot is ~15MB (→ ~24MB after a 25k import), and one
 * save is a full 18-table dump + stringify + PUT, then server-side a re-parse,
 * a read of the previous 15MB file, and maybeBackup()'s further full parses —
 * all on the dev server's single event loop. 250 of those would take minutes of
 * pure overhead and saturate the server for the whole import, while saveNow()'s
 * re-entrancy guard rescheduled continuously.
 *
 * The reframe that makes this safe: IndexedDB is the durable store, the vault is
 * a MIRROR. Per-chunk Dexie commits already give full crash durability; the
 * vault's cadence is a cross-browser convenience. A 40-minute run gets ~20
 * mirror points instead of 250, at ~5% of the cost.
 */
const VAULT_FLUSH_INTERVAL_MS = 120_000;

/** A "running" run whose heartbeat is older than this is treated as crashed rather than live in another tab. */
export const RUN_STALE_MS = 180_000;

/** Ceiling on the whole suspension, so even a wedged run self-heals back into normal syncing. */
const RUN_SUSPEND_MAX_MS = 4 * 60 * 60 * 1000;

// --- progress + cancellation ------------------------------------------------

export interface RunProgress {
  phase: "metrics" | "pricing" | "done";
  /** Phase 1 only. */
  metricsWritten?: number;
  metricsTotal?: number;
  /** Phase 2 only. */
  chunksDone?: number;
  chunksTotal?: number;
  /** Queue positions processed — advances past failed batches too, so it is NOT "domains charged". */
  domainsAttempted?: number;
  /** Domains LinkDetective actually answered for. The honest "this is what your quota bought". */
  domainsDelivered?: number;
  priced?: number;
  noPricing?: number;
  failedChunks?: number;
  elapsedMs?: number;
  etaMs?: number;
  p50ChunkMs?: number;
  p95ChunkMs?: number;
  /** The run this progress belongs to, so a resumed run's panel can be tied back to its record. */
  runId?: string;
  /**
   * Set only while a chunk is being retried after a 429/5xx/network failure.
   *
   * Without it the panel is frozen for the whole of a backoff — up to a 60s
   * Retry-After — showing an unchanged batch number and elapsed time on an
   * operation the user was told would take 40 minutes. Indistinguishable from
   * wedged, on precisely the run they've been told not to close.
   */
  retrying?: {
    chunkIndex: number;
    attempt: number;
    maxAttempts: number;
    waitMs: number;
    reason: string;
  };
}

export type ProgressFn = (p: RunProgress) => void;

// --- result shapes ----------------------------------------------------------

export interface MetricsPhaseResult {
  rowsCreated: number;
  rowsUpdated: number;
  scanLoggedDomain?: string;
  /**
   * Rows appended to the shared metrics cache with `source: "import"`, so this
   * export's DR/Traffic is visible in the Backlinks module too. Never counts as
   * a check: an import row cannot satisfy the 30-day TTL that gates a spend.
   */
  metricRowsLogged: number;
}

export interface PricingPhaseResult {
  runId: string;
  status: MarketplaceImportRun["status"];
  /** Queue positions processed. Includes failed batches, so this is NOT the quota figure. */
  domainsAttempted: number;
  /** Domains LinkDetective answered for — priced or explicitly "no pricing". The quota this run actually bought. */
  domainsDelivered: number;
  /** Total length of the queue, so a partial run can say "N of M". */
  queueLength: number;
  priced: number;
  noPricing: number;
  failed: MarketplaceImportRunFailure[];
  /** Domains still WITHOUT an answer — the exact list a retry run would be seeded with. Never includes a domain whose answer was already committed. */
  failedDomains: string[];
  /** True when the user stopped it; already-committed rows are kept and the run can be resumed. */
  cancelled: boolean;
  /** Set when a fatal condition (bad token, no API plan) ended the run early — every remaining chunk would have failed identically. */
  abortReason?: string;
  /**
   * Set when the run stopped itself to wait out a rate limit or a Retry-After
   * longer than any backoff may sleep. Nothing was charged for the refused
   * batch and the cursor was not advanced: resuming later picks up exactly there.
   */
  pausedReason?: string;
  /** Domains dropped unsent because another run answered them (or they were rejected) after this one was approved. Cost nothing. */
  skippedAlreadyAnswered: number;
  /** The run's DR/Traffic precedence and tags, so a retry of its failures can carry them rather than silently switching. */
  incomingMetricsWin: boolean;
  tags: string[];
  quotaRemaining?: number;
  chunkMsSamples: number[];
}

export interface ImportRunResult {
  metrics: MetricsPhaseResult;
  pricing?: PricingPhaseResult;
}

// --- phase 1: metrics + tags (free, network-free, not resumable) ------------

/**
 * Phase 1 is deliberately NOT resumable, and that is not a gap.
 *
 * It costs nothing, touches no network, takes seconds, and is idempotent on
 * re-drop (merge-by-domain bulkPut). Persisting 25k parsed rows to survive a
 * crash inside a 3-second window buys nothing anyway — the File object is gone
 * after a reload, so the recovery action is "drop the file again" either way. A
 * crash here leaves some rows updated, no run record, and zero quota spent.
 */
async function runMetricsPhase(
  rows: readonly RefDomainRow[],
  tags: readonly string[],
  sourceFile: string,
  /** When the export was RUN (its filename's date), falling back to now — the date its numbers are true as of. */
  observedAt: number,
  onProgress?: ProgressFn,
): Promise<{ rowsCreated: number; rowsUpdated: number; metricRowsLogged: number }> {
  const cleanTags = normalizeTags(tags);
  const now = Date.now();
  let rowsCreated = 0;
  let rowsUpdated = 0;
  let metricRowsLogged = 0;

  for (let i = 0; i < rows.length; i += METRICS_BATCH_SIZE) {
    const batch = rows.slice(i, i + METRICS_BATCH_SIZE);
    const domains = batch.map((r) => r.domain);

    // Read + write inside ONE transaction, so nothing can insert a row for one
    // of these domains between the read and the write and leave two.
    await db.transaction("rw", db.linkVendor, async () => {
      // Both spellings of an IDN, filed canonically — or a punycode row in the
      // file would miss its Unicode-stored vendor and get a twin beside it.
      const byDomain = await vendorRowsByHost(domains);

      const toPut: LinkVendor[] = [];
      for (const r of batch) {
        const matches = byDomain.get(r.domain);
        if (matches?.length) {
          // anyOf returns ALL rows for a domain, so even a pre-existing
          // duplicate pair (0 today) gets merged rather than joined by a third.
          for (const v of matches) {
            // This CSV is the user's own DATED Ahrefs export, so it wins over
            // whatever was on file — but only if it is at least as new as the
            // numbers it would replace. Winning unconditionally meant dropping a
            // January export after a September one rolled every shared vendor
            // back to January. An older file still fills a gap.
            const newer = v.importMetricsAt == null || observedAt >= v.importMetricsAt;
            const supplies = r.dr !== undefined || r.organicTraffic !== undefined;
            toPut.push({
              ...v,
              importDomainRating: newer ? (r.dr ?? v.importDomainRating) : (v.importDomainRating ?? r.dr),
              importTraffic: newer ? (r.organicTraffic ?? v.importTraffic) : (v.importTraffic ?? r.organicTraffic),
              importMetricsAt: newer && supplies ? observedAt : v.importMetricsAt,
              tags: mergeTags(v.tags, cleanTags),
              updatedAt: now,
            });
          }
          rowsUpdated += matches.length;
        } else {
          toPut.push({
            id: uid(),
            domain: r.domain,
            importDomainRating: r.dr,
            importTraffic: r.organicTraffic,
            importMetricsAt: r.dr !== undefined || r.organicTraffic !== undefined ? observedAt : undefined,
            tags: cleanTags.length ? cleanTags : undefined,
            contacts: [],
            status: "available",
            source: `import:${sourceFile}`,
            createdAt: now,
            updatedAt: now,
          });
          rowsCreated += 1;
        }
      }
      if (toPut.length) await db.linkVendor.bulkPut(toPut);
    });

    // Mirror this batch's CSV numbers into the shared metrics cache, tagged
    // `source: "import"` so the Backlinks module can SEE them while they remain
    // incapable of satisfying the TTL that gates a paid check (only
    // `source: "live"` does — see indexMetricRows/isLiveFresh).
    //
    // Deliberately OUTSIDE the vendor transaction above, and never allowed to
    // throw: the vendor rows are the load-bearing write and a cache mirror must
    // never be able to roll them back or abort the import before phase 2. A
    // failure here costs an out-of-date mirror; a failure inside the transaction
    // would cost the batch. Dated as of the export, not as of today: the cache
    // is newest-wins, and a months-old file stamped "now" outranked a live
    // Ahrefs check from last week.
    metricRowsLogged += await mirrorImportedMetrics(batch, sourceFile, observedAt);

    onProgress?.({
      phase: "metrics",
      metricsWritten: Math.min(i + METRICS_BATCH_SIZE, rows.length),
      metricsTotal: rows.length,
    });
    // Yield to the event loop between transactions so the progress line and the
    // live table actually repaint — a 25-batch loop that never yields looks
    // exactly like a frozen tab.
    await sleep(0);
  }

  return { rowsCreated, rowsUpdated, metricRowsLogged };
}

/**
 * Append one batch of CSV DR/Traffic to the shared metrics cache as
 * `source: "import"` rows.
 *
 * Re-dropping the same 25,688-row export is a normal thing to do, so a row is
 * only appended when it says something the newest row for that (host, kind)
 * doesn't already say — a first observation, or a genuinely changed number.
 * Nothing is rewritten and nothing is deleted to achieve that; the log stays
 * append-only (see planImportAppends). A second run of the same file therefore
 * logs 0.
 *
 * NOT DONE FOR PHASE 2 (the LinkDetective pricing chunks), on purpose. That
 * loop's one invariant is "quota already spent is always reflected in the
 * database": its rows and its cursor commit in a single transaction, and a
 * rollback there means a chunk is re-sent and re-charged. Adding a cache write
 * to that transaction puts real money behind a mirror's failure mode, and
 * buys nothing measurable — LinkDetective's DR is import-grade either way, it
 * already lands on the vendor row's importDomainRating/importTraffic, and an
 * import row can never satisfy the TTL, so no check is ever avoided by logging
 * it. The user's own dated Ahrefs export — which IS worth mirroring — is
 * exactly what phase 1 above handles.
 */
async function mirrorImportedMetrics(
  batch: readonly RefDomainRow[],
  sourceFile: string,
  checkedAt: number,
): Promise<number> {
  const writes: MetricWrite[] = [];
  for (const r of batch) {
    const host = metricsHost(r.domain);
    if (!host) continue;
    const domainKey = domainKeys(host).domainKey;
    const method = `import:${sourceFile}`;
    if (r.dr !== undefined) {
      writes.push({ domainKey, host, kind: "dr-free", source: "import", checkedAt, method, domainRating: r.dr });
    }
    if (r.organicTraffic !== undefined) {
      writes.push({ domainKey, host, kind: "traffic", source: "import", checkedAt, method, orgTraffic: r.organicTraffic });
    }
  }
  if (writes.length === 0) return 0;
  try {
    // Only hosts the Backlinks module can actually show — see forBacklinkHosts
    // for the 50,000-rows-per-import this used to cost.
    const wanted = await forBacklinkHosts(writes);
    if (wanted.length === 0) return 0;
    const hosts = [...new Set(wanted.map((w) => w.host))];
    const existing = indexMetricRows(await db.domainMetricsResult.where("host").anyOf(hosts).toArray());
    return await appendMetricResults(planImportAppends(wanted, existing));
  } catch (e) {
    console.warn("[importRun] metrics-cache mirror skipped for this batch:", e instanceof Error ? e.message : e);
    return 0;
  }
}

// --- phase 2: chunked, checkpointed pricing --------------------------------

/** Merge one LinkDetective result onto an existing row. */
function applyResult(
  v: LinkVendor,
  r: LinkDetectiveDomainResult,
  contacts: LinkVendor["contacts"],
  now: number,
  incomingMetricsWin: boolean,
): LinkVendor {
  // A price typed by hand (VendorPricingEditor) is the owner's word: kept, even on a forced re-check.
  const keep = v.pricesByHand === true;
  const priced = !keep && (r.price != null || r.avg != null || r.median != null);
  return {
    ...v,
    // LinkDetective OWNS pricing and its own seller signals — incoming wins (its prices are dollars).
    minPrice: keep ? v.minPrice : (r.price ?? v.minPrice),
    avgPrice: keep ? v.avgPrice : (r.avg ?? v.avgPrice),
    medianPrice: keep ? v.medianPrice : (r.median ?? v.medianPrice),
    ...(priced ? { priceCurrency: undefined } : {}),
    sellersCount: r.sellerCount ?? v.sellersCount,
    topTrafficCountry: r.topTrafficCountry ?? v.topTrafficCountry,
    refDomains: r.referringDomains ?? v.refDomains,
    backlinksCount: r.backlinks ?? v.backlinksCount,
    keywordsCount: r.organicKeywords ?? v.keywordsCount,
    dnsError: r.flags?.dnsError ?? v.dnsError,
    googleNews: r.flags?.googleNews ?? v.googleNews,
    // …but NOT DR/Traffic, whose precedence depends on WHY this run exists —
    // see MarketplaceImportRun.incomingMetricsWin. A file import has just
    // written the user's own dated export and must not have it overwritten; a
    // toolbar Refresh is a request for LinkDetective's current answer.
    importDomainRating: incomingMetricsWin ? (r.dr ?? v.importDomainRating) : (v.importDomainRating ?? r.dr),
    importTraffic: incomingMetricsWin ? (r.organicTraffic ?? v.importTraffic) : (v.importTraffic ?? r.organicTraffic),
    // A refresh's answer is as of now, so a file dated before it can't later
    // roll it back. A gap-fill leaves the stamp to the file that set the rest.
    importMetricsAt:
      incomingMetricsWin && (r.dr != null || r.organicTraffic != null) ? now : v.importMetricsAt,
    contacts,
    lastLinkDetectiveCheckAt: now,
    updatedAt: now,
  };
}

async function runPricingPhase(run: MarketplaceImportRun, onProgress?: ProgressFn): Promise<PricingPhaseResult> {
  const startedAt = Date.now();
  const queue = run.pricingQueue;
  const chunksTotal = Math.ceil(queue.length / PRICING_CHUNK_SIZE);
  let lastVaultFlush = Date.now();
  let abortReason: string | undefined;
  let pausedReason: string | undefined;
  let cancelled = false;
  // 0 until something refuses us for rate limiting; then chunk STARTS are
  // spaced to fit under the limit — see RATE_LIMITED_CHUNK_SPACING_MS.
  let spacingMs = 0;

  // Local mirror of the persisted counters, so the loop doesn't re-read the run.
  let cursor = run.cursor;
  let priced = run.pricedCount;
  let noPricing = run.noPricingCount;
  let delivered = run.deliveredCount ?? 0;
  let skipped = run.skippedCount ?? 0;
  const failed = run.failed.slice();
  const samples = run.chunkMsSamples.slice();
  let quotaLatest = run.quotaLatest ?? null;

  const emit = (retrying?: RunProgress["retrying"]) => {
    const chunksDone = Math.ceil(cursor / PRICING_CHUNK_SIZE);
    const p50 = percentile(samples, 50);
    const remainingChunks = Math.max(0, chunksTotal - chunksDone);
    onProgress?.({
      phase: "pricing",
      runId: run.id,
      chunksDone,
      chunksTotal,
      domainsAttempted: cursor,
      domainsDelivered: delivered,
      priced,
      noPricing,
      failedChunks: failed.length,
      elapsedMs: Date.now() - startedAt,
      etaMs: p50 != null ? remainingChunks * Math.max(p50 + CHUNK_PACING_MS, spacingMs) : undefined,
      p50ChunkMs: p50,
      p95ChunkMs: percentile(samples, 95),
      retrying,
    });
  };

  /**
   * The persisted checkpoint, from whatever the locals currently say. One shape,
   * every call site. `inFlight` is passed ONLY while a request is on the wire, so
   * every other checkpoint — the commit above all — clears it.
   */
  const checkpoint = (at: number, inFlight?: MarketplaceImportRun["inFlight"]): MarketplaceImportRun => ({
    ...run,
    cursor,
    pricedCount: priced,
    noPricingCount: noPricing,
    deliveredCount: delivered,
    skippedCount: skipped,
    failed,
    chunkMsSamples: samples,
    quotaLatest,
    heartbeatAt: at,
    updatedAt: at,
    inFlight,
  });

  /** Pause between chunks: the fixed politeness gap, or whatever keeps chunk starts `spacingMs` apart. */
  const pace = (chunkStartedAt: number) =>
    sleep(Math.max(CHUNK_PACING_MS, spacingMs - (Date.now() - chunkStartedAt)));

  emit();

  // The loop is wrapped so that ANY unexpected throw (a Dexie failure, a missing
  // token on resume) still writes the run back as "paused" in the finally below.
  // Left as "running" with a fresh heartbeat, findResumableRun() would report it
  // as live in another tab and refuse to resume for the next 3 minutes — telling
  // the user a lie about where their quota went.
  try {
  // Inside the try on purpose. A throw here — the token was cleared between
  // starting and resuming — must still run the finally, or the record is left
  // "running" with a fresh heartbeat and findResumableRun() then tells the user
  // "a run appears active in another tab" when the real problem is a missing
  // token. Verified by regression test: it used to do exactly that.
  requireLinkDetectiveKey();

  while (cursor < queue.length) {
    if (isCancelRequested()) {
      cancelled = true;
      break;
    }
    const from = cursor;
    const to = Math.min(cursor + PRICING_CHUNK_SIZE, queue.length);
    // Canonical form, so a queue stored before hosts were punycoded (a resumed
    // run) matches the rows and answers the same way a new one does.
    const chunk = queue.slice(from, to).map(canonicalHost);
    const chunkIndex = Math.floor(from / PRICING_CHUNK_SIZE) + 1;
    const chunkStartedAt = Date.now();

    // Drop what no longer needs asking before paying to ask it: domains another
    // run answered after this one was approved (a second tab, a second file
    // with overlapping domains) and vendors rejected since. The queue itself is
    // still never recomputed — this can only ever SHRINK what is sent, so the
    // spend stays at or below the figure the user approved.
    const skip = await answeredSince(chunk, run.createdAt);
    const wire = skip.size ? chunk.filter((d) => !skip.has(d)) : chunk;
    if (wire.length < chunk.length) skipped += chunk.length - wire.length;
    if (wire.length === 0) {
      cursor = to;
      await db.marketplaceImportRun.put(checkpoint(Date.now()));
      emit();
      continue;
    }

    // Recorded BEFORE the request goes out. If this tab dies with the call on
    // the wire, the record says so, and resumePricingRun reports that batch as
    // "may already have been charged" instead of quietly buying it again.
    const inFlight = { from, to, domains: wire, sentAt: Date.now() };
    await db.marketplaceImportRun.put(checkpoint(Date.now(), inFlight));

    // Sent in ASCII (punycode) form: vendor.domain keeps IDNs in Unicode, but a
    // provider that rejects one would fail the whole batch it sits in.
    const outcome = await sendChunkWithRetry(wire.map(toAsciiHost), async (info) => {
      if (info.rateLimited) spacingMs = RATE_LIMITED_CHUNK_SPACING_MS;
      emit({ chunkIndex, attempt: info.attempt, maxAttempts: info.maxAttempts, waitMs: info.waitMs, reason: info.reason });
      // Heartbeat DURING the retry cycle, not just at chunk boundaries.
      //
      // One chunk can occupy ~110s of wall time — a 50s client timeout followed
      // by a 60s Retry-After — and across four attempts considerably more. With
      // the heartbeat written only per chunk, that silence exceeds RUN_STALE_MS,
      // so a second tab would classify this very-much-alive run as crashed and
      // offer to resume the same queue: both tabs then send every remaining
      // chunk and the quota is spent twice.
      //
      // Safe to write here specifically because no chunk transaction is open
      // during a backoff, and it's a full put() from the same checkpoint() the
      // loop uses — never a read-modify-write that could revert a committed
      // cursor. Awaited so it can't land after the next chunk's checkpoint.
      await db.marketplaceImportRun.put(checkpoint(Date.now(), inFlight));
    });

    if (outcome.kind === "fatal") {
      abortReason = outcome.reason;
      break;
    }
    if (outcome.kind === "paused") {
      // Cursor NOT advanced: the refused batch cost nothing and is first in line
      // on resume.
      pausedReason = outcome.reason;
      break;
    }

    const now = Date.now();
    if (outcome.kind === "failed") {
      failed.push({
        from,
        to,
        reason: outcome.reason,
        attempts: outcome.attempts,
        mayHaveCharged: outcome.mayHaveCharged,
        // Only what was actually sent is unanswered — the skipped ones were
        // answered elsewhere, and a retry must not buy them.
        ...(wire.length < chunk.length ? { missingDomains: wire } : {}),
      });
      // Advance past the failed range in the same checkpoint. A failed chunk
      // must never kill the run — it's recorded, reported at the end with its
      // domains, and offered as a one-click retry that goes back through the
      // confirm dialog like any other spend.
      cursor = to;
      await db.marketplaceImportRun.put(checkpoint(now));
      emit();
      await pace(chunkStartedAt);
      continue;
    }

    const resp = outcome.resp;
    samples.push(outcome.elapsedMs);
    if (samples.length > 20) samples.splice(0, samples.length - 20);
    if (resp.quota) quotaLatest = resp.quota;

    // Everything the transaction computes lands in these, and the run-scoped
    // locals are only advanced AFTER it resolves. See the note at the assignment.
    let chunkPriced = 0;
    let chunkNoPricing = 0;
    const answered = new Set<string>();
    const requested = new Set(wire);
    // The wire carried ASCII; an answer may come back in either form, and must
    // land on the row it was asked for rather than minting a punycode twin.
    const byAscii = new Map(wire.map((d) => [toAsciiHost(d), d] as const));
    const resultDomain = (raw: string | undefined): string => {
      const d = normalizeResultDomain(raw);
      return !d || requested.has(d) ? d : (byAscii.get(toAsciiHost(d)) ?? d);
    };

    // Network is DONE before the transaction opens — a Dexie transaction is
    // never held across I/O, which would block every other write in the app
    // (and can be killed outright by Dexie's own inactivity handling).
    await db.transaction("rw", [db.linkVendor, db.marketplaceImportRun], async () => {
      const byDomain = new Map<string, LinkVendor[]>();
      const index = (found: Map<string, LinkVendor[]>) => {
        for (const [d, rows] of found) byDomain.set(d, [...(byDomain.get(d) ?? []), ...rows]);
      };
      index(await vendorRowsByHost(wire));

      // LinkDetective can echo a domain we didn't ask about in this chunk (it
      // folds hosts differently, or answers for a redirect target). Read those
      // separately before deciding anything is new: the guard has to be "not in
      // the DATABASE", not "not in this chunk's read set" — otherwise an echoed
      // domain that already has a vendor row gets a second one with a fresh
      // uid(), and the directory quietly grows duplicates.
      const echoed = new Set<string>();
      for (const r of resp.results) {
        const d = resultDomain(r.domain);
        if (d && !requested.has(d) && !byDomain.has(d)) echoed.add(d);
      }
      for (const raw of resp.notFound) {
        const d = resultDomain(raw);
        if (d && !requested.has(d) && !byDomain.has(d)) echoed.add(d);
      }
      if (echoed.size) index(await vendorRowsByHost([...echoed]));

      const toPut: LinkVendor[] = [];

      for (const r of resp.results) {
        const domain = resultDomain(r.domain);
        if (!domain) continue;
        const matches = byDomain.get(domain);
        if (matches?.length) {
          for (const v of matches) toPut.push(applyResult(v, r, mergeContactsFor(v, r), now, !!run.incomingMetricsWin));
        } else {
          // Genuinely absent from the database — the row was deleted between
          // phase 1 and now, or this is a domain only LinkDetective knows about.
          // Discarding a result we have just PAID for would be the exact waste
          // this module exists to prevent, so it is created, with the run's tags
          // and source so it is indistinguishable from one phase 1 made.
          toPut.push(newRowFromResult(domain, r, run, now));
        }
        // Only what we ASKED for counts toward the run's totals and its
        // delivered figure; an echoed bonus domain is still written (it's paid
        // data) but must not inflate the number reported as bought.
        if (requested.has(domain) && !answered.has(domain)) {
          answered.add(domain);
          chunkPriced += 1;
        }
      }

      for (const raw of resp.notFound) {
        const domain = resultDomain(raw);
        if (!domain) continue;
        const matches = byDomain.get(domain);
        if (matches?.length) {
          // Nothing to write but the event itself — and the event is the whole
          // point. Stamping lastLinkDetectiveCheckAt here is what stops the NEXT
          // import re-asking about a domain we just paid to be told "no pricing"
          // about. It also means re-dropping the same file after a successful
          // run costs zero quota.
          for (const v of matches) toPut.push({ ...v, lastLinkDetectiveCheckAt: now, updatedAt: now });
        } else {
          toPut.push({
            id: uid(),
            domain,
            tags: run.tags.length ? run.tags.slice() : undefined,
            contacts: [],
            status: "available",
            source: `import:${run.sourceFile}`,
            lastLinkDetectiveCheckAt: now,
            createdAt: now,
            updatedAt: now,
          });
        }
        if (requested.has(domain) && !answered.has(domain)) {
          answered.add(domain);
          chunkNoPricing += 1;
        }
      }

      if (toPut.length) await db.linkVendor.bulkPut(toPut);

      // Rows committed ⇔ cursor advanced, atomically. This is the property that
      // makes double-spending on resume impossible, and the reason run state is
      // a Dexie table rather than localStorage: only a Dexie table can join
      // this transaction.
      //
      // The values written here are computed, NOT read back from the run-scoped
      // locals, and the locals are advanced only after this transaction
      // RESOLVES. Mutating them in here was a silent-loss bug: a commit-phase
      // rejection (QuotaExceededError, or DatabaseClosedError when another tab
      // triggers a Dexie version upgrade) rolls back both the rows and this
      // record, but a mutated local survives — and the `finally` below would
      // then persist a cursor past 100 domains whose rows were never written,
      // reporting them as priced and never re-asking. Rolled-back work has to
      // leave no trace in memory either.
      await db.marketplaceImportRun.put({
        ...checkpoint(now),
        cursor: to,
        pricedCount: priced + chunkPriced,
        noPricingCount: noPricing + chunkNoPricing,
        deliveredCount: delivered + answered.size,
      });
    });

    cursor = to;
    priced += chunkPriced;
    noPricing += chunkNoPricing;
    delivered += answered.size;

    // A chunk that came back short is a PARTIAL success, not a success:
    // LinkDetective's own docs define `truncated` as "this response is
    // incomplete", and a response can also simply omit domains without saying
    // so. What arrived is committed above; the rest is recorded as missing so
    // the gap is visible and retryable. `missingDomains` — not the whole range —
    // is what a retry is seeded with, so the answers already committed (and
    // already paid for) are never bought twice.
    const missingDomains = wire.filter((d) => !answered.has(d));
    if (missingDomains.length) {
      failed.push({
        from,
        to,
        reason: resp.truncated
          ? `LinkDetective marked this batch truncated — ${missingDomains.length} of ${wire.length} domain(s) unanswered`
          : `LinkDetective returned no answer for ${missingDomains.length} of ${wire.length} domain(s) in this batch`,
        attempts: outcome.attempts,
        mayHaveCharged: true,
        missingDomains,
      });
      await db.marketplaceImportRun.put(checkpoint(Date.now()));
    }

    emit();

    if (Date.now() - lastVaultFlush >= VAULT_FLUSH_INTERVAL_MS) {
      lastVaultFlush = Date.now();
      void flushSync(); // not awaited: a 15MB mirror push must not stall the next chunk
    }

    await pace(chunkStartedAt);
  }
  } finally {
    // "paused" is the honest resting state for anything short of a completed
    // queue: it means "resumable from `cursor`", which is true whether the run
    // was cancelled, hit a fatal, or threw somewhere unforeseen.
    //
    // Written through checkpoint() rather than a hand-rolled object literal, so
    // there is exactly ONE definition of what a persisted run looks like. The
    // hand-rolled version here silently omitted `deliveredCount`, which meant
    // every resume reset the "domains your quota actually bought" figure back to
    // whatever the previous session had persisted.
    const finishedAt = Date.now();
    await db.marketplaceImportRun.put({
      ...checkpoint(finishedAt),
      status: cursor >= queue.length && !abortReason ? "done" : "paused",
    });
  }

  const status: MarketplaceImportRun["status"] = cursor >= queue.length && !abortReason ? "done" : "paused";
  // `missingDomains` when the chunk was only PARTIALLY unanswered, the whole
  // range otherwise. Slicing the range unconditionally re-bought the answers a
  // truncated chunk did deliver — which were already committed, and already
  // paid for.
  const failedDomains = failed.flatMap((f) => f.missingDomains ?? queue.slice(f.from, f.to));

  return {
    runId: run.id,
    status,
    domainsAttempted: cursor,
    domainsDelivered: delivered,
    queueLength: queue.length,
    priced,
    noPricing,
    failed,
    failedDomains,
    cancelled,
    abortReason,
    pausedReason,
    skippedAlreadyAnswered: skipped,
    incomingMetricsWin: !!run.incomingMetricsWin,
    tags: run.tags,
    quotaRemaining: quotaLatest?.remaining,
    chunkMsSamples: samples,
  };
}

/**
 * The domains in a chunk that no longer need asking, read fresh just before it
 * is sent: answered by LinkDetective since `since` (another run got there
 * first — this run's own answers are all behind its cursor), or rejected since.
 */
async function answeredSince(chunk: string[], since: number): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [domain, rows] of await vendorRowsByHost(chunk)) {
    const done = rows.some(
      (v) => (v.lastLinkDetectiveCheckAt != null && v.lastLinkDetectiveCheckAt >= since) || vendorIsRejected(v),
    );
    if (done) out.add(domain);
  }
  return out;
}

function percentile(samples: readonly number[], p: number): number | undefined {
  if (samples.length === 0) return undefined;
  const sorted = [...samples].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[i];
}

/**
 * LinkDetective echoes the domain back, and it is NOT guaranteed to come back
 * in the same shape it was sent — so it goes through the same fold as the
 * queue, or a result silently fails to match the row it belongs to and gets
 * written as a duplicate.
 */
function normalizeResultDomain(raw: string | undefined): string {
  return normalizeVendorDomain(raw);
}

function mergeContactsFor(v: LinkVendor, r: LinkDetectiveDomainResult): LinkVendor["contacts"] {
  return mergeSellerContacts(v.contacts, r.sellers);
}

function newRowFromResult(domain: string, r: LinkDetectiveDomainResult, run: MarketplaceImportRun, now: number): LinkVendor {
  return {
    id: uid(),
    domain,
    minPrice: r.price,
    avgPrice: r.avg,
    medianPrice: r.median,
    sellersCount: r.sellerCount,
    importDomainRating: r.dr,
    importTraffic: r.organicTraffic,
    topTrafficCountry: r.topTrafficCountry,
    refDomains: r.referringDomains,
    backlinksCount: r.backlinks,
    keywordsCount: r.organicKeywords,
    dnsError: r.flags?.dnsError,
    googleNews: r.flags?.googleNews,
    tags: run.tags.length ? run.tags.slice() : undefined,
    contacts: mergeSellerContacts([], r.sellers),
    status: "available",
    source: `import:${run.sourceFile}`,
    lastLinkDetectiveCheckAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

// --- orchestration ----------------------------------------------------------

export interface StartImportArgs {
  filename: string;
  targetDomain?: string;
  /** When the export was run (ParsedRefDomains.scannedAt, from its filename) — the date its DR/Traffic are true as of. */
  scannedAt?: number;
  rows: readonly RefDomainRow[];
  plan: ImportPlan;
  tags: string[];
  onProgress?: ProgressFn;
  /** See MarketplaceImportRun.incomingMetricsWin — true only for the toolbar's live-refresh paths. */
  incomingMetricsWin?: boolean;
}

// --- one pricing run at a time ----------------------------------------------

/**
 * Pricing runs are exclusive per BROWSER, not just per tab.
 *
 * Two runs whose queues overlap both buy the overlap: a second tab, or a second
 * file dropped in another tab while the first 40-minute run is going, plans
 * against the rows the first run hasn't reached yet — and two competitor exports
 * in one niche share hundreds of domains. The view's `busy` flag only ever
 * covered its own tab. A Web Lock is released the instant its tab dies, so a
 * crashed tab never blocks the next run; where Web Locks don't exist, a
 * "running" record with a fresh heartbeat is the same signal the resume guard
 * already trusts.
 */
const RUN_LOCK = "ranklens:linkdetective-pricing-run";
let runningInThisTab = false;

const ALREADY_RUNNING_ELSEWHERE =
  "A LinkDetective pricing run is already going in another tab. Two runs at once would buy the domains they share twice — let it finish or stop it there first.";

async function exclusiveRun<T>(fn: () => Promise<T>): Promise<T> {
  if (runningInThisTab) {
    throw new Error("A LinkDetective pricing run is already going in this tab — stop it or let it finish first.");
  }
  // Claimed BEFORE the first await: two starts in the same tick (a double
  // click, two handlers) must not both get past the check above while the
  // lock or the heartbeat read is still pending.
  runningInThisTab = true;
  try {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (locks?.request) {
      return await locks.request(RUN_LOCK, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error(ALREADY_RUNNING_ELSEWHERE);
        return fn();
      });
    }
    const live = await db.marketplaceImportRun.where("status").equals("running").toArray();
    if (live.some((r) => Date.now() - r.heartbeatAt < RUN_STALE_MS)) throw new Error(ALREADY_RUNNING_ELSEWHERE);
    return await fn();
  } finally {
    runningInThisTab = false;
  }
}

/** True while this tab is executing a pricing run — how a remounted view knows the run it lost track of is still going. */
export function isPricingRunActiveHere(): boolean {
  return runningInThisTab;
}

/** The persisted run a confirmed queue becomes. One constructor, so every path starts identically. */
function newRunRecord(args: {
  sourceFile: string;
  targetDomain?: string;
  tags: string[];
  pricingQueue: readonly string[];
  incomingMetricsWin?: boolean;
}): MarketplaceImportRun {
  const now = Date.now();
  return {
    id: uid(),
    createdAt: now,
    updatedAt: now,
    status: "running",
    heartbeatAt: now,
    sourceFile: args.sourceFile,
    targetDomain: args.targetDomain,
    tags: args.tags,
    incomingMetricsWin: args.incomingMetricsWin,
    // Stored verbatim from the queue the user approved. The runner never
    // recomputes it, so the quota spent cannot drift from the quota shown.
    pricingQueue: args.pricingQueue.slice(),
    cursor: 0,
    pricedCount: 0,
    noPricingCount: 0,
    deliveredCount: 0,
    skippedCount: 0,
    failed: [],
    // The figure the confirm dialog showed, frozen at the moment of consent —
    // documented as the "what you approved against" record and, until now, never
    // actually written. Null stays null: an unobserved quota must not be
    // invented, here least of all.
    quotaAtStart: getObservedQuota()?.quota ?? null,
    quotaLatest: null,
    chunkMsSamples: [],
  };
}

/**
 * The domains a live refresh / pasted lookup WOULD send.
 *
 * Split out from the runner on purpose, and it is what lets those two paths be
 * confirmed at all: the array this returns is the array the runner iterates, so
 * the number approved is arithmetically the number spent — the same one-array,
 * one-number, one-gate rule classifyImport() gives the file path.
 *
 * Unforced, it sends exactly what the file importer would price: domains not in
 * the marketplace, and vendors with no price that LinkDetective has never been
 * asked about. It used to skip every domain that merely HAD a row — and Refresh
 * only ever passes rows, so an unforced Refresh was a guaranteed no-op and the
 * only way to price a never-asked vendor was Force, which re-bought the priced
 * and already-answered ones too (11,267 of them on the Needs-data tab).
 *
 * Rejected vendors are left out even when forced: the verdict's promise is that
 * nothing spends LinkDetective quota on them again, from any path.
 *
 * Values that aren't a domain at all never reach the queue. A pasted sheet
 * column brings its header ("Domain"), "N/A", emails and numbers with it, and
 * each one used to be sent, billed, and saved as a vendor row.
 */
export async function planVendorRefresh(
  domains: readonly string[],
  opts: { force?: boolean } = {},
): Promise<{ queue: string[]; skipped: number; requested: number; rejected: number; notDomains: string[] }> {
  const requested: string[] = [];
  const notDomains = new Set<string>();
  const seen = new Set<string>();
  for (const raw of domains) {
    const text = raw.trim();
    if (!text) continue;
    // An email is not a domain, although the host fold would read "john@" as
    // userinfo and hand back the seller's domain.
    const d = text.includes("@") && !text.includes("://") ? "" : normalizeVendorDomain(text);
    if (!isVendorDomain(d)) {
      notDomains.add(text);
      continue;
    }
    if (!seen.has(d)) {
      seen.add(d);
      requested.push(d);
    }
  }
  if (requested.length === 0) return { queue: [], skipped: 0, requested: 0, rejected: 0, notDomains: [...notDomains] };
  // Only the requested rows, by index — never the whole directory.
  const byDomain = await vendorRowsByHost(requested);
  let rejected = 0;
  const queue = requested.filter((d) => {
    const rows = byDomain.get(d);
    if (!rows?.length) return true;
    if (rows.some(vendorIsRejected)) {
      rejected += 1;
      return false;
    }
    if (opts.force) return true;
    return rows.every((v) => vendorNeedsData(v) && !vendorPriceCheckedBefore(v));
  });
  return { queue, skipped: requested.length - queue.length, requested: requested.length, rejected, notDomains: [...notDomains] };
}

/**
 * "Refresh from LinkDetective" and "Look up domains" — the toolbar's live
 * paths, running through the SAME chunked, checkpointed, resumable machinery as
 * a file import.
 *
 * They used to have their own implementation, and that is where the original bug
 * survived: upsertVendorsFromLinkDetective() posted every domain in one request
 * and wrote its rows once at the end, so Needs-data + "Force re-check" meant
 * 11,834 domains in a single POST, 119 sequential upstream calls inside it, a
 * client abort 89 minutes later, and a throw before the one bulkAdd — up to
 * 11,834 quota spent, zero rows saved, and no confirmation asked for any of it.
 * One 429 anywhere in those calls did the same thing sooner.
 *
 * There is no metrics phase here (there is no file), so this is phase 2 alone.
 * `queue` must be exactly what planVendorRefresh() returned and the user
 * approved.
 *
 * Also the retry path for a previous run's failed domains, which is why the
 * precedence and tags can be passed in: a retry of a FILE import must keep that
 * import's gap-fill precedence, and it used to go through startImport without
 * it — so a retry of a Refresh silently switched to the file rule halfway
 * through the same queue.
 */
export async function startVendorRefresh(args: {
  label: string;
  queue: readonly string[];
  onProgress?: ProgressFn;
  /** Defaults to true — a toolbar Refresh / Look up asks for LinkDetective's current answer. A retry passes its source run's. */
  incomingMetricsWin?: boolean;
  tags?: string[];
}): Promise<PricingPhaseResult> {
  requireLinkDetectiveKey();
  return exclusiveRun(async () => {
    clearCancel();
    const run = newRunRecord({
      sourceFile: args.label,
      tags: args.tags ?? [],
      pricingQueue: args.queue,
      incomingMetricsWin: args.incomingMetricsWin ?? true,
    });
    await db.marketplaceImportRun.put(run);

    const release = suspendSync({ maxMs: RUN_SUSPEND_MAX_MS, markDirty: true });
    try {
      return await runPricingPhase(run, args.onProgress);
    } finally {
      release();
      await flushSync();
    }
  });
}

/**
 * The whole import, in the order documented at the top of this file. Never
 * called before the confirm dialog is accepted — on drop, nothing is written.
 */
export async function startImport(args: StartImportArgs): Promise<ImportRunResult> {
  const tags = normalizeTags(args.tags);
  const wantsPricing = args.plan.pricingQueue.length > 0;

  // Check the token BEFORE writing anything, so a missing token doesn't leave a
  // half-done import behind an error dialog.
  if (wantsPricing) requireLinkDetectiveKey();

  const body = async (): Promise<ImportRunResult> => {
    clearCancel();
    // markDirty: this run genuinely changes data, so the guard must remember to
    // flush when it ends (and if the deadline expires first, flush then).
    const release = suspendSync({ maxMs: RUN_SUSPEND_MAX_MS, markDirty: true });
    try {
      // The file's own TARGET domain gets its backlink-scan date logged — still
      // match-only (it never creates a row for the target), and independent of
      // everything the file's CONTENTS do.
      let scanLoggedDomain: string | undefined;
      const scanLog = await logBacklinkScansFromFilenames([args.filename]);
      if (scanLog.matchedDomains.length) scanLoggedDomain = scanLog.matchedDomains[0];

      const metrics = await runMetricsPhase(args.rows, tags, args.filename, args.scannedAt ?? Date.now(), args.onProgress);

      if (!wantsPricing) {
        return { metrics: { ...metrics, scanLoggedDomain } };
      }

      const run = newRunRecord({
        sourceFile: args.filename,
        targetDomain: args.targetDomain,
        tags,
        pricingQueue: args.plan.pricingQueue,
        incomingMetricsWin: args.incomingMetricsWin,
      });
      await db.marketplaceImportRun.put(run);

      const pricing = await runPricingPhase(run, args.onProgress);
      return { metrics: { ...metrics, scanLoggedDomain }, pricing };
    } finally {
      release();
      await flushSync();
    }
  };
  // A pricing import holds the run lock from BEFORE phase 1, so no other tab
  // can start pricing the same domains in between. A free, skip-pricing import
  // spends nothing and needs no lock.
  return wantsPricing ? exclusiveRun(body) : body();
}

/** Resume an interrupted run from its cursor. Never called automatically — the user chooses Resume or Discard. */
export async function resumePricingRun(runId: string, onProgress?: ProgressFn): Promise<PricingPhaseResult> {
  // Checked BEFORE the record is flipped to "running", so a missing token leaves
  // the run exactly as it was found rather than briefly claiming to be live.
  requireLinkDetectiveKey();

  // Read, check and flip INSIDE the run lock, so two tabs clicking Resume at
  // once can't both pass the heartbeat check below before either has written.
  return exclusiveRun(async () => {
    const run = await db.marketplaceImportRun.get(runId);
    if (!run) throw new Error("That import run no longer exists.");

    // The two-tab guard, re-evaluated HERE rather than trusted from the banner.
    // findResumableRun() computes `liveElsewhere` once, at mount, and the banner
    // holds that answer for as long as the tab is open — so after a crash, two
    // reopened tabs both mount with the same stale heartbeat, both show Resume
    // enabled, and clicking in each sends every remaining chunk twice. On a 25k
    // run stopped at 5k that is 20,000 quota spent to buy the same answers a
    // second time. The heartbeat is written on every checkpoint, so re-reading it
    // at the instant of the click is the only reading that can be trusted.
    if (run.status === "running" && Date.now() - run.heartbeatAt < RUN_STALE_MS) {
      throw new Error(
        "This run is already active in another tab (it checked in seconds ago). Resuming here would send every remaining batch a second time and spend the quota twice — finish or stop it in that tab instead.",
      );
    }

    // A batch still marked in flight was on the wire when its tab died:
    // LinkDetective may have answered and billed it with nobody left to take
    // the answer. Re-sending it automatically is the silent double charge the
    // client-timeout rule already refuses, so it is recorded as a failed,
    // may-have-charged batch instead — visible, and retryable on purpose.
    let { cursor, failed } = run;
    const lost = run.inFlight;
    if (lost && lost.from === run.cursor) {
      failed = [
        ...failed,
        {
          from: lost.from,
          to: lost.to,
          reason: "the tab closed while this batch was being sent — LinkDetective may already have answered and charged for it",
          attempts: 1,
          mayHaveCharged: true,
          missingDomains: lost.domains,
        },
      ];
      cursor = lost.to;
    }

    clearCancel();
    const now = Date.now();
    const revived: MarketplaceImportRun = {
      ...run,
      cursor,
      failed,
      inFlight: undefined,
      status: "running",
      heartbeatAt: now,
      updatedAt: now,
    };
    await db.marketplaceImportRun.put(revived);

    const release = suspendSync({ maxMs: RUN_SUSPEND_MAX_MS, markDirty: true });
    try {
      return await runPricingPhase(revived, onProgress);
    } finally {
      release();
      await flushSync();
    }
  });
}

export interface ResumableRun {
  run: MarketplaceImportRun;
  remaining: number;
  /** True when another tab appears to be actively working this queue — resuming would double-spend it. */
  liveElsewhere: boolean;
}

/**
 * The unfinished run to offer, if any. Newest first, and only ever OFFERED —
 * auto-resuming would spend quota without anyone saying yes.
 *
 * `liveElsewhere` is the two-tab guard: a "running" record whose heartbeat is
 * fresh means another tab is mid-run on the same queue, and both resuming it
 * would send every remaining chunk twice. A stale heartbeat means that tab
 * crashed or was closed — the only signal there is, since a closed tab never
 * gets to write "paused".
 */
export async function findResumableRun(): Promise<ResumableRun | null> {
  // Housekeeping first, and here rather than behind a dev-console call nobody
  // will make: a finished 25k run leaves its ~380KB pricingQueue in IndexedDB
  // forever, and this is the one function every code path already calls after a
  // run ends. Deleting a "done" record is exactly what returning null for it
  // means, so nothing is lost.
  await pruneFinishedRuns();

  const runs = await db.marketplaceImportRun.where("status").anyOf(["running", "paused"]).toArray();
  if (runs.length === 0) return null;
  runs.sort((a, b) => b.createdAt - a.createdAt);

  // Newest FIRST, but not newest ONLY. Taking runs[0] unconditionally meant a
  // newer trivial run — or a corrupt record — permanently hid an older paused
  // one holding thousands of unspent domains, with no way to reach it from the
  // UI at all.
  for (const run of runs) {
    // A record whose queue isn't an array is corrupt (a truncated write, a
    // hand-edited row). Reading .length off it threw and rejected this whole
    // function, so the resume banner silently never appeared again for ANY run.
    if (!Array.isArray(run.pricingQueue)) continue;
    const remaining = Math.max(0, run.pricingQueue.length - run.cursor);
    if (remaining === 0) {
      // Nothing left to do — mark it done rather than nagging about it forever.
      // (The prune above collects it on the next call.)
      await db.marketplaceImportRun.put({ ...run, status: "done", updatedAt: Date.now() });
      continue;
    }
    return {
      run,
      remaining,
      liveElsewhere: run.status === "running" && Date.now() - run.heartbeatAt < RUN_STALE_MS,
    };
  }
  return null;
}

/** Forget a run without touching a single vendor row — every chunk it already committed stays committed. */
export async function discardRun(runId: string): Promise<void> {
  await db.marketplaceImportRun.delete(runId);
}

/** Housekeeping: drop finished run records so the table doesn't accumulate 400KB queues forever. */
export async function pruneFinishedRuns(): Promise<number> {
  const done = await db.marketplaceImportRun.where("status").equals("done").primaryKeys();
  if (done.length) await db.marketplaceImportRun.bulkDelete(done);
  return done.length;
}
