// "Check now" on the SERP Tracker's Keywords tab (it was inside the schedule settings). Paid, so it asks the way every paid action does
// (docs/DESIGN-SYSTEM.md §7.3, the estimate-first form): the first click is free and shows what is due and its price ("Check 12 + 12 Google
// Maps now · about $0.02"); that button asks once more, and only the second click runs it. Nothing due: "Nothing due". The server's daily
// DataForSEO limit still applies.

import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { duePreview, runChecksNow } from "@/lib/market/client";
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

  // The second click: the paid run.
  async function run() {
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      const r = await runChecksNow(projectId);
      setDue(null);
      setNote(
        r
          ? {
              tone: r.stopped || r.error ? "warning" : "good",
              text: `Checked ${r.checked} keyword${r.checked === 1 ? "" : "s"} (${fmtMoney(r.costUsd)})${r.stopped ? `; stopped: ${r.stopped}` : ""}${r.error ? `; ${r.error}` : ""}.`,
            }
          : { tone: "good", text: "Done." },
      );
      onChecked();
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
      {note && <Note tone={note.tone}>{note.text}</Note>}
      {error && <Note tone="bad">The check did not run. Try again in a minute. ({error})</Note>}
    </div>
  );
}
