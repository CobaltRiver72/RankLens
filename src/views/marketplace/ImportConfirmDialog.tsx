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
import { fmtInt } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

/** Above this many domains, the Run button stops being a normal button. */
const EXPENSIVE_QUOTA = 1000;

export interface ImportConfirmValues {
  tags: string[];
  skipPricing: boolean;
  includeAlreadyAsked: boolean;
}

function Row({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1">
      <span className="min-w-0 text-xs text-muted-foreground" title={hint}>
        {label}
      </span>
      <span className="shrink-0 text-sm tabular-nums">{value}</span>
    </div>
  );
}

function relativeTime(ms: number): string {
  const mins = Math.round((Date.now() - ms) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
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
        ? "Refresh from LinkDetective"
        : directKind === "lookup"
          ? "Look up domains on LinkDetective"
          : "Import referring domains";

  return (
    <Dialog open={open} onOpenChange={busy ? () => {} : onOpenChange}>
      <DialogContent
        className={"max-w-xl " + (expensive ? "border-2 border-amber-400" : "")}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {expensive && <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />}
            {title}
          </DialogTitle>
          <DialogDescription className="break-all">
            {directKind === "retry"
              ? "These domains had no answer in a previous run. Retrying sends them to LinkDetective again."
              : directKind === "refresh"
                ? "The vendors shown in the table below — search and filters applied — that still need an answer."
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

        <div className="max-h-[60vh] space-y-3 overflow-auto scrollbar-thin pr-1">
          {/* The cost, as the largest thing in the dialog when it's large. */}
          <div className={"rounded-lg border px-3 py-2 " + (expensive ? "border-amber-300 bg-amber-50" : "bg-muted/30")}>
            <div className="text-xs text-muted-foreground">LinkDetective quota this run will spend</div>
            <div className={"tabular-nums font-semibold " + (expensive ? "text-3xl text-amber-800" : "text-xl")}>
              {fmtInt(cost)} <span className="text-sm font-normal">domain{cost === 1 ? "" : "s"}</span>
            </div>
            {cost > 0 && (
              <>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {fmtInt(plan.upstreamCalls)} LinkDetective call{plan.upstreamCalls === 1 ? "" : "s"} of{" "}
                  {PRICING_CHUNK_SIZE} · {durationRange(plan.upstreamCalls)}. Quota is billed per DOMAIN, so the call
                  count is throughput, not cost.
                </div>
                {/* Both mitigations, stated BEFORE the commitment rather than
                    discovered after it. durationRange exists because someone who
                    doesn't expect 40 minutes closes the tab — and telling them
                    the duration without telling them that's survivable is how
                    they decide not to start at all. */}
                <div className="mt-1 text-[11px] text-muted-foreground">
                  You can stop after any batch, and everything already answered is saved and resumable — including if
                  the tab is closed or the browser crashes mid-run.
                </div>
              </>
            )}
            {cost === 0 && (
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                Nothing will be sent to LinkDetective. Metrics and tags only — free.
              </div>
            )}
          </div>

          {/* Quota, or an honest admission that we don't know it. */}
          <div className="rounded-lg border bg-card px-3 py-2 text-xs">
            {quota ? (
              <>
                Last seen <span className="font-medium tabular-nums">{fmtInt(quota.quota.remaining)}</span> remaining of{" "}
                <span className="tabular-nums">{fmtInt(quota.quota.limit)}</span> this {quota.quota.period}, observed{" "}
                {relativeTime(quota.observedAt)}.{" "}
                {cost > 0 && (
                  <>
                    After this run: <span className="tabular-nums">~{fmtInt(quota.quota.remaining - cost)}</span> remaining.
                  </>
                )}
                {overdraws && (
                  <div className="mt-1 font-medium text-amber-800">
                    That is more than the quota last seen remaining.{" "}
                    {directMode
                      ? "Tick the acknowledgement below to run it anyway — batches past the limit will simply fail, and everything answered before that is kept."
                      : '"Skip pricing lookups" has been switched on for you. Uncheck it deliberately if you believe the figure above is out of date.'}
                  </div>
                )}
              </>
            ) : (
              <>
                No LinkDetective quota figure has ever been observed in this browser — remaining quota is{" "}
                <span className="font-medium">unknown</span>. This run will send {fmtInt(cost)} domain
                {cost === 1 ? "" : "s"}.
              </>
            )}
          </div>

          {directMode && skippedAlreadyKnown > 0 && (
            <div className="rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground">
              <span className="font-medium tabular-nums text-foreground">{fmtInt(skippedAlreadyKnown)}</span> domain
              {skippedAlreadyKnown === 1 ? " was" : "s were"} left out — already priced, already answered by
              LinkDetective, or rejected. They cost nothing. "Force re-check" in the toolbar includes the priced and
              answered ones; rejected vendors are never re-priced.
            </div>
          )}

          {!directMode && (
            <div className="rounded-lg border bg-card px-3 py-2">
              <Row label="Rows in file" value={fmtInt(plan.totalRows)} />
              <Row
                label="Unusable rows (no domain-shaped value)"
                value={fmtInt(plan.unusableRows)}
                hint="Ahrefs ref-domains exports are essentially always domain-shaped, so this is normally 0."
              />
              <Row label="Duplicate rows in file (collapsed)" value={fmtInt(plan.duplicateRows)} />
              <div className="my-1.5 border-t" />
              <Row
                label="Already a vendor, has pricing — metrics + tags only"
                value={fmtInt(plan.bucketPricedExisting.length)}
                hint="Never re-priced: we already have a price on file for these."
              />
              <Row
                label="Already a vendor, no pricing, never asked — will be priced"
                value={fmtInt(plan.bucketUnpricedNeverAsked.length)}
              />
              <Row label="Not in the marketplace — added, then priced" value={fmtInt(plan.bucketNew.length)} />
              {plan.bucketUnpricedAlreadyAsked.length > 0 && (
                <label className="mt-1.5 flex items-start gap-2 rounded border border-dashed px-2 py-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={values.includeAlreadyAsked}
                    disabled={busy || values.skipPricing}
                    onChange={(e) => onValuesChange({ ...values, includeAlreadyAsked: e.target.checked })}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-input"
                  />
                  <span>
                    Also re-ask LinkDetective about{" "}
                    <span className="font-medium tabular-nums">{fmtInt(plan.bucketUnpricedAlreadyAsked.length)}</span>{" "}
                    domain{plan.bucketUnpricedAlreadyAsked.length === 1 ? "" : "s"} it previously had no pricing for
                    <span className="text-muted-foreground">
                      {" "}
                      (+{fmtInt(plan.bucketUnpricedAlreadyAsked.length)} quota)
                    </span>
                    . Off by default — these were already asked and answered. Prices do appear over time, so it's worth
                    doing occasionally, just not by accident.
                  </span>
                </label>
              )}
              {plan.newRowCount > 0 && (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  This adds <span className="tabular-nums">{fmtInt(plan.newRowCount)}</span> rows — marketplace{" "}
                  <span className="tabular-nums">{fmtInt(existingVendorCount)}</span> →{" "}
                  <span className="tabular-nums">{fmtInt(existingVendorCount + plan.newRowCount)}</span>. Free in quota,
                  but permanent: every later save mirrors a bigger snapshot, and search runs over more rows.
                </p>
              )}
            </div>
          )}

          {/* The free path, prominent, default off. Hidden in directMode: for a
              retry / refresh / lookup the lookup IS the operation, so "skip it"
              is just Cancel with extra steps — and letting the overdraw guard
              tick it made Run a silent no-op. */}
          {!directMode && (
            <label className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={values.skipPricing}
                disabled={busy}
                onChange={(e) => onValuesChange({ ...values, skipPricing: e.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
              />
              <span>
                <span className="font-medium">Skip pricing lookups — import metrics and tags only</span>
                <span className="block text-xs text-muted-foreground">
                  Costs nothing. Every domain still gets its DR/Traffic and tags; price them later with "Refresh from
                  LinkDetective" on the Needs data tab, which asks only about vendors never looked up.
                </span>
              </span>
            </label>
          )}

          {!directMode && (
            <div className="rounded-lg border bg-card px-3 py-2">
              <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Tags to apply to every vendor this import touches
              </div>
              <TagPicker
                value={values.tags}
                onChange={(tags) => onValuesChange({ ...values, tags })}
                suggestions={tagSuggestions}
                disabled={busy}
              />
            </div>
          )}
        </div>

        {/* The acknowledgement lives OUTSIDE the max-h-[60vh] scroller, pinned
            beside Run. Inside it, it was the last child of a region that a
            25,000-domain plan reliably overflows — so the only case that raises
            the checkbox is the one case it was scrolled off-screen for, leaving a
            greyed-out "Run — spend 24,981 quota" and no visible reason. A
            correct guardrail nobody can find reads as a broken dialog. */}
        {expensive && (
          <label className="flex items-start gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={busy}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-400"
            />
            <span className="font-medium">
              I understand this spends {fmtInt(cost)} LinkDetective quota
              {overdraws && observedRemaining != null && (
                <span className="block font-normal">
                  — more than the {fmtInt(observedRemaining)} last seen remaining.
                </span>
              )}
            </span>
          </label>
        )}

        <DialogFooter className="items-center">
          {needsAck && (
            // Disabled buttons are out of the tab order, so there is nothing to
            // focus that could carry the reason — it has to be adjacent text,
            // wired with aria-describedby so a screen reader gets it too.
            <span id={hintId} className="mr-auto text-xs text-amber-800">
              Tick the box above to enable Run.
            </span>
          )}
          {/* autoFocus on CANCEL, never on Run: an expensive, irreversible spend
              must not be one stray Enter keypress away. */}
          <Button variant="ghost" autoFocus disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant={expensive ? "outline" : "default"}
            className={expensive ? "border-amber-500 bg-amber-100 text-amber-900 hover:bg-amber-200" : ""}
            disabled={runDisabled}
            aria-describedby={needsAck ? hintId : undefined}
            onClick={onRun}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {cost === 0 ? "Run — no quota spent" : `Run — spend ${fmtInt(cost)} quota`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
