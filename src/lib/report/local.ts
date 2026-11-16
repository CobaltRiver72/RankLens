// ---------------------------------------------------------------------------
// The local sections of the monthly client report (docs/LOCAL-AND-AI-PLAN.md, phase R): where the shop shows on the map, how its Google
// Business Profile compares, and pictures of Google's results.
//
// Pure: callers read the stored numbers (the map grid scans, the profile comparison, the pictures) and pass them in; this
// turns them into report sections and HTML. Nothing is invented: a section with no data is left out, a number the data doesn't have is
// left blank, every number says when it was taken. The agency's name is never added here.
// ---------------------------------------------------------------------------

import { comparableScans } from "./gridPicture.ts";
import { dayIn, monthWindow } from "./clientZone.ts";
import { esc as brandEsc } from "./brand/parts.ts";
import { TO_CONFIRM } from "./brand/plain.ts";
import { suppressNewReviews } from "./reviewQuality.ts";
import { pictureFromDetail, renderGridPictures, scanOfDetail, type GridDetailIn, type ReportGridPicture } from "./gridPicture.ts";
import { gridMismatch, normKey, type SectionSelection } from "./selection.ts";
import { brandGrid, type GridRules } from "./gridRules.ts";

/** One map grid scan as the server lists it (src/lib/grid/client.ts GridScanRow, the parts a report reads). */
export interface ReportGridScan {
  id: string;
  keyword: string;
  size: number;
  spacingMiles: number;
  startedAt: number;
  finishedAt: number | null;
  status: string;
  metrics: { points: number; avgRank: number | null; avgTotalRank: number | null; shareTop3: number | null; foundAt: number | null } | null;
  previousId?: string;
  /** "manual", "schedule", "claude", or an import tool ("brightlocal"). */
  source?: string;
  depth?:number; center?:{lat:number;lng:number};
}

/** The profile comparison (src/lib/gbp/client.ts GbpCompareResponse, the parts a report reads). */
export interface ReportGbpRow {
  name: string;
  isYou: boolean;
  rating?: number;
  reviews?: number;
  photos?: number;
  categories: string[];
  primaryCategory?: string;
  reviews30?: number;
  replyRate?: number | null;
  unanswered?: number;
}
export interface ReportGbpInput {
  asOf: number;
  rows: readonly ReportGbpRow[];
  /** Paid reads are on and the numbers came from them. */
  hasPaid: boolean;
}

export interface ReportShot {
  keyword: string;
  location?: string | null;
  /** When the search was made. */
  checkedAt: number;
  sha256: string;
  /** The picture itself, when the caller could fetch it (a saved report stays whole); otherwise the app shows it from the file store. */
  dataUri?: string;
}

export interface ReportLocalInput {
  grid?: readonly ReportGridScan[] | null;
  gbp?: ReportGbpInput | null;
  shots?: readonly ReportShot[] | null;
  /** The grids themselves for the keywords shown as pictures (at most 4; see `pickGridKeywords`): the newest scan of the month beside the one before it. */
  gridPictures?: readonly ReportGridPicture[] | null;
  /** Why a choice of the report was not drawn (a before and after of different grids, a scan that can't be read): for whoever reviews the report, never printed. */
  notes?: string[];
  /** The keywords of grids left out of the report (see `hiddenGridsOf`): their scan of the month found the shop nowhere, a later scan of the same grid found it. Every other grid still shows. */
  hiddenGrids?: string[];
  /** The client's own time zone the month was cut in (FIX 21 item 1); absent: UTC, as before. */
  zone?: string;
  /** FIX 23: the ids of the scans the report draws (the table rows follow them, so the table and the pictures are the same grids). Absent: every grid's newest scan, as before. */
  pickedScanIds?: string[];
}

export interface LocalGridRow {
  keyword: string;
  scannedOn: string;
  spots: number;
  gridText: string;
  shareTop3: number | null;
  shareTop3Before: number | null;
  beforeOn: string | null;
  avgRank: number | null;
  foundAt: number | null;
}
export interface LocalGbpRow extends ReportGbpRow {
  categoryCount: number;
}
export interface LocalSections {
  grid: null | { rows: LocalGridRow[]; note: string; pictures: ReportGridPicture[]; month?: string; size?: "small" | "medium" | "large" };
  gbp: null | { asOf: string; rows: LocalGbpRow[]; hasPaid: boolean; summary: string[] };
  shots: { keyword: string; location: string | null; searchedOn: string; sha256: string; dataUri?: string }[];
  /** The client's own time zone the month was cut in (FIX 21 item 1); a report built before has none. */
  zone?: string;
}

const day = (ms: number, zone?: string | null) => dayIn(ms, zone);

// --- from the server's answers (the app and the MCP read the same routes) -----------------------------------------------------

/** `/api/market/grid/scans` → the scans a report reads. */
export const fromGridApi = (r: { scans?: readonly ReportGridScan[] } | null | undefined): ReportGridScan[] =>
  (r?.scans ?? []).map((s) => ({ id: s.id, keyword: s.keyword, size: s.size, spacingMiles: s.spacingMiles, startedAt: s.startedAt, finishedAt: s.finishedAt, status: s.status, metrics: s.metrics, ...(s.previousId ? { previousId: s.previousId } : {}), ...(s.source ? { source: s.source } : {}), ...(Number.isFinite(s.center?.lat) && Number.isFinite(s.center?.lng) ? { center: { lat: s.center!.lat, lng: s.center!.lng } } : {}) }));

/** `/api/market/gbp/compare` → the comparison a report reads; null when there are no map checks to compare from. */
export function fromGbpApi(r: { asOf?: number; hasMaps?: boolean; table?: { rows?: readonly (ReportGbpRow & { categories?: string[] })[]; hasPaid?: boolean } } | null | undefined): ReportGbpInput | null {
  if (!r?.hasMaps || !r.table?.rows?.length) return null;
  return {
    asOf: r.asOf ?? Date.now(),
    hasPaid: !!r.table.hasPaid,
    rows: r.table.rows.map((x) => ({
      name: x.name,
      isYou: !!x.isYou,
      ...(x.rating != null ? { rating: x.rating } : {}),
      ...(x.reviews != null ? { reviews: x.reviews } : {}),
      ...(x.photos != null ? { photos: x.photos } : {}),
      categories: x.categories ?? [],
      ...(x.primaryCategory ? { primaryCategory: x.primaryCategory } : {}),
      ...(x.reviews30 != null ? { reviews30: x.reviews30 } : {}),
      ...(x.replyRate !== undefined ? { replyRate: x.replyRate } : {}),
      ...(x.unanswered != null ? { unanswered: x.unanswered } : {}),
    })),
  };
}

/** `/api/market/shots` → the pictures a report reads. */
export const fromShotsApi = (r: { shots?: readonly { keyword: string; location: string | null; checkedAt: number; sha256: string }[] } | null | undefined): ReportShot[] =>
  (r?.shots ?? []).map((s) => ({ keyword: s.keyword, location: s.location, checkedAt: s.checkedAt, sha256: s.sha256 }));

/** FIX 21 item 2: no default cap: every grid the client has for the month is drawn (it was the first 4, which dropped core-service and weak grids and skewed the grid %, Strongest/Weakest and visibility). A report's own `limit` still caps. */
export const MAX_GRID_PICTURES = 99;

const finishedBy = (s: ReportGridScan, end: number, partial = true) => (s.status === "done" || (partial && s.status === "partial")) && !!s.metrics && s.metrics.points > 0 && (s.finishedAt ?? s.startedAt) <= end;
const norm = (k: string) => k.trim().toLowerCase().replace(/\s+/g, " ");
/**
 * FIX 21 item 2: of one grid's scans, the one the month's report reads. The newest, except that when the month has both a SCHEDULED scan and a one-off (manual or Claude) rescan
 * of it, the scheduled one stands: a one-off rescan is the owner testing, and reading it as the month would show false drops next month (Huncho 65/65/37% vs scheduled 35/37/12%).
 */
export function newerScan(s: ReportGridScan, cur: ReportGridScan | undefined, month: string, zone?: string | null): ReportGridScan {
  if (!cur) return s;
  const at = (x: ReportGridScan) => x.finishedAt ?? x.startedAt;
  if (day(at(s), zone).slice(0, 7) === month && day(at(cur), zone).slice(0, 7) === month) {
    const sched = (x: ReportGridScan) => x.source === "schedule";
    // (a scheduled scan that found the shop nowhere while the same month's rescan found it is the broken-batch pattern: the rescan stands)
    const nowhere = (x: ReportGridScan) => x.metrics?.foundAt === 0 && (x.metrics?.points ?? 0) > 0;
    // (a RankLens scan of the month is used over a BrightLocal import of the same keyword; the import stands only when it is the only scan)
    if ((s.source === "brightlocal") !== (cur.source === "brightlocal")) return s.source === "brightlocal" ? cur : s;
    if (sched(s) !== sched(cur) && s.source !== "brightlocal" && cur.source !== "brightlocal") {
      const [sc, other] = sched(s) ? [s, cur] : [cur, s];
      return nowhere(sc) && !nowhere(other) ? other : sc;
    }
  }
  return at(s) > at(cur) ? s : cur;
}

/**
 * The scans to draw: each keyword's newest finished scan on or before the month's end; the owner's main searches first (in the order given), then the rest by their share
 * of the top 3; at most `max`.
 */
export function pickGridKeywords(scans: readonly ReportGridScan[], month: string, main: readonly string[] = [], max = MAX_GRID_PICTURES, zone?: string | null): ReportGridScan[] {
  const end = monthEnd(month, zone);
  const newest = new Map<string, ReportGridScan>();
  for (const s of scans) {
    if (!finishedBy(s, end)) continue;
    newest.set(norm(s.keyword), newerScan(s, newest.get(norm(s.keyword)), month, zone));
  }
  const mainAt = new Map(main.map((k, i) => [norm(k), i]));
  return [...newest.values()]
    .sort((a, b) => (mainAt.get(norm(a.keyword)) ?? 999) - (mainAt.get(norm(b.keyword)) ?? 999) || (b.metrics!.shareTop3 ?? 0) - (a.metrics!.shareTop3 ?? 0) || a.keyword.localeCompare(b.keyword))
    .slice(0, max);
}

const sortGrids = (list: ReportGridScan[], main: readonly string[]) => {
  const mainAt = new Map(main.map((k, i) => [norm(k), i]));
  return list.sort((a, b) => (mainAt.get(norm(a.keyword)) ?? 999) - (mainAt.get(norm(b.keyword)) ?? 999) || (b.metrics!.shareTop3 ?? 0) - (a.metrics!.shareTop3 ?? 0) || a.keyword.localeCompare(b.keyword));
};

/**
 * FIX 23 part A, "Selection 1": the scheduled grids of the month. For each keyword on the client's grid schedule: that month's SCHEDULED scan (status "done"); with none, the newest
 * finished one-off (manual / Claude) scan of the month on the same size and spacing as the scheduled grid; with neither the keyword is left out. A partial scan and a BrightLocal import
 * never count. A keyword not on the schedule is never read here. newerScan keeps FIX 21's broken-batch exception (a scheduled 0% that a same-month rescan found is not trusted).
 * The month is the client's own (zone). Brand grids are not removed here (pickMonthGrids does that).
 */
export function selectScheduledGrids(scans: readonly ReportGridScan[], month: string, rules: GridRules, zone?: string | null): ReportGridScan[] {
  const end = monthEnd(month, zone);
  const [yy, mm] = month.split("-").map(Number);
  const nextEnd = monthEnd(mm === 12 ? `${yy + 1}-01` : `${yy}-${String(mm + 1).padStart(2, "0")}`, zone);
  const inMonth = (s: ReportGridScan) => day(s.finishedAt ?? s.startedAt, zone).slice(0, 7) === month;
  const out: ReportGridScan[] = [];
  const seen = new Set<string>();
  // The month's schedule: today's schedule, plus every keyword that was scanned ON its schedule in the month (a keyword taken off the schedule since,
  // Fick's Oct 2026 "ceramic coating near me", still counts for the month it was scheduled in).
  const monthSched = scans.filter((s) => s.source === "schedule" && inMonth(s)).map((s) => ({ keyword: s.keyword, size: s.size, spacingMiles: s.spacingMiles }));
  for (const sk of [...rules.scheduled, ...monthSched]) {
    const key = norm(sk.keyword);
    if (seen.has(key)) continue;
    seen.add(key);
    // (really on the schedule: it has a scheduled scan by the end of the FOLLOWING month. A keyword added to the schedule but never scanned on it yet (Precision
    // "car window tinting near me", Nov 2026) is not; its one-off October scans stay out. SEO-Main PM's Selection 1 reads it this way.)
    if (!scans.some((s) => norm(s.keyword) === key && s.source === "schedule" && (s.finishedAt ?? s.startedAt) <= nextEnd)) continue;
    let cur: ReportGridScan | undefined;
    for (const s of scans) {
      if (norm(s.keyword) !== key || s.source === "brightlocal" || !finishedBy(s, end, false) || !inMonth(s)) continue;
      // (a one-off scan counts only on the scheduled grid's own size and spacing; a scheduled scan is the schedule's own)
      if (s.source !== "schedule" && (s.size !== sk.size || s.spacingMiles !== sk.spacingMiles)) continue;
      cur = newerScan(s, cur, month, zone);
    }
    if (cur) out.push(cur);
  }
  return out;
}

/**
 * FIX 21 item 2 and FIX 23: the grids a report draws by default. With the client's grid rules (the schedule): the scheduled grids of the month (selectScheduledGrids), minus any grid
 * named for the shop itself (brandGrid), the owner's main searches first. Without rules, or when no scheduled grid was scanned in the month, the FIX 21 reading stands (every grid
 * scanned in the month, the scheduled scan when the month also has a one-off rescan; a client with no scan in the month keeps the newest scans, at most 4), still without the
 * shop's own name when the rules are given.
 */
export function pickMonthGrids(scans: readonly ReportGridScan[], month: string, main: readonly string[] = [], zone?: string | null, rules?: GridRules | null): ReportGridScan[] {
  const notBrand = (s: ReportGridScan) => !(rules && brandGrid(s.keyword, rules.names, rules.cities));
  if (rules) {
    const sched = selectScheduledGrids(scans, month, rules, zone).filter(notBrand);
    if (sched.length) return sortGrids(sched, main);
    // (no scheduled grid scanned this month: the old reading, so a client that is not on a schedule yet still gets its grids)
  }
  const all = pickGridKeywords(scans, month, main, 999, zone);
  const cur = all.filter((s) => day(s.finishedAt ?? s.startedAt, zone).slice(0, 7) === month);
  return (cur.length ? cur : all.slice(0, 4)).filter(notBrand);
}

/**
 * The scan read of every keyword for the hidden-grid check: the FIX 21 newest scan of each keyword, replaced by the scheduled-grid reading for the scheduled keywords when the
 * client's rules are given (so a 0% that matters is the scan the report would draw).
 */
function readsOf(scans: readonly ReportGridScan[], month: string, main: readonly string[], zone: string | null | undefined, rules?: GridRules | null): ReportGridScan[] {
  const old = pickGridKeywords(scans, month, main, 999, zone);
  if (!rules) return old;
  const sched = new Map(selectScheduledGrids(scans, month, rules, zone).map((s) => [norm(s.keyword), s]));
  return old.map((s) => sched.get(norm(s.keyword)) ?? s);
}

export interface GridPick {
  after: ReportGridScan;
  /** The before scan the report's choices name; absent: the scan before it, as the server knows it. */
  beforeId?: string;
}
/**
 * The grids to draw under the report's choices (src/lib/report/selection.ts): the keywords included (default: every keyword's newest scan on or before the month's end),
 * minus the excluded, the pinned first, at most `limit` (default 4, at most 8). A keyword's own "after" scan replaces its newest; its own "before" scan replaces the one before.
 */
export function pickGridPairs(scans: readonly ReportGridScan[], month: string, main: readonly string[] = [], sel: SectionSelection | null | undefined = null, zone?: string | null, rules?: GridRules | null): GridPick[] {
  const limit = sel?.limit ?? MAX_GRID_PICTURES;
  const base = pickGridKeywords(scans, month, main, 999, zone);
  const byId = new Map(scans.map((s) => [s.id, s]));
  const chosen = new Map<string, GridPick>();
  // FIX 23: the DEFAULT set is the scheduled grids of the month; a saved selection (include) wins exactly as saved, read the FIX 21 way.
  const saved = !!sel?.include?.length;
  const dflt = saved ? [] : pickMonthGrids(scans, month, main, zone, rules);
  const want = saved ? sel!.include!.map(normKey) : dflt.map((s) => normKey(s.keyword));
  for (const kw of want) {
    const item = sel?.items?.[kw];
    const named = item?.after ? byId.get(item.after) : undefined;
    const after = named && normKey(named.keyword) === kw ? named : saved ? base.find((s) => normKey(s.keyword) === kw) : dflt.find((s) => normKey(s.keyword) === kw);
    if (after) chosen.set(kw, { after, ...(item?.before ? { beforeId: item.before } : {}) });
  }
  for (const kw of (sel?.exclude ?? []).map(normKey)) chosen.delete(kw);
  // FIX 23: a grid named for the shop itself is never drawn, even when a saved selection includes it.
  if (rules) for (const [kw, pk] of [...chosen]) if (brandGrid(pk.after.keyword, rules.names, rules.cities)) chosen.delete(kw);
  const pinned = (sel?.pin ?? []).map(normKey);
  const out = [...chosen.entries()];
  if (pinned.length) out.sort((a, b) => (pinned.indexOf(a[0]) < 0 ? 999 : pinned.indexOf(a[0])) - (pinned.indexOf(b[0]) < 0 ? 999 : pinned.indexOf(b[0])));
  return out.map((e) => e[1]).slice(0, limit);
}

/** One grid the month's report leaves out: the month's scan of this keyword found the shop at no spot, and a later scan of the very same grid found it. */
export interface HiddenGrid {
  keyword: string;
  scanId: string;
  scannedOn: string;
  laterId: string;
  laterOn: string;
  /** No re-scan of its own: hidden because other scans of the same day found the shop nowhere and were proven wrong. */
  sameDay?: boolean;
}
/**
 * The grids of a month that cannot be trusted: a keyword whose newest scan of the month found the shop at 0 points while a later scan of the same grid (same keyword,
 * source, size, spacing and centre, finished after the month) found it. Only that keyword is hidden; every other grid of the month is shown as before.
 */
/** FIX 23: how much of the grid a later scan must find the shop in (foundAt, % of spots) to prove a 0% month wrong. */
export const PROVEN_FOUND_AT = 20;
export function hiddenGridsOf(scans: readonly ReportGridScan[], month: string, main: readonly string[] = [], zone?: string | null, rules?: GridRules | null): HiddenGrid[] {
  const nextStart = monthWindow(month, zone).end + 1;
  const near = (a?: { lat: number; lng: number }, b?: { lat: number; lng: number }) => !a || !b || (Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4);
  const out: HiddenGrid[] = [];
  const reads = readsOf(scans, month, main, zone, rules);
  for (const s of reads) {
    const at = s.finishedAt ?? s.startedAt;
    if (!(s.metrics?.foundAt === 0 && s.metrics.points > 0) || day(at, zone).slice(0, 7) !== month || at >= nextStart) continue;
    // (the later scan must find the shop in at least PROVEN_FOUND_AT % of the spots to prove the 0% wrong: SoFlo "window tint near me" 0% in October, 6% in
    // November is a weak shop, not a broken scan, and is shown; DecoTinting's 0% vs 96% was broken)
    const later = scans.find((l) => norm(l.keyword) === norm(s.keyword) && (l.finishedAt ?? l.startedAt) >= nextStart && (l.metrics?.foundAt ?? 0) >= PROVEN_FOUND_AT && !gridMismatch(l as never, s as never) && near(l.center, s.center));
    if (later) out.push({ keyword: s.keyword, scanId: s.id, scannedOn: day(at, zone), laterId: later.id, laterOn: day(later.finishedAt ?? later.startedAt, zone) });
  }
  // A scan that found the shop nowhere on a day when other scans are PROVEN wrong (a later scan found the shop) is left out too, even with no
  // later re-scan of its own: it is the same broken batch (DecoTinting, 30 Oct 2026: 7 scans at 0%, 5 re-scanned and found). It would otherwise
  // show the client a map where their shop appears nowhere.
  const badDays = new Map(out.map((h) => [h.scannedOn, h]));
  if (badDays.size) for (const s of reads) {
    const at = s.finishedAt ?? s.startedAt;
    const proven = badDays.get(day(at, zone));
    if (!proven || out.some((h) => h.scanId === s.id) || !(s.metrics?.foundAt === 0 && s.metrics.points > 0) || at >= nextStart) continue;
    // FIX 21 (Kalraj): a 0% that a later scan of the very same grid CONFIRMS (that one found the shop nowhere too) is real, not part of the broken batch: it is a valid baseline and is shown
    // (SoFlo "window tint near me": 0% in October, 0% in November).
    const confirmed = scans.some((l) => norm(l.keyword) === norm(s.keyword) && (l.finishedAt ?? l.startedAt) >= nextStart && l.metrics?.foundAt === 0 && (l.metrics?.points ?? 0) > 0 && !gridMismatch(l as never, s as never) && near(l.center, s.center));
    if (confirmed) continue;
    out.push({ keyword: s.keyword, scanId: s.id, scannedOn: day(at, zone), laterId: proven.laterId, laterOn: proven.laterOn, sameDay: true });
  }
  return out;
}
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
/** The sentence for whoever reviews the report: which grid is left out and why, in plain words. */
export const hiddenGridNote = (keyword: string, month: string, sameDay = false) => sameDay
  ? `Map grid for "${keyword}" hidden: the ${monthName(month)} scan found the shop nowhere, on the same day as other scans that a later scan proved wrong. Check that scan.`
  : `Map grid for "${keyword}" hidden: the ${monthName(month)} scan found the shop nowhere, but a later scan found it. Check that scan.`;
export const isHiddenGridNote = (n: string) => /^Map grid for ".*" hidden: /.test(n);

/** Read every local source a client has; one that is missing or fails is left out (the rest of the report stands). */
export async function readLocalInput(
  f: { grid?: () => Promise<unknown>; gbp?: () => Promise<unknown>; shots?: () => Promise<unknown>; /** One scan with its spots (`/api/market/grid/scan`), for the pictures. */ gridScan?: (id: string) => Promise<unknown> },
  o: { month?: string; /** The client's own time zone (FIX 21 item 1). */ zone?: string | null; /** The owner's main searches, drawn first. */ main?: readonly string[]; /** The map grid section's choices. */ selection?: SectionSelection | null; /** FIX 23: the client's grid schedule and names (gridRulesOf): the default grids are the scheduled ones. */ rules?: GridRules | null; /** FIX 24: the report searches; the Google pictures are those of listed searches only (cut before the newest 6 are taken). */ searches?: readonly string[] | null } = {},
): Promise<ReportLocalInput> {
  const safe = async <T>(fn: (() => Promise<unknown>) | undefined, map: (x: never) => T, empty: T): Promise<T> => {
    if (!fn) return empty;
    try {
      return map((await fn()) as never);
    } catch {
      return empty;
    }
  };
  const [grid, gbp, shots] = await Promise.all([
    safe(f.grid, fromGridApi, [] as ReportGridScan[]),
    safe(f.gbp, fromGbpApi, null as ReportGbpInput | null),
    safe(f.shots, fromShotsApi, [] as ReportShot[]),
  ]);
  // The pictures: one read per keyword shown, each a stored scan (free). A scan that can't be read leaves its keyword's picture out, never the report.
  const gridPictures: ReportGridPicture[] = [];
  const notes: string[] = [];
  // Grids left out first, so a grid that stays takes the picture slot a left-out one would have used.
  const hidden = o.month ? hiddenGridsOf(grid, o.month, o.main ?? [], o.zone, o.rules) : [];
  const hiddenGrids = hidden.map((h) => h.keyword);
  const left = new Set(hiddenGrids.map(norm));
  const pickable = left.size ? grid.filter((s) => !left.has(norm(s.keyword))) : grid;
  const detail = f.gridScan;
  let pickedScanIds: string[] | undefined;
  // FIX 23: with the client's grid rules the report's table rows follow the grids drawn (the scheduled grids of the month, or the saved selection), not every grid scanned.
  const pickedAll = o.month && grid.length ? (o.selection ? pickGridPairs(pickable, o.month, o.main ?? [], o.selection, o.zone, o.rules) : pickMonthGrids(pickable, o.month, o.main ?? [], o.zone, o.rules).map((s): GridPick => ({ after: s }))) : [];
  if (o.rules && o.month && grid.length) pickedScanIds = pickedAll.map((p) => p.after.id);
  if (detail && o.month && grid.length) {
    const byId = new Map(grid.map((s) => [s.id, s]));
    const picked = pickedAll;
    // FIX 21 item 2: the "before" of a grid is the scheduled scan of the month before when that month also had a one-off rescan (the server's own "previous" is simply the scan just before, which
    // would make next month show October's one-off rescan as the starting point and a false drop). A choice of the report's own (beforeId) is left alone.
    const picks = picked.map((pk): GridPick => {
      if (pk.beforeId) return pk;
      const monthOfScan = (x: ReportGridScan) => day(x.finishedAt ?? x.startedAt, o.zone).slice(0, 7);
      const afterMonth = monthOfScan(pk.after);
      const earlier = grid.filter((x) => norm(x.keyword) === norm(pk.after.keyword) && finishedBy(x, Number.MAX_SAFE_INTEGER, !o.rules) && monthOfScan(x) < afterMonth && !gridMismatch(pk.after as never, x as never));
      if (!earlier.length) return pk;
      const lastMonth = earlier.map(monthOfScan).sort().pop()!;
      const pref = earlier.filter((x) => monthOfScan(x) === lastMonth).reduce<ReportGridScan | undefined>((cur, x) => newerScan(x, cur, lastMonth, o.zone), undefined);
      return pref && pref.id !== pk.after.previousId ? { ...pk, beforeId: pref.id } : pk;
    });
    const got = await Promise.all(
      picks.map(async (pk) => {
        let pic = await safe(() => detail(pk.after.id), (d) => pictureFromDetail(d as GridDetailIn, o.zone), null as ReportGridPicture | null);
        if (pic && o.selection?.items?.[normKey(pk.after.keyword)]?.after) pic = { ...pic, chosen: true };
        if (!pic || !pk.beforeId) return pic;
        // The report's choice of a before scan: the same grid as the after (size, spacing, source), or it is not drawn and the reviewer is told why.
        const b = byId.get(pk.beforeId);
        const why = b ? gridMismatch(pk.after as never, b as never) : `scan ${pk.beforeId} is not in the stored scans`;
        if (why) {
          notes.push(`Map grid "${pk.after.keyword}": the chosen before scan was not drawn. ${why}`);
          return { ...pic, before: null };
        }
        const before = await safe(() => detail(pk.beforeId!), (d) => scanOfDetail(d as GridDetailIn, o.zone), null);
        return { ...pic, before };
      }),
    );
    for (const g of got) if (g) gridPictures.push(g);
  }
  if (o.month) for (const h of hidden) notes.push(hiddenGridNote(h.keyword, o.month, h.sameDay));
  const listedShots = o.searches?.length ? shots.filter((x) => (o.searches as readonly string[]).some((q) => normKey(q) === normKey(x.keyword))) : shots;
  return { grid, gbp, shots: listedShots, ...(o.zone ? { zone: o.zone } : {}), ...(gridPictures.length ? { gridPictures } : {}), ...(notes.length ? { notes } : {}), ...(hiddenGrids.length ? { hiddenGrids } : {}), ...(pickedScanIds ? { pickedScanIds } : {}) };
}

/** The last day of the report's month, as a time (ms, end of that UTC day). */
const monthEnd = (month: string, zone?: string | null) => monthWindow(month, zone).end;

/**
 * The report's local sections. Map grid: each keyword's newest finished scan on or before the month's end (at most 5, the best share of the top 3
 * last), against the scan before it. Profile: the client and up to four of the businesses it is compared with. (What the AIs said is its own section: src/lib/ai/report.ts.)
 */
export function buildLocalSections(i: ReportLocalInput, month: string): LocalSections {
  const zone = i.zone ?? null,end = monthEnd(month, zone);
  // --- map grid ---
  let grid: LocalSections["grid"] = null;
  const hidden = new Set((i.hiddenGrids ?? []).map(norm));
  const drawnIds = i.pickedScanIds ? new Set(i.pickedScanIds) : null;
  const scans = (i.grid ?? []).filter((s) => (!drawnIds || drawnIds.has(s.id)) && (s.status === "done" || s.status === "partial") && s.metrics && s.metrics.points > 0 && (s.finishedAt ?? s.startedAt) <= end && !hidden.has(norm(s.keyword)));
  const shown = (i.gridPictures ?? []).filter((p) => !hidden.has(norm(p.keyword)));
  if (scans.length || shown.some(p=>p.chosen)) {
    const byId = new Map((i.grid ?? []).map((s) => [s.id, s]));
    const newest = new Map<string, ReportGridScan>();
    for (const s of scans) {
      newest.set(s.keyword, newerScan(s, newest.get(s.keyword), month, zone));
    }
    const rows: LocalGridRow[] = [...newest.values()]
      .sort((a, b) => (b.metrics!.shareTop3 ?? 0) - (a.metrics!.shareTop3 ?? 0) || a.keyword.localeCompare(b.keyword))
      .map((s) => {
        const prev = s.previousId ? byId.get(s.previousId) : undefined;
        const usable = prev && prev.metrics && prev.metrics.points > 0 && (prev.status === "done" || prev.status === "partial") && day(prev.finishedAt??prev.startedAt, zone).slice(0,7)<day(s.finishedAt??s.startedAt, zone).slice(0,7) && prev.size===s.size && prev.spacingMiles===s.spacingMiles && (prev.depth??20)===(s.depth??20) && (prev.source??"own")===(s.source??"own") && JSON.stringify(prev.center??null)===JSON.stringify(s.center??null) ? prev : undefined;
        return {
          keyword: s.keyword,
          scannedOn: day(s.finishedAt ?? s.startedAt, zone),
          spots: s.metrics!.points,
          gridText: `${s.size} × ${s.size} spots, ${s.spacingMiles} mile${s.spacingMiles === 1 ? "" : "s"} apart`,
          shareTop3: s.metrics!.shareTop3,
          shareTop3Before: usable?.metrics?.shareTop3 ?? null,
          beforeOn: usable ? day(usable.finishedAt ?? usable.startedAt, zone) : null,
          avgRank: s.metrics!.avgRank,
          foundAt: s.metrics!.foundAt,
        };
      });
    // The pictures the caller read (main searches first, at most 4), none of a scan made after the month.
    // (A scan the report's choices name by id is drawn even when it is later than the month's end.)
    const pictures = shown.filter((p) => p.chosen || p.now.day <= day(end, zone));
    grid = { rows, pictures, month, note: "Each scan checks Google Maps from a grid of spots around the shop, so it shows how visible the shop is across the area, not from one address." };
  }

  // --- profile ---
  let gbp: LocalSections["gbp"] = null;
  const rowsIn = i.gbp?.rows ?? [];
  const you = rowsIn.find((r) => r.isYou);
  if (i.gbp && you) {
    const others = rowsIn.filter((r) => !r.isYou).slice(0, 4);
    const rows: LocalGbpRow[] = [you, ...others].map((r) => ({ ...r, ...(suppressNewReviews(month) ? { reviews30: undefined } : {}), ...(r.rating != null ? { rating: Math.round(r.rating * 10) / 10 } : {}), categoryCount: (r.primaryCategory ? 1 : 0) + r.categories.length }));
    const summary: string[] = [];
    if (you.reviews != null && others.some((o) => o.reviews != null)) {
      const more = others.filter((o) => (o.reviews ?? 0) > you.reviews!).length;
      summary.push(more === 0 ? `The shop has the most Google reviews of the ${rows.length} businesses compared (${you.reviews}).` : `${more} of the ${others.length} businesses compared have more Google reviews than the shop's ${you.reviews}.`);
    }
    if (you.rating != null && others.some((o) => o.rating != null)) {
      const higher = others.filter((o) => (o.rating ?? 0) > you.rating!).length;
      summary.push(higher === 0 ? `The shop's ${you.rating} star rating is the highest of those compared.` : `${higher} of the ${others.length} compared have a higher star rating than the shop's ${you.rating}.`);
    }
    gbp = { asOf: day(i.gbp.asOf), rows, hasPaid: i.gbp.hasPaid, summary };
  }

  // --- pictures ---
  const shots = (i.shots ?? [])
    .filter((s) => s.checkedAt <= end)
    .sort((a, b) => b.checkedAt - a.checkedAt)
    .slice(0, 6)
    .map((s) => ({ keyword: s.keyword, location: s.location ?? null, searchedOn: day(s.checkedAt, zone), sha256: s.sha256, ...(s.dataUri ? { dataUri: s.dataUri } : {}) }));

  return { grid, gbp, shots, ...(i.zone ? { zone: i.zone } : {}) };
}

/** Lines for the report's opening list: what the local sections found, in plain words. */
export function localHeadline(l: LocalSections): string[] {
  const out: string[] = [];
  // FIX 17 stage 3: the percent is over the grids the report DRAWS for the month (the Map grids card's), never over the five best-share rows (808 Shine: 82% in the headline, 55% on the card).
  const month = l.grid?.month;
  const drawn = (l.grid?.pictures ?? []).filter((p) => p.now.shareTop3 != null && (!month || p.now.day.slice(0, 7) === month));
  if (drawn.length) {
    const avg = Math.round(drawn.reduce((n, p) => n + (p.now.shareTop3 as number), 0) / drawn.length);
    out.push(`On the map, the shop is in the top 3 at ${avg}% of the spots scanned around it (the average of ${drawn.length} map grid${drawn.length === 1 ? "" : "s"}).`);
    const g = drawn.filter((p) => comparableScans(p.before, p.now) && p.before!.shareTop3 != null);
    const up = g.filter((p) => (p.now.shareTop3 as number) > (p.before!.shareTop3 as number)).length;
    if (up) out.push(`On the map, the shop is more visible around the area for ${up} of ${g.length} keywords scanned.`);
    return out;
  }
  const scanned = l.grid?.rows.filter((r) => r.shareTop3 != null) ?? [];
  if (scanned.length) {
    const avg = Math.round(scanned.reduce((n, r) => n + (r.shareTop3 as number), 0) / scanned.length);
    out.push(`On the map, the shop is in the top 3 at ${avg}% of the spots scanned around it (the average of ${scanned.length} map grid${scanned.length === 1 ? "" : "s"}).`);
  }
  const g = l.grid?.rows.filter((r) => r.shareTop3 != null && r.shareTop3Before != null) ?? [];
  if (g.length) {
    const up = g.filter((r) => (r.shareTop3 as number) > (r.shareTop3Before as number)).length;
    if (up) out.push(`On the map, the shop is more visible around the area for ${up} of ${g.length} keywords scanned.`);
  }
  return out;
}

const esc = brandEsc;
const fmt = (n: number | undefined) => (n == null ? TO_CONFIRM : n.toLocaleString("en-US"));
const cellOf = (v: string | number | null | undefined) => (v == null ? `<td class="n tc">${TO_CONFIRM}</td>` : `<td class="n">${esc(v)}</td>`);
/** A competitor's figure that Google did not show: a plain "not available" (our own figures that are missing say TO CONFIRM). */
const theirs = (v: string | number | null | undefined) => `<td class="n was">${v == null ? "Not available" : esc(v)}</td>`;

/** The local sections as report sections, each with the group of the report it belongs to (the map is where you rank; the profile is off-page work). */
export function renderLocalSections(l: LocalSections): { id: string; group: string; html: string }[] {
  const out: { id: string; group: string; html: string }[] = [];
  if (l.grid) {
    out.push({
      id: "mapGrid",
      group: "rank",
      html: `<section><h2>Visibility on the map</h2><p class="sub">${esc(l.grid.note)}</p><div class="table-wrap"><table><thead><tr><th>Search</th><th class="n">In the top 3</th><th class="n">Before</th><th class="n">Spots where you show</th><th class="n">Average place</th><th>Scanned</th></tr></thead><tbody>${l.grid.rows
        .map((r) => `<tr><td>${esc(r.keyword)}<div class="sub">${esc(r.gridText)}</div></td>${r.shareTop3 == null ? cellOf(null) : `<td class="now n">${r.shareTop3}% of spots</td>`}<td class="was n">${r.shareTop3Before == null ? "No earlier scan" : `${r.shareTop3Before}%`}${r.beforeOn ? `<div class="sub">${esc(r.beforeOn)}</div>` : ""}</td>${cellOf(r.foundAt == null ? null : `${r.foundAt}%`)}${cellOf(r.avgRank)}<td>${esc(r.scannedOn)}</td></tr>`)
        .join("")}</tbody></table></div>${renderGridPictures(l.grid.pictures ?? [], l.grid.size, l.grid.month)}</section>`,
    });
  }
  if (l.gbp) {
    const paid = l.gbp.hasPaid && l.gbp.rows.some((r) => r.reviews30 != null);
    out.push({
      id: "gbpTable",
      group: "offpage",
      html: `<section><h2>Google Business Profile</h2><p class="sub">The shop's profile next to the businesses it is compared with, as of ${esc(l.gbp.asOf)}.</p>${l.gbp.summary.length ? `<ul class="work">${l.gbp.summary.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}<div class="table-wrap"><table><thead><tr><th>Business</th><th class="n">Rating</th><th class="n">Reviews</th><th class="n">Photos</th><th class="n">Categories</th>${paid ? `<th class="n">New reviews (30 days)</th><th class="n">Reviews answered</th>` : ""}</tr></thead><tbody>${l.gbp.rows
        .map((r) => {
          const c = (v: string | number | null | undefined) => (r.isYou ? cellOf(v) : theirs(v));
          return `<tr><td>${esc(r.name)}${r.isYou ? ' <span class="tag">you</span>' : ""}</td>${c(r.rating)}${c(r.reviews == null ? null : fmt(r.reviews))}${c(r.photos == null ? null : fmt(r.photos))}${c(r.categoryCount || null)}${paid ? `${c(r.reviews30 == null ? null : fmt(r.reviews30))}${c(r.replyRate == null ? null : `${Math.round(r.replyRate * 100)}%`)}` : ""}</tr>`;
        })
        .join("")}</tbody></table></div></section>`,
    });
  }
  if (l.shots.length) {
    out.push({
      id: "googleShots",
      group: "rank",
      html: `<section><h2>Google's results on the day</h2><p class="sub">What Google showed for these searches, as it was.</p><div class="shots">${l.shots
        .map((s) => `<figure><img src="${s.dataUri ? esc(s.dataUri) : `/api/files/${esc(s.sha256)}`}" alt="Google results for ${esc(s.keyword)}, ${esc(s.searchedOn)}"><figcaption>${esc(s.keyword)}${s.location ? ` · ${esc(s.location.split(",")[0])}` : ""} · ${esc(s.searchedOn)}</figcaption></figure>`)
        .join("")}</div></section>`,
    });
  }
  return out;
}

/** The local sections as one piece of HTML (the sections in their own order). Empty string when there is nothing to show. */
export function renderLocalHtml(l: LocalSections): string {
  return renderLocalSections(l).map((x) => x.html).join("");
}
