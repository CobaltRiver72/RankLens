// "Check now" on the SERP Tracker's Keywords tab (it was inside the schedule settings). Paid, so it asks the way every paid action does
// (docs/DESIGN-SYSTEM.md §7.3, the estimate-first form): the first click is free and shows what is due and its price ("Check 12 + 12 Google
// Maps now · about $0.02"); that button asks once more, and only the second click runs it. Nothing due: "Nothing due". The server's daily
// DataForSEO limit still applies.
//
// The run goes on in the BACKGROUND on the server (a long request was cut off by the proxy: "HTTP 504" mid-run, the table never
// filled). The button answers at once; a progress bar follows the run ("34 of 71 checked") and the table fills in as answers arrive,
// so the keywords can be read while it runs. Every check is written down when it is posted: nothing paid for is lost.

import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { duePreview, runChecksNow, runProgress, type RunProgress } from "@/lib/market/client";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { fmtMoney } from "@/lib/ui/format";

export function CheckNow({ projectId, onChecked }: { projectId: string; onChecked: () => void }) {
  const [due, setDue] = React.useState<{ due: number; costUsd: number; mapsDue?: number; finderDue?: number } | null>(null);
  const [looking, setLooking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: "good" | "warning"; text: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setDue(null);
    setNote(null);
    setError(null);
  }, [projectId]);

  const any = !!due && !!(due.due || due.mapsDue || due.finderDue);

  // The free first click: what is due, and what it costs.
  async function look() {
    setError(null);
    setNote(null);
    setLooking(true);
    try {
      setDue(await duePreview(projectId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLooking(false);
    }
  }

  // The run on the server, followed every few seconds: the bar, and the table reloaded as answers arrive.
  const [prog, setProg] = React.useState<RunProgress | null>(null);
  const following = !!prog && !prog.done;
  const lastAnswered = React.useRef(0);
  // The table's reload, whatever function the parent passes this render (an inline one would restart the timer every time).
  const reload = React.useRef(onChecked);
  reload.current = onChecked;
  React.useEffect(() => {
    if (!following) return;
    let live = true;
    const t = window.setInterval(() => {
      void runProgress(projectId).then(
        (p) => {
          if (!live) return;
          setProg(p);
          if ((p.answered ?? 0) !== lastAnswered.current) {
            lastAnswered.current = p.answered ?? 0;
            reload.current();
          }
          if (p.done || (!p.running && !p.total)) {
            setNote({ tone: p.failed ? "warning" : "good", text: `Checked ${p.answered ?? 0} of ${p.total ?? 0}${p.failed ? `; ${p.failed} didn't answer yet (paid and written down: read later, free)` : ""}.` });
            setProg(null);
            reload.current();
          }
        },
        () => {},
      );
    }, 4000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [following, projectId]);

  // The second click: the paid run, started in the background.
  async function run() {
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      const r = await runChecksNow(projectId);
      setDue(null);
      if (r.run) {
        setNote({ tone: r.run.stopped || r.run.error ? "warning" : "good", text: `Checked ${r.run.checked} keyword${r.run.checked === 1 ? "" : "s"} (${fmtMoney(r.run.costUsd)}).` });
        onChecked();
      } else {
        lastAnswered.current = 0;
        setProg(r.progress?.total ? r.progress : { running: true, total: due?.due ?? 0, posted: 0, answered: 0, failed: 0 });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {due && any ? (
        <ConfirmCost
          size="sm"
          icon={<RefreshCw aria-hidden />}
          label={`Check ${due.due}${due.mapsDue ? ` + ${due.mapsDue} Google Maps` : ""}${due.finderDue ? ` + ${due.finderDue} More businesses` : ""} now`}
          cost={`about ${fmtMoney(due.costUsd)}`}
          busy={busy}
          onConfirm={run}
        />
      ) : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => (due ? setDue(null) : void look())}
          disabled={looking || busy}
          title={due ? undefined : "Shows what is due and the price first. Nothing is spent yet."}
        >
          {looking || busy ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          {due ? "Nothing due" : "Check now"}
        </Button>
      )}
      {following && prog && (
        <div className="flex min-w-[16rem] flex-1 items-center gap-2 text-xs" role="status" aria-live="polite">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />
          <div className="h-2 min-w-[8rem] flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={prog.total ?? 0} aria-valuenow={prog.answered ?? 0} aria-label="Keywords checked">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${prog.total ? Math.round(((prog.answered ?? 0) / prog.total) * 100) : 0}%` }} />
          </div>
          <span className="shrink-0 tabular-nums">
            {prog.answered ?? 0} of {prog.total ?? "…"} checked
          </span>
          <span className="hidden text-muted-foreground sm:inline">· the table fills in as they arrive</span>
        </div>
      )}
      {note && <Note tone={note.tone}>{note.text}</Note>}
      {error && <Note tone="bad">The check could not start. Try again in a minute. ({error})</Note>}
    </div>
  );
}
