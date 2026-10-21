import { db } from "@/lib/db";
import type { Ga4Link } from "@/lib/db";
import { projectChildTables } from "@/lib/vault";

/** How long a trashed project's data (server and local) is kept before the real purge runs. */
export const TRASH_DAYS = 30;

/**
 * Move a project to trash: nothing is deleted. It disappears from the active
 * project list (see Sidebar's `!p.trashedAt` filter) but every row it owns —
 * here and on the server — is untouched, so Restore is instant and lossless.
 * `purgeAt` is when the real purge (deleteProjectData + purgeServerData) is
 * allowed to run, either from the app's own expiry sweep (appState.tsx) or
 * from an explicit "Delete permanently now" in the Trash list.
 */
export async function trashProject(projectId: string): Promise<void> {
  const now = Date.now();
  await db.project.update(projectId, { trashedAt: now, purgeAt: now + TRASH_DAYS * 86_400_000, updatedAt: now });
}

/** Undo trashProject(). Only meaningful before purgeAt — once the real purge has run there is nothing left to restore. */
export async function restoreProject(projectId: string): Promise<void> {
  await db.project.update(projectId, { trashedAt: undefined, purgeAt: undefined, updatedAt: Date.now() });
}

/**
 * Permanently delete a project and EVERYTHING associated with it, leaving nothing
 * orphaned in IndexedDB: snapshots, query/page/date/query×page rows, game-plan
 * items, tags, and annotations. (Source code / files are not touched.)
 *
 * The vault's change log records every row this removes, and a save carries
 * the lot as ONE tombstone for the project, which each other device applies
 * as this same cascade (see vault.ts). A table added below should also be
 * project-scoped by a `projectId` index, or the other devices won't clear it.
 *
 * Only called after a project has sat in trash past `purgeAt`, or from an
 * explicit "Delete permanently now" — never directly from the project switcher
 * (see appState.tsx's `removeProject`, which pairs this with purgeServerData()
 * and is the only caller).
 */
export async function deleteProjectData(projectId: string): Promise<void> {
  const listed = [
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
  ];
  // Every other synced table keyed to a client by projectId, found the way the vault finds them (vault.ts projectChildren): the
  // list above was written by hand and fell behind (placementKit, placementVersion, authorProfile, prRelease, syndication,
  // lmDecision were left behind, and came back to every device once the delete marker expired).
  const named = new Set(listed.map((t) => t.name));
  const scanned = projectChildTables()
    .filter((n) => !named.has(n))
    .map((n) => db.table(n));
  await db.transaction(
    "rw",
    [...listed, ...scanned],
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
      for (const t of scanned) await t.where("projectId").equals(projectId).delete();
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

/**
 * Save a client's Google Analytics (GA4) property: the object the server's connect check answered, written only after the owner said yes.
 * The server reads it from the vault (project.ga4) and starts fetching within two minutes. Disconnecting keeps every stored day.
 */
export async function setGa4Property(id: string, ga4: Ga4Link | undefined): Promise<void> {
  await db.project.update(id, { ga4, updatedAt: Date.now() });
}

/** Which GA4 events count as leads for a client: a list of event names, or null for "the property's key events". */
export async function setGa4LeadEvents(id: string, leadEvents: string[] | null): Promise<void> {
  const p = await db.project.get(id);
  if (!p?.ga4) return;
  await db.project.update(id, { ga4: { ...p.ga4, leadEvents }, updatedAt: Date.now() });
}
