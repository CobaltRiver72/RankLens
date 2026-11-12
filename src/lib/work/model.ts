// ---------------------------------------------------------------------------
// Work items and playbooks as pure functions: how a row is built, how a status
// change moves doneOn, how a step is added or retired, and what id a playbook
// step's work item gets.
//
// These rules used to live only inside the Dexie store functions (store.ts,
// playbook.ts). The MCP server now writes work items too, and a second copy of
// "moving off done clears doneOn" written for it would drift from the first —
// and doneOn is the one date in this feature that has to be right, because it
// is what gets lined up against the rank data. So both the app and the MCP
// (which loads this file directly through Node's type stripping) call these.
// No runtime imports except ./types.ts, which has none of its own.
// ---------------------------------------------------------------------------

import type { Provenance } from "../provenance.ts";
import { WORK_KIND_BY_KEY } from "./types.ts";
import type { WorkArea, WorkItem, WorkPriority, WorkStatus, WorkSubjectKind } from "./types.ts";
import type { Playbook, PlaybookStep } from "./playbook.ts";
import { checkWorkMonths } from "./months.ts";

export interface NewWorkInput extends Provenance {
  packageId?:string;
  packageQuantity?:number;
  packageUnit?:string;
  projectId: string;
  kind: string;
  title?: string;
  /** Overrides the kind's usual subject (e.g. an audit item about one page). */
  subjectKind?: WorkSubjectKind;
  subjectValue?: string;
  plannedFor?: string;
  /** yyyy-mm-dd, inside the planned month (or, with no plannedFor given, it sets the month). */
  dueOn?: string;
  priority?: WorkPriority;
  status?: WorkStatus;
  /** Explicit completion date, for logging work finished before it was recorded. */
  doneOn?: string;
  /** Owner-confirmed completion month when the day is unknown (never with doneOn). */
  doneMonth?: string;
  startedOn?: string;
  startedMonth?: string;
  /** yyyy-mm: which month's client report shows the item (default: the month it finished). */
  reportMonth?: string;
  /** false: never shown in a client report. */
  reportEligible?: boolean;
  deliveredCount?: number;
  prReleaseId?: string;
  observed?: string;
  notes?: string;
  /** Items that came from LinkMap (lib/linkmap/decisions.ts): the mark, why, the keyword and the pages it pointed at. */
  source?: string;
  keyword?: string;
  reason?: string;
  evidenceUrls?: string[];
  /** The plain line a client reads in their report (src/lib/report/evidence.ts checks it). */
  clientLine?: string;
  check?: import("./types.ts").WorkCheck;
  owner?: string;
  planStatus?: WorkItem["planStatus"];
  targetService?: string;
  cadence?: string;
  dueRule?: string;
}

export interface Clock {
  now: number;
  /** yyyy-mm-dd, local. */
  today: string;
  /** yyyy-mm, local. */
  month: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A due day must be a real yyyy-mm-dd inside the planned month. Throws the sentence a person should read. */
export function checkDueOn(dueOn: string, plannedFor: string | undefined): void {
  if (!DAY_RE.test(dueOn) || Number.isNaN(Date.parse(`${dueOn}T00:00:00Z`)) || new Date(`${dueOn}T00:00:00Z`).toISOString().slice(0, 10) !== dueOn) {
    throw new Error(`The due day ${dueOn} is not a date (use yyyy-mm-dd).`);
  }
  if (plannedFor && !dueOn.startsWith(`${plannedFor}-`)) throw new Error(`The due day ${dueOn} is not inside the planned month ${plannedFor}.`);
}

export function buildWorkItem(input: NewWorkInput, id: string, clock: Clock): WorkItem {
  const def = WORK_KIND_BY_KEY.get(input.kind);
  const status = input.status ?? "planned";
  const dueOn = input.dueOn || undefined;
  const plannedFor = input.plannedFor || (dueOn ? dueOn.slice(0, 7) : clock.month);
  if (dueOn) checkDueOn(dueOn, plannedFor);
  checkWorkMonths(input);
  if (input.deliveredCount != null && !(Number.isInteger(input.deliveredCount) && input.deliveredCount >= 0)) throw new Error("deliveredCount must be a whole number.");
  return {
    id,
    projectId: input.projectId,
    area: (def?.area ?? "onpage") as WorkArea,
    kind: input.kind,
    // Falling back to the kind's label means an item can be added in one click
    // and named later, rather than a required-field form blocking the capture.
    title: input.title?.trim() || def?.label || input.kind,
    subjectKind: input.subjectKind ?? def?.subject ?? "site",
    subjectValue: input.subjectValue?.trim() || undefined,
    status,
    priority: input.priority ?? "medium",
    // `||`, not `??`: a cleared date input hands over "", and a done item with
    // doneOn "" fell out of the Plan (it is done) AND the Log (which needs a
    // date) — there, but visible nowhere.
    plannedFor,
    ...(dueOn ? { dueOn } : {}),
    doneOn: status === "done" ? input.doneOn || (input.doneMonth ? undefined : clock.today) : undefined,
    ...(status === "done" && !input.doneOn && input.doneMonth ? { doneMonth: input.doneMonth, doneBy: "owner" as const } : {}),
    ...(input.startedOn ? { startedOn: input.startedOn } : {}),
    ...(input.startedMonth ? { startedMonth: input.startedMonth } : {}),
    ...(input.reportMonth ? { reportMonth: input.reportMonth } : {}),
    ...(input.reportEligible !== undefined ? { reportEligible: input.reportEligible } : {}),
    ...(input.deliveredCount != null ? { deliveredCount: input.deliveredCount } : {}),
    ...(input.prReleaseId ? { prReleaseId: input.prReleaseId } : {}),
    observed: input.observed?.trim() || undefined,
    notes: input.notes,
    ...(input.source ? { source: input.source } : {}),
    ...(input.keyword ? { keyword: input.keyword } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.evidenceUrls?.length ? { evidenceUrls: input.evidenceUrls } : {}),
    ...(input.packageId?{packageId:input.packageId,packageQuantity:input.packageQuantity,packageUnit:input.packageUnit}:{}),
    ...(input.clientLine ? { clientLine: input.clientLine } : {}),
    ...(input.check ? { check: input.check } : {}),
    ...(input.owner ? {owner:input.owner} : {}),
    ...(input.planStatus ? {planStatus:input.planStatus} : {}),
    ...(input.targetService ? {targetService:input.targetService} : {}),
    ...(input.cadence ? {cadence:input.cadence} : {}),
    ...(input.dueRule ? {dueRule:input.dueRule} : {}),
    createdBy: input.createdBy,
    updatedBy: input.createdBy,
    evidence: input.evidence?.trim() || undefined,
    dedupeKey: input.dedupeKey || undefined,
    createdAt: clock.now,
    updatedAt: clock.now,
  };
}

/**
 * Apply a patch to an item.
 *
 * The status transition lives here so `doneOn` can never drift out of step
 * with `status`: moving to done stamps today unless a date was supplied, and
 * moving back off done clears it — a stale doneOn on a re-opened item would put
 * a false intervention date next to the rank data.
 */
export function patchWorkItem(cur: WorkItem, patch: Partial<WorkItem>, clock: Clock): WorkItem {
  checkWorkMonths(patch);
  if (patch.deliveredCount != null && !(Number.isInteger(patch.deliveredCount) && patch.deliveredCount >= 0)) throw new Error("deliveredCount must be a whole number.");
  if (patch.doneMonth && !patch.doneOn && cur.doneOn && !("doneOn" in patch)) throw new Error(`This item has an exact day (${cur.doneOn}); a day beats a month. Clear doneOn (doneOn: null) to use doneMonth instead.`);
  const next: WorkItem = { ...cur, ...patch, updatedAt: clock.now };
  // An emptied startedOn, startedMonth, reportMonth or doneMonth is cleared, not stored as "" (the report then falls back to the finish month).
  for (const k of ["startedOn", "startedMonth", "reportMonth", "doneMonth"] as const) if (next[k] === "") next[k] = undefined;
  // The due day lives inside the planned month. A new due day is checked against the month it will have; moving the item to another
  // month without a new day drops the old one (a day in the wrong month would say "overdue" about the wrong thing).
  if (patch.dueOn) checkDueOn(patch.dueOn, next.plannedFor);
  else if (!next.dueOn || (next.plannedFor && !next.dueOn.startsWith(`${next.plannedFor}-`))) next.dueOn = undefined;
  if (patch.status && patch.status !== cur.status) {
    if (patch.status === "done") {
      next.doneOn = patch.doneOn || (patch.doneMonth ? undefined : cur.doneOn || clock.today);
      // A person's tick is the owner's word, never evidence (evidence is written by the reconciler, with its proof).
      if (!patch.doneBy) next.doneBy = "owner";
    } else {
      next.doneOn = undefined;
      next.doneMonth = undefined;
      // Reopened by a person: no longer done by anything.
      next.doneBy = undefined;
      next.proof = undefined;
    }
  } else if (next.status === "done" && !next.doneOn && !next.doneMonth) {
    // An emptied date on an item that stays done keeps the date it had.
    next.doneOn = cur.doneOn || clock.today;
  }
  if (next.doneOn) next.doneMonth = undefined;
  return next;
}

/**
 * Overdue: still planned or in progress, and past its time. With a due day (and `today` given) that is the day after it; otherwise it
 * is the month turning: planned for a month before this one.
 */
export function isOverdue(item: WorkItem, month: string, today?: string): boolean {
  if (item.status !== "planned" && item.status !== "doing") return false;
  if (item.dueOn && today) return item.dueOn < today;
  return !!item.plannedFor && item.plannedFor < month;
}

// --- playbooks ---------------------------------------------------------------

/** The steps still in the playbook, in order — what the grid and apply work from. */
export function activeSteps(p: Playbook): PlaybookStep[] {
  return p.steps.filter((s) => !s.retired);
}

/** Add a step of `kind` at the end, reviving a removed step of that kind (and its key) when there is one. */
export function withStepAdded(
  p: Playbook,
  kind: string,
  newKey: () => string,
  opts: { priority?: WorkPriority; title?: string } = {},
): PlaybookStep[] {
  const removed = p.steps.find((s) => s.retired && s.kind === kind);
  if (!removed) {
    const step: PlaybookStep = { key: newKey(), kind, priority: opts.priority ?? "medium" };
    if (opts.title) step.title = opts.title;
    return [...p.steps, step];
  }
  const revived: PlaybookStep = { ...removed, retired: false };
  if (opts.priority) revived.priority = opts.priority;
  if (opts.title) revived.title = opts.title;
  return [...p.steps.filter((s) => s !== removed), revived];
}

export function withStepRemoved(p: Playbook, key: string): PlaybookStep[] {
  return p.steps.map((s) => (s.key === key ? { ...s, retired: true } : s));
}

/**
 * The id a playbook step's work item gets. Deterministic, so the same step for
 * the same client and month is ONE row wherever it was created: two tabs, or
 * two machines applying before the vault sync landed, used to make one each.
 */
export function playbookItemId(playbookId: string, plannedFor: string, projectId: string, stepKey: string): string {
  return `wi|${playbookId}|${plannedFor}|${projectId}|${stepKey}`;
}

/**
 * The work items applying `playbook` to `projectIds` for `plannedFor` would
 * create, given the items that already exist. Existing items are never touched
 * — re-applying must never reset a step someone already finished.
 *
 * The existence check is on playbook, month, client and step, never on the id,
 * so items made before ids were deterministic still count.
 */
export function playbookCandidates(
  playbook: Playbook,
  projectIds: readonly string[],
  plannedFor: string,
  existing: readonly WorkItem[],
  clock: Clock,
  provenance: Provenance = {},
): WorkItem[] {
  const seen = new Set(
    existing.filter((i) => i.playbookId === playbook.id && i.plannedFor === plannedFor).map((i) => `${i.projectId}|${i.stepKey}`),
  );
  const out: WorkItem[] = [];
  for (const projectId of projectIds) {
    for (const step of activeSteps(playbook)) {
      if (seen.has(`${projectId}|${step.key}`)) continue;
      seen.add(`${projectId}|${step.key}`);
      const def = WORK_KIND_BY_KEY.get(step.kind);
      out.push({
        id: playbookItemId(playbook.id, plannedFor, projectId, step.key),
        projectId,
        area: (def?.area ?? "onpage") as WorkArea,
        kind: step.kind,
        title: step.title?.trim() || def?.label || step.kind,
        subjectKind: def?.subject ?? "site",
        status: "planned",
        priority: step.priority,
        plannedFor,
        playbookId: playbook.id,
        stepKey: step.key,
        ...(provenance.createdBy ? { createdBy: provenance.createdBy, updatedBy: provenance.createdBy } : {}),
        ...(provenance.evidence ? { evidence: provenance.evidence } : {}),
        createdAt: clock.now,
        updatedAt: clock.now,
      });
    }
  }
  return out;
}
