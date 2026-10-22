// The app's one copy of "is tracking ready?" per client (GET /api/onboarding/status), outside React so the lib code that creates records can
// refuse too (docs/ONBOARDING-PLAN.md Part 1). The hooks in useOnboarding.ts read and refresh it.

import { db } from "@/lib/db";
import { isUnlocked, type Override } from "./state";
import { isLockedWorkKind, lockMessage } from "./lock";
import type { ReadinessItem } from "./readiness";

export interface OnboardingStatus {
  client: string;
  name: string;
  ready: boolean;
  doneCount: number;
  total: number;
  items: ReadinessItem[];
  missing: { key: string; label: string; status: string; detail: string }[];
  readySince: number | null;
  phase: number | null;
  phaseLabel: string | null;
  phases: { n: number; label: string; status: string; at?: number; note?: string }[];
  gates: { n: number; label: string; phase: number; decided: boolean; decision?: string; by?: string; at?: number; note?: string; costUsd?: number }[];
  override: Override | null;
  at: number;
}

const cache = new Map<string, OnboardingStatus>();
const inflight = new Map<string, Promise<void>>();
export const listeners = new Set<() => void>();
let version = 0;
export const onboardingVersion = () => version;
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

/** The status as the server last gave it, or null (not read yet). */
export const cachedOnboarding = (projectId: string): OnboardingStatus | null => cache.get(projectId) ?? null;

/** Read a client's status again (`fresh`: skip the server's one-minute memory, after a setup step). */
export function reloadOnboarding(projectId: string, fresh = false): Promise<void> {
  const key = `${projectId}|${fresh ? 1 : 0}`;
  const have = inflight.get(key);
  if (have) return have;
  const p = fetch(`/api/onboarding/status?client=${encodeURIComponent(projectId)}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" })
    .then(async (res) => {
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok && Array.isArray(body.items) && Array.isArray(body.missing)) {
        cache.set(projectId, body as OnboardingStatus);
        emit();
      }
    })
    .catch(() => {
      /* offline or the server is starting: keep what we had */
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}


/**
 * For code that creates records outside a screen with a banner (a work item made from another page): throws the lock's sentence when the cached
 * status says tracking is not ready, the client is not unlocked, and the work is the kind that is locked. Allows when nothing is known yet.
 */
export async function assertUnlocked(projectId: string, locked: boolean): Promise<void> {
  if (!locked) return;
  const status = cachedOnboarding(projectId);
  if (!status || status.ready) return;
  const project = await db.project.get(projectId);
  if (isUnlocked(project?.onboarding)) return;
  throw new Error(lockMessage(status.name, status.missing) + " Finish setup first (Client → Setup).");
}


/** The same for Work Plan items: only kinds that change the website, the Business Profile or build links are locked (lock.ts). */
export const assertWorkUnlocked = (projectId: string, kinds: readonly string[]): Promise<void> => assertUnlocked(projectId, kinds.some((k) => isLockedWorkKind(k)));
