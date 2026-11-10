import {packageRequest} from '@/lib/packages/client';
import {packagePlan} from '@/lib/packages/model';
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
import { addWork, horizonMonths, monthLabel } from "@/lib/work/store";
import { type DraftItem, type PlanDraft } from "@/lib/work/plan";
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
      const pkg=await packageRequest('/api/client-package?'+new URLSearchParams({client:projectId,month}));
      const scoped=packagePlan(pkg,month,work);
      const result:PlanDraft={month,drafts:scoped.drafts.filter(d=>!d.existingId).map(d=>({kind:d.kind,title:d.line,subjectKind:'site',priority:'medium',plannedFor:month,reason:`${pkg.packageName}: ${d.quantity} ${d.unit}.`,evidence:`package:${pkg.packageId}`,signal:'recurring',dedupeKey:d.dedupeKey,score:0,packageId:pkg.packageId,packageQuantity:d.quantity,packageUnit:d.unit})),skipped:scoped.drafts.filter(d=>d.existingId).map(d=>({title:d.title,signal:'recurring',why:'Existing work is already saved for this allowance.'})),notes:scoped.warnings,read:{pages:0,queries:0,openIssues:0,alerts:0}};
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
      const pkg=await packageRequest('/api/client-package?'+new URLSearchParams({client:projectId,month:plan.month}));
      const fresh=packagePlan(pkg,plan.month,await db.workItem.where('projectId').equals(projectId).toArray());
      const chosen = plan.drafts.filter((d) => picked.has(d.dedupeKey) && !blocked(d));
      for (const d of chosen) {
        const allowed=fresh.drafts.find(a=>a.dedupeKey===d.dedupeKey);if(!allowed||allowed.quantity!==d.packageQuantity||allowed.unit!==d.packageUnit)throw Error('The package changed. Draft this month again before adding work.');if(allowed.existingId)continue;
        // Once per draft, even after a double click or from another tab.
        const exists = await db.workItem.where("projectId").equals(projectId).filter((w) => w.dedupeKey === d.dedupeKey).count();
        if (!exists) await addWork({ projectId, kind: d.kind, title: d.title, subjectKind: d.subjectKind, subjectValue: d.subjectValue, priority: d.priority, plannedFor: plan.month, notes: d.reason, evidence: d.evidence, dedupeKey: d.dedupeKey,source:'client-package',planStatus:'proposed',packageId:d.packageId,packageQuantity:d.packageQuantity,packageUnit:d.packageUnit });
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
          <p className="text-xs text-muted-foreground">Proposals from the saved package allowances. Pick which proposals to add.</p>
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
