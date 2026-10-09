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
import { learnOutcome, type OutcomeOut } from "@/lib/timeline/client";
import { VERDICT_TEXT as OUTCOME_TEXT, type Outcome } from "@/lib/work/outcomes";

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
  const [outcome, setOutcome] = React.useState<OutcomeOut | null>(null);
  const [outError, setOutError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A changed done date or subject makes any reading stale.
  React.useEffect(() => {
    setResult(null);
    setOutcome(null);
    setOutError(null);
    setError(null);
  }, [item.id, item.doneOn, item.subjectKind, item.subjectValue]);

  if (!m.ok) return <p className="mt-2 text-[11px] text-muted-foreground">{m.why}</p>;

  async function read() {
    if (!annotations || !workItems || !updateRows || !item.doneOn) return;
    setLoading(true);
    setError(null);
    setOutError(null);
    // The daily ranks, the map grid and AI Visibility come from the server's own stores; they do not need Search Console, so a client
    // that is not connected there still gets them.
    const scopeKind = item.subjectKind === "page" || item.subjectKind === "keyword" ? item.subjectKind : "site";
    const fromServer = learnOutcome(item.projectId, { kind: scopeKind, value: item.subjectValue, day: item.doneOn, eventId: item.id.startsWith("event|") ? item.id.slice(6) : `wk|${item.id}` }).then(setOutcome, (e) => setOutError(e instanceof Error ? e.message : String(e)));
    try {
      const today = isoDay(Date.now());
      // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts).
      const range = usableRange((await liveStatus(true)).byProject.get(item.projectId), today);
      if (!range.ok) setError(range.reason);
      else setResult(await readWorkResult(item, { range, today, annotations, workItems, updateRows }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      await fromServer;
      setLoading(false);
    }
  }

  if (!result && !outcome) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => void read()} disabled={loading || !annotations || !workItems || !updateRows}>
          {loading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
          Did it work?
        </Button>
        {error && <span className="text-xs text-rose-600">{error}</span>}
        {outError && <span className="text-xs text-rose-600">{outError}</span>}
      </div>
    );
  }
  if (!result) return <OutcomeCard outcome={outcome as OutcomeOut} gscNote={error} onClose={() => setOutcome(null)} />;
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
      {outcome && <OutcomeSections outcome={outcome} />}
    </div>
  );
}

const SIGN = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}`);

/** One measure's reading: the verdict, the windows and what it was judged against. */
function OutcomeRow({ r }: { r: OutcomeOut["results"][number] }) {
  const o: Outcome = r.outcome;
  const tone = o.verdict === "improved" ? TONE.improved : o.verdict === "declined" ? TONE.declined : "bg-muted text-muted-foreground";
  return (
    <div className="space-y-1 rounded-md border bg-background p-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium">{o.label}</span>
        <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-medium", tone)}>{OUTCOME_TEXT[o.verdict]}</span>
      </div>
      <p className="text-xs text-muted-foreground">{o.note}</p>
      {o.windows.some((w) => w.ready && w.after) && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-0.5 text-left font-medium">Window</th>
                <th className="py-0.5 text-right font-medium">Before → after</th>
                <th className="py-0.5 text-right font-medium">Change</th>
                <th className="py-0.5 text-right font-medium">Untouched</th>
                <th className="py-0.5 text-right font-medium">Beyond them</th>
              </tr>
            </thead>
            <tbody>
              {o.windows.map((w) => (
                <tr key={w.days} className="border-t">
                  <td className="py-0.5">{w.days} days</td>
                  {w.ready && w.after ? (
                    <>
                      <td className="py-0.5 text-right tabular-nums">{w.before.value ?? "—"} → {w.after.value ?? "—"} <span className="text-muted-foreground">({w.before.n}/{w.after.n} readings)</span></td>
                      <td className="py-0.5 text-right tabular-nums">{SIGN(w.change)}</td>
                      <td className="py-0.5 text-right tabular-nums">{SIGN(w.controlChange)}</td>
                      <td className="py-0.5 text-right tabular-nums">{SIGN(w.adjusted)}</td>
                    </>
                  ) : (
                    <td colSpan={4} className="py-0.5 text-right text-muted-foreground">{OUTCOME_TEXT[w.verdict]}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">Source: {r.source ?? "stored data"}. Unit: {o.unit}. {o.control.kind === "none" ? `No control: ${o.control.why}.` : `Control: ${o.control.members} untouched keywords.`}</p>
    </div>
  );
}

function OutcomeSections({ outcome }: { outcome: OutcomeOut }) {
  return (
    <div className="space-y-2 border-t pt-2">
      <div className="text-xs font-medium">Rankings, map and AI</div>
      {outcome.results.map((r) => (
        <OutcomeRow key={r.measure} r={r} />
      ))}
      {outcome.subjectKeywords.length > 0 && <p className="text-[11px] text-muted-foreground">Read for: {outcome.subjectKeywords.join(", ")}.</p>}
    </div>
  );
}

function OutcomeCard({ outcome, gscNote, onClose }: { outcome: OutcomeOut; gscNote: string | null; onClose: () => void }) {
  return (
    <div className="mt-2 space-y-2 rounded-md border bg-background p-2.5">
      <div className="flex items-start justify-between gap-2">
        {gscNote ? <p className="text-xs text-muted-foreground">Search Console: {gscNote}</p> : <span />}
        <button type="button" className="text-[11px] text-muted-foreground underline-offset-4 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>
      <OutcomeSections outcome={outcome} />
      {outcome.overlaps.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-muted-foreground">
          <li className="font-medium text-foreground">Also near this day</li>
          {outcome.overlaps.slice(0, 8).map((e) => (
            <li key={e.id}>{e.day}: {e.title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
