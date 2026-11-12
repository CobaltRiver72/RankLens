import {PackagePlanPanel} from './client/Package';
// ---------------------------------------------------------------------------
// Work Plan — what I owe this client, and what I have already done for them.
//
// Two tabs on one dataset, because they answer different questions:
//   Plan  — progress for the month, then a table whose headings are the groups (Overdue, this month, next month, the month after, Dropped
//           on request) of rows with the task, its target, why it matters, priority, due and ONE status menu, and Link building under it.
//           A row opens its details in a drawer.
//   Log   — completed work in date order, with a field for what changed afterwards. This is the half that RankLens can do and a task
//           manager cannot, because the outcome data lives here.
// Above the plan: "Ready to plan" (folded until wanted), what RankLens could add (draft from data, LinkMap, citations).
//
// What is deliberately absent: assignees, comments, attachments, sub-tasks, dependencies, time tracking, drag to reorder (priority
// and the due day do that job). Work that needs delegating should be pushed out, not managed here.
// The groups, counts and filters are pure functions in lib/work/board.ts, which the MCP uses too.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ClipboardList, Plus, CalendarCheck } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { useCitationActions, useSourceGap, useSourceLibrary } from "@/lib/useSources";
import { buildSourcePlan, planStatusOf } from "@/lib/backlinks/planItems";
import { SourcePlanSection } from "@/views/work/SourcePlanSection";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { TableFrame } from "@/components/ui/table-frame";
import { ScrollView } from "@/components/ViewContainer";
import { matchesBy } from "@/components/Provenance";
import { useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import { addMonths, isLate, isOpen, matchesFilter, monthProgress, planGroups } from "@/lib/work/board";
import { type WorkItem } from "@/lib/work/types";
import { doneLog, horizonMonths, monthLabel, todayIso, updateWork as saveWork } from "@/lib/work/store";
import { AddWork } from "@/views/workplan/AddWork";
import { TrackingBanner } from "@/components/TrackingBanner";
import { FilterControls, NO_FILTER, type FilterState } from "@/views/workplan/Filters";
import { LogTable } from "@/views/workplan/LogRow";
import { Progress } from "@/views/workplan/Progress";
import { ReadyToPlan } from "@/views/workplan/ReadyToPlan";
import { WorkDetail } from "@/views/workplan/WorkDetail";
import { WorkTable, type WorkTableRow } from "@/views/workplan/WorkRow";

type Tab = "plan" | "log";
const NONE: WorkItem[] = [];

/** A question the page asks before it saves: when the work was done, or whether to reopen finished work. */
type Ask =
  | { kind: "done"; item: WorkItem; when: string }
  | { kind: "reopen"; id: string; patch: Partial<WorkItem>; title: string; proof: boolean };

export function WorkPlan() {
  const { projectId, setView } = useAppState();
  const [tab, setTab] = useScreenTab<Tab>("plan", ["plan", "log"]);
  const [adding, setAdding] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const today = todayIso();
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = React.useState(currentMonth);
  const [f, setF] = React.useState<FilterState>(NO_FILTER);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [showDropped, setShowDropped] = React.useState(false);
  const [ask, setAsk] = React.useState<Ask | null>(null);

  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const itemsQuery = useLiveQuery(() => (projectId ? db.workItem.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const loading = itemsQuery === undefined;
  const allItems = itemsQuery ?? NONE;
  const { focusId } = useFocusRecord();
  const openRecord = useOpenRecord();
  const playbooks = useLiveQuery(() => db.playbook.toArray(), []);
  const planLinks = useLiveQuery(() => (projectId ? db.linkPlanItem.where("projectId").equals(projectId).toArray() : []), [projectId]);

  /**
   * Save a change to a work item. Taking a done item out of done clears its done date and its proof (src/lib/work/model.ts patchWorkItem), and
   * "Did it work?" loses its reading, so that asks first (the page's `ask`). A dropped item brought back from a month gone by comes into this
   * month, without a due day already past: restoring it isn't "overdue".
   */
  const updateWork = React.useCallback(async (id: string, patch: Partial<WorkItem>, confirmed = false): Promise<void> => {
    if (patch.status && patch.status !== "done") {
      const cur = await db.workItem.get(id);
      if (cur?.status === "done" && !confirmed) {
        setAsk({ kind: "reopen", id, patch, title: cur.title, proof: !!cur.proof });
        return;
      }
      if (cur?.status === "dropped" && patch.status !== "dropped" && !("plannedFor" in patch)) {
        const thisMonth = horizonMonths(1)[0];
        if (cur.plannedFor && cur.plannedFor < thisMonth) patch = { ...patch, plannedFor: thisMonth };
        if (cur.dueOn && cur.dueOn < todayIso()) patch = { ...patch, dueOn: undefined };
      }
    }
    return saveWork(id, patch);
  }, []);

  /** Where an item came from (a planned link or a playbook): its titles alone are generic ("Monthly SEO report", "Paid placement → …"). */
  const originOf = React.useCallback(
    (item: WorkItem) => {
      const link = (planLinks ?? []).find((l) => l.workItemId === item.id);
      if (link) {
        return {
          label: `From the link plan: ${link.anchorText ? `“${link.anchorText}” → ` : ""}${link.targetPage.replace(/^https?:\/\/[^/]+/i, "") || "/"} (${link.status.replace("-", " ")})`,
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

  const dropFocus = !!focusId && groups.dropped.some((i) => i.id === focusId);
  // The plan as table rows: Overdue first, then the months, other months, and the dropped ones when asked for.
  const planRows = React.useMemo<WorkTableRow[]>(() => {
    const mk = (list: WorkItem[], group: string, tone?: "overdue"): WorkTableRow[] => list.map((item) => ({ item, group, tone, late: isOpen(item) && isLate(item, currentMonth, today) }));
    return [
      ...mk(groups.overdue, "Overdue", "overdue"),
      ...groups.months.flatMap(({ month: m, items }) => mk(items, titleOf(m))),
      ...mk(groups.other, "Other months"),
      ...(showDropped || dropFocus ? mk(groups.dropped, "Dropped") : []),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, showDropped, dropFocus, currentMonth, today]);
  const tabs: TabItem<Tab>[] = [
    { id: "plan", label: "Plan" },
    { id: "log", label: "Log", count: completed },
  ];

  if (!projectId) {
    return (
      <ScrollView>
        <EmptyState icon={ClipboardList} title="No project selected" description="Pick a client from the sidebar." />
      </ScrollView>
    );
  }
  const openItem = openId ? allItems.find((i) => i.id === openId) ?? null : null;

  // Done asks WHEN. Without this the date is always today, so a week of work logged on Friday lands five interventions on Friday, and the
  // SERP Tracker pivots on that date: it would drag pre-change days into the "after" window.
  const setStatus = (item: WorkItem, s: WorkItem["status"]) => {
    if (s === "done") setAsk({ kind: "done", item, when: todayIso() });
    else void updateWork(item.id, { status: s });
  };
  const askNode =
    ask?.kind === "reopen" ? (
      <Note
        tone="warning"
        actions={
          <>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                const a = ask;
                setAsk(null);
                void updateWork(a.id, a.patch, true);
              }}
            >
              Yes, reopen
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </>
        }
      >
        Reopen “{ask.title}”? Its done date{ask.proof ? " and the proof it was done" : ""} will be cleared.
      </Note>
    ) : ask?.kind === "done" ? (
      <Note
        tone="info"
        actions={
          <>
            <Button
              size="sm"
              disabled={!ask.when}
              onClick={() => {
                void updateWork(ask.item.id, { status: "done", doneOn: ask.when });
                setAsk(null);
              }}
            >
              Log it
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </>
        }
      >
        <span className="flex flex-wrap items-center gap-2">
          <label htmlFor="done-when" className="font-medium">
            When was it done?
          </label>
          <Input id="done-when" type="date" className="w-auto" value={ask.when} max={todayIso()} onChange={(e) => setAsk({ ...ask, when: e.target.value })} />
          <span className="min-w-0 truncate">{ask.item.title}</span>
        </span>
      </Note>
    ) : null;
  const filters = (
    <FilterControls
      f={f}
      onChange={setF}
      counts={{ claude: byClaude, total: allItems.length }}
      showStatus={tab === "plan"}
    />
  );
  const onSearch = (search: string) => setF((x) => ({ ...x, search }));

  return (
    <ScrollView>
      <PackagePlanPanel client={projectId}/>
      <PageHeader
        title="Work Plan"
        subtitle={allItems.length ? `${openCount} open · ${completed} completed${project?.name ? ` · ${project.name}` : ""}` : "Plan the next three months and keep a dated record of what you shipped"}
        actions={
          <>
            <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {monthChoices.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Select>
            <Button
              variant="outline"
              onClick={() => {
                setTab("plan");
                setDrafting(true);
              }}
            >
              Draft from package
            </Button>
            <Button onClick={() => setAdding((v) => !v)}>
              <Plus /> Add work
            </Button>
          </>
        }
      />

      <TrackingBanner projectId={projectId} what="Work on the website, the Business Profile and links is off; fixes, audits, reports and calls can still be added." />

      <Tabs label="Work Plan" tabs={tabs} value={tab} onChange={setTab} />

      {adding && <AddWork projectId={projectId} month={month} onClose={() => setAdding(false)} />}

      {tab === "plan" ? (
        <div className="space-y-6">
          {allItems.length > 0 && <Progress p={progress} monthName={monthLabel(month)} status={f.status} onStatus={(status) => setF((x) => ({ ...x, status }))} />}
          <ReadyToPlan projectId={projectId} gapRows={gapRows} drafting={drafting} onDraft={() => setDrafting(true)} onCloseDraft={() => setDrafting(false)} />
          {!openItem && askNode}
          {loading ? (
            <TableFrame rows={0} loading>
              {null}
            </TableFrame>
          ) : allItems.length === 0 && sourcePlan.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="Nothing planned yet"
              description="Add the work you owe this client, or draft it from the data."
              action={
                <Button onClick={() => setAdding(true)}>
                  <Plus /> Add work
                </Button>
              }
            />
          ) : (
            <WorkTable
              rows={planRows}
              onOpen={(i) => setOpenId(i.id)}
              onPriority={(i, p) => void updateWork(i.id, { priority: p })}
              onStatus={setStatus}
              highlightId={focusId}
              left={
                <>
                  {filters}
                  {groups.dropped.length > 0 && (
                    <Button variant="outline" onClick={() => setShowDropped((v) => !v)} aria-pressed={showDropped}>
                      {showDropped ? "Hide" : "Show"} dropped ({groups.dropped.length})
                    </Button>
                  )}
                </>
              }
              search={f.search}
              onSearch={onSearch}
              exportName="ranklens-work-plan"
            />
          )}
          <SourcePlanSection items={shownSources} projectId={projectId} />
        </div>
      ) : completed === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title="Nothing completed yet"
          description="Mark work done and it lands here with its date, so you can line it up against what the rankings did next."
          action={
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add work
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {!openItem && askNode}
          <p className="text-xs text-muted-foreground">
            Work marked "By evidence" was seen by RankLens on the day shown (a verified link, a live press copy, a change on the Google Business Profile, a tested redirect). The other dates and notes are your word, not independent proof: pair them with Search Console data before showing a
            client.
          </p>
          <LogTable items={log} onOpen={(i) => setOpenId(i.id)} highlightId={focusId} left={filters} search={f.search} onSearch={onSearch} />
        </div>
      )}

      <Sheet open={!!openItem} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent width="w-full sm:max-w-xl">
          {openItem && <WorkDetail item={openItem} onUpdate={updateWork} origin={originOf(openItem)} top={askNode} />}
        </SheetContent>
      </Sheet>
    </ScrollView>
  );
}
