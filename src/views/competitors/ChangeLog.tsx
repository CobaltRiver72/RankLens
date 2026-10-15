// The "What changed" tab (handoff item D): the SERP change log, day by day since the project started.
// Each change is a dated note to review: a note, "reviewed", and what was done about it. A day many keywords moved on
// is one "probable Google update", which can be logged as an annotation (kind algorithm-update).
// The changes are read on the server from the stored checks; the notes are kept there too (never in the vault).

import * as React from "react";
import { AlertTriangle, CheckCircle2, History, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { isStartDay, startPatch, startedDay } from "@/lib/report/startDate";
import { changeLog, saveChangeNote, type ChangeDay, type ChangeEventRow, type ChangeReview } from "@/lib/market/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { Textarea } from "@/components/ui/textarea";
import { Toolbar } from "@/components/ui/toolbar";
import { EmptyState } from "@/components/EmptyState";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

const dateInput = (ms: number | undefined | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : "");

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
    <div className="mt-3 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Your note">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Your note on this change" />
        </Field>
        <Field label="What we did about it">
          <Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. changed the page to a blog layout" />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CheckRow checked={reviewed} onChange={setReviewed} label="Reviewed" />
        <Button size="sm" onClick={() => void save()} disabled={!dirty || busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Save
        </Button>
        {children}
        {review?.reviewedAt && !dirty && <span className="text-xs text-good">Reviewed {fmtDateTime(review.reviewedAt)}</span>}
      </div>
      {error && <Note tone="bad">Couldn't save that. Try again. ({error})</Note>}
    </div>
  );
}

function EventRow({ projectId, e, onSaved }: { projectId: string; e: ChangeEventRow; onSaved: (id: string, r: ChangeReview) => void }) {
  const [open, setOpen] = React.useState(false);
  const r = e.review;
  return (
    <li className="py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Chip variant="tag" className="max-w-full" title={e.keyword}>
          {e.keyword}
        </Chip>
        {e.severity === "high" && <Chip variant="bad">Important</Chip>}
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {r?.reviewedAt && <CheckCircle2 className="h-4 w-4 text-good" aria-label="Reviewed" />}
          <Button type="button" variant="ghost" size="xs" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Close" : r?.note || r?.action ? "Notes" : "Review"}
          </Button>
        </span>
      </div>
      <p className={cn("mt-1 [overflow-wrap:anywhere]", e.severity === "info" && "text-muted-foreground")}>{e.summary}</p>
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
    <Card className={cn("p-4", day.probableUpdate && "border-warning/50")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{fmtDate(day.day)}</h3>
        {day.probableUpdate && (
          <Chip variant="warning">
            <AlertTriangle className="h-3 w-3" aria-hidden /> Probable Google update: {day.keywordsChanged} of {day.keywordsChecked} keywords changed
          </Chip>
        )}
        <span className="text-xs text-muted-foreground">
          {day.events.length} change{day.events.length === 1 ? "" : "s"}
          {high ? `, ${high} important` : ""}
        </span>
        {day.review?.reviewedAt && <CheckCircle2 className="h-4 w-4 text-good" aria-label="Reviewed" />}
        <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </Button>
      </div>
      {day.review?.note && !open && <p className="mt-1 text-xs text-muted-foreground">{day.review.note}</p>}
      {open && (
        <div className="mt-3 space-y-3">
          <ul className="divide-y">
            {day.events.map((e) => (
              <EventRow key={e.id} projectId={projectId} e={e} onSaved={onSaved} />
            ))}
          </ul>
          <div className="border-t pt-3">
            <p className="text-sm font-medium">The day as a whole</p>
            <ReviewForm projectId={projectId} id={day.id} review={day.review} onSaved={(r) => onSaved(day.id, r)}>
              {day.probableUpdate && !logged && (
                <Button size="sm" variant="outline" onClick={() => void logAsUpdate()} disabled={busy}>
                  Log as a Google update
                </Button>
              )}
              {logged && <span className="text-xs text-muted-foreground">Logged as a Google update annotation.</span>}
            </ReviewForm>
            {error && (
              <Note tone="bad" className="mt-3">
                Couldn't log that. Try again. ({error})
              </Note>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export function ChangeLog({ project }: { project: Project }) {
  const [log, setLog] = React.useState<{ days: ChangeDay[]; firstCheckAt: number | null } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [keyword, setKeyword] = React.useState("");
  const [only, setOnly] = React.useState<"all" | "important" | "unreviewed">("all");
  const current = startedDay(project);
  const [draft, setDraft] = React.useState(current);
  const [startError, setStartError] = React.useState<string | null>(null);
  React.useEffect(() => setDraft(current), [current]);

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

  const startDay = current || (log?.firstCheckAt ? dateInput(log.firstCheckAt) : "");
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

  async function applyStart() {
    // The same rules as the Client page's start date. This date is the baseline Since, Year, Portfolio and the Timeline are measured
    // from, and it used to change with a keystroke here — clearing the box wiped it, a future date was accepted.
    setStartError(null);
    if (draft && !isStartDay(draft)) {
      setStartError("Pick a real date in the past.");
      return;
    }
    try {
      await db.project.update(project.id, startPatch(draft));
    } catch (e) {
      setStartError(e instanceof Error ? e.message : String(e));
    }
  }

  if (error) return <Note tone="bad">The change log couldn't be read. Reload to try again. ({error})</Note>;
  if (!log) return <TableFrame rows={0} loading>{null}</TableFrame>;

  const startChanged = draft !== current;
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Toolbar
          left={
            <>
              <Segmented<"all" | "important" | "unreviewed">
                value={only}
                onChange={setOnly}
                size="default"
                label="Which changes"
                options={[
                  { value: "all", label: "All changes" },
                  { value: "important", label: "Important", title: "Page type, our moves" },
                  { value: "unreviewed", label: "Not reviewed" },
                ]}
              />
              <Select value={keyword} onChange={(e) => setKeyword(e.target.value)} aria-label="Keyword" className="max-w-[14rem]">
                <option value="">All keywords</option>
                {keywords.map((k) => (
                  <option key={k} value={k}>
                    {k.length > 40 ? `${k.slice(0, 40)}…` : k}
                  </option>
                ))}
              </Select>
            </>
          }
          right={
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Project started" error={startError ?? undefined}>
                <Input type="date" max={new Date().toISOString().slice(0, 10)} value={draft} onChange={(e) => setDraft(e.target.value)} className="w-auto" />
              </Field>
              {startChanged &&
                (current ? (
                  <ConfirmCost label={draft ? "Change start date" : "Clear start date"} variant="outline" onConfirm={applyStart} />
                ) : (
                  <Button variant="outline" onClick={() => void applyStart()}>
                    Set start date
                  </Button>
                ))}
            </div>
          }
        />
        <p className="text-xs text-muted-foreground">
          Counting from {startDay ? fmtDate(startDay) : "the first check"}
          {current ? "" : " (set the date the work started to count from there)"}. Matching the kind of page Google ranks comes first: when the top 10 turns from directories to articles, the page's layout has to change.
          {startChanged && current ? " Changing the start date moves the starting point every report is measured from." : ""}
        </p>
      </div>
      {days.length === 0 ? (
        log.days.length === 0 ? (
          <EmptyState icon={History} title="No changes yet" description="The first daily checks set the baseline; changes appear from the second check on." />
        ) : (
          <p className="text-sm text-muted-foreground">Nothing matches these filters.</p>
        )
      ) : (
        <div className="space-y-3">
          {days.map((d) => (
            <DayCard key={d.id} projectId={project.id} day={d} onSaved={save} onLogged={() => {}} />
          ))}
        </div>
      )}
    </div>
  );
}
