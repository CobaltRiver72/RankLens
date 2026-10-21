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
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { WindowsTable, pageVariants, series } from "@/views/linkplan/LinkResults";
import { learnOutcome, type OutcomeOut } from "@/lib/timeline/client";
import { VERDICT_TEXT as OUTCOME_TEXT, type Outcome } from "@/lib/work/outcomes";
import { ChangeLeads } from "@/views/ga4/ChangeLeads";

/** Visits and leads from Google on the changed page or site, for a client with Analytics; a keyword subject has no page of its own to read. */
function GoogleLeads({ item }: { item: WorkItem }) {
  if (!item.doneOn || item.subjectKind === "keyword" || (item.subjectKind === "page" && !item.subjectValue)) return null;
  return <ChangeLeads projectId={item.projectId} day={item.doneOn} pageUrl={item.subjectKind === "page" ? item.subjectValue : undefined} />;
}

/** The verdict's chip: up is good, down is bad, mixed needs a look; anything else is plain. */
const verdictVariant = (v: string): "good" | "bad" | "warning" | "neutral" => (v === "improved" ? "good" : v === "declined" ? "bad" : v === "mixed" ? "warning" : "neutral");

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

  if (!m.ok) return <p className="mt-2 text-xs text-muted-foreground">{m.why}</p>;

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
      <div className="mt-3 space-y-2">
        <Button size="sm" variant="outline" onClick={() => void read()} disabled={loading || !annotations || !workItems || !updateRows}>
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Did it work?
        </Button>
        {error && <Note tone="bad">{error}</Note>}
        {outError && <Note tone="bad">{outError}</Note>}
      </div>
    );
  }
  if (!result) return <OutcomeCard outcome={outcome as OutcomeOut} item={item} gscNote={error} onClose={() => setOutcome(null)} />;
  const at = result.windows.findIndex((w) => w.days === result.basis);
  const vs = at >= 0 ? result.versusSite[at] : null;
  const o = result.overlaps;
  const windowEnd = addDays(item.doneOn ?? "", 90) < isoDay(Date.now()) ? addDays(item.doneOn ?? "", 90) : isoDay(Date.now());
  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Chip variant={verdictVariant(result.verdict)}>{VERDICT_TEXT[result.verdict]}</Chip>
        <Button type="button" size="xs" variant="ghost" onClick={() => setResult(null)}>
          Close
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{result.note}</p>
      {result.windows.length > 0 && <WindowsTable windows={result.windows} />}
      <GoogleLeads item={item} />
      {vs && vs.site !== null && (
        <p className="text-sm">
          The rest of the site in the same {result.basis} days: <span className="tabular-nums">{vs.site > 0 ? "+" : ""}{vs.site}%</span> clicks. This {result.subject === "site" ? "site" : result.subject}: <span className="tabular-nums">{vs.own !== null && vs.own > 0 ? "+" : ""}{vs.own}%</span>, judged against the site: <span className="tabular-nums">{vs.adjusted !== null && vs.adjusted > 0 ? "+" : ""}{vs.adjusted}%</span>.
        </p>
      )}
      {o && (
        <div className="space-y-1 text-sm">
          <div className="font-medium">Also in the window ({fmtRange(addDays(item.doneOn ?? "", -90), windowEnd)})</div>
          {!o.googleUpdates.length && !o.annotations.length && !o.otherWork.length && <div className="text-muted-foreground">Nothing else on record.</div>}
          <ul className="space-y-1">
            {o.googleUpdates.map((u) => (
              <li key={u.id}>
                Google: <a className="text-primary underline-offset-4 hover:underline" href={u.sourceUrl} target="_blank" rel="noreferrer">{u.name}</a> ({fmtDate(u.date)}
                {u.endDate ? ` to ${fmtDate(u.endDate)}` : ", still rolling out"})
              </li>
            ))}
            {o.annotations.map((a, i) => (
              <li key={`a${i}`}>
                {fmtDate(a.date)}: {a.label} <span className="text-muted-foreground">({a.kind})</span>
              </li>
            ))}
            {o.otherWork.map((w, i) => (
              <li key={`w${i}`}>
                {fmtDate(w.doneOn)}: other work — {w.title}
              </li>
            ))}
          </ul>
        </div>
      )}
      {outcome && <OutcomeSections outcome={outcome} divider />}
    </div>
  );
}

const SIGN = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}`);

/** A label over its value, for one window's reading. */
function Reading({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="text-sm tabular-nums [overflow-wrap:anywhere]">{value}</dd>
      {sub && <dd className="text-[11px] text-muted-foreground">{sub}</dd>}
    </div>
  );
}

/** One measure's reading: the verdict, the windows and what it was judged against. */
function OutcomeRow({ r }: { r: OutcomeOut["results"][number] }) {
  const o: Outcome = r.outcome;
  return (
    <div className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{o.label}</span>
        <Chip variant={verdictVariant(o.verdict)}>{OUTCOME_TEXT[o.verdict]}</Chip>
      </div>
      <p className="text-sm text-muted-foreground">{o.note}</p>
      {o.windows.some((w) => w.ready && w.after) && (
        <ul className="divide-y border-y">
          {o.windows.map((w) => (
            <li key={w.days} className="space-y-1 py-3">
              <div className="text-xs font-medium">{w.days} days</div>
              {w.ready && w.after ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-4">
                  <Reading label="Before → after" value={`${w.before.value ?? "—"} → ${w.after.value ?? "—"}`} sub={`${w.before.n}/${w.after.n} readings`} />
                  <Reading label="Change" value={SIGN(w.change)} />
                  <Reading label="Untouched keywords" value={SIGN(w.controlChange)} />
                  <Reading label="Beyond untouched" value={SIGN(w.adjusted)} />
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">{OUTCOME_TEXT[w.verdict]}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Source: {r.source ?? "the stored checks"}. Measured in {o.unit}. {o.control.kind === "none" ? `Nothing untouched to compare with: ${o.control.why}.` : `Compared with ${o.control.members} keywords nobody touched.`}
      </p>
    </div>
  );
}

function OutcomeSections({ outcome, divider = false }: { outcome: OutcomeOut; divider?: boolean }) {
  return (
    <div className={divider ? "space-y-3 border-t pt-3" : "space-y-3"}>
      <h4 className="text-sm font-semibold">Rankings, map and AI</h4>
      <div className="divide-y">
        {outcome.results.map((r) => (
          <OutcomeRow key={r.measure} r={r} />
        ))}
      </div>
      {outcome.subjectKeywords.length > 0 && <p className="text-xs text-muted-foreground">Read for: {outcome.subjectKeywords.join(", ")}.</p>}
    </div>
  );
}

function OutcomeCard({ outcome, item, gscNote, onClose }: { outcome: OutcomeOut; item: WorkItem; gscNote: string | null; onClose: () => void }) {
  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <div className="flex items-start justify-between gap-2">
        {gscNote ? <p className="text-sm text-muted-foreground">Search Console: {gscNote}</p> : <span />}
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <OutcomeSections outcome={outcome} />
      <GoogleLeads item={item} />
      {outcome.overlaps.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          <li className="font-medium text-foreground">Also near this day</li>
          {outcome.overlaps.slice(0, 8).map((e) => (
            <li key={e.id}>{fmtDate(e.day)}: {e.title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
