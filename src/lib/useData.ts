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

  const qp = useLiveQuery(async () => {
    if (!snapshotId || !ex.active || !withQueries) return [];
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
  }, [snapshotId, sig, withQueries]);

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
  const rows = useLiveQuery(
    () => (activeId ? db.queryRow.where("snapshotId").equals(activeId).toArray() : []),
    [activeId],
  );
  const prev = useLiveQuery(
    () => (compareId ? db.queryRow.where("snapshotId").equals(compareId).toArray() : []),
    [compareId],
  );
  const snap = useActiveSnapshot(activeId);
  const withLost = !!opts.withLost;
  return React.useMemo(() => {
    if (!rows || snap === undefined) return EMPTY_QUERIES;
    const scored = scoreQueries(rows, monthlyFactor(snap));
    if (!prev || prev.length === 0) return scored;
    const moved = attachMomentum(scored, (r) => r.query, prev, (p) => p.query);
    // A manual export stops at 1,000 rows, so absence from it proves nothing.
    if (!withLost || !snap || snap.queriesCapped) return moved;
    return moved.concat(lostSince(new Set(rows.map((r) => r.query)), prev, (p) => p.query));
  }, [rows, prev, snap, withLost]);
}

export function useScoredPages(
  activeId: string | null,
  compareId: string | null,
  opts: { withLost?: boolean } = {},
): ScoredPage[] {
  const rows = useLiveQuery(
    () => (activeId ? db.pageRow.where("snapshotId").equals(activeId).toArray() : []),
    [activeId],
  );
  const prev = useLiveQuery(
    () => (compareId ? db.pageRow.where("snapshotId").equals(compareId).toArray() : []),
    [compareId],
  );
  const snap = useActiveSnapshot(activeId);
  const withLost = !!opts.withLost;
  return React.useMemo(() => {
    if (!rows || snap === undefined) return EMPTY_PAGES;
    const scored = scorePages(rows, monthlyFactor(snap));
    if (!prev || prev.length === 0) return scored;
    const moved = attachMomentum(scored, (r) => r.page, prev, (p) => p.page);
    // Pages carry no "capped" flag; an API pull is uncapped, and a file export
    // is complete only when it stopped short of GSC's 1,000-row limit.
    const complete = !!snap && (snap.sourceType === "api" || snap.tables.pages < 1000);
    if (!withLost || !complete) return moved;
    return moved.concat(lostSince(new Set(rows.map((r) => r.page)), prev, (p) => p.page));
  }, [rows, prev, snap, withLost]);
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
export function useAllProjectQueries(projectId: string | null, anchorId: string | null = null): ScoredQuery[] {
  return (
    useLiveQuery(async () => {
      if (!projectId) return EMPTY_QUERIES;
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
    }, [projectId, anchorId]) ?? EMPTY_QUERIES
  );
}

/** Every UNIQUE page across the project's snapshots of the anchor's kind (newest metrics + count). */
export function useAllProjectPages(projectId: string | null, anchorId: string | null = null): ScoredPage[] {
  return (
    useLiveQuery(async () => {
      if (!projectId) return EMPTY_PAGES;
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
    }, [projectId, anchorId]) ?? EMPTY_PAGES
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
 * A keyword/page's metrics across the snapshots it appears in, oldest first.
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
  return (
    useLiveQuery(async () => {
      if (!projectId || !value) return [];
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
    }, [projectId, kind, value, anchorId]) ?? []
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
      // Through the `query` index: filtering the snapshot's whole join table
      // for one keyword walked every row of it on each drawer open.
      const joined = await db.queryPageRow
        .where("query")
        .equals(query)
        .filter((r) => r.snapshotId === snapshotId)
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
        .where("page")
        .equals(page)
        .filter((r) => r.snapshotId === snapshotId)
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
