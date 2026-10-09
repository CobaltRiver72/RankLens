// The day the SEO work began, in Client → Business. Saving it is what makes the server write the client's baseline: a locked copy of every number
// (Search Console, rankings, map grid, AI answers, reviews, links) as of that day, so a report can show where the client started and where they are now.
// A date in the past is fine: the baseline uses what was stored on or nearest after that day and says which day each number really comes from.

import * as React from "react";
import { Loader2, Lock } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { baselineOf, baselineWrite, type BaselineMeta, type StoredBaseline } from "@/lib/reports/client";
import { isStartDay, startPatch, startedDay } from "@/lib/report/startDate";

const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function StartDate({ project }: { project: Project }) {
  const day = startedDay(project);
  const [info, setInfo] = React.useState<{ baseline: StoredBaseline | null; history: BaselineMeta[] } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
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
    void load();
  }, [load, day]);

  const today = new Date().toISOString().slice(0, 10);
  async function change(v: string) {
    if (v && !isStartDay(v)) return;
    if (v && info?.baseline && info.baseline.startedOn !== v && !window.confirm("Changing the start date writes a new starting point. The old one is kept and marked replaced.")) return;
    await db.project.update(project.id, startPatch(v));
    setNote(v ? "Saved. The starting point is written within a few minutes, or press the button." : "Cleared. The earlier starting point is kept.");
  }
  async function writeNow() {
    setBusy(true);
    setNote(null);
    try {
      const r = await baselineWrite(project.id);
      setNote(r.created ? "The starting point is written and locked." : "The starting point for this date was already written.");
      await load();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setNote(/no start date/i.test(m) ? "The date hasn't reached the server yet: wait a few seconds and press the button again." : m);
    } finally {
      setBusy(false);
    }
  }

  const b = info?.baseline ?? null;
  const locked = !!b && b.startedOn === day;
  const replaced = (info?.history ?? []).filter((h) => h.status === "replaced");
  return (
    <div className="mb-4 space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Project start date</span>
          <input type="date" max={today} value={day} onChange={(e) => void change(e.target.value)} aria-label="Project start date" className="h-9 rounded-md border bg-background px-2 text-sm" />
        </label>
        {day && !locked && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void writeNow()}>
            {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Write the starting point now
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        The day the SEO work began. RankLens keeps a locked copy of where the client stood that day (Search Console, rankings, the map, AI answers, reviews, links) so reports can show where you started and where you are now. A date in the past is fine: it uses what was stored on or just after that day.
      </p>
      {locked && b && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs">
          <Lock className="h-3 w-3" />
          <span>
            Starting point locked on {when(b.takenAt)} for {longDay(b.startedOn)}. It never changes.
            {b.snapshot.gaps.length ? ` Not available for that day: ${b.snapshot.gaps.length === 1 ? "one thing" : `${b.snapshot.gaps.length} things`} (see Reports → Since we started).` : ""}
          </span>
        </p>
      )}
      {replaced.length > 0 && <p className="text-xs text-muted-foreground">{replaced.length} earlier starting point{replaced.length === 1 ? "" : "s"} kept: {replaced.map((h) => longDay(h.startedOn)).join(", ")}.</p>}
      {note && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
    </div>
  );
}
