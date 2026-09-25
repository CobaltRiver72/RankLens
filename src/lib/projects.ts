import { db } from "@/lib/db";

/**
 * Permanently delete a project and EVERYTHING associated with it, leaving nothing
 * orphaned in IndexedDB: snapshots, query/page/date/query×page rows, game-plan
 * items, tags, and annotations. (Source code / files are not touched.)
 *
 * The vault's change log records every row this removes, and a save carries
 * the lot as ONE tombstone for the project, which each other device applies
 * as this same cascade (see vault.ts). A table added below should also be
 * project-scoped by a `projectId` index, or the other devices won't clear it.
 */
export async function deleteProjectData(projectId: string): Promise<void> {
  await db.transaction(
    "rw",
    [
      db.project, db.snapshot, db.queryRow, db.pageRow, db.dateRow, db.queryPageRow,
      db.gamePlanItem, db.tag, db.annotation, db.deviceRow, db.countryRow,
      db.backlinkImport, db.backlinkRow, db.linkEntity, db.domainEntity,
      db.verificationResult, db.linkAction, db.backlinkMeta,
      // Tables added after this function was written. Every one of them is
      // projectId-scoped, so omitting them left orphaned rows behind a deleted
      // client — invisible, and counted by the vault's shrink guard forever.
      // playbook is deliberately absent: it is global, shared across clients.
      db.workItem, db.trackedKeyword, db.rankFact, db.serpCheck, db.linkVerdict,
      // Same reasoning again, for tables added later still. redirectResult is
      // deliberately absent: it is global and keyed by URL, like domainFlag.
      //
      // domainMetricsResult is deliberately absent too, and it is the one that
      // looks most like an oversight: it carries a projectId, so deleting by
      // it runs. But metricsCache.ts makes that table the SHARED cache of paid
      // Ahrefs lookups, keyed by host and read by Marketplace as well as
      // Backlinks — the projectId only records who paid first. Deleting a
      // client would therefore throw away checks that are still answering for
      // every other client, and the next lookup would bill for them again.
      db.domainPrimary, db.profileEntry, db.servicePage, db.intakeAnswer, db.sitePage,
      db.issue, db.linkPlanItem, db.linkBudget,
    ],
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
      // Backlink module tables.
      await db.backlinkRow.where("projectId").equals(projectId).delete();
      await db.backlinkImport.where("projectId").equals(projectId).delete();
      await db.linkEntity.where("projectId").equals(projectId).delete();
      await db.domainEntity.where("projectId").equals(projectId).delete();
      await db.verificationResult.where("projectId").equals(projectId).delete();
      await db.linkAction.where("projectId").equals(projectId).delete();
      await db.backlinkMeta.where("id").equals(projectId).delete();
      await db.workItem.where("projectId").equals(projectId).delete();
      await db.trackedKeyword.where("projectId").equals(projectId).delete();
      await db.rankFact.where("projectId").equals(projectId).delete();
      await db.serpCheck.where("projectId").equals(projectId).delete();
      await db.linkVerdict.where("projectId").equals(projectId).delete();
      await db.domainPrimary.where("projectId").equals(projectId).delete();
      await db.profileEntry.where("projectId").equals(projectId).delete();
      await db.servicePage.where("projectId").equals(projectId).delete();
      await db.intakeAnswer.where("projectId").equals(projectId).delete();
      await db.sitePage.where("projectId").equals(projectId).delete();
      await db.issue.where("projectId").equals(projectId).delete();
      await db.linkPlanItem.where("projectId").equals(projectId).delete();
      await db.linkBudget.where("projectId").equals(projectId).delete();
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
