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
import { Chip } from "@/components/ui/chip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Note } from "@/components/ui/note";
import { planFill, applyFill, type FillPlan } from "@/lib/client/fill";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Say = { tone: "good" | "info" | "warning" | "bad"; text: string };

/**
 * The button sits in the page header; the list it opens is a dialog, so a list of dozens of fields never stretches the header.
 * Closing it throws the list away (the next click reads the answers again).
 */
export function FillFromIntake({ projectId, disabled }: { projectId: string; disabled?: boolean }) {
  const [plan, setPlan] = React.useState<FillPlan | null>(null);
  const [open, setOpen] = React.useState(false);
  const [keep, setKeep] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<Say | null>(null);
  // Counts the client switches: an answer that arrives for a client you have already left is dropped.
  const gen = React.useRef(0);

  React.useEffect(() => {
    gen.current += 1;
    setPlan(null);
    setNote(null);
    setOpen(false);
    setBusy(false);
  }, [projectId]);

  function close() {
    setOpen(false);
    setPlan(null);
    setNote(null);
  }

  async function look() {
    const mine = gen.current;
    setBusy(true);
    setNote(null);
    try {
      const p = await planFill(projectId);
      if (mine !== gen.current) return;
      setPlan(p);
      setKeep(new Set(p.writes.map((w) => w.id)));
      if (p.writes.length === 0 && p.leftForYou.length === 0 && p.alreadySet.length === 0) {
        setNote({ tone: "info", text: "No intake answers for this client yet." });
      }
      setOpen(true);
    } catch {
      if (mine !== gen.current) return;
      setNote({ tone: "bad", text: "Couldn't read the intake answers. Try again." });
      setOpen(true);
    } finally {
      if (mine === gen.current) setBusy(false);
    }
  }

  async function run() {
    if (!plan || disabled) return;
    const mine = gen.current;
    setBusy(true);
    try {
      const n = await applyFill(plan, keep);
      if (mine !== gen.current) return;
      // Counted from what was WRITTEN. A kept write can find nothing to do —
      // its new service was left unticked, or the field was filled by hand
      // since this list was made — and it is no longer counted or stamped.
      const skipped = keep.size - n;
      setNote({
        tone: "good",
        text:
          `${plural(n, "field", "fields")} filled. The answers they came from are ticked on the Intake tab.` +
          (skipped > 0 ? ` ${plural(skipped, "kept change", "kept changes")} had nothing left to fill and ${skipped === 1 ? "was" : "were"} skipped.` : ""),
      });
      const next = await planFill(projectId);
      if (mine !== gen.current) return;
      setPlan(next);
      // Only ticks that are still on the list. Kept as a stale set, the Apply
      // button counted writes that no longer existed; re-ticked from scratch,
      // it would undo every "no" the operator had just given.
      setKeep((prev) => new Set(next.writes.map((w) => w.id).filter((id) => prev.has(id))));
    } catch {
      if (mine !== gen.current) return;
      setNote({ tone: "bad", text: "Couldn't fill the fields. Nothing else was changed. Try again." });
    } finally {
      if (mine === gen.current) setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setKeep((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <Button variant="outline" disabled={disabled || busy} onClick={() => void look()}>
        {busy && !open ? <Loader2 className="animate-spin" aria-hidden /> : <Wand2 aria-hidden />} Fill from intake
      </Button>
      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Fill from intake</DialogTitle>
            <DialogDescription>
              {!plan
                ? "The intake answers could not be read."
                : plan.writes.length === 0
                  ? "Nothing left to fill from the intake answers."
                  : `${plural(plan.writes.length, "field", "fields")} can be filled from what the client said. Untick anything you disagree with; nothing is written until you press Fill.`}
            </DialogDescription>
          </DialogHeader>

          {note && <Note tone={note.tone}>{note.text}</Note>}
          {disabled && plan && plan.writes.length > 0 && <Note tone="warning">Save or discard your Business and Owner edits before filling.</Note>}

          {plan && plan.writes.length > 0 && (
            <div className="divide-y rounded-lg border">
              {plan.writes.map((w) => (
                <label key={w.id} className="flex cursor-pointer items-start gap-2 px-3 py-2">
                  <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={keep.has(w.id)} onChange={() => toggle(w.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {w.label}
                      {w.creates && <Chip variant="info">creates it</Chip>}
                    </span>
                    <span className="mt-0.5 block text-sm [overflow-wrap:anywhere]">{w.shown}</span>
                    {/* The answer it was read out of. What needs checking is the
                        reading, not the rule that produced it. */}
                    {w.from.map((f) => (
                      <span key={f.fieldId} className="mt-0.5 block text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                        <code className="rounded-md bg-muted px-1">{f.fieldId}</code> {f.answer}
                      </span>
                    ))}
                  </span>
                </label>
              ))}
            </div>
          )}

          {plan && plan.leftForYou.length > 0 && (
            <details className="rounded-lg border border-dashed px-3 py-2" open={plan.writes.length === 0}>
              <summary className="cursor-pointer text-sm">
                <AlertCircle className="mr-1.5 inline h-3.5 w-3.5 text-warning" aria-hidden />
                {plural(plan.leftForYou.length, "answer", "answers")} it will not guess at: yours to place
              </summary>
              <div className="mt-2 space-y-2">
                {plan.leftForYou.map((l) => (
                  <div key={l.fieldId} className="text-xs">
                    <code className="rounded-md bg-muted px-1">{l.fieldId}</code> <span className="text-muted-foreground">{l.why}</span>
                    <span className="mt-0.5 block [overflow-wrap:anywhere]">{l.answer}</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          {plan && (
            <p className="text-xs text-muted-foreground">
              Fills blanks only: anything already in the record wins and is left alone
              {plan.alreadySet.length > 0 && ` (${plural(plan.alreadySet.length, "field", "fields")} skipped for that reason)`}
              {plan.emptyAnswers > 0 && `. ${plural(plan.emptyAnswers, "answer says", "answers say")} nothing and ${plan.emptyAnswers === 1 ? "was" : "were"} ignored`}. The intake answers themselves are never changed.
            </p>
          )}

          <DialogFooter className="flex-wrap">
            <Button variant="ghost" onClick={close}>
              Close
            </Button>
            {plan && plan.writes.length > 0 && (
              // Gated on the form as well as the open button. With this list open,
              // an edit on the Business or Owner tab made the form dirty, Apply
              // still wrote, and Save then put the old record back over it while
              // the answers stayed ticked as carried.
              <Button
                disabled={busy || keep.size === 0 || disabled}
                title={disabled ? "Save or discard your Business/Owner edits first — saving them would undo this" : undefined}
                onClick={() => void run()}
              >
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Fill {keep.size}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
