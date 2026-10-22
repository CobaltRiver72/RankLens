// "Is tracking ready for this client?" in the app (docs/ONBOARDING-PLAN.md Part 1): hooks over the shared store in lockCache.ts, so the banner, the
// disabled buttons and the Setup tab agree and one request serves them all. Re-read every minute while the page is visible and whenever a screen asks.
//
// The lock is `not ready AND Kalraj has not unlocked it`. The unlock is the client's own record (project.onboarding.override), read here from the
// local database so "Unlock anyway" and "Lock again" take effect the moment they are clicked; the server reads the same field from the vault for the MCP.
// While the server has not answered, nothing is blocked in the app (the MCP's refusal is the hard rule); it never shows a lock it cannot prove.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { isUnlocked, type Onboarding, type Override } from "./state";
import { lockMessage } from "./lock";
import { cachedOnboarding, listeners, onboardingVersion, reloadOnboarding, type OnboardingStatus } from "./lockCache";

export { reloadOnboarding, type OnboardingStatus };

export interface TrackingLock {
  status: OnboardingStatus | null;
  loading: boolean;
  /** Tracking is ready. */
  ready: boolean;
  /** Kalraj unlocked this client anyway (the reason is on the status). */
  unlocked: boolean;
  /** Not ready and not unlocked: the locked actions are disabled. */
  locked: boolean;
  /** "Tracking isn't ready for X: missing A, B." — or "" when nothing is locked. */
  message: string;
  override: Override | null;
}

/** The lock of the active client. Loads it, and keeps it fresh. */
export function useTrackingLock(projectId: string | null | undefined): TrackingLock {
  React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onboardingVersion,
    () => 0,
  );
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  React.useEffect(() => {
    if (!projectId) return;
    void reloadOnboarding(projectId);
    const t = setInterval(() => document.visibilityState === "visible" && void reloadOnboarding(projectId), 60_000);
    const onVisible = () => document.visibilityState === "visible" && void reloadOnboarding(projectId);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId]);
  const status = projectId ? cachedOnboarding(projectId) : null;
  const local: Onboarding | undefined = project?.onboarding;
  const unlocked = isUnlocked(local);
  const ready = !!status?.ready;
  const locked = !!status && !ready && !unlocked;
  return {
    status,
    loading: !!projectId && !status,
    ready,
    unlocked: unlocked && !ready,
    locked,
    message: locked && status ? lockMessage(status.name, status.missing) : "",
    override: local?.override ?? null,
  };
}

/**
 * Stamps the moment tracking first reads as ready on the client's record ("Tracking ready since 23 Oct"), and clears it when a tracking item breaks
 * (the lock re-arms). Mounted once, in the app shell, for the open client; it also keeps the status warm for every screen. Only a status the server
 * gave in the last five minutes counts.
 */
export function useReadyStamp(projectId: string | null | undefined): void {
  const lock = useTrackingLock(projectId);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const ready = lock.status?.ready;
  const at = lock.status?.at ?? 0;
  const stamped = project?.trackingReadySince;
  React.useEffect(() => {
    if (!projectId || !project || ready === undefined || Date.now() - at > 5 * 60_000) return;
    if (ready && !stamped) void db.project.update(projectId, { trackingReadySince: Date.now(), updatedAt: Date.now() });
    else if (!ready && stamped) void db.project.update(projectId, { trackingReadySince: undefined, updatedAt: Date.now() });
  }, [projectId, project, ready, at, stamped]);
}
