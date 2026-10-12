import { db, uid, type GamePlanItem, type GamePlanKind, type GamePlanPriority, type GamePlanStatus } from "@/lib/db";

/**
 * Add a keyword/page to the plan, or return the item it already has.
 *
 * The check and the add share one read-write transaction. As two separate
 * operations, a double-click ran both checks before either add and planned the
 * same keyword twice; IndexedDB runs rw transactions on one store one at a
 * time, so the second call now sees the first one's row.
 */
export async function addToGamePlan(
  projectId: string,
  kind: GamePlanKind,
  value: string,
  extras?: Partial<Pick<GamePlanItem, "targetPage" | "targetPosition" | "priority" | "notes">>,
): Promise<string> {
  return db.transaction("rw", db.gamePlanItem, async () => {
    const existing = await db.gamePlanItem
      .where("projectId")
      .equals(projectId)
      .filter((g) => g.kind === kind && g.value === value)
      .first();
    if (existing) {
      // Added again after being removed: bring the same row back, as a new to-do (not the "done" it may have had before it was removed).
      if (existing.archivedAt) await db.gamePlanItem.update(existing.id, { archivedAt: undefined, status: "todo", updatedAt: Date.now() });
      return existing.id;
    }

    const now = Date.now();
    const item: GamePlanItem = {
      id: uid(),
      projectId,
      kind,
      value,
      targetPage: extras?.targetPage,
      targetPosition: extras?.targetPosition ?? 3,
      priority: extras?.priority ?? "medium",
      status: "todo",
      notes: extras?.notes,
      createdAt: now,
      updatedAt: now,
    };
    await db.gamePlanItem.add(item);
    return item.id;
  });
}

export async function updateGamePlanItem(id: string, patch: Partial<GamePlanItem>) {
  await db.gamePlanItem.update(id, { ...patch, updatedAt: Date.now() });
}

/**
 * Remove from the plan by archiving, never deleting: the vault restores by
 * upsert, so a deleted row came back the next time another browser synced.
 */
export async function removeGamePlanItem(id: string) {
  await db.gamePlanItem.update(id, { archivedAt: Date.now(), updatedAt: Date.now() });
}

export const PRIORITIES: GamePlanPriority[] = ["high", "medium", "low"];
export const STATUSES: GamePlanStatus[] = ["todo", "doing", "done"];
