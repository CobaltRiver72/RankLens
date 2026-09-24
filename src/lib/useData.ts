import { useLiveQuery } from "dexie-react-hooks";
import { db, type Snapshot, type GamePlanKind } from "@/lib/db";
import {
  isRangeId,
  resolveRange,
  rangeId,
  previousPeriod,
  useRows,
  useLiveGsc,
  type RowFilter,
} from "@/lib/gsc/live";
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

  // Only fetched when the project actually has exclusions: for a long live
  // range this is every keyword × page pair.
  const qp = useRows("queryPages", ex.active ? snapshotId : null);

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
  // A live range compares against another range — by default the period just
  // before it, of the same length. Nothing is fetched until a view asks, and
  // nothing is stored either way.
  if (isRangeId(activeId)) {
    if (isRangeId(explicit)) return explicit;
    const r = resolveRange(activeId);
    if (!r || r.spec.kind === "all") return null;
    const prev = previousPeriod(r);
    return rangeId(r.projectId, { kind: "fixed", start: prev.start, end: prev.end });
  }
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
  const rows = useRows("queries", activeId);
  const prev = useRows("queries", compareId);
  return React.useMemo(() => {
    if (!rows) return [];
    const scored = scoreQueries(rows);
    if (!prev || prev.length === 0) return scored;
    return attachMomentum(scored, (r) => r.query, prev, (p) => p.query);
  }, [rows, prev]);
}

export function useScoredPages(activeId: string | null, compareId: string | null): ScoredPage[] {
  const rows = useRows("pages", activeId);
  const prev = useRows("pages", compareId);
  return React.useMemo(() => {
    if (!rows) return [];
    const scored = scorePages(rows);
    if (!prev || prev.length === 0) return scored;
    return attachMomentum(scored, (r) => r.page, prev, (p) => p.page);
  }, [rows, prev]);
}

/** Raw GSC rows for a snapshot or a live range. undefined while loading. */
export const useQueryRows = (id: string | null) => useRows("queries", id);
export const usePageRows = (id: string | null) => useRows("pages", id);
export const useDateRows = (id: string | null) => useRows("dates", id);
export const useDeviceRows = (id: string | null) => useRows("devices", id);
export const useCountryRows = (id: string | null) => useRows("countries", id);
export const useQueryPageRows = (id: string | null, f?: RowFilter) => useRows("queryPages", id, f);

/** The id for "everything stored" for a live client, or null when not live. */
function useAllRangeId(projectId: string | null): string | null {
  const { mode } = useLiveGsc(projectId);
  return mode === "live" && projectId ? rangeId(projectId, { kind: "all" }) : null;
}

/**
 * Every UNIQUE keyword across all of a project's snapshots — the complete
 * keyword list in the database. Deduped by query, keeping the newest snapshot's
 * metrics, with a count of how many snapshots each appears in.
 */
export function useAllProjectQueries(projectId: string | null): ScoredQuery[] {
  // Live: every keyword across every stored day, summed once by the server.
  const allId = useAllRangeId(projectId);
  const liveRows = useRows("queries", allId);
  const stored = useLiveQuery(async () => {
      if (!projectId || allId) return [];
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
    }, [projectId, allId]);
  return React.useMemo(
    () => (allId ? (liveRows ?? []).map((r) => ({ ...r, ...computeOpp(r), seenIn: 1 })) : (stored ?? [])),
    [allId, liveRows, stored],
  );
}

/** Every UNIQUE page across all of a project's snapshots (newest metrics + count). */
export function useAllProjectPages(projectId: string | null): ScoredPage[] {
  const allId = useAllRangeId(projectId);
  const liveRows = useRows("pages", allId);
  const stored = useLiveQuery(async () => {
      if (!projectId || allId) return [];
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
    }, [projectId, allId]);
  return React.useMemo(
    () => (allId ? (liveRows ?? []).map((r) => ({ ...r, ...computeOpp(r), seenIn: 1 })) : (stored ?? [])),
    [allId, liveRows, stored],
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

/**
 * A keyword/page's metrics over time, oldest first. Live: one point per week
 * across all stored history, summed from its days. Otherwise: one point per
 * snapshot it appears in.
 */
export function useTrend(projectId: string | null, kind: GamePlanKind, value: string | null): TrendPoint[] {
  const allId = useAllRangeId(projectId);
  const [live, setLive] = React.useState<{ key: string; points: TrendPoint[] } | null>(null);
  const liveKey = `${allId}|${kind}|${value}`;
  React.useEffect(() => {
    if (!allId || !value) return;
    let cancelled = false;
    const r = resolveRange(allId);
    void (async () => {
      const { liveStatus } = await import("@/lib/gsc/live");
      const st = await liveStatus();
      const client = r ? st.byProject.get(r.projectId) : undefined;
      if (!client || !r) return;
      const all = resolveRange(allId, client.stored?.firstDay)!;
      const q = new URLSearchParams({ client: client.clientId, start: all.start, end: all.end });
      q.set(kind === "keyword" ? "query" : "page", value);
      const res = await fetch(`/api/gsc/series?${q}`, { cache: "no-store" });
      const body = res.ok ? ((await res.json()) as { rows: { date: string; clicks: number; impressions: number; position: number }[] }) : { rows: [] };
      if (!cancelled) setLive({ key: liveKey, points: weekly(body.rows, allId) });
    })().catch(() => !cancelled && setLive({ key: liveKey, points: [] }));
    return () => {
      cancelled = true;
    };
  }, [liveKey, allId, kind, value]);

  const stored = useLiveQuery(async () => {
      if (!projectId || !value || allId) return [];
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
    }, [projectId, kind, value, allId]);
  if (allId) return live?.key === liveKey ? live.points : [];
  return stored ?? [];
}

/** Sum a day series into weeks (Monday start); position weighted by impressions. */
function weekly(
  days: { date: string; clicks: number; impressions: number; position: number }[],
  id: string,
): TrendPoint[] {
  const byWeek = new Map<string, { clicks: number; impressions: number; posW: number }>();
  for (const d of days) {
    const dt = new Date(`${d.date}T12:00:00`);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const wk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    const a = byWeek.get(wk) ?? { clicks: 0, impressions: 0, posW: 0 };
    a.clicks += d.clicks;
    a.impressions += d.impressions;
    a.posW += d.position * d.impressions;
    byWeek.set(wk, a);
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([wk, a]) => ({
      snapshotId: id,
      label: `Week of ${wk}`,
      sort: Date.parse(wk),
      clicks: a.clicks,
      impressions: a.impressions,
      ctr: a.impressions ? a.clicks / a.impressions : 0,
      position: a.impressions ? a.posW / a.impressions : 0,
    }));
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
  const joinedRows = useRows("queryPages", query ? snapshotId : null, { query: query ?? undefined });
  const pageRows = useRows("pages", query ? snapshotId : null);
  return React.useMemo(() => {
      if (!snapshotId || !query || !joinedRows || !pageRows) return { items: [], real: false };
      const joined = joinedRows;
      if (joined.length > 0) {
        return {
          real: true,
          items: joined
            .sort((a, b) => b.clicks - a.clicks)
            .map((r) => ({ value: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position })),
        };
      }
      const pages = pageRows;
      const ranked = rankStrings(query, pages.map((p) => pageSearchText(p.page)))
        .filter((r) => r.score >= INFER_MIN_SCORE)
        .slice(0, INFER_LIMIT)
        .map((r) => pages[r.index]);
      return {
        real: false,
        items: ranked.map((p) => ({ value: p.page, clicks: p.clicks, impressions: p.impressions, position: p.position })),
      };
    }, [snapshotId, query, joinedRows, pageRows]);
}

/** Keywords a page likely ranks for — real query×page data if present, else inferred. */
export function useRelatedKeywords(snapshotId: string | null, page: string | null): RelationResult {
  const joinedRows = useRows("queryPages", page ? snapshotId : null, { pageExact: page ?? undefined });
  const queryRows = useRows("queries", page ? snapshotId : null);
  return React.useMemo(() => {
      if (!snapshotId || !page || !joinedRows || !queryRows) return { items: [], real: false };
      const joined = joinedRows;
      if (joined.length > 0) {
        return {
          real: true,
          items: joined
            .sort((a, b) => b.clicks - a.clicks)
            .map((r) => ({ value: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position })),
        };
      }
      const queries = queryRows;
      const slug = pageSearchText(page);
      const ranked = rankStrings(slug, queries.map((q) => q.query))
        .filter((r) => r.score >= INFER_MIN_SCORE)
        .slice(0, INFER_LIMIT)
        .map((r) => queries[r.index]);
      return {
        real: false,
        items: ranked.map((q) => ({ value: q.query, clicks: q.clicks, impressions: q.impressions, position: q.position })),
      };
    }, [snapshotId, page, joinedRows, queryRows]);
}

/**
 * Snapshot KPI totals, preferring the Dates table (true site totals) and
 * falling back to summing query rows when no Dates table was imported.
 */
export function useSnapshotTotals(snapshotId: string | null): Totals | null {
  const dates = useRows("dates", snapshotId);
  // Only needed when there is no Dates table (some file imports).
  const queries = useRows("queries", dates && dates.length === 0 ? snapshotId : null);
  return React.useMemo(() => {
    if (!snapshotId || !dates) return null;
    if (dates.length > 0) return totalsFrom(dates);
    if (!queries) return null;
    return queries.length ? totalsFrom(queries) : null;
  }, [snapshotId, dates, queries]);
}
