// "Check now…" on the SERP Tracker's Keywords tab (it was inside the schedule settings): the first click shows what is due and its
// price ("Check 12 + 12 map now ($0.02)"), the second runs it. Nothing due: "Nothing due". Paid; the server's daily DataForSEO
// limit still applies.

import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { duePreview, runChecksNow } from "@/lib/market/client";
import { Button } from "@/components/ui/button";

// Small sums keep their digits: three checks at top 20 are $0.0036, never "$0.00".
const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`);

export function CheckNow({ projectId, onChecked }: { projectId: string; onChecked: () => void }) {
  const [due, setDue] = React.useState<{ due: number; costUsd: number; mapsDue?: number; finderDue?: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setDue(null);
    setNote(null);
    setError(null);
  }, [projectId]);

  const any = !!due && !!(due.due || due.mapsDue || due.finderDue);
  async function click() {
    setError(null);
    setNote(null);
    try {
      if (!due) {
        setDue(await duePreview(projectId));
        return;
      }
      if (!any) {
        setDue(null);
        return;
      }
      setBusy(true);
      const run = await runChecksNow(projectId);
      setDue(null);
      setNote(run ? `Checked ${run.checked} keyword${run.checked === 1 ? "" : "s"} (${money(run.costUsd)})${run.stopped ? `; stopped: ${run.stopped}` : ""}${run.error ? `; ${run.error}` : ""}.` : "Done.");
      onChecked();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={any ? "default" : "outline"} onClick={() => void click()} disabled={busy}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
        {due ? (any ? `Check ${due.due}${due.mapsDue ? ` + ${due.mapsDue} map` : ""}${due.finderDue ? ` + ${due.finderDue} More businesses` : ""} now (${money(due.costUsd)})` : "Nothing due") : "Check now…"}
      </Button>
      {due && any && !busy && (
        <Button size="sm" variant="ghost" onClick={() => setDue(null)}>
          Cancel
        </Button>
      )}
      {note && <span className="text-xs text-emerald-700 dark:text-emerald-300">{note}</span>}
      {error && (
        <span role="alert" className="text-xs text-rose-600">
          {error}
        </span>
      )}
    </div>
  );
}
