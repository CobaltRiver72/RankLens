// ---------------------------------------------------------------------------
// Work Plan — what I owe this client, and what I have already done for them.
//
// Two tabs on one dataset, because they answer different questions:
//   Plan  — progress for the month, then groups (Overdue, this month, next month, the month after, Link building, Dropped) of rows
//           with the task, its target, why it matters, priority, due and ONE status menu. A row opens for the details.
//   Log   — completed work in date order, with a field for what changed afterwards. This is the half that RankLens can do and a task
//           manager cannot, because the outcome data lives here.
// Beside the plan (above it on a narrower screen): "Ready to plan", what RankLens could add (draft from data, LinkMap, citations).
//
// What is deliberately absent: assignees, comments, attachments, sub-tasks, dependencies, time tracking, drag to reorder (priority
// and the due day do that job). Work that needs delegating should be pushed out, not managed here.
// The groups, counts and filters are pure functions in lib/work/board.ts, which the MCP uses too.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ClipboardList, Plus, CalendarCheck, ListTodo } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { useCitationActions, useSourceGap, useSourceLibrary } from "@/lib/useSources";
import { buildSourcePlan, planStatusOf } from "@/lib/backlinks/planItems";
import { SourcePlanSection } from "@/views/work/SourcePlanSection";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { FillView } from "@/components/ViewContainer";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { matchesBy } from "@/components/Provenance";
import { useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import { addMonths, isLate, isOpen, matchesFilter, monthProgress, planGroups } from "@/lib/work/board";
import { type WorkItem } from "@/lib/work/types";
import { doneLog, horizonMonths, monthLabel, todayIso, updateWork as saveWork } from "@/lib/work/store";
import { AddWork } from "@/views/workplan/AddWork";
import { Filters, NO_FILTER, filtered, type FilterState } from "@/views/workplan/Filters";
import { LogRow } from "@/views/workplan/LogRow";
import { Group } from "@/views/workplan/parts";
import { Progress } from "@/views/workplan/Progress";
import { ReadyToPlan } from "@/views/workplan/ReadyToPlan";
import { WorkHeader, WorkRow } from "@/views/workplan/WorkRow";

/**
 * Save a change to a work item. Taking a done item out of done clears its done date and its proof (src/lib/work/model.ts patchWorkItem), and
 * "Did it work?" loses its reading, so that asks first. A dropped item brought back from a month gone by comes into this month, without a due
 * day already past: restoring it isn't "overdue".
 */
async function updateWork(id: string, patch: Partial<WorkItem>): Promise<void> {
  if (patch.status && patch.status !== "done") {
    const cur = await db.workItem.get(id);
    if (cur?.status === "done" && !window.confirm(`Reopen "${cur.title}"? Its done date${cur.proof ? " and the proof it was done" : ""} will be cleared.`)) return;
    if (cur?.status === "dropped" && patch.status !== "dropped" && !("plannedFor" in patch)) {
      const thisMonth = horizonMonths(1)[0];
      if (cur.plannedFor && cur.plannedFor < thisMonth) patch = { ...patch, plannedFor: thisMonth };
      if (cur.dueOn && cur.dueOn < todayIso()) patch = { ...patch, dueOn: undefined };
    }
  }
  return saveWork(id, patch);
}

export function WorkPlan() {
  const { projectId, setView } = useAppState();
  const [tab, setTab] = useScreenTab<"plan" | "log">("plan", ["plan", "log"]);
  const [adding, setAdding] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const today = todayIso();
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = React.useState(currentMonth);
  const [f, setF] = React.useState<FilterState>(NO_FILTER);
  const [openId, setOpenId] = React.useState<string | null>(null);

  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const allItems = useLiveQuery(() => (projectId ? db.workItem.where("projectId").equals(projectId).toArray() : []), [projectId]) ?? [];
  const { focusId, isFocus, focusRef } = useFocusRecord();
  const openRecord = useOpenRecord();
  const playbooks = useLiveQuery(() => db.playbook.toArray(), []);
  const planLinks = useLiveQuery(() => (projectId ? db.linkPlanItem.where("projectId").equals(projectId).toArray() : []), [projectId]);

  /** Where an item came from (a planned link or a playbook): its titles alone are generic ("Monthly SEO report", "Paid placement → …"). */
  const originOf = React.useCallback(
    (item: WorkItem) => {
      const link = (planLinks ?? []).find((l) => l.workItemId === item.id);
      if (link) {
        return {
          label: `From the link plan: ${link.anchorText ? `“${link.anchorText}” → ` : ""}${link.targetPage.replace(/^https?:\/\/[^/]+/i, "") || "/"} (${link.status})`,
          open: () => openRecord({ table: "linkPlanItem", key: link.id, projectId: link.projectId }),
        };
      }
      if (item.playbookId) {
        const name = (playbooks ?? []).find((p) => p.id === item.playbookId)?.name;
        return {
          label: `From the playbook: ${name ?? "a playbook"}${item.plannedFor ? ` · ${monthLabel(item.plannedFor)}` : ""}`,
          open: () => setView("campaigns", { focusValue: item.playbookId, month: item.plannedFor }),
        };
      }
      return null;
    },
    [planLinks, playbooks, openRecord, setView],
  );

  // A deep link opens that item: on the Plan (in its month) or, for a finished one older than the plan shows, on the Log.
  React.useEffect(() => {
    if (!focusId) return;
    const hit = allItems.find((i) => i.id === focusId);
    if (!hit) return;
    const inWindow = !!hit.plannedFor && [0, 1, 2].some((n) => addMonths(month, n) === hit.plannedFor);
    if (hit.status === "done" && !inWindow) {
      setTab("log", { quiet: true });
      return;
    }
    setTab("plan", { quiet: true });
    if (!inWindow && hit.plannedFor && !isLate(hit, currentMonth, today)) setMonth(hit.plannedFor);
    setOpenId(hit.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, allItems.length]);

  const citations = useCitationActions(projectId);
  const library = useSourceLibrary();
  const gapRows = useSourceGap(projectId);
  const sourcePlan = React.useMemo(() => buildSourcePlan(citations, library, gapRows), [citations, library, gapRows]);

  const byClaude = allItems.filter((i) => i.createdBy === "claude").length;
  const scoped = React.useMemo(() => allItems.filter((i) => matchesBy(i, f.by)), [allItems, f.by]);
  const shownItems = React.useMemo(() => scoped.filter((i) => matchesFilter(i, f, currentMonth, today)), [scoped, f, currentMonth, today]);
  const groups = React.useMemo(() => planGroups(shownItems, { month, currentMonth, today }), [shownItems, month, currentMonth, today]);
  const progress = React.useMemo(() => monthProgress(allItems, month, currentMonth, today), [allItems, month, currentMonth, today]);
  const log = React.useMemo(() => doneLog(scoped.filter((i) => matchesFilter(i, { ...f, status: "all" }, currentMonth, today))), [scoped, f, currentMonth, today]);
  const completed = React.useMemo(() => doneLog(allItems).length, [allItems]);
  const openCount = allItems.filter(isOpen).length;

  // Link building has no month: a citation is queued against the client, not against a plannedFor bucket, so it gets its own group
  // rather than being forced into one and reading as overdue the moment the month turns.
  const shownSources = React.useMemo(() => {
    const q = f.search.trim().toLowerCase();
    return sourcePlan.filter((sp) => {
      if (f.area !== "all" && f.area !== "offpage") return false;
      if (f.by === "claude" || f.priority !== "all") return false;
      if (f.status !== "all" && (f.status === "overdue" || planStatusOf(sp) !== (f.status === "planned" ? "todo" : f.status))) return false;
      return !q || `${sp.name} ${sp.domainKey}`.toLowerCase().includes(q);
    });
  }, [sourcePlan, f]);

  const monthChoices = React.useMemo(() => [...new Set([...[-1, 0, 1, 2, 3, 4, 5].map((n) => addMonths(currentMonth, n)), month])].sort(), [currentMonth, month]);
  const titleOf = (m: string) => {
    const off = [0, 1, 2].find((n) => addMonths(currentMonth, n) === m);
    const name = off === 0 ? "This month" : off === 1 ? "Next month" : off === 2 ? "Month after" : null;
    return name ? `${name} · ${monthLabel(m)}` : monthLabel(m);
  };

  const rows = (list: WorkItem[]) => (
    <ul className="flex flex-col gap-1.5">
      {list.map((i) => (
        <WorkRow
          key={i.id}
          item={i}
          late={isOpen(i) && isLate(i, currentMonth, today)}
          open={openId === i.id}
          onToggle={() => setOpenId((c) => (c === i.id ? null : i.id))}
          onUpdate={updateWork}
          origin={originOf(i)}
          focus={isFocus(i.id)}
          focusRef={focusRef(i.id)}
        />
      ))}
    </ul>
  );

  if (!projectId) {
    return (
      <FillView>
        <EmptyState icon={ClipboardList} title="No project selected" description="Pick a client from the sidebar." />
      </FillView>
    );
  }
  const isFiltered = filtered(f);
  const dropFocus = !!focusId && groups.dropped.some((i) => i.id === focusId);

  return (
    <FillView>
      <PageHeader
        title="Work Plan"
        subtitle={allItems.length ? `${openCount} open · ${completed} completed${project?.name ? ` · ${project.name}` : ""}` : "Plan the next three months, and keep a dated record of what you actually shipped"}
        actions={
          <>
            <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" className="h-9 rounded-md border bg-background px-2 text-sm">
              {monthChoices.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              onClick={() => {
                setTab("plan");
                setDrafting(true);
              }}
            >
              Draft from data
            </Button>
            <Button onClick={() => setAdding((v) => !v)}>
              <Plus className="h-4 w-4" /> Add work
            </Button>
          </>
        }
      />

      {adding && <AddWork projectId={projectId} month={month} onClose={() => setAdding(false)} />}

      {allItems.length > 0 && <Progress p={progress} monthName={monthLabel(month)} status={f.status} onStatus={(status) => setF((x) => ({ ...x, status }))} />}

      <div role="tablist" className={tabsListClass}>
        {(
          [
            { key: "plan", label: "Plan", icon: ListTodo },
            { key: "log", label: `Log (${completed})`, icon: CalendarCheck },
          ] as const
        ).map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} data-state={tab === t.key ? "active" : "inactive"} onClick={() => setTab(t.key)} className={tabsTriggerClass}>
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      <Filters f={f} onChange={setF} counts={{ claude: byClaude, total: allItems.length }} showStatus={tab === "plan"} />

      {/* Below xl the whole page scrolls (the header, progress and filters would otherwise leave the list a sliver of a phone screen). */}
      <div className="flex-none scrollbar-thin xl:min-h-0 xl:flex-1 xl:overflow-auto">
        {tab === "plan" ? (
          <div className="grid gap-4 pt-1 2xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:items-start">
            <ReadyToPlan
              projectId={projectId}
              gapRows={gapRows}
              drafting={drafting}
              onDraft={() => setDrafting(true)}
              onCloseDraft={() => setDrafting(false)}
              className="2xl:sticky 2xl:top-0 2xl:col-start-2 2xl:row-start-1"
            />
            <div className="min-w-0 2xl:col-start-1 2xl:row-start-1">
              {allItems.length === 0 && sourcePlan.length === 0 ? (
                <EmptyState icon={ClipboardList} title="Nothing planned yet" description="Add the work you owe this client over the next three months, or draft it from the data. On-page, content, technical, off-page and Google Business are all covered." />
              ) : (
                <div className="flex flex-col gap-5">
                  <WorkHeader />
                  {groups.overdue.length > 0 && (
                    <Group title="Overdue" count={groups.overdue.length} tone="overdue">
                      {rows(groups.overdue)}
                    </Group>
                  )}
                  {groups.months.map(({ month: m, items }) =>
                    items.length === 0 && isFiltered ? null : (
                      <Group key={m} title={titleOf(m)} count={items.length}>
                        {items.length === 0 ? <p className="text-sm text-muted-foreground">Nothing planned.</p> : rows(items)}
                      </Group>
                    ),
                  )}
                  {groups.other.length > 0 && (
                    <Group title="Other months" count={groups.other.length}>
                      {rows(groups.other)}
                    </Group>
                  )}
                  {shownSources.length > 0 && (
                    <Group title="Link building" count={shownSources.length}>
                      <SourcePlanSection items={shownSources} projectId={projectId} />
                    </Group>
                  )}
                  {groups.dropped.length > 0 && (
                    <Group title="Dropped" count={groups.dropped.length} defaultOpen={false} open={dropFocus}>
                      {rows(groups.dropped)}
                    </Group>
                  )}
                  {isFiltered && shownItems.length === 0 && shownSources.length === 0 && <p className="text-sm text-muted-foreground">Nothing matches these filters.</p>}
                </div>
              )}
            </div>
          </div>
        ) : log.length === 0 ? (
          <EmptyState icon={CalendarCheck} title={isFiltered ? "Nothing matches" : "Nothing completed yet"} description="Mark work done and it lands here with its date, so you can line it up against what the rankings did next." />
        ) : (
          <div className="flex flex-col gap-3 pt-4">
            <p className="text-xs text-muted-foreground">
              An item marked "Done by evidence" was seen by RankLens (a verified link, a live press copy, a change on the Google Business Profile, a tested redirect) on the day shown. The other dates and the observations are entered
              by you: your word, not independent proof. Pair them with Search Console data before showing a client.
            </p>
            {log.map((i) => (
              <LogRow key={i.id} item={i} onUpdate={updateWork} focus={isFocus(i.id)} focusRef={focusRef(i.id)} />
            ))}
          </div>
        )}
      </div>
    </FillView>
  );
}
