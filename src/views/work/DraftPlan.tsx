// ---------------------------------------------------------------------------
// "Draft next month" (roadmap §3.4; lib/work/plan.ts): proposes a month's Work
// Plan from the last 28 settled Search Console days against the 28 before, the
// open issues and the drop alerts, each item with the reason and the numbers.
// Nothing is written until the operator ticks what they want and presses Add:
// then they become ordinary planned items (with the reason in their notes).
// Reads on request; never writes on its own.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { clientSearchData } from "@/lib/gsc/clientSearchData";
import { liveStatus } from "@/lib/gsc/live";
import { usableRange } from "@/lib/gsc/coverage";
import { addDays, isoDay } from "@/lib/placement/results";
import { addWork, horizonMonths, monthLabel } from "@/lib/work/store";
import { draftPlan, needsPage, type DraftItem, type PlanDraft, type QueryRow } from "@/lib/work/plan";
import { kindLabel } from "@/lib/work/types";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { isLockedWorkKind } from "@/lib/onboarding/lock";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";

export function DraftPlan({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  // Tracking first: while the client's tracking is not ready, drafts of site, Business Profile and link work cannot be added.
  const tracking = useTrackingLock(projectId);
  const blocked = (d: { kind: string }) => tracking.locked && isLockedWorkKind(d.kind);
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(projectId).toArray(), [projectId]);
  const issues = useLiveQuery(() => db.issue.where("projectId").equals(projectId).toArray(), [projectId]);
  const months = React.useMemo(() => horizonMonths(3), []);
  const [month, setMonth] = React.useState(months[1] ?? months[0]);
  const [plan, setPlan] = React.useState<PlanDraft | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [added, setAdded] = React.useState<number | null>(null);
  const [showSkipped, setShowSkipped] = React.useState(false);

  async function read() {
    if (!project || !work || !issues) return;
    setLoading(true);
    setError(null);
    setAdded(null);
    try {
      const today = isoDay(Date.now());
      // The last 28 days the stored, synced history covers (lib/gsc/coverage.ts).
      const range = usableRange((await liveStatus(true)).byProject.get(projectId), today);
      const end = range.ok ? range.to : addDays(today, -3);
      const start = addDays(end, -27);
      const prevEnd = addDays(start, -1);
      const prevStart = addDays(prevEnd, -27);
      let pagesNow: { page: string; clicks: number; impressions: number; position: number }[] = [];
      let pagesPrev: typeof pagesNow = [];
      let queries: QueryRow[] = [];
      let alerts: { kind: string; severity?: string; title: string; detail?: string }[] = [];
      let note: string | null = null;
      try {
        if (!range.ok) throw new Error(range.reason);
        if (prevStart < range.from) throw new Error("The stored Search Console history doesn't cover the 56 days compared yet.");
        const sc = clientSearchData(project);
        pagesNow = await sc.pages(start, end);
        pagesPrev = await sc.pages(prevStart, prevEnd);
        queries = await sc.queries(start, end, "impressions");
        // Which page ranks for each keyword that could become a draft (the same test the draft uses); the
        // rest are marked as not looked up, so "no page" is never guessed for them.
        const candidates = queries.filter(needsPage).slice(0, 30);
        for (const k of queries) k.lookedUp = candidates.includes(k) || !needsPage(k);
        for (const k of candidates) k.page = await sc.pageFor(start, end, k.query);
        const a = await fetch(`/api/gsc/alerts?client=${encodeURIComponent(projectId)}`, { cache: "no-store" });
        if (a.ok) alerts = ((await a.json()) as { alerts?: typeof alerts }).alerts ?? [];
      } catch (e) {
        note = `${e instanceof Error && e.message === "not-connected" ? "This client isn't connected to Search Console (connect it on Imports)." : e instanceof Error ? e.message : String(e)} Only issues, alerts and the monthly report can be drafted.`;
        pagesNow = [];
        pagesPrev = [];
        queries = [];
      }
      const result = draftPlan({
        month,
        today,
        periodLabel: `${start} to ${end} vs the 28 days before (${prevStart} to ${prevEnd})`,
        pagesNow,
        pagesPrev,
        queriesNow: queries,
        issues: issues.map((i) => ({ id: i.id, title: i.title, severity: i.severity, status: i.status, url: i.url, category: i.category, linkedWorkItemIds: i.linkedWorkItemIds })),
        work,
        alerts,
      });
      if (note) result.notes.unshift(note);
      setPlan(result);
      setPicked(new Set(result.drafts.filter((d) => !blocked(d)).map((d) => d.dedupeKey)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  const [adding, setAdding] = React.useState(false);
  async function addPicked() {
    if (!plan || adding) return;
    setAdding(true);
    setError(null);
    let done = 0;
    try {
      const chosen = plan.drafts.filter((d) => picked.has(d.dedupeKey) && !blocked(d));
      for (const d of chosen) {
        // Once per draft, even after a double click or from another tab.
        const exists = await db.workItem.where("projectId").equals(projectId).filter((w) => w.dedupeKey === d.dedupeKey).count();
        if (!exists) await addWork({ projectId, kind: d.kind, title: d.title, subjectKind: d.subjectKind, subjectValue: d.subjectValue, priority: d.priority, plannedFor: plan.month, notes: d.reason, evidence: d.evidence, dedupeKey: d.dedupeKey });
        done++;
      }
      setAdded(done);
      setPlan(null);
    } catch (e) {
      setError(`Added ${done} before an error: ${e instanceof Error ? e.message : String(e)}. Press Add again to finish; nothing is added twice.`);
    } finally {
      setAdding(false);
    }
  }
  // A draft is for the month it was drafted for: changing the month asks for a new draft.
  React.useEffect(() => {
    setPlan(null);
    setAdded(null);
  }, [month]);

  const toggle = (d: DraftItem) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(d.dedupeKey)) n.delete(d.dedupeKey);
      else n.add(d.dedupeKey);
      return n;
    });

  return (
    <section className="space-y-3 border-t pt-3" aria-label="Draft a monthly plan">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">Draft a monthly plan</h4>
          <p className="text-xs text-muted-foreground">Proposals from the last 28 days of Search Console, the open issues and the alerts. Nothing is added until you tick it and press Add.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="For">
            <Select id="dp-month" size="sm" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Button size="sm" variant={plan ? "outline" : "default"} onClick={() => void read()} disabled={loading || !project || !work || !issues}>
            {loading && <Loader2 className="animate-spin" aria-hidden />}
            {plan ? "Draft again" : "Draft"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {added !== null && (
        <Note tone="good">
          Added {added} item{added === 1 ? "" : "s"} to {monthLabel(month)}. They are ordinary planned items now: edit, move or drop them.
        </Note>
      )}
      {plan && (
        <div className="space-y-3">
          {plan.notes.map((n, i) => (
            <Note key={i} tone="neutral">
              {n}
            </Note>
          ))}
          {plan.drafts.length > 0 && (
            <ul className="divide-y border-y">
              {plan.drafts.map((d) => (
                <li key={d.dedupeKey} className="py-3">
                  <CheckRow
                    checked={picked.has(d.dedupeKey) && !blocked(d)}
                    disabled={blocked(d)}
                    onChange={() => toggle(d)}
                    label={
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{d.title}</span>
                        <Chip variant={d.priority === "high" ? "warning" : "neutral"}>{d.priority === "high" ? "High" : d.priority === "medium" ? "Medium" : "Low"}</Chip>
                        <span className="text-xs text-muted-foreground">{kindLabel(d.kind)}{blocked(d) ? " · after setup" : ""}</span>
                      </span>
                    }
                    help={
                      <>
                        {d.reason}
                        {d.subjectValue && <span className="mt-0.5 block truncate">{d.subjectValue}</span>}
                      </>
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void addPicked()} disabled={picked.size === 0 || adding}>
              {adding ? "Adding…" : `Add ${picked.size} to ${monthLabel(plan.month)}`}
            </Button>
            <span className="text-xs text-muted-foreground">
              Read {plan.read.pages} pages, {plan.read.queries} keywords, {plan.read.openIssues} open issues, {plan.read.alerts} alerts.
            </span>
            {plan.skipped.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setShowSkipped((v) => !v)}>
                {showSkipped ? "Hide" : "Show"} {plan.skipped.length} skipped
              </Button>
            )}
          </div>
          {showSkipped && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {plan.skipped.map((s, i) => (
                <li key={i}>
                  <span className="font-medium text-foreground">{s.title}</span> — {s.why}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
