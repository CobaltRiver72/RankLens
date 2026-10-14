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
import { Loader2, Play } from "lucide-react";
import type { RunProgress } from "@/lib/marketplace/importRun";
import type { ResumableRun } from "@/lib/marketplace/importRun";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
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

/** "1 batch", "3 batches": the real plural, never "batch(es)". */
function count(n: number, one: string, many: string): string {
  return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

/**
 * The run in progress: one line of status, a bar, one line of detail. A Card, not a Note: a Note is announced to a screen reader each
 * time it changes, and this changes every batch. The spoken update is the throttled sentence above.
 */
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
      <Card className="space-y-2 p-4">
        <ThrottledStatus message={`Saving DR, traffic and tags: ${fmtInt(done)} of ${fmtInt(total)} rows. Nothing sent to LinkDetective yet.`} />
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          Saving DR, traffic and tags · {fmtInt(done)} of {fmtInt(total)} rows
        </div>
        <Tip
          role="progressbar"
          label="Saving DR, traffic and tags"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={`${fmtInt(done)} of ${fmtInt(total)} rows`}
          className="h-2 w-full overflow-hidden rounded-full bg-primary/15"
          tip={{ title: "Saving DR, traffic and tags", rows: [{ label: "Rows saved", value: shareText(done, total, "row"), swatchClass: "bg-primary", strong: true }] }}
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${total > 0 ? Math.round((done / total) * 100) : 0}%` }}
          />
        </Tip>
        <p className="text-xs text-muted-foreground">Free, and over in seconds. Nothing has been sent to LinkDetective yet.</p>
      </Card>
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
      )} with no price${progress.failedChunks ? `, ${count(progress.failedChunks, "batch", "batches")} failed` : ""}.${
        progress.etaMs != null ? ` About ${duration(progress.etaMs)} left.` : ""
      }`;

  // How long a batch takes, in plain words ("about 3 seconds a batch"), not as percentiles.
  const perBatch = progress.p50ChunkMs != null ? Math.max(1, Math.round(progress.p50ChunkMs / 1000)) : null;

  return (
    <Card className="space-y-2 p-4">
      <ThrottledStatus message={announcement} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span className="truncate">
            Pricing · batch {fmtInt(chunksDone)} of {fmtInt(chunksTotal)} · {fmtInt(progress.priced ?? 0)} priced · {fmtInt(progress.noPricing ?? 0)} with no price
            {progress.failedChunks ? ` · ${count(progress.failedChunks, "batch", "batches")} failed` : ""}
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
        className="h-2 w-full overflow-hidden rounded-full bg-primary/15"
        tip={{
          title: "LinkDetective pricing",
          rows: [
            { label: "Batches done", value: shareText(chunksDone, chunksTotal, "batch"), swatchClass: "bg-primary", strong: true },
            { label: "Priced", value: fmtInt(progress.priced ?? 0) },
            { label: "No price", value: fmtInt(progress.noPricing ?? 0) },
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
        <p className="text-sm font-medium text-warning">
          Batch {fmtInt(retrying.chunkIndex)} failed. Trying again ({retrying.attempt} of {retrying.maxAttempts}) in {Math.max(1, Math.round(retrying.waitMs / 1000))} seconds. Nothing was charged for it.{" "}
          <span className="font-normal text-muted-foreground">{retrying.reason}</span>
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        Elapsed {duration(elapsed)}
        {progress.etaMs != null && ` · about ${duration(progress.etaMs)} left`}
        {perBatch != null && ` · about ${count(perBatch, "second", "seconds")} a batch`}. Every finished batch is already saved, so stopping or closing the tab keeps what is priced.
      </p>
    </Card>
  );
}

/**
 * The resume offer. Never auto-resumes: resuming spends quota, so it takes an
 * explicit click (and a second one, the price on the button), exactly like starting a run does.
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

  return (
    <Note
      tone="warning"
      actions={
        <>
          {/* The queue is the ONLY record of which domains remain — the File is long gone — so a mis-click would forfeit the ability to
              finish the run. Both are disabled together while the run is live in another tab: the destructive one must not be the only
              enabled control in a banner that just said "don't act here". */}
          <ConfirmCost
            label="Resume"
            cost={`up to ${count(toSpend, "lookup", "lookups")}`}
            size="sm"
            icon={<Play aria-hidden />}
            disabled={busy || liveElsewhere}
            onConfirm={onResume}
          />
          <ConfirmCost label="Discard" variant="destructive" size="sm" disabled={busy || liveElsewhere} onConfirm={onDiscard} />
        </>
      }
    >
      <div className="space-y-1">
        <div className="font-medium">
          An unfinished pricing run from <span className="break-all">{run.sourceFile}</span> has{" "}
          <span className="tabular-nums">{fmtInt(remaining)}</span> of <span className="tabular-nums">{fmtInt(run.pricingQueue.length)}</span> domains left.
        </div>
        <div className="text-xs">
          {fmtInt(answered)} were answered and saved: <span className="tabular-nums">{fmtInt(run.pricedCount)}</span> priced,{" "}
          <span className="tabular-nums">{fmtInt(run.noPricingCount)}</span> with no price.
          {run.failed.length > 0 && <> {count(run.failed.length, "batch", "batches")} failed and can be retried after.</>}
          {run.tags.length > 0 && <> Tags: {run.tags.join(", ")}.</>}
        </div>
        {lost && (
          <div className="text-xs">
            The batch of {count(lost.domains.length, "domain", "domains")} being sent when the tab closed may already have been charged, so resuming won't send it
            again. It will show as a failed batch you can retry yourself.
          </div>
        )}
        {liveElsewhere ? (
          <div className="text-xs font-medium">
            This run is still going in another tab. Resuming here would send every batch twice, so wait for it to finish or stop it there.
          </div>
        ) : (
          <div className="text-xs">
            Resuming uses at most <span className="tabular-nums">{count(toSpend, "lookup", "lookups")}</span> and sends nothing twice. Domains another run has answered since are skipped for free.
            Discarding keeps every row already written and forgets the rest of the queue.
          </div>
        )}
      </div>
    </Note>
  );
}

/** How many failed batches are listed before "and N more". */
const FAILURES_SHOWN = 3;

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
  const shown = failures.slice(0, FAILURES_SHOWN);

  return (
    <Note
      tone="warning"
      actions={
        onRetry && (
          // Free to click: it opens the price first, like every other run.
          <Button variant="outline" size="sm" disabled={busy} onClick={onRetry}>
            Retry {count(domains, "domain", "domains")}
          </Button>
        )
      }
    >
      <div className="space-y-1">
        <div className="font-medium">
          {count(failures.length, "batch", "batches")} failed, so {count(domains, "domain", "domains")} {domains === 1 ? "wasn't" : "weren't"} priced. Everything else was saved.
        </div>
        <ul className="space-y-0.5 text-xs">
          {shown.map((f) => (
            <li key={`${f.from}-${f.to}-${f.reason}`} className="truncate" title={f.reason}>
              Domains {f.from + 1}–{f.to}
              {f.missingDomains?.length ? ` (${fmtInt(f.missingDomains.length)} unanswered)` : ""}: {f.reason} ({count(f.attempts, "attempt", "attempts")})
              {f.mayHaveCharged && ", may already have been charged"}
            </li>
          ))}
          {failures.length > shown.length && <li>and {fmtInt(failures.length - shown.length)} more</li>}
        </ul>
        {anyMayHaveCharged && (
          <div className="text-xs">A batch that timed out may still have been billed after we stopped waiting, so retrying it can charge again. That is why nothing was retried for you.</div>
        )}
      </div>
    </Note>
  );
}
