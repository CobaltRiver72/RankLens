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
import { canonicalUrlKey, lenientUrlKey } from "@/lib/backlinks/urlKey";
import { reclaimNote, type ReclaimRow } from "@/lib/research/broken";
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
    // The full URL, kept for disavow.txt: the key alone is not a valid line.
    subjectUrl: entity.displayUrl,
    targetUrlKey: entity.targetUrlKey,
    bucketAtQueueTime: entity.bucket,
    status: "todo",
    createdAt: now,
    updatedAt: now,
  };
  await db.linkAction.add(action);
}

/**
 * Queue a broken backlink as a "reclaim" item (Backlinks → Broken links): a link from another site to a page of the client that now answers 404 or 410.
 * The item says which page links (subjectUrl), which dead URL it points at (targetUrlKey) and the live page to redirect it to (redirectTo, only a
 * suggestion: RankLens redirects and deletes nothing, a person does that). Idempotent per linking page, like every queue item: a link already queued
 * (for any reason) is left as it is, and one that was dismissed comes back as to do. Returns what happened.
 */
export async function queueReclaim(projectId: string, row: ReclaimRow): Promise<"queued" | "already" | "restored" | "skipped"> {
  const key = canonicalUrlKey(row.urlFrom) ?? lenientUrlKey(row.urlFrom);
  if (!key) return "skipped";
  const existing = await db.linkAction.where("[projectId+subjectKind+subjectKey]").equals([projectId, "link", key]).first();
  if (existing) {
    if (existing.status !== "dismissed") return "already";
    await db.linkAction.update(existing.id, { status: "todo", updatedAt: Date.now() });
    return "restored";
  }
  const now = Date.now();
  const action: LinkAction = {
    id: uid(),
    projectId,
    kind: "reclaim",
    subjectKind: "link",
    subjectKey: key,
    subjectUrl: row.urlFrom,
    targetUrlKey: canonicalUrlKey(row.urlTo) ?? row.urlTo,
    ...(row.suggestion ? { redirectTo: row.suggestion.url } : {}),
    status: "todo",
    notes: reclaimNote(row),
    createdAt: now,
    updatedAt: now,
  };
  await db.linkAction.add(action);
  return "queued";
}

/** The same for a selection: how many were queued, restored, already there or not usable. */
export async function queueReclaimMany(projectId: string, rows: readonly ReclaimRow[]): Promise<{ queued: number; already: number; skipped: number }> {
  const out = { queued: 0, already: 0, skipped: 0 };
  for (const r of rows) {
    const res = await queueReclaim(projectId, r);
    if (res === "queued" || res === "restored") out.queued++;
    else if (res === "already") out.already++;
    else out.skipped++;
  }
  return out;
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
/**
 * Change what a queued item is FOR.
 *
 * The missing half of the disavow feature. Every action ever written was
 * "force-index", because both call sites omit the optional kind and nothing
 * else set it — so the disavow.txt export, its builder, its confirm dialog and
 * its safety rule about never exporting force-index links were all complete
 * and permanently unreachable behind a button that could not enable.
 *
 * Kept as a separate call from queueing on purpose: deciding a link should be
 * disavowed is a judgement made while looking at it, usually later than the
 * moment it was queued, and it must be reversible.
 */
export async function setActionKind(id: string, kind: LinkActionKind): Promise<void> {
  await db.linkAction.update(id, { kind, updatedAt: Date.now() });
}

/** The same, for a selection. */
export async function bulkSetKind(ids: readonly string[], kind: LinkActionKind): Promise<void> {
  const now = Date.now();
  await db.transaction("rw", db.linkAction, async () => {
    for (const id of ids) await db.linkAction.update(id, { kind, updatedAt: now });
  });
}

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
