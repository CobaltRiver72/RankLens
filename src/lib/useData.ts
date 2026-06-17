import { useLiveQuery } from "dexie-react-hooks";
import { db, type Snapshot } from "@/lib/db";
import {
  scoreQueries,
  scorePages,
  attachMomentum,
  totalsFrom,
  type ScoredQuery,
  type ScoredPage,
  type Totals,
} from "@/lib/engine/opportunities";

function sortKey(s: Snapshot): number {
  return s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt;
}

export function useProjectSnapshots(projectId: string | null): Snapshot[] {
  const snaps =
    useLiveQuery(
      () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];
  return [...snaps].sort((a, b) => sortKey(b) - sortKey(a));
}

/** The snapshot to compare against: the explicit choice, else the chronologically previous one. */
export function resolveCompareId(
  snapshots: Snapshot[],
  activeId: string | null,
  explicit: string | null,
): string | null {
  if (explicit && snapshots.some((s) => s.id === explicit)) return explicit;
  if (!activeId) return null;
  const asc = [...snapshots].sort((a, b) => sortKey(a) - sortKey(b));
  const idx = asc.findIndex((s) => s.id === activeId);
  return idx > 0 ? asc[idx - 1].id : null;
}

export function useScoredQueries(activeId: string | null, compareId: string | null): ScoredQuery[] {
  const rows = useLiveQuery(
    () => (activeId ? db.queryRow.where("snapshotId").equals(activeId).toArray() : []),
    [activeId],
  );
  const prev = useLiveQuery(
    () => (compareId ? db.queryRow.where("snapshotId").equals(compareId).toArray() : []),
    [compareId],
  );
  if (!rows) return [];
  const scored = scoreQueries(rows);
  if (!prev || prev.length === 0) return scored;
  return attachMomentum(scored, (r) => r.query, prev, (p) => p.query);
}

export function useScoredPages(activeId: string | null, compareId: string | null): ScoredPage[] {
  const rows = useLiveQuery(
    () => (activeId ? db.pageRow.where("snapshotId").equals(activeId).toArray() : []),
    [activeId],
  );
  const prev = useLiveQuery(
    () => (compareId ? db.pageRow.where("snapshotId").equals(compareId).toArray() : []),
    [compareId],
  );
  if (!rows) return [];
  const scored = scorePages(rows);
  if (!prev || prev.length === 0) return scored;
  return attachMomentum(scored, (r) => r.page, prev, (p) => p.page);
}

/**
 * Snapshot KPI totals, preferring the Dates table (true site totals) and
 * falling back to summing query rows when no Dates table was imported.
 */
export function useSnapshotTotals(snapshotId: string | null): Totals | null {
  return (
    useLiveQuery(async () => {
      if (!snapshotId) return null;
      const dates = await db.dateRow.where("snapshotId").equals(snapshotId).toArray();
      if (dates.length > 0) return totalsFrom(dates);
      const queries = await db.queryRow.where("snapshotId").equals(snapshotId).toArray();
      return totalsFrom(queries);
    }, [snapshotId]) ?? null
  );
}
