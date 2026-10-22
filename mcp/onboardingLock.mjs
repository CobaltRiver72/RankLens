// The "tracking first" lock for Claude's writes (docs/ONBOARDING-PLAN.md §1.2). A locked write asks the server (GET /api/onboarding/lock) and is
// refused with "Tracking isn't ready for <client>: missing X, Y." unless the client is ready or Kalraj unlocked it in the app. The refusal is the
// same on a dry run: there is no point planning what cannot be written. Only the owner unlocks, in the app; no tool here can.
import { authedFetch } from "./vaultSource.mjs";
import { isLockedWorkKind, lockRefusal } from "../src/lib/onboarding/lock.ts";

/** The lock state of a client as the server sees it, or throws a sentence when it cannot be read (fails closed: no answer is not a yes). */
export async function trackingLock(project) {
  const res = await authedFetch(`/api/onboarding/lock?client=${encodeURIComponent(project.id)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Could not check whether tracking is ready for ${project.name}: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}. Nothing was written.`);
  return body;
}

/** Refuse a locked write for a client that is not tracking-ready (and not unlocked by Kalraj). */
export async function assertTrackingReady(project) {
  const lock = await trackingLock(project);
  if (lock.locked) throw new Error(lockRefusal(project.name, lock.missing ?? []));
  return lock;
}

/** The same for Work Plan items: only the kinds that change the website, the Business Profile or build links are locked (src/lib/onboarding/lock.ts). */
export async function assertWorkAllowed(project, kinds) {
  if (!kinds.some((k) => isLockedWorkKind(k))) return null;
  return assertTrackingReady(project);
}
