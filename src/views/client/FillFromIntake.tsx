// ---------------------------------------------------------------------------
// "Fill from intake" — the bridge the intake tab was missing.
//
// Importing twenty-five answers used to fill nothing: they arrived in their
// own tab and the Business, Owner and Services tabs stayed empty, so the
// import saved no work at all. This reads them into the record.
//
// IT SHOWS EVERY WRITE BEFORE MAKING ANY. The list below is the whole change,
// each row carrying the value that will land AND the answer it was read out
// of, so what gets checked is the reading rather than the rule. Tick off
// anything you disagree with; nothing is written until Apply.
//
// And it is equally explicit about what it will NOT do. The answers it cannot
// read safely are listed with the reason, because the failure this replaces
// was not a tool that guessed wrong — it was a tool that quietly did nothing
// and left the operator to notice.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Wand2, AlertCircle, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { planFill, applyFill, type FillPlan } from "@/lib/client/fill";

export function FillFromIntake({ projectId, disabled }: { projectId: string; disabled?: boolean }) {
  const [plan, setPlan] = React.useState<FillPlan | null>(null);
  const [keep, setKeep] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");

  React.useEffect(() => {
    setPlan(null);
    setNote("");
  }, [projectId]);

  async function look() {
    setBusy(true);
    setNote("");
    try {
      const p = await planFill(projectId);
      setPlan(p);
      setKeep(new Set(p.writes.map((w) => w.id)));
      if (p.writes.length === 0 && p.leftForYou.length === 0 && p.alreadySet.length === 0) {
        setNote("No intake answers for this client yet.");
      }
    } catch (e) {
      setNote(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!plan || disabled) return;
    setBusy(true);
    try {
      const n = await applyFill(plan, keep);
      // Counted from what was WRITTEN. A kept write can find nothing to do —
      // its new service was left unticked, or the field was filled by hand
      // since this list was made — and it is no longer counted or stamped.
      const skipped = keep.size - n;
      setNote(
        `${n} field(s) filled. The answers they came from are ticked on the Intake tab.` +
          (skipped > 0 ? ` ${skipped} kept change(s) had nothing left to fill and were skipped.` : ""),
      );
      const next = await planFill(projectId);
      setPlan(next);
      // Only ticks that are still on the list. Kept as a stale set, the Apply
      // button counted writes that no longer existed; re-ticked from scratch,
      // it would undo every "no" the operator had just given.
      setKeep((prev) => new Set(next.writes.map((w) => w.id).filter((id) => prev.has(id))));
    } catch (e) {
      setNote(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  if (!plan) {
    return (
      <div className="flex flex-col items-end gap-1">
        <Button variant="outline" disabled={disabled || busy} onClick={() => void look()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} Fill from intake
        </Button>
        {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
      </div>
    );
  }

  const toggle = (id: string) =>
    setKeep((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="w-full max-w-3xl space-y-3 rounded-lg border bg-card p-3 text-left">
      <div className="flex flex-wrap items-center gap-2">
        <Wand2 className="h-4 w-4 text-muted-foreground" />
        <p className="text-xs font-medium">
          {plan.writes.length === 0
            ? "Nothing left to fill from the intake answers"
            : `${plan.writes.length} field(s) can be filled from what the client said`}
        </p>
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={() => setPlan(null)}>
          Close
        </Button>
        {plan.writes.length > 0 && (
          // Gated on the form as well as the open button. With this list open,
          // an edit on the Business or Owner tab made the form dirty, Apply
          // still wrote, and Save then put the old record back over it while
          // the answers stayed ticked as carried.
          <Button
            size="sm"
            disabled={busy || keep.size === 0 || disabled}
            title={disabled ? "Save or discard your Business/Owner edits first — saving them would undo this" : undefined}
            onClick={() => void run()}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Apply{" "}
            {keep.size}
          </Button>
        )}
      </div>
      {disabled && plan.writes.length > 0 && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400">
          Save or discard your Business/Owner edits before applying.
        </p>
      )}

      {note && <p className="text-xs text-muted-foreground">{note}</p>}

      {plan.writes.length > 0 && (
        <div className="divide-y rounded-md border">
          {plan.writes.map((w) => (
            <label key={w.id} className="flex cursor-pointer items-start gap-2 px-2 py-2">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={keep.has(w.id)}
                onChange={() => toggle(w.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="text-xs font-medium">
                  {w.label}
                  {w.creates && (
                    <span className="ml-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                      creates it
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block break-words text-sm">{w.shown}</span>
                {/* The answer it was read out of. What needs checking is the
                    reading, not the rule that produced it. */}
                {w.from.map((f) => (
                  <span key={f.fieldId} className="mt-0.5 block break-words text-[11px] text-muted-foreground">
                    <code className="rounded bg-muted px-1">{f.fieldId}</code> {f.answer}
                  </span>
                ))}
              </span>
            </label>
          ))}
        </div>
      )}

      {plan.leftForYou.length > 0 && (
        <details className="rounded-md border border-dashed px-2 py-1.5" open={plan.writes.length === 0}>
          <summary className="cursor-pointer text-xs">
            <AlertCircle className="mr-1 inline h-3 w-3 text-amber-600" />
            {plan.leftForYou.length} answer(s) it will not guess at — yours to place
          </summary>
          <div className="mt-1.5 space-y-1.5">
            {plan.leftForYou.map((l) => (
              <div key={l.fieldId} className="text-[11px]">
                <code className="rounded bg-muted px-1">{l.fieldId}</code>{" "}
                <span className="text-muted-foreground">{l.why}</span>
                <span className="mt-0.5 block break-words">{l.answer}</span>
              </div>
            ))}
          </div>
        </details>
      )}

      <p className="text-[11px] text-muted-foreground">
        Fills blanks only — anything already in the record wins and is left alone
        {plan.alreadySet.length > 0 && ` (${plan.alreadySet.length} field(s) skipped for that reason)`}
        {plan.emptyAnswers > 0 && `. ${plan.emptyAnswers} answer(s) say nothing and were ignored`}. The intake
        answers themselves are never changed.
      </p>
    </div>
  );
}
