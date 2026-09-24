// Reads and writes for the work plan. Kept out of the view so the month
// bucketing and the "done" transition have one definition each.

import { db, uid } from "@/lib/db";
import { WORK_KIND_BY_KEY, type WorkArea, type WorkItem, type WorkPriority, type WorkStatus } from "./types";

export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, "0")}`;
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, "0")}-${`${d.getDate()}`.padStart(2, "0")}`;
}

/** The next `count` months as yyyy-mm, starting this month — the planning horizon. */
export function horizonMonths(count = 3): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) out.push(monthKey(new Date(now.getFullYear(), now.getMonth() + i, 1)));
  return out;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return key;
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export async function listWork(projectId: string): Promise<WorkItem[]> {
  return db.workItem.where("projectId").equals(projectId).toArray();
}

export interface NewWorkInput {
  projectId: string;
  kind: string;
  title?: string;
  subjectValue?: string;
  plannedFor?: string;
  priority?: WorkPriority;
  status?: WorkStatus;
  /** Explicit completion date, for logging work finished before it was recorded. */
  doneOn?: string;
  notes?: string;
}

export async function addWork(input: NewWorkInput): Promise<string> {
  const def = WORK_KIND_BY_KEY.get(input.kind);
  const now = Date.now();
  const status = input.status ?? "planned";
  const item: WorkItem = {
    id: uid(),
    projectId: input.projectId,
    area: (def?.area ?? "onpage") as WorkArea,
    kind: input.kind,
    // Falling back to the kind's label means an item can be added in one click
    // and named later, rather than a required-field form blocking the capture.
    title: input.title?.trim() || def?.label || input.kind,
    subjectKind: def?.subject ?? "site",
    subjectValue: input.subjectValue?.trim() || undefined,
    status,
    priority: input.priority ?? "medium",
    // `||`, not `??`: a cleared date input hands over "", and a done item with
    // doneOn "" fell out of the Plan (it is done) AND the Log (which needs a
    // date) — there, but visible nowhere.
    plannedFor: input.plannedFor || monthKey(new Date()),
    doneOn: status === "done" ? input.doneOn || todayIso() : undefined,
    notes: input.notes,
    createdAt: now,
    updatedAt: now,
  };
  await db.workItem.put(item);
  return item.id;
}

/**
 * Patch an item.
 *
 * The status transition is handled here rather than at the call site so
 * `doneOn` can never drift out of step with `status`: moving to done stamps
 * today unless a date was supplied, and moving back off done clears it — a
 * stale doneOn on a re-opened item would put a false intervention date next to
 * the rank data, which is the one number in this feature that must be right.
 */
export async function updateWork(id: string, patch: Partial<WorkItem>): Promise<void> {
  const cur = await db.workItem.get(id);
  if (!cur) return;
  const next: WorkItem = { ...cur, ...patch, updatedAt: Date.now() };
  if (patch.status && patch.status !== cur.status) {
    if (patch.status === "done") next.doneOn = patch.doneOn || cur.doneOn || todayIso();
    else next.doneOn = undefined;
  } else if (next.status === "done" && !next.doneOn) {
    // An emptied date on an item that stays done keeps the date it had.
    next.doneOn = cur.doneOn || todayIso();
  }
  await db.workItem.put(next);
}

/**
 * Retire an item rather than destroy it.
 *
 * A hard delete was wrong twice. It violates the standing append-only rule on a
 * table that already has a "dropped" status for exactly this, and it does not
 * even work: the vault's restoreData is bulkPut-only and never clear()s, so the
 * row comes back the next time another browser hydrates. A row that reappears
 * days later is worse than one that stayed.
 */
export async function deleteWork(id: string): Promise<void> {
  await updateWork(id, { status: "dropped" });
}

/** Completed items in date order — the intervention log. */
export function doneLog(items: WorkItem[]): WorkItem[] {
  return items
    .filter((i) => i.status === "done" && i.doneOn)
    .sort((a, b) => (b.doneOn ?? "").localeCompare(a.doneOn ?? ""));
}

export interface AreaProgress {
  area: WorkArea;
  planned: number;
  doing: number;
  done: number;
  dropped: number;
}

export function progressByArea(items: WorkItem[], areas: WorkArea[]): AreaProgress[] {
  return areas.map((area) => {
    const rows = items.filter((i) => i.area === area);
    return {
      area,
      planned: rows.filter((r) => r.status === "planned").length,
      doing: rows.filter((r) => r.status === "doing").length,
      done: rows.filter((r) => r.status === "done").length,
      dropped: rows.filter((r) => r.status === "dropped").length,
    };
  });
}
