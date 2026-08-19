// ---------------------------------------------------------------------------
// Per-client GSC health — the dot in the project switcher.
//
// With nine clients and one Google account holding 77 properties, the easiest
// mistake in this app is working inside a client that was never wired to a
// property, seeing empty screens, and concluding the data is gone. That has
// already happened once. This makes the state visible before you open the
// project rather than after.
//
// Three states, not two, because they need different actions and lumping them
// together would send you to the wrong place:
//
//   unlinked   No GSC property chosen for this client. Nothing will ever sync.
//              Fix: pick a property in Imports.
//   nodata     A property IS chosen but no snapshot exists yet — linked, never
//              pulled. Fix: press Sync now.
//   ok         Property chosen and at least one snapshot exists.
//
// Deliberately computed from LOCAL Dexie state only. The switcher renders on
// every navigation, and a per-render call to Google (or to the companion) to
// ask "is this still connected" would be both slow and a quota drain. A globally
// broken OAuth is surfaced where it belongs — the Imports screen, which already
// checks it.
// ---------------------------------------------------------------------------

import type { Project, Snapshot } from "@/lib/db";

export type GscHealth = "ok" | "nodata" | "unlinked";

export interface GscHealthInfo {
  state: GscHealth;
  /** Tooltip text. Says what is wrong AND what to do about it. */
  title: string;
}

/**
 * @param project  the client
 * @param snapshotCount how many snapshots that client has (0 = never synced)
 */
export function gscHealth(project: Project, snapshotCount: number): GscHealthInfo {
  if (!project.gscProperty) {
    return {
      state: "unlinked",
      title: `${project.name} has no Search Console property selected, so nothing will sync. Open Imports and pick one.`,
    };
  }
  if (snapshotCount === 0) {
    return {
      state: "nodata",
      title: `${project.name} is linked to ${project.gscProperty} but has never been synced. Open Imports and press Sync now.`,
    };
  }
  return {
    state: "ok",
    title: `${project.name} is linked to ${project.gscProperty}.`,
  };
}

/** projectId → snapshot count, from one pass over the table. */
export function snapshotCounts(snapshots: Snapshot[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of snapshots) m.set(s.projectId, (m.get(s.projectId) ?? 0) + 1);
  return m;
}

/** Tailwind classes for the dot. Colour is never the only signal — every dot carries a title. */
export const HEALTH_DOT: Record<GscHealth, string> = {
  ok: "bg-emerald-500",
  nodata: "bg-amber-500",
  unlinked: "bg-red-500",
};

export const HEALTH_LABEL: Record<GscHealth, string> = {
  ok: "Search Console linked",
  nodata: "Linked, never synced",
  unlinked: "No Search Console property",
};
