// ---------------------------------------------------------------------------
// "Did it work?" for one finished work item (roadmap §3.5; lib/work/results.ts):
// the page's, keyword's or site's clicks, impressions and position 28/56/90
// days before vs after the day it was done, judged against what the whole site
// did in the same days, with the Google updates, annotations and other work in
// the window beside it. Read on request (one click), never on every render:
// each reading asks the Search Console store. Reads only.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2 } from "lucide-react";
import { db, type Annotation, type GoogleUpdate, type WorkItem } from "@/lib/db";
import { allGoogleUpdates } from "@/lib/placement/googleUpdates";
import { addDays, isoDay, type DayPoint } from "@/lib/placement/results";
import { pageKey } from "@/lib/rank/trackedPositions";
import { measurable, overlapsAround, seriesRange, workResult, VERDICT_TEXT, type WorkResult } from "@/lib/work/results";
import { liveStatus } from "@/lib/gsc/live";
import { usableRange } from "@/lib/gsc/coverage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { WindowsTable, pageVariants, series } from "@/views/linkplan/LinkResults";

const TONE: Record<string, string> = {
  improved: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200",
  declined: "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200",
  mixed: "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
};

/** One finished item's reading from the Search Console store (shared with the app's client report). */
export async function readWorkResult(
  item: WorkItem,
  o: { range: { ok: true; from: string; to: string }; today: string; annotations: Annotation[]; workItems: WorkItem[]; updateRows: GoogleUpdate[] },
): Promise<WorkResult> {
  const { start, end } = seriesRange(item.doneOn ?? "");
  const stop = end < o.today ? end : o.today;
  const site: DayPoint[] = await series(item.projectId, start, stop, {});
  let rows: DayPoint[] = site;
  if (item.subjectKind === "page") {
    rows = [];
    for (const v of pageVariants(item.subjectValue ?? "")) {
      rows = await series(item.projectId, start, stop, { page: v });
      if (rows.length) break;
    }
  } else if (item.subjectKind === "keyword") {
    rows = await series(item.projectId, start, stop, { query: item.subjectValue ?? "" });
  }
  const overlaps = overlapsAround({ item, start, end: stop, googleUpdates: allGoogleUpdates(o.updateRows), annotations: o.annotations, workItems: o.workItems, pageKey, today: o.today });
  return workResult(item, { series: rows, siteSeries: site, today: o.today, overlaps, range: o.range });
}

export function DidItWork({ item }: { item: WorkItem }) {
  const m = measurable(item);
  const annotations = useLiveQuery(() => db.annotation.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const workItems = useLiveQuery(() => db.workItem.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const updateRows = useLiveQuery(() => db.googleUpdate.toArray(), []);
  const [result, setResult] = React.useState<WorkResult | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A changed done date or subject makes any reading stale.
  React.useEffect(() => {
    setResult(null);
    setError(null);
  }, [item.id, item.doneOn, item.subjectKind, item.subjectValue]);

  if (!m.ok) return <p className="mt-2 text-[11px] text-muted-foreground">{m.why}</p>;

  async function read() {
    if (!annotations || !workItems || !updateRows || !item.doneOn) return;
    setLoading(true);
    setError(null);
    try {
      const today = isoDay(Date.now());
      // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts).
      const range = usableRange((await liveStatus(true)).byProject.get(item.projectId), today);
      if (!range.ok) {
        setError(range.reason);
        return;
      }
      setResult(await readWorkResult(item, { range, today, annotations, workItems, updateRows }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  if (!result) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => void read()} disabled={loading || !annotations || !workItems || !updateRows}>
          {loading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
          Did it work?
        </Button>
        {error && <span className="text-xs text-rose-600">{error}</span>}
      </div>
    );
  }
  const at = result.windows.findIndex((w) => w.days === result.basis);
  const vs = at >= 0 ? result.versusSite[at] : null;
  const o = result.overlaps;
  return (
    <div className="mt-2 space-y-2 rounded-md border bg-background p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={cn("rounded-md px-2 py-1 text-xs font-medium", TONE[result.verdict] ?? "bg-muted text-muted-foreground")}>{VERDICT_TEXT[result.verdict]}</span>
        <button type="button" className="text-[11px] text-muted-foreground underline-offset-4 hover:underline" onClick={() => setResult(null)}>
          Close
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{result.note}</p>
      {result.windows.length > 0 && <WindowsTable windows={result.windows} />}
      {vs && vs.site !== null && (
        <p className="text-xs">
          The rest of the site in the same {result.basis} days: <span className="tabular-nums">{vs.site > 0 ? "+" : ""}{vs.site}%</span> clicks. This {result.subject === "site" ? "site" : result.subject}: <span className="tabular-nums">{vs.own !== null && vs.own > 0 ? "+" : ""}{vs.own}%</span>, judged against the site: <span className="tabular-nums">{vs.adjusted !== null && vs.adjusted > 0 ? "+" : ""}{vs.adjusted}%</span>.
        </p>
      )}
      {o && (
        <div className="space-y-1 text-xs">
          <div className="font-medium">Also in the window ({addDays(item.doneOn ?? "", -90)} to {addDays(item.doneOn ?? "", 90) < isoDay(Date.now()) ? addDays(item.doneOn ?? "", 90) : isoDay(Date.now())})</div>
          {!o.googleUpdates.length && !o.annotations.length && !o.otherWork.length && <div className="text-muted-foreground">Nothing else on record.</div>}
          <ul className="space-y-0.5">
            {o.googleUpdates.map((u) => (
              <li key={u.id}>
                Google: <a className="text-primary underline-offset-4 hover:underline" href={u.sourceUrl} target="_blank" rel="noreferrer">{u.name}</a> ({u.date}
                {u.endDate ? ` → ${u.endDate}` : ", still rolling out"})
              </li>
            ))}
            {o.annotations.map((a, i) => (
              <li key={`a${i}`}>
                {a.date}: {a.label} <span className="text-muted-foreground">({a.kind})</span>
              </li>
            ))}
            {o.otherWork.map((w, i) => (
              <li key={`w${i}`}>
                {w.doneOn}: other work — {w.title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
