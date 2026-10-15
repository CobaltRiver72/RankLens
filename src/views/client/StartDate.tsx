// The day the SEO work began, in Client → Business. Saving it is what makes the server write the client's baseline: a locked copy of every number
// (Search Console, rankings, map grid, AI answers, reviews, links) as of that day, so a report can show where the client started and where they are now.
// A date in the past is fine: the baseline uses what was stored on or nearest after that day and says which day each number really comes from.
//
// It saves the moment the date changes (no Save bar), and says so. Changing a date that already has a starting point asks first, in the card.

import * as React from "react";
import { Loader2, Lock } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { baselineOf, baselineWrite, type BaselineMeta, type StoredBaseline } from "@/lib/reports/client";
import { isStartDay, startPatch, startedDay } from "@/lib/report/startDate";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";

type Say = { tone: "good" | "info" | "warning" | "bad"; text: string };

export function StartDate({ project }: { project: Project }) {
  const day = startedDay(project);
  const [info, setInfo] = React.useState<{ baseline: StoredBaseline | null; history: BaselineMeta[] } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<Say | null>(null);
  // A new date waiting for the "yes" (only when the client already has a starting point for another date).
  const [pending, setPending] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    try {
      const r = await baselineOf(project.id);
      setInfo({ baseline: r.baseline, history: r.history });
    } catch {
      setInfo(null);
    }
  }, [project.id]);
  React.useEffect(() => {
    setNote(null);
    setPending(null);
    void load();
  }, [load, day]);

  const today = new Date().toISOString().slice(0, 10);
  async function write(v: string) {
    try {
      await db.project.update(project.id, startPatch(v));
      setNote(
        v
          ? { tone: "good", text: "Saved. The starting point is written within a few minutes, or press the button." }
          : { tone: "info", text: "Cleared. The earlier starting point is kept." },
      );
    } catch {
      setNote({ tone: "bad", text: "Couldn't save the start date. Try again." });
    }
  }
  async function change(v: string) {
    if (v && !isStartDay(v)) return;
    if (v && info?.baseline && info.baseline.startedOn !== v) {
      setNote(null);
      setPending(v);
      return;
    }
    setPending(null);
    await write(v);
  }
  async function writeNow() {
    setBusy(true);
    setNote(null);
    try {
      const r = await baselineWrite(project.id);
      setNote({ tone: "good", text: r.created ? "The starting point is written and locked." : "The starting point for this date was already written." });
      await load();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setNote(
        /no start date/i.test(m)
          ? { tone: "warning", text: "The date hasn't reached the server yet. Wait a few seconds and press the button again." }
          : { tone: "bad", text: "Couldn't write the starting point. Try again in a minute." },
      );
    } finally {
      setBusy(false);
    }
  }

  const b = info?.baseline ?? null;
  const locked = !!b && b.startedOn === day;
  const replaced = (info?.history ?? []).filter((h) => h.status === "replaced");
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Project start date</h3>
      <div className="flex flex-wrap items-end gap-3">
        <Field
          label="Start date"
          help="Saves as soon as you change it. The day the SEO work began: RankLens keeps a locked copy of where the client stood that day (Search Console, rankings, the map, AI answers, reviews, links) so reports can show where you started and where you are now. A date in the past is fine."
          className="min-w-0 flex-1 basis-72"
        >
          <Input type="date" max={today} value={day} onChange={(e) => void change(e.target.value)} className="sm:w-48" />
        </Field>
        {day && !locked && (
          <Button variant="outline" disabled={busy} onClick={() => void writeNow()}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            Write the starting point now
          </Button>
        )}
      </div>
      {pending && (
        <Note
          tone="warning"
          actions={
            <>
              <Button
                size="sm"
                onClick={() => {
                  const v = pending;
                  setPending(null);
                  void write(v);
                }}
              >
                Yes, change to {fmtDate(pending)}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                Cancel
              </Button>
            </>
          }
        >
          Changing the start date writes a new starting point. The old one is kept and marked replaced.
        </Note>
      )}
      {locked && b && (
        <Note tone="good">
          <Lock className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
          Starting point locked on {fmtDateTime(b.takenAt)} for {fmtDate(b.startedOn)}. It never changes.
          {b.snapshot.gaps.length ? ` Not available for that day: ${b.snapshot.gaps.length === 1 ? "one thing" : `${b.snapshot.gaps.length} things`} (see Reports → Since we started).` : ""}
        </Note>
      )}
      {replaced.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {replaced.length} earlier starting point{replaced.length === 1 ? "" : "s"} kept: {replaced.map((h) => fmtDate(h.startedOn)).join(", ")}.
        </p>
      )}
      {note && <Note tone={note.tone}>{note.text}</Note>}
    </Card>
  );
}
