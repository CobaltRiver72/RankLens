// ---------------------------------------------------------------------------
// Frozen snapshots (docs/DATA-PLAN.md §5.2): every number a client or the CEO will ask about, as it stood on one day.
//
//   baseline   the day the SEO work began ("start"): written once when a client's start date is saved, then locked
//   month      one calendar month ("month"): written once, on the 1st for the month before, never recomputed
//   now        today ("now"): not stored as a snapshot, built for a "Since we started" draft so it compares like with like
//
// The same builders make all three, so a baseline and a "now" are always measured the same way. Every part says WHICH source it
// came from and WHICH DAY it really comes from: a baseline built from a start date in the past uses what was stored on or nearest
// after that day, and says so.
//
// Pure: the server reads the stored checks, scans and rounds and passes them in. Nothing here invents a number.
// ---------------------------------------------------------------------------

import { isImportedSource } from "../grid/import.ts";
import { addDays } from "../placement/results.ts";
import { clientMetrics } from "../grid/metrics.ts";
import { googlePosition, mapPosition, ownMapItem, type RankCheck, type RankIdentity } from "./rankings.ts";
import { monthRange } from "./monthly.ts";
import { CATEGORY_LABEL, ISSUE_CATEGORIES, OPEN_ISSUE_STATUSES, type Issue, type IssueCategory } from "../issues/model.ts";
import { fixedDay, statusOn, type IssueEvent } from "../issues/history.ts";
import { buildIssuesMonth, isClientIssue, type IssueRef } from "../issues/month.ts";

export const SNAPSHOT_VERSION = 1;
const DAY = 86_400_000;
/** How far before the asked day a stored check may be, when nothing was stored on or after it. */
const MAX_BEFORE_DAYS = 14;
/** How old the newest check may be for "now". */
const MAX_STALE_DAYS = 30;

export type SnapshotSpec = { kind: "start"; day: string } | { kind: "month"; month: string } | { kind: "now"; day: string };

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const dayStartMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** The day a snapshot stands for: the start day, the month's last day, or today. */
export function specAsOf(spec: SnapshotSpec): string {
  return spec.kind === "month" ? monthRange(spec.month).end : spec.day;
}

/** The Search Console days a snapshot counts: 28 days before the start, the whole month, or the last 28 settled days. */
export function gscWindow(spec: SnapshotSpec): { start: string; end: string } {
  if (spec.kind === "start") return { start: addDays(spec.day, -28), end: addDays(spec.day, -1) };
  if (spec.kind === "month") return monthRange(spec.month);
  const end = addDays(spec.day, -3);
  return { start: addDays(end, -27), end };
}

/**
 * The item that stands for the spec's day, from items in time order.
 *   start: the first on or after the day; else the last one up to 14 days before it.
 *   month: the last one inside the month.
 *   now:   the last one up to today, if it is not more than 30 days old.
 */
export function pickFor<T>(sorted: readonly T[], at: (t: T) => number, spec: SnapshotSpec): T | null {
  if (!sorted.length) return null;
  if (spec.kind === "start") {
    const target = dayStartMs(spec.day);
    const after = sorted.find((t) => at(t) >= target);
    if (after) return after;
    const before = [...sorted].reverse().find((t) => at(t) < target && at(t) >= target - MAX_BEFORE_DAYS * DAY);
    return before ?? null;
  }
  const [from, to] = spec.kind === "month" ? [dayStartMs(`${spec.month}-01`), dayStartMs(addDays(monthRange(spec.month).end, 1)) - 1] : [dayStartMs(spec.day) - MAX_STALE_DAYS * DAY, dayStartMs(spec.day) + DAY - 1];
  const inside = sorted.filter((t) => at(t) >= from && at(t) <= to);
  return inside.length ? inside[inside.length - 1] : null;
}

/** "The first stored check was 40 days after the start date." for a start snapshot whose data begins later than the start day. */
function lateNote(spec: SnapshotSpec, firstDay: string | null, what: string): string | undefined {
  if (spec.kind !== "start" || !firstDay) return undefined;
  const late = Math.round((dayStartMs(firstDay) - dayStartMs(spec.day)) / DAY);
  if (late >= 3) return `The first ${what} stored was on ${firstDay}, ${late} days after the start date, so that is what the starting point uses.`;
  if (late <= -3) return `Nothing was stored on or after the start date; this is the nearest ${what}, on ${firstDay}.`;
  return undefined;
}

export interface Sourced {
  /** Where the numbers come from, in the client's words ("Google Search Console"). */
  source: string;
  /** The day the numbers really come from (the earliest, when they come from several days). */
  day: string;
  /** The latest day, when it is a different day. */
  dayTo?: string;
  note?: string;
}

// --- Search Console -----------------------------------------------------------------------------------------------------------

export interface SnapSearch extends Sourced {
  period: { start: string; end: string };
  clicks: number;
  impressions: number;
  /** 0–1. */
  ctr: number;
  position: number | null;
}

// --- Google Analytics (visits and leads from Google search) -------------------------------------------------------------------

/** The numbers of one group of visits: visits (sessions), the share that stayed, leads, leads per visit. All from src/lib/ga4/numbers.ts, on the server. */
export interface SnapGa4Numbers {
  visits: number;
  stayed: number;
  leads: number;
  leadRate: number;
}
/** Visits and leads from Google Analytics for the snapshot's window. Absent when the client has no Analytics, or Analytics does not cover the whole window (the snapshot's gaps say which). */
export interface SnapGa4 extends Sourced {
  period: { start: string; end: string };
  timeZone: string | null;
  /** The events that counted as leads when the snapshot was taken. Empty: leads were not counted. */
  leadEvents: string[];
  /** Visits from Google search. */
  google: SnapGa4Numbers;
  /** Visits from everywhere. */
  all: SnapGa4Numbers;
  topPages: { page: string; visits: number; leads: number }[];
  /** Days in the window Google flagged as approximate. */
  approxDays?: number;
}

// --- keyword positions --------------------------------------------------------------------------------------------------------

export interface SnapKeyword {
  keyword: string;
  location: string | null;
  google: { pos: number | null; day: string | null };
  map: { pos: number | null; day: string | null };
}
export interface SnapRankings extends Sourced {
  tracked: number;
  /** Keywords whose Google position was read. */
  googleRead: number;
  googlePage1: number;
  googleTop3: number;
  mapRead: number;
  mapTop3: number;
  keywords: SnapKeyword[];
}

const plainKey = (c: RankCheck) => `${String(c.keyword).toLowerCase()}|${String(c.location ?? "").toLowerCase()}`;
function groupChecks(cs: readonly RankCheck[]): Map<string, RankCheck[]> {
  const desktop = cs.filter((c) => (c.device ?? "desktop") !== "mobile");
  const m = new Map<string, RankCheck[]>();
  for (const c of desktop.length ? desktop : cs) m.set(plainKey(c), [...(m.get(plainKey(c)) ?? []), c].sort((a, b) => a.checkedAt - b.checkedAt));
  return m;
}

export function rankingsSnapshot(organic: readonly RankCheck[], maps: readonly RankCheck[], id: RankIdentity, spec: SnapshotSpec): SnapRankings | null {
  const og = groupChecks(organic);
  const mg = groupChecks(maps);
  const rows: SnapKeyword[] = [];
  const days: string[] = [];
  for (const key of new Set([...og.keys(), ...mg.keys()])) {
    const o = pickFor(og.get(key) ?? [], (c) => c.checkedAt, spec);
    const m = pickFor(mg.get(key) ?? [], (c) => c.checkedAt, spec);
    if (!o && !m) continue;
    const any = (o ?? m) as RankCheck;
    rows.push({
      keyword: any.keyword,
      location: any.location ?? null,
      google: { pos: o ? googlePosition(o.items, id.domain) : null, day: o ? dayOf(o.checkedAt) : null },
      map: { pos: m ? mapPosition(m.items, id) : null, day: m ? dayOf(m.checkedAt) : null },
    });
    if (o) days.push(dayOf(o.checkedAt));
    if (m) days.push(dayOf(m.checkedAt));
  }
  if (!rows.length) return null;
  rows.sort((a, b) => a.keyword.localeCompare(b.keyword));
  days.sort();
  const note = lateNote(spec, days[0] ?? null, "rank check");
  const ok = (n: number | null, max: number) => n != null && n <= max;
  return {
    source: "Google rank checks from the shop's area",
    day: days[0],
    ...(days[days.length - 1] !== days[0] ? { dayTo: days[days.length - 1] } : {}),
    ...(note ? { note } : {}),
    tracked: rows.length,
    googleRead: rows.filter((r) => r.google.day).length,
    googlePage1: rows.filter((r) => ok(r.google.pos, 10)).length,
    googleTop3: rows.filter((r) => ok(r.google.pos, 3)).length,
    mapRead: rows.filter((r) => r.map.day).length,
    mapTop3: rows.filter((r) => ok(r.map.pos, 3)).length,
    keywords: rows,
  };
}

const rankKey = (k: SnapKeyword) => `${String(k.keyword).toLowerCase()}|${String(k.location ?? "").toLowerCase()}`;

/**
 * Page-1 and top-3 counts over the keywords BOTH snapshots read, so keywords added (or dropped) between them can't read as a rise or a fall:
 * 30 keywords added, 12 of them already on page 1, is not "page 1: 3 → 15". Google and the map are matched apart. Null when either side has
 * no rank checks.
 */
export function matchedRanks(
  base: SnapRankings | null | undefined,
  now: SnapRankings | null | undefined,
): { compared: number; base: { page1: number; top3: number }; now: { page1: number; top3: number }; mapCompared: number; mapTop3: { base: number; now: number } } | null {
  if (!base?.keywords || !now?.keywords) return null;
  const then = new Map(base.keywords.map((k) => [rankKey(k), k]));
  const pairs = now.keywords.flatMap((k) => (then.has(rankKey(k)) ? [[then.get(rankKey(k))!, k] as const] : []));
  const google = pairs.filter(([a, b]) => a.google.day && b.google.day);
  const map = pairs.filter(([a, b]) => a.map.day && b.map.day);
  const within = (pos: number | null, max: number) => pos != null && pos <= max;
  return {
    compared: google.length,
    base: { page1: google.filter(([a]) => within(a.google.pos, 10)).length, top3: google.filter(([a]) => within(a.google.pos, 3)).length },
    now: { page1: google.filter(([, b]) => within(b.google.pos, 10)).length, top3: google.filter(([, b]) => within(b.google.pos, 3)).length },
    mapCompared: map.length,
    mapTop3: { base: map.filter(([a]) => within(a.map.pos, 3)).length, now: map.filter(([, b]) => within(b.map.pos, 3)).length },
  };
}

// --- Google Business Profile (the rating and reviews on the shop's map listing) -----------------------------------------------

export interface SnapGbp extends Sourced {
  name: string;
  rating: number | null;
  reviews: number | null;
}

/** The shop's rating and review count, from the map listing in the check that stands for the day (free: every map check carries them). */
export function gbpSnapshot(maps: readonly RankCheck[], id: RankIdentity, spec: SnapshotSpec): SnapGbp | null {
  let best: { at: number; name: string; rating: number | null; reviews: number | null } | null = null;
  for (const group of groupChecks(maps).values()) {
    const c = pickFor(group, (x) => x.checkedAt, spec);
    const mine = c ? ownMapItem(c.items, id) : null;
    if (!c || !mine || (mine.ratingValue == null && mine.ratingVotes == null)) continue;
    if (!best || c.checkedAt > best.at) best = { at: c.checkedAt, name: mine.title ?? "", rating: mine.ratingValue ?? null, reviews: mine.ratingVotes ?? null };
  }
  if (!best) return null;
  const note = lateNote(spec, dayOf(best.at), "map check");
  return { source: "Google Maps listing", day: dayOf(best.at), ...(note ? { note } : {}), name: best.name, rating: best.rating, reviews: best.reviews };
}

// --- map grid ------------------------------------------------------------------------------------------------------------------

export interface GridScanIn {
  depth?: number;
  id: string;
  keyword: string;
  size: number;
  spacingMiles: number;
  startedAt: number;
  finishedAt: number | null;
  status: string;
  /** Who made the scan: RankLens's own ("manual", "schedule", "claude") or an import tool ("brightlocal"). */
  source?: string;
  points: readonly { row: number; col: number; lat: number; lng: number; rank: number | null; top: string[]; suspect?: boolean }[];
}
export interface SnapGridScan {
  depth?: number;
  scanId: string;
  keyword: string;
  day: string;
  /** Only on a scan imported from another tool ("brightlocal"): its grid is not RankLens's, so it never joins a RankLens average or comparison. */
  source?: string;
  size: number;
  spacingMiles: number;
  points: number;
  /** 0–100. */
  shareTop3: number | null;
  /** 0–100. */
  foundAt: number | null;
  avgRank: number | null;
  /** cells[row][col]: the shop's rank at that spot, null = not found. */
  cells: (number | null)[][];
}
export interface SnapGrid extends Sourced {
  scans: SnapGridScan[];
}

/** Two map scans can be set against each other only when laid out alike: the same source family, size and spacing. */
export const sameScanGrid = (a: Pick<SnapGridScan, "source" | "size" | "spacingMiles" | "depth">, b: Pick<SnapGridScan, "source" | "size" | "spacingMiles" | "depth">) => (a.source ?? "own") === (b.source ?? "own") && (a.depth ?? 20) === (b.depth ?? 20) && a.size === b.size && a.spacingMiles === b.spacingMiles;

export function gridSnapshot(scans: readonly GridScanIn[], spec: SnapshotSpec): SnapGrid | null {
  const usable = scans.filter((s) => (s.status === "done" || s.status === "partial") && s.points.length > 0);
  const byKeyword = new Map<string, GridScanIn[]>();
  for (const s of usable) byKeyword.set(s.keyword, [...(byKeyword.get(s.keyword) ?? []), s]);
  const out: SnapGridScan[] = [];
  for (const list of byKeyword.values()) {
    list.sort((a, b) => (a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt));
    const s = pickFor(list, (x) => x.finishedAt ?? x.startedAt, spec);
    if (!s) continue;
    const m = clientMetrics(s.points as never);
    if (!m.points) continue;
    const cells: (number | null)[][] = Array.from({ length: s.size }, () => Array.from({ length: s.size }, () => null));
    for (const p of s.points) if (cells[p.row]?.[p.col] !== undefined) cells[p.row][p.col] = p.suspect ? null : p.rank;
    out.push({ scanId: s.id, keyword: s.keyword, day: dayOf(s.finishedAt ?? s.startedAt), ...(isImportedSource(s.source) ? { source: s.source } : {}), size: s.size, spacingMiles: s.spacingMiles, ...(s.depth === 100 ? { depth: 100 } : {}), points: m.points, shareTop3: m.shareTop3, foundAt: m.foundAt, avgRank: m.avgRank, cells });
  }
  if (!out.length) return null;
  out.sort((a, b) => a.keyword.localeCompare(b.keyword));
  const days = out.map((s) => s.day).sort();
  const note = lateNote(spec, days[0], "map scan");
  return { source: "Google Maps scan from a grid of spots around the shop", day: days[0], ...(days[days.length - 1] !== days[0] ? { dayTo: days[days.length - 1] } : {}), ...(note ? { note } : {}), scans: out };
}

// --- links ---------------------------------------------------------------------------------------------------------------------

export interface SnapLinks extends Sourced {
  /** Referring domains whose first-seen date is on or before the day (spam left out). */
  referringDomains: number | null;
  /** Referring domains with no first-seen date: counted in neither side of a comparison. */
  undated: number;
  /** Links in the Link Plan live on or before the day. */
  planLive: number;
  planVerified: number;
}

// --- work ----------------------------------------------------------------------------------------------------------------------

export interface SnapWork extends Sourced {
  /** Work items finished on or before the day. */
  doneToDate: number;
}

// --- site issues ---------------------------------------------------------------------------------------------------------------------

export interface SnapIssues extends Sourced {
  /** Counted to the day the snapshot stands for, from the issue register and its history. */
  totals: { found: number; fixed: number; open: number; openHighOrCritical: number; setAside: number };
  /** Found and fixed to date, by category (only categories with something). */
  byCategory: { category: IssueCategory; label: string; found: number; fixed: number }[];
  /** A month snapshot's own list, in the words a client reads: what was found, fixed and set aside in the month, and what high-priority was open at its end. */
  month?: { found: IssueRef[]; fixed: IssueRef[]; setAside: number; openHighOrCritical: IssueRef[] };
}

/** The issue register as it stood on the snapshot's day. Null when the client has no issue recorded by then. */
export function issuesPart(issues: readonly Issue[], events: readonly IssueEvent[], spec: SnapshotSpec): SnapIssues | null {
  const asOf = specAsOf(spec);
  const seen = issues.filter((i) => i.firstSeen <= asOf && isClientIssue(i));
  if (!seen.length) return null;
  const open = seen.filter((i) => (OPEN_ISSUE_STATUSES as readonly string[]).includes(statusOn(i, events, asOf) ?? ""));
  const fixedBy = (i: Issue) => {
    const d = fixedDay(i, events);
    return !!d && d <= asOf;
  };
  const byCategory = ISSUE_CATEGORIES.map((c) => ({ category: c, label: CATEGORY_LABEL[c], found: seen.filter((i) => i.category === c).length, fixed: seen.filter((i) => i.category === c && fixedBy(i)).length })).filter((x) => x.found);
  const m = spec.kind === "month" ? buildIssuesMonth({ issues: seen, events, month: spec.month }) : null;
  return {
    source: "Our issue records and their history",
    day: asOf,
    totals: {
      found: seen.length,
      fixed: seen.filter(fixedBy).length,
      open: open.length,
      openHighOrCritical: open.filter((i) => i.severity === "high" || i.severity === "critical").length,
      setAside: seen.filter((i) => statusOn(i, events, asOf) === "wontfix").length,
    },
    byCategory,
    ...(spec.kind === "month" ? { month: { found: m?.found.items ?? [], fixed: m?.fixed.items ?? [], setAside: m?.setAside ?? 0, openHighOrCritical: m?.stillOpen.items ?? [] } } : {}),
  };
}

// --- the snapshot --------------------------------------------------------------------------------------------------------------

export interface Snapshot {
  version: number;
  kind: SnapshotSpec["kind"];
  /** The day it stands for. */
  asOf: string;
  month?: string;
  takenAt: number;
  client: { id: string; name: string; domain?: string };
  search: SnapSearch | null;
  rankings: SnapRankings | null;
  mapGrid: SnapGrid | null;
  ai: import("./aiSnapshot.ts").SnapAi | null;
  gbp: SnapGbp | null;
  links: SnapLinks | null;
  work: SnapWork | null;
  /** The issue register on that day (found, fixed, open, set aside; the month's list for a month). Absent in snapshots written before issues were kept. */
  issues?: SnapIssues | null;
  /** Visits and leads from Google Analytics, when the client has it and it covers the window. Absent in snapshots written before Analytics, and for a client without it. */
  ga4?: SnapGa4 | null;
  /** A monthly summary written after its month, from what was stored then (the server wasn't writing summaries yet). */
  backfilled?: boolean;
  /** Plain reasons a part is missing ("Search Console isn't connected"), so a gap is explained, never silent. */
  gaps: string[];
}

/** The pieces a snapshot is made of, as the gatherer read them; `assemble` puts the header on. */
export function assemble(spec: SnapshotSpec, client: Snapshot["client"], parts: Partial<Pick<Snapshot, "search" | "rankings" | "mapGrid" | "ai" | "gbp" | "links" | "work" | "issues" | "ga4">> & { gaps?: string[] }, takenAt: number): Snapshot {
  return {
    version: SNAPSHOT_VERSION,
    kind: spec.kind,
    asOf: specAsOf(spec),
    ...(spec.kind === "month" ? { month: spec.month } : {}),
    takenAt,
    client,
    search: parts.search ?? null,
    rankings: parts.rankings ?? null,
    mapGrid: parts.mapGrid ?? null,
    ai: parts.ai ?? null,
    gbp: parts.gbp ?? null,
    links: parts.links ?? null,
    work: parts.work ?? null,
    issues: parts.issues ?? null,
    // Only when the client has Analytics: a snapshot of a client without it is exactly what it was before.
    ...(parts.ga4 ? { ga4: parts.ga4 } : {}),
    gaps: parts.gaps ?? [],
  };
}

// --- links and work from the vault's tables ------------------------------------------------------------------------------------

export function linksPart(
  plan: readonly { projectId: string; status: string; liveAt?: string; verifiedAt?: number }[],
  domains: { referring: number | null; undated: number } | null,
  asOf: string,
): SnapLinks | null {
  const upTo = (d?: string) => !!d && d <= asOf;
  const live = plan.filter((l) => (l.status === "live" || l.status === "verified") && upTo(l.liveAt));
  const verified = plan.filter((l) => l.status === "verified" && upTo(l.liveAt));
  if (!domains && !plan.length) return null;
  return {
    source: domains ? "Backlink imports and the Link Plan" : "The Link Plan",
    day: asOf,
    referringDomains: domains?.referring ?? null,
    undated: domains?.undated ?? 0,
    planLive: live.length,
    planVerified: verified.length,
  };
}

export function workPart(work: readonly { status: string; doneOn?: string; kind: string; title: string }[], asOf: string): SnapWork {
  const done = work.filter((w) => w.status === "done" && w.doneOn && w.doneOn <= asOf && w.kind !== "disavow" && !/disavow/i.test(w.title));
  return { source: "Our work records", day: asOf, doneToDate: done.length };
}
