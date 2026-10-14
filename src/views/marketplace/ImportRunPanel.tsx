// ---------------------------------------------------------------------------
// Live progress for a bulk import, plus the resume offer for an interrupted
// one. Renders into the page's existing result-banner area and drives off the
// existing `importing` busy flag — the app has no toast system and this is not
// the place to invent one.
//
// A 25k run is minutes long, so "the UI never looks frozen" is a requirement,
// not a nicety — and it has to hold non-visually too. Two things make that
// true here that a naive panel gets wrong:
//
//  - The progress bar carries real `progressbar` semantics. A styled <div> with
//    a width is invisible to everything except eyes.
//  - The spoken update is a SEPARATE, throttled sentence. Putting aria-live on
//    the visible container announced every changed leaf — chunks, priced,
//    noPricing, elapsed, ETA, p50, p95, all of which move on every batch — which
//    is ~700 announcements over 40 minutes, roughly one every 3 seconds, and it
//    drowned the failure count it existed to surface. One sentence every 15s
//    says more.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, Play, Trash2, AlertTriangle } from "lucide-react";
import type { RunProgress } from "@/lib/marketplace/importRun";
import type { ResumableRun } from "@/lib/marketplace/importRun";
import { Button } from "@/components/ui/button";
import { fmtInt } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import { shareText } from "@/lib/charts/chartMath";

/** How often the screen-reader sentence may change. Long enough to be listenable, short enough to prove liveness. */
const ANNOUNCE_INTERVAL_MS = 15_000;

function duration(ms: number | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

/**
 * A live region whose text is rate-limited, and which always announces the
 * FIRST and LAST message it is given regardless of the clock — the two that
 * carry the most information ("started", "finished").
 */
function ThrottledStatus({ message }: { message: string }) {
  const [spoken, setSpoken] = React.useState("");
  const lastAt = React.useRef(0);
  React.useEffect(() => {
    const now = Date.now();
    if (lastAt.current !== 0 && now - lastAt.current < ANNOUNCE_INTERVAL_MS) return;
    lastAt.current = now;
    setSpoken(message);
  }, [message]);
  return (
    <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {spoken}
    </span>
  );
}

/**
 * Elapsed time that keeps moving between emits.
 *
 * The runner only reports `elapsedMs` BETWEEN batches — 3–10s normally, and up
 * to a 60s Retry-After during a backoff. A counter frozen for a minute on an
 * operation the user has been told not to close is indistinguishable from
 * wedged, so the last reported figure is used as an anchor and wall time is
 * added on top of it.
 */
function useLiveElapsed(reportedMs: number | undefined): number {
  const [, setTick] = React.useState(0);
  const anchor = React.useRef({ reported: reportedMs ?? 0, at: Date.now() });
  React.useEffect(() => {
    anchor.current = { reported: reportedMs ?? 0, at: Date.now() };
  }, [reportedMs]);
  React.useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return anchor.current.reported + (Date.now() - anchor.current.at);
}

export function ImportProgressPanel({
  progress,
  onStopAfterBatch,
  stopping,
}: {
  progress: RunProgress;
  onStopAfterBatch: () => void;
  stopping: boolean;
}) {
  const elapsed = useLiveElapsed(progress.elapsedMs);

  if (progress.phase === "metrics") {
    const done = progress.metricsWritten ?? 0;
    const total = progress.metricsTotal ?? 0;
    return (
      <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
        <ThrottledStatus message={`Writing metrics and tags: ${fmtInt(done)} of ${fmtInt(total)} rows. Nothing sent to LinkDetective yet.`} />
        <div className="flex items-center gap-2 font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Writing metrics + tags — {fmtInt(done)}/{fmtInt(total)} rows
        </div>
        <Tip
          role="progressbar"
          label="Writing metrics and tags"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={`${fmtInt(done)} of ${fmtInt(total)} rows`}
          className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-primary/15"
          tip={{ title: "Writing metrics and tags", rows: [{ label: "Rows written", value: shareText(done, total, "row"), swatchClass: "bg-primary", strong: true }] }}
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${total > 0 ? Math.round((done / total) * 100) : 0}%` }}
          />
        </Tip>
        <div className="mt-0.5 text-muted-foreground">
          Free, and not cancellable — it costs nothing and finishes in seconds. Nothing has been sent to LinkDetective yet.
        </div>
      </div>
    );
  }

  const chunksDone = progress.chunksDone ?? 0;
  const chunksTotal = progress.chunksTotal ?? 0;
  const pct = chunksTotal > 0 ? Math.round((chunksDone / chunksTotal) * 100) : 0;
  const retrying = progress.retrying;

  const announcement = retrying
    ? `Batch ${fmtInt(retrying.chunkIndex)} failed. Retry ${retrying.attempt} of ${retrying.maxAttempts} in ${Math.round(
        retrying.waitMs / 1000,
      )} seconds. ${retrying.reason}`
    : `Batch ${fmtInt(chunksDone)} of ${fmtInt(chunksTotal)}. ${fmtInt(progress.priced ?? 0)} priced, ${fmtInt(
        progress.noPricing ?? 0,
      )} with no pricing${progress.failedChunks ? `, ${fmtInt(progress.failedChunks)} batches failed` : ""}.${
        progress.etaMs != null ? ` About ${duration(progress.etaMs)} left.` : ""
      }`;

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
      <ThrottledStatus message={announcement} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 font-medium">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span className="truncate">
            Pricing — batch {fmtInt(chunksDone)}/{fmtInt(chunksTotal)} · {fmtInt(progress.priced ?? 0)} priced ·{" "}
            {fmtInt(progress.noPricing ?? 0)} with no pricing
            {progress.failedChunks ? ` · ${fmtInt(progress.failedChunks)} batch(es) failed` : ""}
          </span>
        </div>
        <Button variant="outline" size="sm" onClick={onStopAfterBatch} disabled={stopping}>
          {stopping ? "Stopping after this batch…" : "Stop after this batch"}
        </Button>
      </div>

      <Tip
        role="progressbar"
        label="LinkDetective pricing progress"
        aria-valuemin={0}
        aria-valuemax={chunksTotal}
        aria-valuenow={chunksDone}
        aria-valuetext={`Batch ${fmtInt(chunksDone)} of ${fmtInt(chunksTotal)}`}
        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-primary/15"
        tip={{
          title: "LinkDetective pricing",
          rows: [
            { label: "Batches done", value: shareText(chunksDone, chunksTotal, "batch"), swatchClass: "bg-primary", strong: true },
            { label: "Priced", value: fmtInt(progress.priced ?? 0) },
            { label: "No pricing", value: fmtInt(progress.noPricing ?? 0) },
            ...(progress.failedChunks ? [{ label: "Batches failed", value: fmtInt(progress.failedChunks) }] : []),
          ],
        }}
      >
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
      </Tip>

      {/* A backoff is up to 60s of total silence otherwise — the panel would show
          an unchanged batch number, an unchanged ETA, and a spinner, on exactly
          the operation the user was told not to close. */}
      {retrying && (
        <div className="mt-1 font-medium text-amber-800">
          Batch {fmtInt(retrying.chunkIndex)} failed — retry {retrying.attempt} of {retrying.maxAttempts} in{" "}
          {Math.max(1, Math.round(retrying.waitMs / 1000))}s. Nothing was charged for it.{" "}
          <span className="font-normal text-muted-foreground">{retrying.reason}</span>
        </div>
      )}

      <div className="mt-1 text-muted-foreground">
        Elapsed {duration(elapsed)}
        {progress.etaMs != null && ` · ~${duration(progress.etaMs)} left`}
        {progress.p50ChunkMs != null &&
          ` · p50 ${(progress.p50ChunkMs / 1000).toFixed(1)}s/batch${
            progress.p95ChunkMs != null ? `, p95 ${(progress.p95ChunkMs / 1000).toFixed(1)}s` : ""
          }`}
        . Every finished batch is already saved — stopping, reloading, or losing the tab keeps everything priced so far.
      </div>
    </div>
  );
}

/**
 * The resume offer. Never auto-resumes: resuming spends quota, so it takes an
 * explicit click, exactly like starting a run does.
 */
export function ResumeRunBanner({
  resumable,
  onResume,
  onDiscard,
  busy,
}: {
  resumable: ResumableRun;
  onResume: () => void;
  onDiscard: () => void;
  busy: boolean;
}) {
  const { run, remaining, liveElsewhere } = resumable;
  // What LinkDetective actually answered — not the cursor, which also moves past
  // batches that failed without ever reaching the API (a rate-limited stretch
  // could put thousands of never-sent domains behind it).
  const answered = run.deliveredCount ?? run.pricedCount + run.noPricingCount;
  // A batch that was on the wire when the tab closed: resuming won't re-send it
  // (it may already have been charged), so it isn't part of the spend offered.
  const lost = run.inFlight && run.inFlight.from === run.cursor ? run.inFlight : undefined;
  const toSpend = Math.max(0, remaining - (lost ? lost.to - lost.from : 0));
  const [confirmingDiscard, setConfirmingDiscard] = React.useState(false);

  // A fresh banner (different run) starts un-armed.
  React.useEffect(() => setConfirmingDiscard(false), [run.id]);

  return (
    <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            An unfinished pricing run from <span className="break-all">{run.sourceFile}</span> stopped with{" "}
            <span className="tabular-nums">{fmtInt(remaining)}</span> of{" "}
            <span className="tabular-nums">{fmtInt(run.pricingQueue.length)}</span> domains left.
          </div>
          <div className="mt-0.5">
            {fmtInt(answered)} answered by LinkDetective — <span className="tabular-nums">{fmtInt(run.pricedCount)}</span>{" "}
            priced, <span className="tabular-nums">{fmtInt(run.noPricingCount)}</span> with no pricing, all saved.
            {run.failed.length > 0 && <> {fmtInt(run.failed.length)} batch(es) failed and can be retried after.</>}
            {run.tags.length > 0 && <> Tags: {run.tags.join(", ")}.</>}
          </div>
          {lost && (
            <div className="mt-1">
              The batch of {fmtInt(lost.domains.length)} domain(s) being sent when the tab closed may already have been
              answered and charged, so resuming won't re-send it — it will be listed as a failed batch you can retry
              deliberately.
            </div>
          )}
          {liveElsewhere ? (
            <div className="mt-1 font-medium">
              This run looks ACTIVE in another tab (it checked in seconds ago). Resuming here would send every remaining
              batch twice and spend the quota twice — finish or stop it there instead. Both actions are disabled until
              it goes quiet.
            </div>
          ) : (
            <div className="mt-1">
              Resuming spends at most <span className="font-medium tabular-nums">{fmtInt(toSpend)}</span> quota and
              re-sends nothing already sent — domains another run has answered since are skipped for free. Discarding
              keeps every row already written and just forgets the queue.
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200"
              disabled={busy || liveElsewhere}
              onClick={onResume}
            >
              <Play className="h-3.5 w-3.5" /> Resume — spend up to {fmtInt(toSpend)} quota
            </Button>
            {/* Two-step, and disabled alongside Resume in the liveElsewhere
                state. The queue is the ONLY record of which domains remain — the
                File is long gone — so a mis-click permanently forfeits the
                ability to finish the run. Leaving the destructive action as the
                sole enabled control in a banner that just said "don't act here"
                is the worst possible arrangement of those two facts. */}
            {confirmingDiscard ? (
              <>
                <span className="text-amber-900">
                  Discard {fmtInt(remaining)} unspent domain{remaining === 1 ? "" : "s"}? Rows already written are kept.
                </span>
                <Button variant="outline" size="sm" className="border-amber-400" disabled={busy} onClick={onDiscard}>
                  Yes, discard
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmingDiscard(false)}>
                  Keep it
                </Button>
              </>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || liveElsewhere}
                onClick={() => setConfirmingDiscard(true)}
              >
                <Trash2 className="h-3.5 w-3.5" /> Discard
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Per-chunk failure report, with the affected domains so the user can retry just those. */
export function RunFailureSummary({
  failures,
  onRetry,
  busy,
}: {
  failures: {
    from: number;
    to: number;
    reason: string;
    attempts: number;
    mayHaveCharged: boolean;
    missingDomains?: string[];
  }[];
  /** Undefined hides the retry button (e.g. no domains recoverable). */
  onRetry?: () => void;
  busy: boolean;
}) {
  if (failures.length === 0) return null;
  // `missingDomains` when the batch was only PARTIALLY unanswered. Counting the
  // whole range advertised a retry of 100 domains for a batch whose 60 answers
  // were already committed and already paid for.
  const unanswered = (f: { from: number; to: number; missingDomains?: string[] }) =>
    f.missingDomains?.length ?? f.to - f.from;
  const domains = failures.reduce((n, f) => n + unanswered(f), 0);
  const anyMayHaveCharged = failures.some((f) => f.mayHaveCharged);

  return (
    <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <div className="font-medium">
        {failures.length} batch{failures.length === 1 ? "" : "es"} failed — {fmtInt(domains)} domain
        {domains === 1 ? "" : "s"} weren't priced. Everything else was saved.
      </div>
      <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto">
        {failures.map((f) => (
          <li key={`${f.from}-${f.to}-${f.reason}`} className="truncate" title={f.reason}>
            domains {f.from + 1}–{f.to}
            {f.missingDomains?.length ? ` (${fmtInt(f.missingDomains.length)} unanswered)` : ""}: {f.reason} (
            {f.attempts} attempt{f.attempts === 1 ? "" : "s"})
            {f.mayHaveCharged && " — may already have been charged"}
          </li>
        ))}
      </ul>
      {anyMayHaveCharged && (
        <div className="mt-1">
          A batch that timed out client-side may have been served and billed after we stopped listening, so retrying it
          can charge again. That's why nothing here was retried automatically.
        </div>
      )}
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-2 border-amber-400" disabled={busy} onClick={onRetry}>
          Retry {fmtInt(domains)} failed domain{domains === 1 ? "" : "s"}
        </Button>
      )}
    </div>
  );
}
