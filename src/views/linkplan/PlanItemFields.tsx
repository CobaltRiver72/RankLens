// The Link Plan row's own plan: the month it counts in, the work item that tracks it, and what it points to (FIX 16).
// Moving a link to another month used to mean cancelling it and planning it again. Here it is one change, and it says what each month's budget
// looks like once the link has moved (the month it leaves gets the price back; the month it joins takes it). Nothing is deleted.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type LinkPlanItem } from "@/lib/db";
import { linkBudgetId, linkPlanTotals } from "@/lib/linkplan/model";
import { POINTS_TO, POINTS_TO_LABEL, pointsToOf, type PointsTo } from "@/lib/linkplan/gbpListing";
import { updateLinkPlanItem } from "@/lib/linkplan/store";
import { horizonMonths, monthLabel } from "@/lib/work/store";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { money } from "@/views/linkplan/PlanLinkForm";

/** One month's plan with this link in it (`inIt`) or out of it, read against that month's budget. */
function monthView(all: readonly LinkPlanItem[], item: LinkPlanItem, month: string, inIt: boolean, budget: { amount: number; currency: string } | undefined) {
  const rows = all.filter((i) => i.month === month && i.id !== item.id).concat(inIt ? [{ ...item, month }] : []);
  const t = linkPlanTotals(rows, budget?.currency);
  return { month, links: t.items, planned: t.planned, committed: t.committed, budget, left: budget ? budget.amount - t.committed : null, over: budget ? t.planned > budget.amount : false };
}

export function PlanItemFields({ item }: { item: LinkPlanItem }) {
  const [month, setMonth] = React.useState(item.month);
  const [workItemId, setWorkItemId] = React.useState(item.workItemId ?? "");
  const [pointsTo, setPointsTo] = React.useState<PointsTo>(pointsToOf(item));
  const [page, setPage] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    setMonth(item.month);
    setWorkItemId(item.workItemId ?? "");
    setPointsTo(pointsToOf(item));
    setPage("");
  }, [item.id, item.month, item.workItemId, item.pointsTo]);

  const all = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const budgets = useLiveQuery(async () => ({ from: await db.linkBudget.get(linkBudgetId(item.projectId, item.month)), to: await db.linkBudget.get(linkBudgetId(item.projectId, month)) }), [item.projectId, item.month, month]);
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const months = React.useMemo(() => [...new Set([...horizonMonths(6), item.month, month])].sort(), [item.month, month]);

  const moved = month !== item.month;
  const was = pointsToOf(item);
  const leavingListing = was === "listing" && pointsTo !== "listing";
  const dirty = moved || pointsTo !== was || workItemId !== (item.workItemId ?? "") || !!page.trim();
  const view = React.useMemo(() => {
    if (!moved || !all || !budgets) return null;
    return { from: monthView(all, item, item.month, false, budgets.from), to: monthView(all, item, month, true, budgets.to) };
  }, [moved, all, budgets, item, month]);
  const workOptions = (work ?? []).filter((w) => w.status !== "dropped").sort((a, b) => (b.plannedFor ?? "").localeCompare(a.plannedFor ?? "") || a.title.localeCompare(b.title));

  async function save() {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const patch: Partial<LinkPlanItem> = {};
      if (moved) patch.month = month;
      if (workItemId !== (item.workItemId ?? "")) patch.workItemId = workItemId || undefined;
      if (pointsTo !== was) patch.pointsTo = pointsTo;
      if (page.trim()) patch.targetPage = page.trim();
      await updateLinkPlanItem(item.id, patch);
      setSaved(true);
      setPage("");
    } catch (x) {
      setErr(`That wasn't saved (${x instanceof Error ? x.message : String(x)}).`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Month, work item and what it points to">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Month" help="The month this link counts in: its budget, its report. Moving it hands the price back to the month it leaves.">
          <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-full" aria-label="Month">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Work item" help="The Work Plan item that tracks this purchase.">
          <Select value={workItemId} onChange={(e) => setWorkItemId(e.target.value)} className="w-full" aria-label="Work item">
            <option value="">None</option>
            {workItemId && !workOptions.some((w) => w.id === workItemId) && <option value={workItemId}>{workItemId}</option>}
            {workOptions.map((w) => (
              <option key={w.id} value={w.id}>
                {w.title}
                {w.plannedFor ? ` · ${w.plannedFor}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Points to" help="A Google listing link aims at the client's own saved listing (Client → Location).">
          <Select value={pointsTo} onChange={(e) => setPointsTo(e.target.value as PointsTo)} className="w-full" aria-label="Points to">
            {POINTS_TO.map((k) => (
              <option key={k} value={k}>
                {POINTS_TO_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        {(leavingListing || (pointsTo === "both" && was === "listing")) && (
          <Field label="Website page" help="This link pointed to the Google listing: the website page it points to now.">
            <input className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-sm" value={page} onChange={(e) => setPage(e.target.value)} placeholder="https://example.com/page/" aria-label="Website page" />
          </Field>
        )}
      </div>
      {view && (
        <Note tone={view.to.over ? "warning" : "info"}>
          Moving from {monthLabel(view.from.month)} to {monthLabel(view.to.month)}: {monthLabel(view.from.month)} keeps {view.from.links} link{view.from.links === 1 ? "" : "s"}
          {view.from.budget ? `, ${money(view.from.left, view.from.budget.currency)} left of ${money(view.from.budget.amount, view.from.budget.currency)}` : ", no budget set"}. {monthLabel(view.to.month)} gets {view.to.links}
          {view.to.budget ? `, ${money(view.to.left, view.to.budget.currency)} left of ${money(view.to.budget.amount, view.to.budget.currency)}${view.to.over ? ", over its budget" : ""}` : ", no budget set"}.
        </Note>
      )}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!dirty || busy} onClick={() => void save()}>
          Save
        </Button>
        {saved && <span className="text-xs text-good">Saved.</span>}
      </div>
      {err && <Note tone="bad">{err}</Note>}
    </Section>
  );
}
