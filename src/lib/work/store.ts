// Reads and writes for the work plan. Kept out of the view so the month
// bucketing and the "done" transition have one definition each.

import { assertWorkUnlocked } from "@/lib/onboarding/lockCache";
import { db, uid } from "@/lib/db";
import type { WorkArea, WorkItem } from "./types";
import { buildWorkItem, patchWorkItem, type Clock, type NewWorkInput } from "./model";

export type { NewWorkInput } from "./model";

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

function clock(): Clock {
  return { now: Date.now(), today: todayIso(), month: monthKey(new Date()) };
}

export async function addWork(input: NewWorkInput): Promise<string> {
  // Tracking first: website, Business Profile and link work is not started before the tracking that will measure it (docs/ONBOARDING-PLAN.md).
  await assertWorkUnlocked(input.projectId, [input.kind]);
  const item = buildWorkItem(input, uid(), clock());
  await db.workItem.put(item);
  return item.id;
}

/** Patch an item. The done/doneOn transition rules live in model.ts (patchWorkItem). */
export async function updateWork(id: string, patch: Partial<WorkItem>): Promise<void> {
  const cur = await db.workItem.get(id);
  if (!cur) return;
  await db.workItem.put(patchWorkItem(cur, patch, clock()));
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
    .filter((i) => i.status === "done" && (i.doneOn || i.doneMonth))
    .sort((a, b) => (b.doneOn ?? b.doneMonth ?? "").localeCompare(a.doneOn ?? a.doneMonth ?? ""));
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
