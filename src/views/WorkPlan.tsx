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
import { useAppState, useScreenTab } from "@/store/appState";
import { useCitationActions, useSourceGap, useSourceLibrary } from "@/lib/useSources";
import { buildSourcePlan } from "@/lib/backlinks/planItems";
import { SourcePlanSection } from "@/views/work/SourcePlanSection";
import { FromLinkmap } from "@/views/work/FromLinkmap";
import { lineProblem, proofText } from "@/lib/report/evidence";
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
/** A redirect the owner asked RankLens to prove: what the last test said, and a button to test now. */
function RedirectCheck({ item }: { item: WorkItem }) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const last = item.check?.lastResult;
  async function now() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/evidence/run?client=${encodeURIComponent(item.projectId)}`, { method: "POST" });
      if (!r.ok) setErr((await r.json().catch(() => null))?.message ?? `HTTP ${r.status}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="min-w-0 basis-full text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
      <span className="font-medium text-foreground">Redirect test:</span> {item.check!.from} → {item.check!.to}.{" "}
      {last ? <span className={last.ok ? "text-emerald-700" : "text-amber-700"}>{last.ok ? "Works" : "Not yet"}: {last.detail}.</span> : "Not tested yet."}{" "}
      <button type="button" className="underline-offset-2 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void now()}>
        {busy ? "Testing…" : "Test now"}
      </button>
      {err && <span className="ml-1 text-rose-600">{err}</span>}
    </span>
  );
}

/** The plain line a client reads in their report: editable, and refused if it breaks a hard rule. */
function ClientLineEditor({ item, onUpdate }: { item: WorkItem; onUpdate: (id: string, patch: Partial<WorkItem>) => Promise<void> }) {
  const [text, setText] = React.useState(item.clientLine ?? "");
  React.useEffect(() => setText(item.clientLine ?? ""), [item.clientLine]);
  const problem = text !== (item.clientLine ?? "") ? lineProblem(text) : null;
  const dirty = text !== (item.clientLine ?? "");
  return (
    <div className="mt-2 flex flex-col gap-1">
      <label htmlFor={`cl-${item.id}`} className="text-[11px] font-medium text-muted-foreground">
        What the client reads about this (their report)
      </label>
      <div className="flex items-start gap-2">
        <input id={`cl-${item.id}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="One plain sentence a shop owner understands" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" />
        {dirty && (
          <Button size="sm" disabled={!!problem} onClick={() => void onUpdate(item.id, { clientLine: text.trim() })}>
            Save
          </Button>
        )}
      </div>
      {problem && <p className="text-[11px] text-rose-600">{problem}</p>}
    </div>
  );
}

function RowMeta({ item, hideLine = false }: { item: WorkItem; hideLine?: boolean }) {
  const { origin } = React.useContext(RowCtx);
  const o = origin(item);
  // An item drafted from the data keeps its reason (and the numbers) in its notes.
  const why = item.dedupeKey?.startsWith("plan:") && item.notes ? item.notes : null;
  if (!o && !item.evidence && !why && !(item.clientLine && !hideLine) && !item.proof && !item.check) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
      {item.proof && (
        <span className="min-w-0 basis-full text-[11px] text-emerald-700 dark:text-emerald-300">
          <span className="font-medium">Done by evidence:</span> {proofText(item.proof)}
          {item.proof.before || item.proof.after ? ` (${item.proof.before ? `${item.proof.before} → ` : ""}${item.proof.after ?? ""})` : ""}
        </span>
      )}
      {item.check?.kind === "redirect" && item.status !== "done" && <RedirectCheck item={item} />}
      {item.clientLine && !hideLine && (
        <span className="min-w-0 basis-full text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground">Client report line:</span> {item.clientLine}
        </span>
      )}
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
  const [tab, setTab] = useScreenTab<"plan" | "log">("plan", ["plan", "log"]);
  const [adding, setAdding] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const [newKind, setNewKind] = React.useState(WORK_KINDS[0].key);
  const [newTitle, setNewTitle] = React.useState("");
  const [newSubject, setNewSubject] = React.useState("");
  const [redirFrom, setRedirFrom] = React.useState("");
  const [redirTo, setRedirTo] = React.useState("");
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
    if (hit) setTab(hit.status === "done" ? "log" : "plan", { quiet: true });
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
    // A redirect carries its own test (the old and the new address): RankLens proves it done itself, once it answers 301 to a page that answers 200.
    const redirect = newKind === "redirect" && /^https?:\/\//i.test(redirFrom.trim()) && /^https?:\/\//i.test(redirTo.trim());
    await addWork({
      projectId,
      kind: newKind,
      title: newTitle,
      subjectValue: redirect ? redirFrom.trim() : newSubject,
      ...(redirect ? { check: { kind: "redirect" as const, from: redirFrom.trim(), to: redirTo.trim() } } : {}),
      plannedFor: alreadyDone ? doneDate.slice(0, 7) : newMonth,
      status: alreadyDone ? "done" : "planned",
      doneOn: alreadyDone ? doneDate : undefined,
    });
    setNewTitle("");
    setNewSubject("");
    setRedirFrom("");
    setRedirTo("");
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
          {newKind === "redirect" && (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor="wp-rfrom" className="text-xs font-medium text-muted-foreground">
                  Old address (full web address)
                </label>
                <input id="wp-rfrom" value={redirFrom} onChange={(e) => setRedirFrom(e.target.value)} placeholder="https://client.com/old-page/" className="h-9 w-64 rounded-md border bg-background px-2 text-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="wp-rto" className="text-xs font-medium text-muted-foreground">
                  New address
                </label>
                <input id="wp-rto" value={redirTo} onChange={(e) => setRedirTo(e.target.value)} placeholder="https://client.com/new-page/" className="h-9 w-64 rounded-md border bg-background px-2 text-sm" />
              </div>
              <p className="basis-full text-[11px] text-muted-foreground">RankLens tests it by itself (every few hours, or "Test now" on the item) and marks it done on the day it answers 301 to a page that answers 200.</p>
            </>
          )}
          {kindDef && kindDef.subject !== "site" && newKind !== "redirect" && (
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
              An item marked "Done by evidence" was seen by RankLens (a verified link, a live press copy, a change on the
              Google Business Profile, a tested redirect) on the day shown. The other dates and the observations are
              entered by you: your word, not independent proof. Pair them with Search Console data before showing a client.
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
      <RowMeta item={item} hideLine />
      <ClientLineEditor item={item} onUpdate={onUpdate} />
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
