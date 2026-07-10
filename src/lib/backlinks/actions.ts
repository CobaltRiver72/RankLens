// ---------------------------------------------------------------------------
// Backlink link actions — CRUD + selectors for the force-index queue.
//
// A LinkAction tracks follow-up work on a link or referring domain (queue for
// force-indexing, outreach, disavow review). Writes go straight to Dexie; the
// UI observes changes via useLinkActions (dexie-react-hooks). The
// [projectId+subjectKind+subjectKey] compound index makes the "is this queued?"
// lookup a single index hit.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import type {
  LinkAction,
  LinkActionKind,
  LinkActionStatus,
  LinkEntity,
  DomainEntity,
} from "@/lib/backlinks/types";

/**
 * Queue a link for follow-up (default: force-index). No-op if an action already
 * exists for this (projectId, subject) — queueing is idempotent per subject.
 */
export async function queueLink(
  projectId: string,
  entity: LinkEntity,
  kind?: LinkActionKind,
): Promise<void> {
  const existing = await db.linkAction
    .where("[projectId+subjectKind+subjectKey]")
    .equals([projectId, "link", entity.sourceUrlKey])
    .first();
  if (existing) return;

  const now = Date.now();
  const action: LinkAction = {
    id: uid(),
    projectId,
    kind: kind ?? "force-index",
    subjectKind: "link",
    subjectKey: entity.sourceUrlKey,
    targetUrlKey: entity.targetUrlKey,
    bucketAtQueueTime: entity.bucket,
    status: "todo",
    createdAt: now,
    updatedAt: now,
  };
  await db.linkAction.add(action);
}

/**
 * Queue a referring domain for follow-up (default: force-index). No-op if an
 * action already exists for this (projectId, subject).
 */
export async function queueDomain(
  projectId: string,
  domain: DomainEntity,
  kind?: LinkActionKind,
): Promise<void> {
  const existing = await db.linkAction
    .where("[projectId+subjectKind+subjectKey]")
    .equals([projectId, "domain", domain.domainKey])
    .first();
  if (existing) return;

  const now = Date.now();
  const action: LinkAction = {
    id: uid(),
    projectId,
    kind: kind ?? "force-index",
    subjectKind: "domain",
    subjectKey: domain.domainKey,
    bucketAtQueueTime: domain.bucket,
    status: "todo",
    createdAt: now,
    updatedAt: now,
  };
  await db.linkAction.add(action);
}

/** Remove any queued action(s) for a given subject. */
export async function unqueueBySubject(
  projectId: string,
  subjectKind: "link" | "domain",
  subjectKey: string,
): Promise<void> {
  await db.linkAction
    .where("[projectId+subjectKind+subjectKey]")
    .equals([projectId, subjectKind, subjectKey])
    .delete();
}

/**
 * Update an action's status. Stamps submittedAt the first time it moves to
 * "submitted"; the stamp is retained if it later moves elsewhere.
 */
export async function setActionStatus(id: string, status: LinkActionStatus): Promise<void> {
  const action = await db.linkAction.get(id);
  if (!action) return;

  const changes: Partial<LinkAction> = { status, updatedAt: Date.now() };
  if (status === "submitted" && action.submittedAt === undefined) {
    changes.submittedAt = Date.now();
  }
  await db.linkAction.update(id, changes);
}

/** Set the free-text notes on an action. */
export async function setActionNotes(id: string, notes: string): Promise<void> {
  await db.linkAction.update(id, { notes, updatedAt: Date.now() });
}

/** Delete a single action by id. */
export async function removeAction(id: string): Promise<void> {
  await db.linkAction.delete(id);
}

/** Set the same status on many actions at once. */
export async function bulkSetStatus(ids: string[], status: LinkActionStatus): Promise<void> {
  const now = Date.now();
  await db.transaction("rw", db.linkAction, async () => {
    for (const id of ids) {
      const action = await db.linkAction.get(id);
      if (!action) continue;
      const changes: Partial<LinkAction> = { status, updatedAt: now };
      if (status === "submitted" && action.submittedAt === undefined) {
        changes.submittedAt = now;
      }
      await db.linkAction.update(id, changes);
    }
  });
}

/**
 * Build a Set of `${subjectKind}:${subjectKey}` keys for O(1) "is queued?"
 * checks against a list of link/domain entities in the UI.
 */
export function actionKeySet(actions: LinkAction[]): Set<string> {
  return new Set(actions.map((a) => `${a.subjectKind}:${a.subjectKey}`));
}
