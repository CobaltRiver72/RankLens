import { db } from "@/lib/db";

/**
 * Permanently delete a project and EVERYTHING associated with it, leaving nothing
 * orphaned in IndexedDB: snapshots, query/page/date/query×page rows, game-plan
 * items, tags, and annotations. (Source code / files are not touched.)
 */
export async function deleteProjectData(projectId: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.project, db.snapshot, db.queryRow, db.pageRow, db.dateRow, db.queryPageRow, db.gamePlanItem, db.tag, db.annotation, db.deviceRow, db.countryRow],
    async () => {
      await db.queryRow.where("projectId").equals(projectId).delete();
      await db.pageRow.where("projectId").equals(projectId).delete();
      await db.dateRow.where("projectId").equals(projectId).delete();
      await db.queryPageRow.where("projectId").equals(projectId).delete();
      await db.deviceRow.where("projectId").equals(projectId).delete();
      await db.countryRow.where("projectId").equals(projectId).delete();
      await db.gamePlanItem.where("projectId").equals(projectId).delete();
      await db.tag.where("projectId").equals(projectId).delete();
      await db.annotation.where("projectId").equals(projectId).delete();
      await db.snapshot.where("projectId").equals(projectId).delete();
      await db.project.delete(projectId);
    },
  );
}

export async function renameProject(id: string, name: string, client?: string): Promise<void> {
  await db.project.update(id, { name, client, updatedAt: Date.now() });
}

export async function setGscProperty(id: string, gscProperty: string): Promise<void> {
  await db.project.update(id, { gscProperty, updatedAt: Date.now() });
}
