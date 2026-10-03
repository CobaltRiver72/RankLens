// ---------------------------------------------------------------------------
// The client's Google check schedule, in the Tracked keywords panel
// (docs/COMPETITOR-PLAN.md, Phase 1; rules in lib/rank/schedule.ts).
//
// Off until someone switches it on. Before a change that spends more is saved,
// the cost over 30 days is shown and a second click confirms it. "Check now"
// shows what is due and its cost first, too.
// ---------------------------------------------------------------------------

import * as React from "react";
import { CalendarClock, Loader2 } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { CADENCE_LABEL, DEFAULT_RANK_SCHEDULE, monthlyCost, normalizeSchedule, type RankCadence, type RankSchedule } from "@/lib/rank/schedule";
import { SERP_DEPTHS } from "@/lib/serp/depth";
import { duePreview, runChecksNow, scheduleStatus, type ScheduleStatus } from "@/lib/market/client";
import { Button } from "@/components/ui/button";

const CADENCES: RankCadence[] = ["off", "daily", "weekly", "monthly", "custom"];
const DEPTHS = [10, 20, ...SERP_DEPTHS.filter((d) => d > 20)];
// Small sums keep their digits: three checks at top 20 are $0.0036, never "$0.00".
const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`);
const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export function ScheduleControl({ project, keywords, onChecked }: { project: Project; keywords: readonly TrackedKeyword[]; onChecked: () => void }) {
  const saved = project.rankSchedule ?? { cadence: "off" as const };
  const [draft, setDraft] = React.useState<RankSchedule>(saved.cadence === "off" ? { ...DEFAULT_RANK_SCHEDULE, cadence: "off" } : saved);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ScheduleStatus | null>(null);
  const [due, setDue] = React.useState<{ due: number; costUsd: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);

  const savedKey = JSON.stringify(project.rankSchedule ?? null);
  React.useEffect(() => {
    setDraft(project.rankSchedule && project.rankSchedule.cadence !== "off" ? project.rankSchedule : { ...DEFAULT_RANK_SCHEDULE, cadence: "off" });
    setConfirming(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  React.useEffect(() => {
    void scheduleStatus().then(setStatus, () => setStatus(null));
  }, [savedKey]);

  const now = monthlyCost(project, keywords);
  let next: ReturnType<typeof monthlyCost> | null = null;
  let invalid: string | null = null;
  try {
    next = monthlyCost({ rankSchedule: normalizeSchedule(draft) }, keywords);
  } catch (e) {
    invalid = e instanceof Error ? e.message : String(e);
  }
  const changed = JSON.stringify(draft) !== JSON.stringify(saved.cadence === "off" ? { ...DEFAULT_RANK_SCHEDULE, cadence: "off" } : saved) && !(draft.cadence === "off" && saved.cadence === "off");
  const spendsMore = !!next && next.usd > now.usd;

  async function save() {
    if (!next || invalid) return;
    if (spendsMore && !confirming) {
      setConfirming(true);
      return;
    }
    setError(null);
    try {
      await db.project.update(project.id, { rankSchedule: normalizeSchedule(draft), updatedAt: Date.now() });
      setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function checkNow() {
    setError(null);
    setNote(null);
    try {
      if (!due) {
        setDue(await duePreview(project.id));
        return;
      }
      setBusy(true);
      const run = await runChecksNow(project.id);
      setDue(null);
      setNote(run ? `Checked ${run.checked} keyword${run.checked === 1 ? "" : "s"} (${money(run.costUsd)})${run.stopped ? `; stopped: ${run.stopped}` : ""}${run.error ? `; ${run.error}` : ""}.` : "Done.");
      onChecked();
      void scheduleStatus().then(setStatus, () => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5 rounded-md border bg-background p-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        <span className="font-medium">Google checks</span>
        <label className="sr-only" htmlFor={`cad-${project.id}`}>
          How often
        </label>
        <select id={`cad-${project.id}`} value={draft.cadence} onChange={(e) => (setDraft((d) => ({ ...d, cadence: e.target.value as RankCadence, ...(e.target.value === "custom" && !d.everyDays ? { everyDays: 3 } : {}) })), setConfirming(false))} className="h-8 rounded-md border bg-background px-2">
          {CADENCES.map((c) => (
            <option key={c} value={c}>
              {CADENCE_LABEL[c]}
            </option>
          ))}
        </select>
        {draft.cadence === "custom" && (
          <label className="flex items-center gap-1">
            every
            <input type="number" min={1} max={90} value={draft.everyDays ?? 3} onChange={(e) => (setDraft((d) => ({ ...d, everyDays: Number(e.target.value) })), setConfirming(false))} className="h-8 w-14 rounded-md border bg-background px-1.5" aria-label="Every how many days" />
            days
          </label>
        )}
        {draft.cadence !== "off" && (
          <>
            <label className="sr-only" htmlFor={`depth-${project.id}`}>
              Results read
            </label>
            <select id={`depth-${project.id}`} value={draft.depth ?? 20} onChange={(e) => (setDraft((d) => ({ ...d, depth: Number(e.target.value) })), setConfirming(false))} className="h-8 rounded-md border bg-background px-2">
              {DEPTHS.map((d) => (
                <option key={d} value={d}>
                  top {d}
                </option>
              ))}
            </select>
          </>
        )}
        {changed && (
          <Button size="sm" variant={confirming ? "default" : "outline"} onClick={() => void save()} disabled={!!invalid}>
            {confirming ? `Yes, spend about ${money(next?.usd ?? 0)} / 30 days` : "Save"}
          </Button>
        )}
        {confirming && (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        )}
        {saved.cadence !== "off" && !changed && (
          <Button size="sm" variant="outline" onClick={() => void checkNow()} disabled={busy}>
            {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {due ? (due.due ? `Check ${due.due} now (${money(due.costUsd)})` : "Nothing due") : "Check now…"}
          </Button>
        )}
      </div>
      <div className="text-muted-foreground">
        {invalid ? (
          <span className="text-rose-600">{invalid}</span>
        ) : next && draft.cadence !== "off" ? (
          <>
            About <strong className="text-foreground">{money(next.usd)}</strong> over 30 days for {next.keywords} keyword{next.keywords === 1 ? "" : "s"}
            {next.skipped ? `; ${next.skipped} without a location can't be checked` : ""}. Inside the server's daily DataForSEO limit.
          </>
        ) : (
          "Off: nothing is checked or spent on a schedule. Switch it on to track Google positions and competitors every day, week or month."
        )}
        {status?.lastRunAt ? ` Last run ${ago(status.lastRunAt)}${status.lastError ? ` — ${status.lastError.message}` : ""}.` : ""}
        {status && !status.dataforseo && !/DataForSEO key/.test(status.lastError?.message ?? "") ? " This server has no DataForSEO key." : ""}
      </div>
      {note && <div className="text-emerald-700 dark:text-emerald-300">{note}</div>}
      {error && <div className="text-rose-600">{error}</div>}
    </div>
  );
}
