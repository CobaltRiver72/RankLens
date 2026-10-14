// ---------------------------------------------------------------------------
// The mandatory pre-flight for a ref-domains import. On drop, NOTHING is
// written: the file is parsed and classified, and this dialog is the only path
// to a write. Cancel does nothing at all — no partial import, no row touched.
//
// Everything shown here comes from the one ImportPlan the runner will execute,
// so the number approved is arithmetically the number spent (see
// classifyImport, the single place pricingQueue is built).
//
// Also reused as the confirm step for "retry failed domains", because a retry
// spends quota exactly like any other run and deserves the same gate.
// ---------------------------------------------------------------------------

import * as React from "react";
import { AlertTriangle, Loader2, Play } from "lucide-react";
import type { ImportPlan } from "@/lib/marketplace/ahrefsRefDomains";
import type { ObservedQuota } from "@/lib/marketplace/linkDetective";
import { PRICING_CHUNK_SIZE } from "@/lib/marketplace/importRun";
import { TagPicker } from "@/views/marketplace/TagPicker";
import { Button } from "@/components/ui/button";
import { CheckRow } from "@/components/ui/field";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { StatCard } from "@/components/ui/stat-card";
import { fmtAgo } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

/** Above this many domains, the Run button asks for a tick first. */
const EXPENSIVE_QUOTA = 1000;

export interface ImportConfirmValues {
  tags: string[];
  skipPricing: boolean;
  includeAlreadyAsked: boolean;
}

const lookups = (n: number) => `${fmtInt(n)} ${n === 1 ? "lookup" : "lookups"}`;

function Row({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="min-w-0 text-muted-foreground" title={hint}>
        {label}
      </span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}

/**
 * The run-duration range, stated because a user who doesn't expect 40 minutes
 * closes the tab — and closing the tab mid-run is the scenario the whole resume
 * mechanism exists to survive. Bounds come from the chunk arithmetic: each chunk
 * is one upstream call plus ~250ms pacing, at a plausible 3s–10s per call.
 */
function durationRange(chunks: number): string {
  if (chunks === 0) return "";
  const lowMin = Math.round((chunks * 3.25) / 60);
  const highMin = Math.round((chunks * 10.25) / 60);
  if (highMin < 1) return "under a minute";
  if (lowMin === highMin) return `about ${lowMin} minute${lowMin === 1 ? "" : "s"}`;
  return `roughly ${Math.max(1, lowMin)}–${highMin} minutes`;
}

export function ImportConfirmDialog({
  open,
  onOpenChange,
  filename,
  targetDomain,
  plan,
  /** Recomputed by the caller whenever skipPricing/includeAlreadyAsked change, so the cost shown is always this plan's cost. */
  values,
  onValuesChange,
  quota,
  existingVendorCount,
  tagSuggestions,
  busy,
  onRun,
  /**
   * Set for the three queues that don't come from a file (retry / refresh /
   * lookup) — changes the copy and hides the skip-pricing escape hatch, not the
   * gating.
   */
  directKind,
  /** Already-known domains the plan deliberately left out, so the dialog can say they cost nothing. */
  skippedAlreadyKnown = 0,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  filename: string;
  targetDomain?: string;
  plan: ImportPlan;
  values: ImportConfirmValues;
  onValuesChange: (v: ImportConfirmValues) => void;
  quota: ObservedQuota | null;
  existingVendorCount: number;
  tagSuggestions: string[];
  busy: boolean;
  onRun: () => void;
  directKind?: "retry" | "refresh" | "lookup";
  skippedAlreadyKnown?: number;
}) {
  const cost = plan.pricingQueue.length;
  const directMode = directKind != null;
  const [acknowledged, setAcknowledged] = React.useState(false);
  const hintId = React.useId();

  const observedRemaining = quota?.quota.remaining;
  const overdraws = observedRemaining != null && cost > observedRemaining;

  // Overdrawing counts as expensive at ANY size. A 200-domain retry against 150
  // remaining quota is exactly as unrecoverable as a 25,000-domain import, and
  // gating only on the absolute number let it through on one click.
  const expensive = cost > EXPENSIVE_QUOTA || overdraws;

  // Reset the acknowledgement whenever the cost changes — a checkbox ticked for
  // a 900-domain run must not silently authorize a 25,000-domain one after the
  // user unticks "skip pricing". (The caller also remounts this dialog when the
  // SOURCE changes, which covers a re-drop whose cost happens to be identical.)
  React.useEffect(() => setAcknowledged(false), [cost, open]);

  // The one place the spec's "default OFF" is overridden, and only in one
  // direction: when the projected cost exceeds the last observed remaining
  // quota, the free path is forced ON and has to be explicitly unchecked.
  // Defaulting the cheap option off is defensible; letting one click overdraw
  // an account isn't.
  //
  // ONE-SHOT, via a ref, and that is the whole subtlety. Ticking skipPricing
  // recomputes the plan to a zero-cost one, so `overdraws` goes false — and the
  // moment the user unchecks it, cost jumps back over the limit and a plain
  // `overdraws && !skipPricing` effect would slam it on again. That makes it a
  // LOCK the user can never open, while the copy right next to it promises they
  // can. A guardrail that ignores an explicit second opinion isn't a guardrail.
  //
  // Skipped entirely in directMode: there the lookup IS the operation, so
  // forcing the "free path" on produced a Run button that did nothing and
  // reported "0 added, 0 updated… nothing spent". The acknowledgement above
  // covers those queues instead.
  const forcedOnce = React.useRef(false);
  React.useEffect(() => {
    if (!open) {
      forcedOnce.current = false; // re-arm for the next file
      return;
    }
    if (!directMode && overdraws && !values.skipPricing && !forcedOnce.current) {
      forcedOnce.current = true;
      onValuesChange({ ...values, skipPricing: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, overdraws, values.skipPricing, directMode]);

  const needsAck = expensive && !acknowledged;
  const runDisabled = busy || needsAck;

  const title =
    directKind === "retry"
      ? "Retry failed domains"
      : directKind === "refresh"
        ? "Refresh prices"
        : directKind === "lookup"
          ? "Look up domains"
          : "Import referring domains";

  // One line for the number that matters: what this uses, out of what is left.
  const costMeta = quota
    ? `${fmtInt(quota.quota.remaining)} left of ${fmtInt(quota.quota.limit)} this ${quota.quota.period}${
        cost > 0 && !overdraws ? ` · about ${fmtInt(quota.quota.remaining - cost)} after` : ""
      } · seen ${fmtAgo(quota.observedAt)}`
    : "How many are left is not known yet";

  return (
    <Dialog open={open} onOpenChange={busy ? () => {} : onOpenChange}>
      <DialogContent className="max-w-xl" onEscapeKeyDown={(e) => busy && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {expensive && <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />}
            {title}
          </DialogTitle>
          <DialogDescription className="break-all">
            {directKind === "retry"
              ? "These domains had no answer in an earlier run. Retrying asks LinkDetective again."
              : directKind === "refresh"
                ? "The vendors in the table that still need an answer."
                : directKind === "lookup"
                  ? "The domains you pasted that still need an answer."
                  : filename}
            {targetDomain && !directMode && (
              <>
                {" · "}
                target <span className="font-medium">{targetDomain}</span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* The one fact that matters, first: what this run uses, out of what is left. */}
          <StatCard
            label="Lookups this run will use"
            value={fmtInt(cost)}
            meta={costMeta}
            title={costMeta}
            tone={expensive ? "warning" : "neutral"}
          />

          {cost > 0 ? (
            <p className="text-xs text-muted-foreground">
              {fmtInt(plan.upstreamCalls)} {plan.upstreamCalls === 1 ? "batch" : "batches"} of {PRICING_CHUNK_SIZE}, {durationRange(plan.upstreamCalls)}. You can stop after any batch.
              Everything already answered is saved and can be resumed, even if the tab is closed.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Nothing will be sent to LinkDetective. DR, traffic and tags only, so it is free.</p>
          )}

          {overdraws && (
            <Note tone="warning">
              That is more than the lookups last seen left.{" "}
              {directMode
                ? "Tick the box below to run it anyway. Batches past the limit will fail, and everything answered before that is kept."
                : "Pricing lookups are switched off for you. Untick that only if you think the figure is out of date."}
            </Note>
          )}

          {directMode && skippedAlreadyKnown > 0 && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium tabular-nums text-foreground">{fmtInt(skippedAlreadyKnown)}</span> {skippedAlreadyKnown === 1 ? "domain was" : "domains were"} left out: already priced,
              already answered, or rejected. They cost nothing. Tick "Include domains already priced or answered" before you refresh to ask about those again; rejected ones are never priced again.
            </p>
          )}

          {!directMode && (
            <div className="divide-y rounded-lg border px-3">
              <Row label="Rows in the file" value={fmtInt(plan.totalRows)} />
              <Row
                label="Already a vendor with a price: DR, traffic and tags only"
                value={fmtInt(plan.bucketPricedExisting.length)}
                hint="Never priced again: there is already a price on file for these."
              />
              <Row label="Already a vendor, no price, never asked: will be priced" value={fmtInt(plan.bucketUnpricedNeverAsked.length)} />
              <Row label="Not a vendor yet: added, then priced" value={fmtInt(plan.bucketNew.length)} />
            </div>
          )}

          {!directMode && plan.bucketUnpricedAlreadyAsked.length > 0 && (
            <CheckRow
              checked={values.includeAlreadyAsked}
              disabled={busy || values.skipPricing}
              onChange={(v) => onValuesChange({ ...values, includeAlreadyAsked: v })}
              label={
                <>
                  Ask again about <span className="font-medium tabular-nums">{fmtInt(plan.bucketUnpricedAlreadyAsked.length)}</span> domain
                  {plan.bucketUnpricedAlreadyAsked.length === 1 ? "" : "s"} that had no price last time
                </>
              }
              help={`${lookups(plan.bucketUnpricedAlreadyAsked.length)} more. Off by default. Prices do turn up over time, so do it now and then, not by accident.`}
            />
          )}

          {/* The free path, default off. Hidden in directMode: for a retry / refresh / lookup the lookup IS the operation, so "skip it" is
              just Cancel with extra steps — and letting the overdraw guard tick it made Run a silent no-op. */}
          {!directMode && (
            <CheckRow
              checked={values.skipPricing}
              disabled={busy}
              onChange={(v) => onValuesChange({ ...values, skipPricing: v })}
              label="Skip pricing lookups: import DR, traffic and tags only"
              help="Costs nothing. Price them later with Refresh prices on the Needs data tab, which only asks about vendors never looked up."
            />
          )}

          {!directMode && (
            <div className="space-y-2">
              <div className="text-sm font-medium">Tags for every vendor this import touches</div>
              <TagPicker
                value={values.tags}
                onChange={(tags) => onValuesChange({ ...values, tags })}
                suggestions={tagSuggestions}
                disabled={busy}
              />
            </div>
          )}

          {!directMode && (plan.unusableRows > 0 || plan.duplicateRows > 0 || plan.newRowCount > 0) && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Details</summary>
              <div className="mt-1 divide-y">
                <Row label="Rows with no domain" value={fmtInt(plan.unusableRows)} hint="An Ahrefs referring-domains export is almost always all domains, so this is normally 0." />
                <Row label="Repeated rows (combined)" value={fmtInt(plan.duplicateRows)} />
              </div>
              {plan.newRowCount > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  This adds <span className="tabular-nums">{fmtInt(plan.newRowCount)}</span> vendors, from <span className="tabular-nums">{fmtInt(existingVendorCount)}</span> to{" "}
                  <span className="tabular-nums">{fmtInt(existingVendorCount + plan.newRowCount)}</span>. That is free in lookups, but permanent: the list gets bigger to save and to search.
                </p>
              )}
            </details>
          )}

          {/* The tick sits above Run, outside any scroller, so the one case that needs it (a very large run) can never hide it. */}
          {expensive && (
            <Note tone="warning">
              <CheckRow
                checked={acknowledged}
                disabled={busy}
                onChange={setAcknowledged}
                label={<span className="font-medium">I understand this uses {lookups(cost)}</span>}
                help={overdraws && observedRemaining != null ? `That is more than the ${fmtInt(observedRemaining)} last seen left.` : undefined}
              />
            </Note>
          )}
        </div>

        <DialogFooter className="items-center">
          {needsAck && (
            // Disabled buttons are out of the tab order, so there is nothing to
            // focus that could carry the reason — it has to be adjacent text.
            <span id={hintId} className="mr-auto text-xs text-warning">
              Tick the box above to enable Run.
            </span>
          )}
          {/* autoFocus on CANCEL, never on Run: an expensive, irreversible spend
              must not be one stray Enter keypress away. */}
          <Button variant="ghost" autoFocus disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {cost === 0 ? (
            <Button disabled={runDisabled} onClick={onRun}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}
              Run · nothing spent
            </Button>
          ) : (
            <ConfirmCost label="Run" cost={lookups(cost)} icon={<Play aria-hidden />} busy={busy} disabled={runDisabled} onConfirm={onRun} />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
