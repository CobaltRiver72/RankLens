// The buttons on one LinkMap suggestion or page change: Apply (where it maps to a kit field), Add to Work Plan, Dismiss.
// Apply and Add show what will change and wait for a second click; nothing changes before it. Dismiss hides it for good.

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { addProblem, applyPlan, stateOf, workInputOf, type Decision } from "@/lib/linkmap/decisions";
import { addDecisionToWorkPlan, applyBlock, applyDecision, dismissDecision } from "@/lib/linkmap/decisionsApp";
import { kindLabel } from "@/lib/work/types";
import { projectDomain } from "@/lib/projectDomain";
import { Button } from "@/components/ui/button";

const SAY = { added: "Added to the Work Plan", applied: "Applied to the link and its kit", dismissed: "Dismissed", approved: "Approved", rejected: "Rejected" } as const;

export function DecisionActions({ d }: { d: Decision }) {
  const rows = useLiveQuery(() => db.lmDecision.where("projectId").equals(d.projectId).toArray(), [d.projectId]) ?? [];
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(d.projectId).toArray(), [d.projectId]) ?? [];
  const project = useLiveQuery(() => db.project.get(d.projectId), [d.projectId]);
  const item = useLiveQuery(() => (d.itemId ? db.linkPlanItem.get(d.itemId) : undefined), [d.itemId]);
  const kit = useLiveQuery(() => (d.itemId ? db.placementKit.where("linkPlanItemId").equals(d.itemId).first() : undefined), [d.itemId]);
  const [ask, setAsk] = React.useState<"apply" | "add" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // page-role: the page the owner picks (no default).
  const [choice, setChoice] = React.useState<string | undefined>(undefined);
  const where = stateOf(d, rows, work);
  const st = where.state;
  const block = applyBlock(d, item, kit?.status === "sent", project ? (projectDomain(project) ?? undefined) : undefined);
  const plan = applyPlan(d, item);
  const w = workInputOf(d, { pageUrl: item?.targetPage }, { choice });
  const needs = addProblem(d, choice);

  async function run(f: () => Promise<{ refused?: string[] } | void>) {
    setBusy(true);
    setError(null);
    try {
      const r = await f();
      if (r && r.refused?.length) setError(r.refused.join(" "));
      else setAsk(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (where.coveredBy === "site-plan") return <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Covered by the site plan's redirect for this address: one redirect, one work item.</p>;
  if (st !== "pending") return <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">{SAY[st]}.</p>;
  return (
    <div className="mt-1.5 space-y-1.5">
      {d.stale && <p className="text-[11px] text-amber-700">Out of date: the record changed since this was scored. Score again before acting on it.</p>}
      {!d.stale && !d.current && d.apply.length > 0 && <p className="text-[11px] text-muted-foreground">Can't tell if it is still current, so it can be added but not applied: score again to apply it.</p>}
      {d.changeType === "page-role" && (
        <fieldset className="space-y-0.5 text-[11px]">
          <legend className="text-muted-foreground">Which page should rank first? (your choice; nothing is preselected)</legend>
          {(d.options ?? []).map((o) => (
            <label key={o.page} className="flex items-start gap-1.5 [overflow-wrap:anywhere]">
              <input type="radio" name={`role-${d.key}`} className="mt-0.5" checked={choice === o.page} onChange={() => setChoice(o.page)} />
              <span>
                {o.label}
                {o.label !== o.page && <span className="block text-muted-foreground">{o.page}</span>}
              </span>
            </label>
          ))}
          {!d.options?.length && <p className="text-muted-foreground">LinkMap gave no pages of this site to choose from.</p>}
        </fieldset>
      )}
      <div className="flex flex-wrap gap-1.5">
        {d.apply.length > 0 && (
          <Button size="sm" variant="outline" disabled={busy || !!block} title={block ?? ""} onClick={() => setAsk(ask === "apply" ? null : "apply")}>
            Apply
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy || d.stale || !!needs} title={needs ?? ""} onClick={() => setAsk(ask === "add" ? null : "add")}>
          Add to Work Plan
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => dismissDecision(d))}>
          Dismiss
        </Button>
      </div>
      {d.apply.length > 0 && block && !d.stale && <p className="text-[11px] text-muted-foreground">{block}</p>}
      {ask === "apply" && !block && (
        <div className="space-y-1 rounded-md border bg-background p-2 text-xs">
          <p className="font-medium">This will change{kit ? " the planned link and its kit" : " the planned link"}:</p>
          <ul className="space-y-0.5">
            {plan.map((p) => (
              <li key={p.field} className="[overflow-wrap:anywhere]">
                {p.label}: <span className="text-muted-foreground">{p.from || "(empty)"}</span> → <strong>{p.to}</strong>
              </li>
            ))}
          </ul>
          {kit && <p className="text-muted-foreground">The kit's checks run first; a ready kit goes back to draft.</p>}
          <div className="flex gap-1.5">
            <Button size="sm" disabled={busy} onClick={() => void run(() => applyDecision(d))}>
              {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, apply
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {ask === "add" && (
        <div className="space-y-1 rounded-md border bg-background p-2 text-xs">
          <p className="font-medium">This adds one item to the Work Plan (this month, planned){d.draft ? ", with LinkMap's draft in its notes" : ""}:</p>
          <p className="[overflow-wrap:anywhere]">
            {w.title}
            <span className="block text-muted-foreground">
              {kindLabel(w.kind)}
              {w.subjectValue ? ` · ${w.subjectValue}` : ""}
              {w.keyword ? ` · keyword: ${w.keyword}` : ""} · from LinkMap
            </span>
          </p>
          <div className="flex gap-1.5">
            <Button size="sm" disabled={busy} onClick={() => void run(() => addDecisionToWorkPlan(d, item, choice).then(() => undefined))}>
              {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, add it
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && <p className="text-[11px] text-rose-600 [overflow-wrap:anywhere]">{error}</p>}
    </div>
  );
}
