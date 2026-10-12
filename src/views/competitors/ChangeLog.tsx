// The "What changed" tab (handoff item D): the SERP change log, day by day since the project started.
// Each change is a dated note to review: a note, "reviewed", and what was done about it. A day many keywords moved on
// is one "probable Google update", which can be logged as an annotation (kind algorithm-update).
// The changes are read on the server from the stored checks; the notes are kept there too (never in the vault).

import * as React from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { isStartDay, startPatch, startedDay } from "@/lib/report/startDate";
import { changeLog, saveChangeNote, type ChangeDay, type ChangeEventRow, type ChangeReview } from "@/lib/market/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dateInput = (ms: number | undefined | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : "");

const SEVERITY: Record<ChangeEventRow["severity"], string> = {
  high: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100",
  normal: "border-border bg-background",
  info: "border-border bg-muted/40 text-muted-foreground",
};

/** A note, reviewed and "what we did" for a change or a day. */
function ReviewForm({ projectId, id, review, onSaved, children }: { projectId: string; id: string; review?: ChangeReview; onSaved: (r: ChangeReview) => void; children?: React.ReactNode }) {
  const [note, setNote] = React.useState(review?.note ?? "");
  const [action, setAction] = React.useState(review?.action ?? "");
  const [reviewed, setReviewed] = React.useState(!!review?.reviewedAt);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const dirty = note !== (review?.note ?? "") || action !== (review?.action ?? "") || reviewed !== !!review?.reviewedAt;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await saveChangeNote(projectId, id, { note, action, reviewed }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 space-y-1.5 text-xs">
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Your note on this change" className="w-full rounded-md border bg-background px-2 py-1.5" aria-label="Note" />
      <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="What we did about it, e.g. changed the page to a blog layout" className="h-8 w-full rounded-md border bg-background px-2" aria-label="Action taken" />
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" className="h-4 w-4" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /> Reviewed
        </label>
        <Button size="sm" variant="outline" onClick={() => void save()} disabled={!dirty || busy}>
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : "Save"}
        </Button>
        {children}
        {review?.reviewedAt && !dirty && <span className="text-emerald-700 dark:text-emerald-300">Reviewed {new Date(review.reviewedAt).toLocaleDateString()}</span>}
        {error && <span className="text-rose-600">{error}</span>}
      </div>
    </div>
  );
}

function EventRow({ projectId, e, onSaved }: { projectId: string; e: ChangeEventRow; onSaved: (id: string, r: ChangeReview) => void }) {
  const [open, setOpen] = React.useState(false);
  const r = e.review;
  return (
    <li className={cn("rounded-md border p-2 text-sm", SEVERITY[e.severity])}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="min-w-0 max-w-full truncate rounded bg-background/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground" title={e.keyword}>
          {e.keyword}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {r?.reviewedAt && <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Reviewed" />}
          <button type="button" onClick={() => setOpen((o) => !o)} className="text-xs underline-offset-2 hover:underline" aria-expanded={open}>
            {open ? "Close" : r?.note || r?.action ? "Notes" : "Review"}
          </button>
        </span>
      </div>
      <p className="mt-1 [overflow-wrap:anywhere]">{e.summary}</p>
      {!open && (r?.note || r?.action) && (
        <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {r.note}
          {r.action ? ` — Done: ${r.action}` : ""}
        </p>
      )}
      {open && <ReviewForm projectId={projectId} id={e.id} review={r} onSaved={(x) => onSaved(e.id, x)} />}
    </li>
  );
}

function DayCard({ projectId, day, onSaved, onLogged }: { projectId: string; day: ChangeDay; onSaved: (id: string, r: ChangeReview) => void; onLogged: (dayId: string, annotationId: string) => void }) {
  const [open, setOpen] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const high = day.events.filter((e) => e.severity === "high").length;
  const logged = day.review?.annotationId;
  async function logAsUpdate() {
    setBusy(true);
    setError(null);
    try {
      // One annotation per day, whatever happens next: when the server save below failed the button stayed, and each retry
      // added another copy of the same annotation.
      const id = `serp-update-${projectId}-${day.id}`;
      await db.annotation.put({ id, projectId, date: day.day, kind: "algorithm-update", label: `Possible Google update: the results changed on ${day.keywordsChanged} of ${day.keywordsChecked} keywords`, createdAt: Date.now(), updatedAt: Date.now() });
      const r = await saveChangeNote(projectId, day.id, { annotationId: id });
      onSaved(day.id, r);
      onLogged(day.id, id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={cn("rounded-xl border bg-card p-4 shadow-soft", day.probableUpdate && "border-amber-400")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{dayLabel(day.day)}</h3>
        {day.probableUpdate && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
            <AlertTriangle className="h-3 w-3" aria-hidden /> Probable Google update: {day.keywordsChanged} of {day.keywordsChecked} keywords changed
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          {day.events.length} change{day.events.length === 1 ? "" : "s"}
          {high ? `, ${high} important` : ""}
        </span>
        {day.review?.reviewedAt && <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Reviewed" />}
        <button type="button" onClick={() => setOpen((o) => !o)} className="ml-auto text-xs underline-offset-2 hover:underline" aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {day.review?.note && !open && <p className="mt-1 text-xs text-muted-foreground">{day.review.note}</p>}
      {open && (
        <>
          <ul className="mt-2 space-y-1.5">
            {day.events.map((e) => (
              <EventRow key={e.id} projectId={projectId} e={e} onSaved={onSaved} />
            ))}
          </ul>
          <div className="mt-3 border-t pt-2">
            <p className="text-xs font-medium">The day as a whole</p>
            <ReviewForm projectId={projectId} id={day.id} review={day.review} onSaved={(r) => onSaved(day.id, r)}>
              {day.probableUpdate && !logged && (
                <Button size="sm" variant="outline" onClick={() => void logAsUpdate()} disabled={busy}>
                  Log as a Google update
                </Button>
              )}
              {logged && <span className="text-muted-foreground">Logged as a Google update annotation.</span>}
            </ReviewForm>
            {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
          </div>
        </>
      )}
    </section>
  );
}

export function ChangeLog({ project }: { project: Project }) {
  const [log, setLog] = React.useState<{ days: ChangeDay[]; firstCheckAt: number | null } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [keyword, setKeyword] = React.useState("");
  const [only, setOnly] = React.useState<"all" | "important" | "unreviewed">("all");

  React.useEffect(() => {
    let live = true;
    setLog(null);
    changeLog(project.id).then(
      (l) => live && setLog(l),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id]);

  const save = React.useCallback((id: string, r: ChangeReview) => {
    setLog((cur) => (cur ? { ...cur, days: cur.days.map((d) => (d.id === id ? { ...d, review: r } : { ...d, events: d.events.map((e) => (e.id === id ? { ...e, review: r } : e)) })) } : cur));
  }, []);

  const startDay = startedDay(project) || (log?.firstCheckAt ? dateInput(log.firstCheckAt) : "");
  const keywords = React.useMemo(() => [...new Set((log?.days ?? []).flatMap((d) => d.events.map((e) => e.keyword)))].sort(), [log]);
  const days = React.useMemo(() => {
    const out: ChangeDay[] = [];
    for (const d of log?.days ?? []) {
      if (startDay && d.day < startDay) continue;
      const events = d.events.filter((e) => (!keyword || e.keyword === keyword) && (only === "all" || (only === "important" ? e.severity === "high" : !e.review?.reviewedAt)));
      if (events.length) out.push({ ...d, events });
    }
    return out;
  }, [log, startDay, keyword, only]);

  async function setStart(v: string) {
    // The same rules as the Client page's start date. This date is the baseline Since, Year, Portfolio and the Timeline are measured
    // from, and it used to change with a keystroke here — clearing the box wiped it, a future date was accepted.
    if (v && !isStartDay(v)) return;
    const had = startedDay(project);
    if (had && v !== had && !window.confirm(v ? "Changing the project start date moves the starting point every report is measured from. Change it?" : "Clearing the project start date removes the starting point reports are measured from. Clear it?")) return;
    await db.project.update(project.id, startPatch(v));
  }

  if (error) return <p className="text-sm text-rose-600">{error}</p>;
  if (!log) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the change log…</p>;

  return (
    <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 rounded-xl border bg-card p-4 text-xs shadow-soft">
        <label className="flex flex-col gap-1">
          <span className="font-medium">Project started</span>
          <input type="date" max={new Date().toISOString().slice(0, 10)} value={startedDay(project)} placeholder={startDay} onChange={(e) => void setStart(e.target.value)} className="h-8 rounded-md border bg-background px-2" aria-label="Project start date" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">Keyword</span>
          <select value={keyword} onChange={(e) => setKeyword(e.target.value)} className="h-8 max-w-[14rem] rounded-md border bg-background px-2" aria-label="Keyword">
            <option value="">All keywords</option>
            {keywords.map((k) => (
              <option key={k} value={k}>
                {k.length > 40 ? `${k.slice(0, 40)}…` : k}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">Show</span>
          <select value={only} onChange={(e) => setOnly(e.target.value as typeof only)} className="h-8 rounded-md border bg-background px-2" aria-label="Which changes">
            <option value="all">All changes</option>
            <option value="important">Important only (page type, our moves)</option>
            <option value="unreviewed">Not reviewed yet</option>
          </select>
        </label>
        <p className="min-w-[14rem] flex-1 text-muted-foreground">
          Counting from {startDay ? dayLabel(startDay) : "the first check"}{startedDay(project) ? "" : " (set the date the work started to count from there)"}. Matching the kind of page Google ranks comes first: when the top 10 turns from directories to articles, the page's layout has to change.
        </p>
      </div>
      {days.length === 0 ? (
        <p className="text-sm text-muted-foreground">{log.days.length === 0 ? "No changes yet. The first daily checks set the baseline; changes appear from the second check on." : "Nothing matches these filters."}</p>
      ) : (
        days.map((d) => <DayCard key={d.id} projectId={project.id} day={d} onSaved={save} onLogged={() => {}} />)
      )}
    </div>
  );
}
