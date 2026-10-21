// The report period the Analytics numbers follow: the same days as the screen's Search Console numbers (the period picker in the top bar:
// a live range, or a stored snapshot with dates). Null when the selection has no dates (an export with no range): then a screen has no
// Analytics numbers to put beside it, and shows what it showed before.

import * as React from "react";
import { useAppState } from "@/store/appState";
import { useProjectSnapshots } from "@/lib/useData";
import { isRangeId, resolveRange, previousPeriod, useLiveGsc } from "@/lib/gsc/live";
import type { Period } from "./api";

/** Pure: the period of a selection. `firstDay` is the first stored Search Console day (what "all history" starts at). */
export function periodOfSelection(activeId: string | null, snapshots: readonly { id: string; rangeStart?: string; rangeEnd?: string }[], firstDay?: string | null): Period | null {
  if (!activeId) return null;
  if (isRangeId(activeId)) {
    const r = resolveRange(activeId, firstDay);
    return r ? { start: r.start, end: r.end } : null;
  }
  const s = snapshots.find((x) => x.id === activeId);
  return s?.rangeStart && s.rangeEnd ? { start: s.rangeStart, end: s.rangeEnd } : null;
}

/** The period just before, of the same length. */
export const before = (p: Period): Period => previousPeriod(p);

/** The active report period for the open client, or null. Stable between renders (same dates, same object). */
export function useGa4Period(): Period | null {
  const { projectId, activeSnapshotId } = useAppState();
  const snapshots = useProjectSnapshots(projectId);
  const live = useLiveGsc(projectId);
  const first = live.client?.stored?.firstDay ?? null;
  const p = periodOfSelection(activeSnapshotId, snapshots, first);
  const start = p?.start;
  const end = p?.end;
  // A stable identity so a hook that depends on it only reads again when the dates change.
  return React.useMemo(() => (start && end ? { start, end } : null), [start, end]);
}

