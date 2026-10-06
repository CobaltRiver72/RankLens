// ---------------------------------------------------------------------------
// Work Plan — what I owe this client, and what I have already done for them.
//
// Two tabs on one dataset, because they answer different questions:
//   Plan  — grouped by month across the next three, so it reads as a commitment
//           with a when, not as an unordered backlog.
//   Log   — completed work in date order, with a field for what changed
//           afterwards. This is the half that RankLens can do and a task
//           manager cannot, because the outcome data lives here.
//
// What is deliberately absent: assignees, comments, attachments, sub-tasks,
// dependencies, time tracking. Each one is a step toward maintaining a worse
// ClickUp. Work that needs delegating should be pushed out, not managed here.
// ---------------------------------------------------------------------------

import * as React from "react";
import { DidItWork } from "@/views/work/DidItWork";
import { DraftPlan } from "@/views/work/DraftPlan";
import { useLiveQuery } from "dexie-react-hooks";
import { ClipboardList, Plus, CalendarCheck, ListTodo } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { useCitationActions, useSourceGap, useSourceLibrary } from "@/lib/useSources";
import { buildSourcePlan } from "@/lib/backlinks/planItems";
import { SourcePlanSection } from "@/views/work/SourcePlanSection";
import { FromLinkmap } from "@/views/work/FromLinkmap";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { FillView } from "@/components/ViewContainer";
import { cn } from "@/lib/utils";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { FOCUS_RING, useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import {
  AREA_LABEL,
  AREA_ORDER,
  STATUS_LABEL,
  WORK_KINDS,
  WORK_KIND_BY_KEY,
  kindLabel,
  type WorkArea,
  type WorkItem,
  type WorkStatus,
} from "@/lib/work/types";
import {
  addWork,
  deleteWork,
  doneLog,
  horizonMonths,
  listWork,
  monthKey,
  monthLabel,
  progressByArea,
  todayIso,
  updateWork,
} from "@/lib/work/store";

const STATUS_ORDER: WorkStatus[] = ["planned", "doing", "done", "dropped"];

const STATUS_CLASS: Record<WorkStatus, string> = {
  planned: "bg-card hover:bg-accent",
  doing: "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200",
  done: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
  dropped: "bg-muted text-muted-foreground",
};

const AREA_ACCENT: Record<WorkArea, string> = {
  onpage: "border-l-sky-500",
  content: "border-l-violet-500",
  technical: "border-l-orange-500",
  offpage: "border-l-teal-500",
  gmb: "border-l-rose-500",
  reporting: "border-l-indigo-500",
};

/**
 * What each row needs beyond the item itself: where it came from (a playbook
 * or a planned link — their titles alone are generic, "Monthly SEO report",
 * "Paid placement → …") and whether a deep link is pointing at it.
 */
interface RowContext {
  origin: (item: WorkItem) => { label: string; open: () => void } | null;
  isFocus: (id: string) => boolean;
  focusRef: (id: string) => ((el: HTMLElement | null) => void) | undefined;
}
const RowCtx = React.createContext<RowContext>({ origin: () => null, isFocus: () => false, focusRef: () => undefined });

/** Badge, evidence and origin under a row's title. */
function RowMeta({ item }: { item: WorkItem }) {
  const { origin } = React.useContext(RowCtx);
  const o = origin(item);
  // An item drafted from the data keeps its reason (and the numbers) in its notes.
  const why = item.dedupeKey?.startsWith("plan:") && item.notes ? item.notes : null;
  if (!o && !item.evidence && !why) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
      {why && (
        <span className="min-w-0 basis-full text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground">Why:</span> {why}
        </span>
      )}
      {o && (
        <button className="truncate text-[11px] text-primary hover:underline" onClick={o.open} title={o.label}>
          {o.label}
        </button>
      )}
      <EvidenceLine evidence={item.evidence} className="min-w-0" />
    </div>
  );
}

export function WorkPlan() {
  const { projectId } = useAppState();
  const [tab, setTab] = React.useState<"plan" | "log">("plan");
  const [adding, setAdding] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const [newKind, setNewKind] = React.useState(WORK_KINDS[0].key);
  const [newTitle, setNewTitle] = React.useState("");
  const [newSubject, setNewSubject] = React.useState("");
  const [newMonth, setNewMonth] = React.useState(monthKey(new Date()));
  // Logging work already finished is the only route from an empty table to a
  // usable record without waiting a quarter — and the date has to be the day it
  // actually happened, not the day it got typed in.
  const [alreadyDone, setAlreadyDone] = React.useState(false);
  const [doneDate, setDoneDate] = React.useState(todayIso());

  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const allItems = useLiveQuery(() => (projectId ? listWork(projectId) : []), [projectId]) ?? [];
  const [by, setBy] = React.useState<ByFilter>("all");
  const items = React.useMemo(() => allItems.filter((i) => matchesBy(i, by)), [allItems, by]);
  const { focusId, isFocus, focusRef } = useFocusRecord();
  const openRecord = useOpenRecord();
  const { setView } = useAppState();
  const playbooks = useLiveQuery(() => db.playbook.toArray(), []);
  const planLinks = useLiveQuery(() => (projectId ? db.linkPlanItem.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const rowCtx = React.useMemo<RowContext>(() => {
    const pbName = new Map((playbooks ?? []).map((p) => [p.id, p.name]));
    const byWork = new Map((planLinks ?? []).filter((l) => l.workItemId).map((l) => [l.workItemId!, l]));
    return {
      isFocus,
      focusRef,
      origin: (item) => {
        const link = byWork.get(item.id);
        if (link) {
          return {
            label: `From the link plan: ${link.anchorText ? `“${link.anchorText}” → ` : ""}${link.targetPage.replace(/^https?:\/\/[^/]+/i, "") || "/"} (${link.status})`,
            open: () => openRecord({ table: "linkPlanItem", key: link.id, projectId: link.projectId }),
          };
        }
        if (item.playbookId) {
          return {
            label: `From the playbook: ${pbName.get(item.playbookId) ?? "a playbook"}${item.plannedFor ? ` · ${monthLabel(item.plannedFor)}` : ""}`,
            open: () => setView("campaigns", { focusValue: item.playbookId, month: item.plannedFor }),
          };
        }
        return null;
      },
    };
  }, [playbooks, planLinks, isFocus, focusRef, openRecord, setView]);

  // A deep link to a finished item opens the Log, where finished items live.
  React.useEffect(() => {
    if (!focusId) return;
    const hit = allItems.find((i) => i.id === focusId);
    if (hit) setTab(hit.status === "done" ? "log" : "plan");
  }, [focusId, allItems]);

  const months = React.useMemo(() => horizonMonths(3), []);
  const progress = React.useMemo(() => progressByArea(items, AREA_ORDER), [items]);
  const log = React.useMemo(() => doneLog(items), [items]);

  // Anything planned for a month already past still needs to be visible, or it
  // silently disappears from the plan while remaining undone.
  const citations = useCitationActions(projectId);
  const library = useSourceLibrary();
  const gapRows = useSourceGap(projectId);
  const sourcePlan = React.useMemo(
    () => buildSourcePlan(citations, library, gapRows),
    [citations, library, gapRows],
  );

  const overdue = React.useMemo(
    () => items.filter((i) => i.status !== "done" && i.status !== "dropped" && (i.plannedFor ?? "") < months[0]),
    [items, months],
  );
  // The trash button promises "kept, not deleted", so what it kept has to be
  // somewhere: nothing else on this page shows a dropped item.
  const dropped = React.useMemo(() => items.filter((i) => i.status === "dropped"), [items]);

  const submit = async () => {
    if (!projectId) return;
    await addWork({
      projectId,
      kind: newKind,
      title: newTitle,
      subjectValue: newSubject,
      plannedFor: alreadyDone ? doneDate.slice(0, 7) : newMonth,
      status: alreadyDone ? "done" : "planned",
      doneOn: alreadyDone ? doneDate : undefined,
    });
    setNewTitle("");
    setNewSubject("");
    setAdding(false);
  };

  if (!projectId) {
    return (
      <FillView>
        <EmptyState icon={ClipboardList} title="No project selected" description="Pick a client from the sidebar." />
      </FillView>
    );
  }

  const kindDef = WORK_KIND_BY_KEY.get(newKind);

  return (
    <FillView>
      <PageHeader
        title="Work Plan"
        subtitle={
          items.length
            ? `${items.filter((i) => i.status !== "done" && i.status !== "dropped").length} open · ${log.length} completed${project?.name ? ` · ${project.name}` : ""}`
            : "Plan the next three months, and keep a dated record of what you actually shipped"
        }
        actions={
          <>
            <ByFilterSwitch value={by} onChange={setBy} counts={{ claude: allItems.filter((i) => i.createdBy === "claude").length, total: allItems.length }} />
            <Button variant="outline" onClick={() => setDrafting((v) => !v)}>
              Draft a plan
            </Button>
            <Button onClick={() => setAdding((v) => !v)}>
              <Plus className="h-4 w-4" /> Add work
            </Button>
          </>
        }
      />

      {drafting && projectId && <DraftPlan projectId={projectId} onClose={() => setDrafting(false)} />}

      {projectId && <FromLinkmap projectId={projectId} />}

      {/* ---- Add form ---- */}
      {adding && (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-kind" className="text-xs font-medium text-muted-foreground">
              Type of work
            </label>
            <select
              id="wp-kind"
              value={newKind}
              onChange={(e) => setNewKind(e.target.value)}
              className="h-9 min-w-[15rem] rounded-md border bg-background px-2 text-sm"
            >
              {AREA_ORDER.map((area) => (
                <optgroup key={area} label={AREA_LABEL[area]}>
                  {WORK_KINDS.filter((k) => k.area === area).map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          {kindDef && kindDef.subject !== "site" && (
            <div className="flex flex-col gap-1">
              <label htmlFor="wp-subject" className="text-xs font-medium text-muted-foreground">
                {kindDef.subject === "page" ? "Which page" : kindDef.subject === "keyword" ? "Which keyword" : "Which domain"}
              </label>
              <input
                id="wp-subject"
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                placeholder={kindDef.subject === "page" ? "/services/ceramic-coating" : ""}
                className="h-9 w-64 rounded-md border bg-background px-2 text-sm"
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-title" className="text-xs font-medium text-muted-foreground">
              Note (optional)
            </label>
            <input
              id="wp-title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={kindDef?.label}
              className="h-9 w-64 rounded-md border bg-background px-2 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wp-month" className="text-xs font-medium text-muted-foreground">
              Do it in
            </label>
            <select
              id="wp-month"
              value={newMonth}
              onChange={(e) => setNewMonth(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </div>
          <label className="flex h-9 items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={alreadyDone}
              onChange={(e) => setAlreadyDone(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            Already done
          </label>
          {alreadyDone && (
            <div className="flex flex-col gap-1">
              <label htmlFor="wp-doneon" className="text-xs font-medium text-muted-foreground">
                On what date
              </label>
              <input
                id="wp-doneon"
                type="date"
                value={doneDate}
                max={todayIso()}
                onChange={(e) => setDoneDate(e.target.value)}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              />
            </div>
          )}
          {/* A cleared date would log finished work with no date at all. */}
          <Button onClick={() => void submit()} disabled={alreadyDone && !doneDate}>
            Add
          </Button>
          <Button variant="outline" onClick={() => setAdding(false)}>
            Cancel
          </Button>
        </div>
      )}

      {/* ---- Area progress ---- */}
      {items.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {progress.map((p) => {
            const total = p.planned + p.doing + p.done;
            return (
              <div key={p.area} className={cn("rounded-lg border border-l-2 bg-card p-3", AREA_ACCENT[p.area])}>
                <div className="text-xs font-medium text-muted-foreground">{AREA_LABEL[p.area]}</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums">
                  {p.done}
                  <span className="text-sm font-normal text-muted-foreground">/{total || 0}</span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {p.doing > 0 ? `${p.doing} in progress` : p.planned > 0 ? `${p.planned} planned` : "nothing open"}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ---- Tabs ---- */}
      <div role="tablist" className={tabsListClass}>
        {(
          [
            { key: "plan", label: "Plan", icon: ListTodo },
            { key: "log", label: `Log (${log.length})`, icon: CalendarCheck },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            data-state={tab === t.key ? "active" : "inactive"}
            onClick={() => setTab(t.key)}
            className={tabsTriggerClass}
          >
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      <RowCtx.Provider value={rowCtx}>
      <div className="min-h-0 flex-1 overflow-auto scrollbar-thin">
        {tab === "plan" ? (
          items.length === 0 && sourcePlan.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="Nothing planned yet"
              description="Add the work you owe this client over the next three months. On-page, content, technical, off-page and Google Business are all covered."
            />
          ) : (
            <div className="flex flex-col gap-5 pt-4">
              {/* Link building has no month: a citation is queued against the
                  client, not against a plannedFor bucket, so it gets its own
                  group rather than being forced into one and reading as overdue
                  the moment the month turns. */}
              <SourcePlanSection items={sourcePlan} projectId={projectId} />
              {overdue.length > 0 && (
                <MonthGroup
                  title="Earlier — still open"
                  items={overdue}
                  months={months}
                  tone="overdue"
                  onUpdate={updateWork}
                  onDelete={deleteWork}
                />
              )}
              {months.map((m) => (
                <MonthGroup
                  key={m}
                  title={monthLabel(m)}
                  items={items.filter(
                    (i) => (i.plannedFor ?? "") === m && i.status !== "done" && i.status !== "dropped",
                  )}
                  months={months}
                  onUpdate={updateWork}
                  onDelete={deleteWork}
                />
              ))}
              {dropped.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Dropped <span className="font-normal tabular-nums">· {dropped.length}</span>
                  </summary>
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {dropped.map((i) => (
                      <li
                        key={i.id}
                        className={cn(
                          "flex items-center gap-3 rounded-lg border border-l-2 bg-card px-3 py-2",
                          AREA_ACCENT[i.area],
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <span className="truncate text-sm text-muted-foreground line-through">{i.title}</span>
                          {i.subjectValue && (
                            <div className="truncate text-xs text-muted-foreground">{i.subjectValue}</div>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => void updateWork(i.id, { status: "planned" })}
                        >
                          Restore
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )
        ) : log.length === 0 ? (
          <EmptyState
            icon={CalendarCheck}
            title="Nothing completed yet"
            description="Mark work done and it lands here with its date, so you can line it up against what the rankings did next."
          />
        ) : (
          <div className="flex flex-col gap-3 pt-4">
            <p className="text-xs text-muted-foreground">
              Dates and observations here are entered by you. They are a record of your own work, not independent
              proof — useful for spotting what actually moves these shops, and far better than memory, but pair them
              with Search Console data before showing a client.
            </p>
            {log.map((i) => (
              <LogRow key={i.id} item={i} onUpdate={updateWork} />
            ))}
          </div>
        )}
      </div>
      </RowCtx.Provider>
    </FillView>
  );
}

function MonthGroup({
  title,
  items,
  months,
  tone,
  onUpdate,
  onDelete,
}: {
  title: string;
  items: WorkItem[];
  months: string[];
  tone?: "overdue";
  onUpdate: (id: string, patch: Partial<WorkItem>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  return (
    <section>
      <h2
        className={cn(
          "mb-2 text-xs font-semibold uppercase tracking-wide",
          tone === "overdue" ? "text-amber-600" : "text-muted-foreground",
        )}
      >
        {title} <span className="font-normal tabular-nums">· {items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing planned.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((i) => (
            <PlanRow key={i.id} item={i} months={months} onUpdate={onUpdate} onDelete={onDelete} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PlanRow({
  item,
  months,
  onUpdate,
  onDelete,
}: {
  item: WorkItem;
  months: string[];
  onUpdate: (id: string, patch: Partial<WorkItem>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  // Marking done asks WHEN. Without this the date is always today, so a week of
  // work logged on Friday lands five interventions on Friday — and the Rank
  // Tracker pivots on that date, which would drag pre-change days into the
  // "after" window and manufacture the exact artifact that lost the CEO
  // argument in the first place.
  const [picking, setPicking] = React.useState(false);
  const [when, setWhen] = React.useState(todayIso());
  const { isFocus, focusRef } = React.useContext(RowCtx);
  return (
    <li
      ref={focusRef(item.id)}
      // Wraps: the month and status controls are ~390px, wider than a phone's
      // row, and beside the title they squeezed it to nothing and ran out of
      // the card. Where there is room they stay on the title's line.
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-l-2 bg-card px-3 py-2",
        AREA_ACCENT[item.area],
        isFocus(item.id) && FOCUS_RING,
      )}
    >
      <div className="min-w-48 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{item.title}</span>
          {item.title !== kindLabel(item.kind) && (
            <span className="shrink-0 text-[11px] text-muted-foreground">{kindLabel(item.kind)}</span>
          )}
          <ClaudeBadge row={item} />
        </div>
        {item.subjectValue && <div className="truncate text-xs text-muted-foreground">{item.subjectValue}</div>}
        <RowMeta item={item} />
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-1">
        {picking && (
          <>
            <input
              type="date"
              value={when}
              max={todayIso()}
              onChange={(e) => setWhen(e.target.value)}
              aria-label="Completion date"
              className="h-7 rounded-md border bg-background px-1.5 text-[11px]"
            />
            <Button
              size="sm"
              className="h-7 px-2 text-[11px]"
              disabled={!when}
              onClick={() => {
                void onUpdate(item.id, { status: "done", doneOn: when });
                setPicking(false);
              }}
            >
              Log it
            </Button>
            <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setPicking(false)}>
              Cancel
            </Button>
          </>
        )}
        {!picking && (
          <>
            <select
              value={item.plannedFor ?? months[0]}
              onChange={(e) => void onUpdate(item.id, { plannedFor: e.target.value })}
              aria-label={`Move ${item.title} to another month`}
              title="Move to another month"
              className="h-7 rounded-md border bg-card px-1 text-[11px] text-muted-foreground"
            >
              {[...new Set([item.plannedFor ?? months[0], ...months])].sort().map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            {STATUS_ORDER.filter((s) => s !== "dropped").map((s) =>
              s === "done" ? (
                <button
                  key={s}
                  onClick={() => setPicking(true)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px] transition-colors",
                    item.status === s ? STATUS_CLASS[s] : "bg-card text-muted-foreground hover:bg-accent",
                  )}
                >
                  {STATUS_LABEL[s]}
                </button>
              ) : (
                <button
                  key={s}
                  onClick={() => void onUpdate(item.id, { status: s })}
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px] transition-colors",
                    item.status === s ? STATUS_CLASS[s] : "bg-card text-muted-foreground hover:bg-accent",
                  )}
                >
                  {STATUS_LABEL[s]}
                </button>
              ),
            )}
            {/* "Drop", not a trash can: nothing is deleted (a deleted row would
                come back from another browser's copy). The item moves to the
                Dropped list below and can be restored. */}
            <button
              onClick={() => void onDelete(item.id)}
              aria-label={`Drop ${item.title}`}
              title="Drop: moves it to the Dropped list (kept, can be restored)"
              className="rounded-md border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              Drop
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function LogRow({
  item,
  onUpdate,
}: {
  item: WorkItem;
  onUpdate: (id: string, patch: Partial<WorkItem>) => Promise<void>;
}) {
  const [observed, setObserved] = React.useState(item.observed ?? "");
  const dirty = observed !== (item.observed ?? "");
  const { isFocus, focusRef } = React.useContext(RowCtx);
  return (
    <div ref={focusRef(item.id)} className={cn("rounded-lg border border-l-2 bg-card p-3", AREA_ACCENT[item.area], isFocus(item.id) && FOCUS_RING)}>
      <div className="flex flex-wrap items-baseline gap-2">
        <input
          type="date"
          value={item.doneOn ?? ""}
          max={todayIso()}
          onChange={(e) => e.target.value && void onUpdate(item.id, { doneOn: e.target.value })}
          aria-label={`Date ${item.title} was completed`}
          title="Correct the date this was done"
          className="h-6 rounded border bg-background px-1 font-mono text-xs tabular-nums"
        />
        <span className="text-sm font-medium">{item.title}</span>
        <span className="text-[11px] text-muted-foreground">
          {AREA_LABEL[item.area]}
          {item.title !== kindLabel(item.kind) && ` · ${kindLabel(item.kind)}`}
        </span>
        {item.subjectValue && <span className="truncate text-xs text-muted-foreground">{item.subjectValue}</span>}
        <ClaudeBadge row={item} />
      </div>
      <RowMeta item={item} />
      <div className="mt-2 flex items-end gap-2">
        <div className="flex flex-1 flex-col gap-1">
          <label htmlFor={`obs-${item.id}`} className="text-[11px] font-medium text-muted-foreground">
            What changed after this
          </label>
          <input
            id={`obs-${item.id}`}
            value={observed}
            onChange={(e) => setObserved(e.target.value)}
            placeholder="e.g. moved 8 → 4 over two weeks, GMB calls up"
            className="h-8 w-full rounded-md border bg-background px-2 text-sm"
          />
        </div>
        {dirty && (
          <Button size="sm" onClick={() => void onUpdate(item.id, { observed })}>
            Save
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => void onUpdate(item.id, { status: "doing" })}>
          Reopen
        </Button>
      </div>
      <DidItWork item={item} />
    </div>
  );
}
