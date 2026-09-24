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
    if (existing) return existing.id;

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

export async function removeGamePlanItem(id: string) {
  await db.gamePlanItem.delete(id);
}

export const PRIORITIES: GamePlanPriority[] = ["high", "medium", "low"];
export const STATUSES: GamePlanStatus[] = ["todo", "doing", "done"];
