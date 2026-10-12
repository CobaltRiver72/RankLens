import { useLiveQuery } from "dexie-react-hooks";
import { db, type Snapshot, type GamePlanKind } from "@/lib/db";
import {
  isRangeId,
  resolveRange,
  rangeId,
  previousPeriod,
  daysInRange,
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
  lostSince,
  computeOpp,
  totalsFrom,
  type ScoredQuery,
  type ScoredPage,
  type Totals,
} from "@/lib/engine/opportunities";

function sortKey(s: Snapshot): number {
  return s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt;
}

/**
 * Oldest first, and never a coin toss: range end, then import time, then id.
 *
 * Range end alone ties constantly — a "Last 28 days" and a "Last 3 months"
 * export made the same afternoon end on the same day — and a tie used to fall
 * back to whatever order the rows came out of IndexedDB in, which for these
 * tables is the order of their random UUIDs.
 */
function chronological(a: Snapshot, b: Snapshot): number {
  return sortKey(a) - sortKey(b) || a.importedAt - b.importedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const EMPTY_QUERIES: ScoredQuery[] = [];
const EMPTY_PAGES: ScoredPage[] = [];

export interface Exclusion {
  isExcluded: (url: string) => boolean;
  isExcludedQuery: (query: string) => boolean;
  active: boolean;
}

/**
 * Project URL exclusions: hides excluded pages and any keyword whose every
 * associated page (via query×page) is excluded. Persistent across syncs.
 *
 * @param withQueries  false when the caller only needs isExcluded(url) — Pages
 *                     and the detail drawer — so no join rows are read at all.
 */
export function useExclusion(projectId: string | null, snapshotId: string | null, withQueries = true): Exclusion {
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const sig = `${(project?.excludedPatterns ?? []).join("|")}__${(project?.excludedPages ?? []).join("|")}`;
  // Rebuilt only when the rules change, so isExcluded keeps its identity and
  // every memo keyed on it survives an unrelated re-render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ex = React.useMemo(() => makeExcluder(project), [sig]);

  // A live range is answered by the server: only fetched when the project
  // actually has exclusions, since for a long range it is every keyword × page
  // pair. A stored snapshot reads only the keywords that touch an excluded page.
  const live = isRangeId(snapshotId);
  const liveQp = useRows("queryPages", live && ex.active && withQueries ? snapshotId : null);
  const storedQp = useLiveQuery(async () => {
    if (!snapshotId || live || !ex.active || !withQueries) return [];
    // Only a keyword that TOUCHES an excluded page can end up hidden, so read
    // those keywords' join rows and nothing else. This used to load the
    // snapshot's entire query×page table — hundreds of thousands of rows — once
    // per consumer, the always-mounted detail drawer included.
    const pages = await db.pageRow.where("snapshotId").equals(snapshotId).toArray();
    const hit = pages.filter((p) => ex.isExcluded(p.page)).map((p) => p.page);
    if (hit.length === 0) return [];
    const touching = await db.queryPageRow
      .where("page")
      .anyOf(hit)
      .filter((r) => r.snapshotId === snapshotId)
      .toArray();
    const queries = [...new Set(touching.map((r) => r.query))];
    if (queries.length === 0) return [];
    return db.queryPageRow
      .where("query")
      .anyOf(queries)
      .filter((r) => r.snapshotId === snapshotId)
      .toArray();
  }, [snapshotId, sig, withQueries, live]);
  const qp = live ? liveQp : storedQp;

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

  // A stable function, for the same reason as `ex` above: a fresh closure per
  // render made every view's `scored` memo recompute on every keystroke.
  const isExcludedQuery = React.useCallback((q: string) => excludedQueries.has(q), [excludedQueries]);

  return { isExcluded: ex.isExcluded, isExcludedQuery, active: ex.active };
}

export function useProjectSnapshots(projectId: string | null): Snapshot[] {
  const snaps = useLiveQuery(
    () => (projectId ? db.snapshot.where("projectId").equals(projectId).toArray() : []),
    [projectId],
  );
  // Newest first. Memoized so the array keeps its identity between renders.
  return React.useMemo(() => [...(snaps ?? [])].sort((a, b) => chronological(b, a)), [snaps]);
}

/** Days covered by a snapshot's range, or null when it has no usable range. */
function spanDays(s: Snapshot): number | null {
  if (!s.rangeStart || !s.rangeEnd) return null;
  const a = Date.parse(`${s.rangeStart}T00:00:00Z`);
  const b = Date.parse(`${s.rangeEnd}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

/**
 * What to multiply a snapshot's totals by to get one month of them.
 *
 * Opportunity is shown as "clicks/mo", but a snapshot's impressions cover
 * whatever range it was pulled for. 1 when the range is unknown — the old
 * behaviour, and right for the monthly exports that have no dates on them.
 */
export function monthlyFactor(s: Snapshot | null | undefined): number {
  const days = s ? spanDays(s) : null;
  return days && days > 0 ? 30 / days : 1;
}

/**
 * monthlyFactor for a live range id: its own dates, with the client's real
 * first stored day for "all history" (unknown, it resolves to 16 months).
 */
function liveFactor(id: string, firstDay: string | null | undefined): number {
  const r = resolveRange(id, firstDay);
  const days = r ? daysInRange(r.start, r.end) : 0;
  return days > 0 ? 30 / days : 1;
}

/** The project a live range id names, or null for anything else. */
const liveProjectOf = (id: string | null): string | null => (isRangeId(id) ? (resolveRange(id)?.projectId ?? null) : null);

/** Two windows share at least one day. Without dates on both, they don't. */
function overlaps(a: Snapshot, b: Snapshot): boolean {
  if (!a.rangeStart || !a.rangeEnd || !b.rangeStart || !b.rangeEnd) return false;
  return a.rangeStart <= b.rangeEnd && b.rangeStart <= a.rangeEnd; // yyyy-mm-dd compares as text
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
 * website. An automatic pick that would mislead is dropped, because no delta
 * is better than a wrong one.
 *
 * And never a window that shares days with the active one. The silent daily
 * refresh stores a fresh trailing 28-day window every day, so "the previous
 * snapshot of a similar span" was yesterday's window — 27 of its 28 days the
 * same — and Decaying, the Δ columns and every KPI "was" figure measured a
 * one-day slide. The same rule turns down an explicit pick that overlaps (or
 * IS the active snapshot: choose X to compare against, then make X active, and
 * every delta read 0 — "Nothing is decaying — nice."). A refused explicit pick
 * falls back to the automatic one, whose label the views show.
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
  const active = activeId ? snapshots.find((s) => s.id === activeId) : undefined;
  if (explicit && explicit !== activeId) {
    const chosen = snapshots.find((s) => s.id === explicit);
    if (chosen && !(active && overlaps(chosen, active))) return explicit;
  }
  if (!active) return null;
  const asc = [...snapshots].sort(chronological);
  const idx = asc.indexOf(active);
  if (idx <= 0) return null;
  const activeSpan = spanDays(active);
  // Walk back to the most recent snapshot of a comparable span, rather than
  // stopping at the immediately-previous one and giving up.
  for (let i = idx - 1; i >= 0; i--) {
    if (overlaps(asc[i], active)) continue;
    if (comparableSpan(activeSpan, spanDays(asc[i]))) return asc[i].id;
  }
  return null;
}

/**
 * The snapshots whose rows may sit in one list beside the anchor's: the same
 * kind of window (see comparableSpan), overlapping or not, newest first.
 *
 * "All snapshots" used to merge everything, so a keyword missing from this
 * month's 28-day export showed up with its SIXTEEN-month totals and topped the
 * list. With no anchor, or an anchor without dates, nothing can be judged and
 * every snapshot is used, as before.
 */
export function unionSnapshots(snapshots: Snapshot[], anchorId: string | null): Snapshot[] {
  const anchor = anchorId ? snapshots.find((s) => s.id === anchorId) : undefined;
  const span = anchor ? spanDays(anchor) : null;
  const pool =
    span === null
      ? snapshots
      : snapshots.filter((s) => s.id === anchor!.id || (spanDays(s) !== null && comparableSpan(span, spanDays(s))));
  return [...pool].sort((a, b) => chronological(b, a));
}

/**
 * The snapshots a trend may plot, oldest first: the anchor, plus a chain of
 * windows of a similar length that never overlap it or each other.
 *
 * Plotting every snapshot mixed spans (one "Last 16 months" pull, sorted last,
 * drew a seventeen-fold spike) and, with a stored window per day, turned the
 * line into a 27-days-shared rolling blur. Walking outward from the anchor and
 * keeping only windows that end before the earliest one kept (or start after
 * the latest) gives period-over-period points.
 */
export function trendSnapshots(snapshots: Snapshot[], anchorId: string | null): Snapshot[] {
  const anchor = anchorId ? snapshots.find((s) => s.id === anchorId) : undefined;
  const span = anchor ? spanDays(anchor) : null;
  if (!anchor || span === null) return [...snapshots].sort(chronological);
  const asc = snapshots
    .filter((s) => s.id === anchor.id || (spanDays(s) !== null && comparableSpan(span, spanDays(s))))
    .sort(chronological);
  const at = asc.indexOf(anchor);
  const picked = [anchor];
  // Walking back, every candidate ends no later than the edge, so "does not
  // overlap" means "entirely before it"; walking forward, entirely after.
  let edge = anchor;
  for (let i = at - 1; i >= 0; i--) {
    if (overlaps(asc[i], edge)) continue;
    picked.unshift(asc[i]);
    edge = asc[i];
  }
  edge = anchor;
  for (let i = at + 1; i < asc.length; i++) {
    if (overlaps(asc[i], edge)) continue;
    picked.push(asc[i]);
    edge = asc[i];
  }
  return picked;
}

/**
 * The active snapshot's rows, scored, with momentum against `compareId`.
 *
 * Memoized on the live-query results. It used to rebuild every row on every
 * render — 120 ms and 400,000 fresh objects at 200k keywords — and because the
 * array was new each time, every memo downstream (exclusion filter, preset
 * sort, fuzzy search, TanStack's row models) recomputed on every keystroke and
 * on every drawer open.
 *
 * @param opts.withLost  also return rows for keywords the compare snapshot had
 *   clicks for and this one lacks entirely (flagged `lost`), when this snapshot
 *   is known to be complete — see lostSince().
 */
export function useScoredQueries(
  activeId: string | null,
  compareId: string | null,
  opts: { withLost?: boolean } = {},
): ScoredQuery[] {
  const rows = useRows("queries", activeId);
  const prev = useRows("queries", compareId);
  const liveProject = liveProjectOf(activeId);
  const { client } = useLiveGsc(liveProject);
  const firstDay = client?.stored?.firstDay;
  const snap = useActiveSnapshot(liveProject ? null : activeId);
  const withLost = !!opts.withLost;
  return React.useMemo(() => {
    if (!rows) return EMPTY_QUERIES;
    let factor: number;
    let complete: boolean;
    if (liveProject && activeId) {
      // The server's answer for a range is every keyword, never capped.
      factor = liveFactor(activeId, firstDay);
      complete = true;
    } else {
      if (snap === undefined) return EMPTY_QUERIES;
      factor = monthlyFactor(snap);
      // A manual export stops at 1,000 rows, so absence from it proves nothing.
      complete = !!snap && !snap.queriesCapped;
    }
    const scored = scoreQueries(rows, factor);
    if (!prev || prev.length === 0) return scored;
    const moved = attachMomentum(scored, (r) => r.query, prev, (p) => p.query);
    if (!withLost || !complete) return moved;
    return moved.concat(lostSince(new Set(rows.map((r) => r.query)), prev, (p) => p.query));
  }, [rows, prev, snap, withLost, liveProject, activeId, firstDay]);
}

export function useScoredPages(
  activeId: string | null,
  compareId: string | null,
  opts: { withLost?: boolean } = {},
): ScoredPage[] {
  const rows = useRows("pages", activeId);
  const prev = useRows("pages", compareId);
  const liveProject = liveProjectOf(activeId);
  const { client } = useLiveGsc(liveProject);
  const firstDay = client?.stored?.firstDay;
  const snap = useActiveSnapshot(liveProject ? null : activeId);
  const withLost = !!opts.withLost;
  return React.useMemo(() => {
    if (!rows) return EMPTY_PAGES;
    let factor: number;
    let complete: boolean;
    if (liveProject && activeId) {
      factor = liveFactor(activeId, firstDay);
      complete = true;
    } else {
      if (snap === undefined) return EMPTY_PAGES;
      factor = monthlyFactor(snap);
      // Pages carry no "capped" flag; an API pull is uncapped, and a file export
      // is complete only when it stopped short of GSC's 1,000-row limit.
      complete = !!snap && (snap.sourceType === "api" || snap.tables.pages < 1000);
    }
    const scored = scorePages(rows, factor);
    if (!prev || prev.length === 0) return scored;
    const moved = attachMomentum(scored, (r) => r.page, prev, (p) => p.page);
    if (!withLost || !complete) return moved;
    return moved.concat(lostSince(new Set(rows.map((r) => r.page)), prev, (p) => p.page));
  }, [rows, prev, snap, withLost, liveProject, activeId, firstDay]);
}

/** Raw GSC rows for a snapshot or a live range. undefined while loading. */
export const useQueryRows = (id: string | null, f?: RowFilter) => useRows("queries", id, f);
export const usePageRows = (id: string | null, f?: RowFilter) => useRows("pages", id, f);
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
 * monthlyFactor for whatever is active — a stored snapshot or a live range —
 * so a single row's "clicks/mo" (the detail drawer) matches the tables'.
 */
export function useMonthlyFactor(activeId: string | null): number {
  const liveProject = liveProjectOf(activeId);
  const { client } = useLiveGsc(liveProject);
  const snap = useActiveSnapshot(liveProject ? null : activeId);
  return liveProject && activeId ? liveFactor(activeId, client?.stored?.firstDay) : monthlyFactor(snap);
}

/** The snapshot record itself: undefined while loading, null when there is none. */
function useActiveSnapshot(activeId: string | null): Snapshot | null | undefined {
  return useLiveQuery(
    async () => (activeId ? ((await db.snapshot.get(activeId)) ?? null) : null),
    [activeId],
  );
}

/**
 * Every UNIQUE keyword across the project's snapshots of the anchor's kind
 * (see unionSnapshots) — deduped by query, keeping the newest snapshot's
 * metrics, with a count of how many snapshots each appears in.
 *
 * Read one snapshot at a time, newest first. It used to toArray() every
 * queryRow in the project in one go, and with a stored window per day that is
 * millions of rows held at once; now only the running result stays in memory.
 */
export function useAllProjectQueries(projectId: string | null, anchorId: string | null = null): ScoredQuery[] | undefined {
  // Live: every keyword across every stored day, summed once by the server.
  const allId = useAllRangeId(projectId);
  const liveRows = useRows("queries", allId);
  const { client } = useLiveGsc(allId ? projectId : null);
  const firstDay = client?.stored?.firstDay;
  const stored = useLiveQuery(async () => {
      if (!projectId || allId) return EMPTY_QUERIES;
      const snaps = unionSnapshots(await db.snapshot.where("projectId").equals(projectId).toArray(), anchorId);
      const byQuery = new Map<string, ScoredQuery>();
      for (const s of snaps) {
        const perMonth = monthlyFactor(s);
        for (const r of await db.queryRow.where("snapshotId").equals(s.id).toArray()) {
          const cur = byQuery.get(r.query);
          if (cur) cur.seenIn = (cur.seenIn ?? 1) + 1;
          else byQuery.set(r.query, { ...r, ...computeOpp(r, perMonth), seenIn: 1 });
        }
      }
      return [...byQuery.values()];
    }, [projectId, anchorId, allId]);
  // undefined while it is still being read: an empty list read as "0 unique … across all stored history".
  return React.useMemo(() => {
    if (!allId) return projectId ? stored : EMPTY_QUERIES;
    const perMonth = liveFactor(allId, firstDay);
    return liveRows?.map((r) => ({ ...r, ...computeOpp(r, perMonth), seenIn: 1 }));
  }, [allId, liveRows, stored, firstDay, projectId]);
}

/** Every UNIQUE page across the project's snapshots of the anchor's kind (newest metrics + count). */
export function useAllProjectPages(projectId: string | null, anchorId: string | null = null): ScoredPage[] | undefined {
  const allId = useAllRangeId(projectId);
  const liveRows = useRows("pages", allId);
  const { client } = useLiveGsc(allId ? projectId : null);
  const firstDay = client?.stored?.firstDay;
  const stored = useLiveQuery(async () => {
      if (!projectId || allId) return EMPTY_PAGES;
      const snaps = unionSnapshots(await db.snapshot.where("projectId").equals(projectId).toArray(), anchorId);
      const byPage = new Map<string, ScoredPage>();
      for (const s of snaps) {
        const perMonth = monthlyFactor(s);
        for (const r of await db.pageRow.where("snapshotId").equals(s.id).toArray()) {
          const cur = byPage.get(r.page);
          if (cur) cur.seenIn = (cur.seenIn ?? 1) + 1;
          else byPage.set(r.page, { ...r, ...computeOpp(r, perMonth), seenIn: 1 });
        }
      }
      return [...byPage.values()];
    }, [projectId, anchorId, allId]);
  // undefined while it is still being read: an empty list read as "0 unique … across all stored history".
  return React.useMemo(() => {
    if (!allId) return projectId ? stored : EMPTY_PAGES;
    const perMonth = liveFactor(allId, firstDay);
    return liveRows?.map((r) => ({ ...r, ...computeOpp(r, perMonth), seenIn: 1 }));
  }, [allId, liveRows, stored, firstDay, projectId]);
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
 *
 * @param anchorId  when given (the active snapshot), only period-over-period
 *                  windows comparable to it are plotted — see trendSnapshots().
 */
export function useTrend(
  projectId: string | null,
  kind: GamePlanKind,
  value: string | null,
  anchorId: string | null = null,
): TrendPoint[] {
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
      const all = await db.snapshot.where("projectId").equals(projectId).toArray();
      const snaps = anchorId ? trendSnapshots(all, anchorId) : all;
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
    }, [projectId, kind, value, anchorId, allId]);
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
  // Filtered by query: through the `query` index for a stored snapshot (see
  // rowsFor), by the server for a live range.
  const joinedRows = useRows("queryPages", query ? snapshotId : null, { query: query ?? undefined });
  const pageRows = useRows("pages", query ? snapshotId : null);
  return React.useMemo(() => {
    if (!snapshotId || !query || !joinedRows || !pageRows) return { items: [], real: false };
    if (joinedRows.length > 0) {
      return {
        real: true,
        items: [...joinedRows]
          .sort((a, b) => b.clicks - a.clicks)
          .map((r) => ({ value: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position })),
      };
    }
    const ranked = rankStrings(query, pageRows.map((p) => pageSearchText(p.page)))
      .filter((r) => r.score >= INFER_MIN_SCORE)
      .slice(0, INFER_LIMIT)
      .map((r) => pageRows[r.index]);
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
    if (joinedRows.length > 0) {
      return {
        real: true,
        items: [...joinedRows]
          .sort((a, b) => b.clicks - a.clicks)
          .map((r) => ({ value: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position })),
      };
    }
    const slug = pageSearchText(page);
    const ranked = rankStrings(slug, queryRows.map((q) => q.query))
      .filter((r) => r.score >= INFER_MIN_SCORE)
      .slice(0, INFER_LIMIT)
      .map((r) => queryRows[r.index]);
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
export function useSnapshotTotals(snapshotId: string | null, projectId: string | null = null): Totals | null {
  const dates = useRows("dates", snapshotId);
  // Only needed when there is no Dates table (some file imports).
  const queries = useRows("queries", dates && dates.length === 0 ? snapshotId : null);
  // Excluded pages are "hidden from every view", and the lists beside these KPIs leave them out. The totals counted them, so on a
  // hacked site with its spam pages excluded the Impressions card still said +300% with nothing in the tables behind it. Their
  // clicks and impressions come off the totals (page rows count a search once per page shown, so this is the closest the
  // data allows; never below zero).
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const sig = `${(project?.excludedPatterns ?? []).join("|")}__${(project?.excludedPages ?? []).join("|")}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ex = React.useMemo(() => makeExcluder(project), [sig]);
  const pages = useRows("pages", ex.active ? snapshotId : null);
  return React.useMemo(() => {
    if (!snapshotId || !dates) return null;
    let base: Totals | null;
    if (dates.length > 0) base = totalsFrom(dates);
    else if (!queries) return null;
    else base = queries.length ? totalsFrom(queries) : null;
    if (!base || !ex.active) return base;
    if (!pages) return null;
    const excluded = totalsFrom(pages.filter((p) => ex.isExcluded(p.page)));
    if (excluded.impressions === 0 && excluded.clicks === 0) return base;
    const clicks = Math.max(0, base.clicks - excluded.clicks);
    const impressions = Math.max(0, base.impressions - excluded.impressions);
    const posWeight = base.position * base.impressions - excluded.position * excluded.impressions;
    const position = impressions > 0 && posWeight / impressions >= 1 ? posWeight / impressions : base.position;
    return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position };
  }, [snapshotId, dates, queries, pages, ex]);
}

/**
 * A text field over a stored value that does not fight the database round-trip.
 *
 * Binding value={row.field} to a write-per-keystroke loses to React: after
 * every keystroke it puts the OLD value back until the live query catches up,
 * so the caret jumps to the end (editing mid-note was impossible) and anything
 * typed inside one round-trip is dropped. So the field keeps its own draft,
 * writes after a pause, on blur, and when it goes away, and adopts the stored
 * value again only while nobody is typing in it.
 *
 * @param resetKey  identifies the record being edited, for a field that is
 *                  reused across records (the detail drawer): a pending write
 *                  is flushed to the record being LEFT, never the next one.
 */
export function useDraft(stored: string, commit: (next: string) => void, resetKey = "", delayMs = 400) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const pending = React.useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const focused = React.useRef(false);

  const flush = React.useCallback(() => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    p.run();
  }, []);

  React.useEffect(
    () => () => {
      flush();
      setDraft(null);
    },
    [resetKey, flush],
  );

  React.useEffect(() => {
    if (!focused.current && !pending.current) setDraft(null);
  }, [stored]);

  return {
    value: draft ?? stored,
    onFocus: () => {
      focused.current = true;
    },
    onChange: (next: string) => {
      setDraft(next);
      if (pending.current) clearTimeout(pending.current.timer);
      // Bound to THIS render's commit, i.e. to the record on screen right now.
      pending.current = { run: () => commit(next), timer: setTimeout(flush, delayMs) };
    },
    onBlur: () => {
      focused.current = false;
      flush();
    },
  };
}
