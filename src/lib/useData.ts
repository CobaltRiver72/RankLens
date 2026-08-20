import { useLiveQuery } from "dexie-react-hooks";
import { db, type Snapshot, type GamePlanKind } from "@/lib/db";
import { rankStrings } from "@/lib/engine/search";
import { pageSearchText } from "@/lib/utils";
import { makeExcluder } from "@/lib/exclude";
import * as React from "react";
import {
  scoreQueries,
  scorePages,
  attachMomentum,
  computeOpp,
  totalsFrom,
  type ScoredQuery,
  type ScoredPage,
  type Totals,
} from "@/lib/engine/opportunities";

function sortKey(s: Snapshot): number {
  return s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt;
}

export interface Exclusion {
  isExcluded: (url: string) => boolean;
  isExcludedQuery: (query: string) => boolean;
  active: boolean;
}

/**
 * Project URL exclusions: hides excluded pages and any keyword whose every
 * associated page (via query×page) is excluded. Persistent across syncs.
 */
export function useExclusion(projectId: string | null, snapshotId: string | null): Exclusion {
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const ex = makeExcluder(project);
  const sig = `${(project?.excludedPatterns ?? []).join("|")}__${(project?.excludedPages ?? []).join("|")}`;

  const qp = useLiveQuery(
    () => (snapshotId && ex.active ? db.queryPageRow.where("snapshotId").equals(snapshotId).toArray() : []),
    [snapshotId, sig],
  );

  const excludedQueries = React.useMemo(() => {
    const set = new Set<string>();
    if (!ex.active || !qp || qp.length === 0) return set;
    const byQuery = new Map<string, { total: number; excl: number }>();
    for (const r of qp) {
      const e = byQuery.get(r.query) ?? { total: 0, excl: 0 };
      e.total += 1;
      if (ex.isExcluded(r.page)) e.excl += 1;
      byQuery.set(r.query, e);
    }
    for (const [q, c] of byQuery) if (c.total > 0 && c.excl === c.total) set.add(q);
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qp, sig]);

  return {
    isExcluded: ex.isExcluded,
    isExcludedQuery: (q: string) => excludedQueries.has(q),
    active: ex.active,
  };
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
/** Days covered by a snapshot's range, or null when it has no usable range. */
function spanDays(s: Snapshot): number | null {
  if (!s.rangeStart || !s.rangeEnd) return null;
  const a = Date.parse(`${s.rangeStart}T00:00:00Z`);
  const b = Date.parse(`${s.rangeEnd}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

/**
 * Two snapshots are comparable only if they cover a SIMILAR span.
 *
 * 20% tolerance, so a 28-day window still pairs with a 26- or 30-day one (GSC's
 * 2–3 day reporting lag shifts range ends around), while a 28-day window never
 * pairs with a 16-month one.
 */
function comparableSpan(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return true; // no range info — fall back to old behaviour
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return hi <= lo * 1.2;
}

/**
 * The snapshot to measure the active one against.
 *
 * Chronologically previous, but ONLY if it covers a comparable span. Without
 * that check a 28-day refresh sitting next to a 16-month history produced
 * "Clicks 100, was 2,819, down 96.5%" — both numbers correct, the delta
 * meaningless, and alarming enough to look like the app had synced the wrong
 * website. An explicit user choice is always honoured; an automatic pick that
 * would mislead is dropped, because no delta is better than a wrong one.
 */
export function resolveCompareId(
  snapshots: Snapshot[],
  activeId: string | null,
  explicit: string | null,
): string | null {
  if (explicit && snapshots.some((s) => s.id === explicit)) return explicit;
  if (!activeId) return null;
  const asc = [...snapshots].sort((a, b) => sortKey(a) - sortKey(b));
  const idx = asc.findIndex((s) => s.id === activeId);
  if (idx <= 0) return null;
  const activeSpan = spanDays(asc[idx]);
  // Walk back to the most recent snapshot of a comparable span, rather than
  // stopping at the immediately-previous one and giving up.
  for (let i = idx - 1; i >= 0; i--) {
    if (comparableSpan(activeSpan, spanDays(asc[i]))) return asc[i].id;
  }
  return null;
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
 * Every UNIQUE keyword across all of a project's snapshots — the complete
 * keyword list in the database. Deduped by query, keeping the newest snapshot's
 * metrics, with a count of how many snapshots each appears in.
 */
export function useAllProjectQueries(projectId: string | null): ScoredQuery[] {
  return (
    useLiveQuery(async () => {
      if (!projectId) return [];
      const snaps = await db.snapshot.where("projectId").equals(projectId).toArray();
      const order = new Map(snaps.map((s) => [s.id, s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt]));
      const rows = await db.queryRow.where("projectId").equals(projectId).toArray();
      const byQuery = new Map<string, { row: (typeof rows)[number]; rank: number; count: number }>();
      for (const r of rows) {
        const rank = order.get(r.snapshotId) ?? 0;
        const cur = byQuery.get(r.query);
        if (!cur) byQuery.set(r.query, { row: r, rank, count: 1 });
        else {
          cur.count += 1;
          if (rank >= cur.rank) {
            cur.row = r;
            cur.rank = rank;
          }
        }
      }
      return [...byQuery.values()].map(({ row, count }) => ({ ...row, ...computeOpp(row), seenIn: count }));
    }, [projectId]) ?? []
  );
}

/** Every UNIQUE page across all of a project's snapshots (newest metrics + count). */
export function useAllProjectPages(projectId: string | null): ScoredPage[] {
  return (
    useLiveQuery(async () => {
      if (!projectId) return [];
      const snaps = await db.snapshot.where("projectId").equals(projectId).toArray();
      const order = new Map(snaps.map((s) => [s.id, s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt]));
      const rows = await db.pageRow.where("projectId").equals(projectId).toArray();
      const byPage = new Map<string, { row: (typeof rows)[number]; rank: number; count: number }>();
      for (const r of rows) {
        const rank = order.get(r.snapshotId) ?? 0;
        const cur = byPage.get(r.page);
        if (!cur) byPage.set(r.page, { row: r, rank, count: 1 });
        else {
          cur.count += 1;
          if (rank >= cur.rank) {
            cur.row = r;
            cur.rank = rank;
          }
        }
      }
      return [...byPage.values()].map(({ row, count }) => ({ ...row, ...computeOpp(row), seenIn: count }));
    }, [projectId]) ?? []
  );
}

export interface TrendPoint {
  snapshotId: string;
  label: string;
  sort: number;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** A keyword/page's metrics across every snapshot it appears in, oldest first. */
export function useTrend(projectId: string | null, kind: GamePlanKind, value: string | null): TrendPoint[] {
  return (
    useLiveQuery(async () => {
      if (!projectId || !value) return [];
      const snaps = await db.snapshot.where("projectId").equals(projectId).toArray();
      const byId = new Map(snaps.map((s) => [s.id, s]));
      const recs =
        kind === "keyword"
          ? await db.queryRow.where("query").equals(value).toArray()
          : await db.pageRow.where("page").equals(value).toArray();
      const points: TrendPoint[] = [];
      for (const r of recs) {
        if (r.projectId !== projectId) continue;
        const s = byId.get(r.snapshotId);
        if (!s) continue;
        points.push({
          snapshotId: s.id,
          label: s.label,
          sort: s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        });
      }
      return points.sort((a, b) => a.sort - b.sort);
    }, [projectId, kind, value]) ?? []
  );
}

export interface Relation {
  value: string; // the related page url or query
  clicks: number;
  impressions: number;
  position: number;
}
export interface RelationResult {
  items: Relation[];
  real: boolean; // true = from a query×page table; false = inferred by text similarity
}

const INFER_MIN_SCORE = 250;
const INFER_LIMIT = 8;

/** Pages a keyword likely ranks on — real query×page data if present, else inferred. */
export function useRelatedPages(snapshotId: string | null, query: string | null): RelationResult {
  return (
    useLiveQuery(async () => {
      if (!snapshotId || !query) return { items: [], real: false };
      const joined = await db.queryPageRow
        .where("snapshotId")
        .equals(snapshotId)
        .filter((r) => r.query === query)
        .toArray();
      if (joined.length > 0) {
        return {
          real: true,
          items: joined
            .sort((a, b) => b.clicks - a.clicks)
            .map((r) => ({ value: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position })),
        };
      }
      const pages = await db.pageRow.where("snapshotId").equals(snapshotId).toArray();
      const ranked = rankStrings(query, pages.map((p) => pageSearchText(p.page)))
        .filter((r) => r.score >= INFER_MIN_SCORE)
        .slice(0, INFER_LIMIT)
        .map((r) => pages[r.index]);
      return {
        real: false,
        items: ranked.map((p) => ({ value: p.page, clicks: p.clicks, impressions: p.impressions, position: p.position })),
      };
    }, [snapshotId, query]) ?? { items: [], real: false }
  );
}

/** Keywords a page likely ranks for — real query×page data if present, else inferred. */
export function useRelatedKeywords(snapshotId: string | null, page: string | null): RelationResult {
  return (
    useLiveQuery(async () => {
      if (!snapshotId || !page) return { items: [], real: false };
      const joined = await db.queryPageRow
        .where("snapshotId")
        .equals(snapshotId)
        .filter((r) => r.page === page)
        .toArray();
      if (joined.length > 0) {
        return {
          real: true,
          items: joined
            .sort((a, b) => b.clicks - a.clicks)
            .map((r) => ({ value: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position })),
        };
      }
      const queries = await db.queryRow.where("snapshotId").equals(snapshotId).toArray();
      const slug = pageSearchText(page);
      const ranked = rankStrings(slug, queries.map((q) => q.query))
        .filter((r) => r.score >= INFER_MIN_SCORE)
        .slice(0, INFER_LIMIT)
        .map((r) => queries[r.index]);
      return {
        real: false,
        items: ranked.map((q) => ({ value: q.query, clicks: q.clicks, impressions: q.impressions, position: q.position })),
      };
    }, [snapshotId, page]) ?? { items: [], real: false }
  );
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
