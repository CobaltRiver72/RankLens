// ---------------------------------------------------------------------------
// "What changed after": one note or change, keyword by keyword (docs/PROMPT-TIMELINE-NOTES.md). ONE set of windows and words for the
// table (Timeline, the chart notes, the MCP's change_results) and for the Change Log's "Result so far":
//   - the 28 days BEFORE the day, against the first 28, 56 and 90 days AFTER it; the day itself is in neither side;
//   - an "after" that is younger than its window is "so far" (read as far as it has got); under 7 days it is "too soon", never a number;
//   - a side with too few readings is "too few to tell", never a number (the same minimums as lib/work/outcomes.ts);
//   - clicks need enough of them (results.ts MIN_CLICKS_FOR_VERDICT) or the answer is "too few clicks to tell";
//   - Search Console reports with a lag: its windows are read to the last SETTLED day (today − SETTLED_LAG_DAYS), passed in place of "today",
//     so a day Google has not finished reporting is never counted as a quiet one; and days before the store's first day are never counted
//     as zero: a before side with fewer than MIN_BEFORE_DAYS stored days is "not enough history before", never a number;
//   - positions are judged beyond the CONTROL (tracked keywords with no change of their own near the day), as outcomeOf does.
// Correlation, never proof. Pure and erasable TypeScript: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { RULES, addDays, sideOf, type Pt, type Side } from "./outcomes.ts";
import { FLAT_BELOW_PCT, MIN_CLICKS_FOR_VERDICT } from "./results.ts";
import { SETTLED_LAG_DAYS } from "../gsc/coverage.ts";

export const BEFORE_DAYS = 28;
/** Search Console's last days are not settled (src/lib/gsc/coverage.ts): its windows end this many days before today. */
export { SETTLED_LAG_DAYS };
/** A before side needs at least this many STORED days (Search Console counts); fewer is "not enough history before". */
export const MIN_BEFORE_DAYS = 7;
export const AFTER_WINDOWS = [28, 56, 90] as const;
export type AfterWindow = (typeof AFTER_WINDOWS)[number];
/** Under this many days since the day there is nothing to say yet. */
export const TOO_SOON_DAYS = 7;
/** Readings needed on EACH side. Google rank checks: as outcomes.ts. Search Console: a keyword has fewer days than a page. Map checks are rarer. */
export const MIN_READINGS = { rank: RULES.rank.minPerSide, "gsc-position": 7, maps: 3 } as const;
/** A position that moved less than this (positions) is "no clear change". */
export const FLAT_BELOW_POSITIONS = RULES.rank.flatBelow;
/** Not in the top 20 / top 100: what a miss counts as, so a fall out of the list is still a fall. */
export const NOT_IN_GOOGLE = 21;
export const NOT_IN_MAPS = 101;

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const r1 = (n: number) => Math.round(n * 10) / 10;
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY);

export type Verdict = "improved" | "declined" | "flat" | "too-soon" | "too-few" | "no-readings";
export const VERDICT_TEXT: Record<Verdict, string> = {
  improved: "Better after the change",
  declined: "Worse after the change",
  flat: "No clear change",
  "too-soon": "Too soon: under a week since",
  "too-few": "Too few readings to tell",
  "no-readings": "Nothing stored for this",
};
export const CLICKS_VERDICT_TEXT: Record<Verdict, string> = { ...VERDICT_TEXT, "too-few": "Too few clicks to tell" };

/** "too-soon": under 7 days since; "so-far": the window is not over (read as far as it got); "complete": all its days are in. */
export type WinState = "too-soon" | "so-far" | "complete";

export interface Span {
  days: number;
  /** Days since the day, capped at the window. */
  elapsed: number;
  state: WinState;
  before: { from: string; to: string };
  after: { from: string; to: string };
}

/** The days a window reads: 28 before, and the first N after (to today when it is younger). */
export function spanOf(day: string, today: string, days: number): Span {
  const since = Math.max(0, daysBetween(day, today));
  const elapsed = Math.min(days, since);
  const state: WinState = since < TOO_SOON_DAYS ? "too-soon" : since < days ? "so-far" : "complete";
  return { days, elapsed, state, before: { from: addDays(day, -BEFORE_DAYS), to: addDays(day, -1) }, after: { from: addDays(day, 1), to: addDays(day, elapsed) } };
}

// --- positions (Google checks, Maps checks, Search Console position) ----------------------------------------------------------------

export interface PosWin {
  days: number;
  elapsed: number;
  state: WinState;
  before: Side;
  after: Side | null;
  /** after − before in positions: negative is up. */
  change: number | null;
  /** The same for the control, when it had enough readings. */
  controlChange: number | null;
  /** change − controlChange. */
  adjusted: number | null;
  verdict: Verdict;
}

/** One position window: median before vs median after, beyond the control. */
export function positionWindow(series: readonly Pt[], control: readonly Pt[] | null, day: string, today: string, days: number, minReadings: number): PosWin {
  const sp = spanOf(day, today, days);
  const before = sideOf(series, sp.before.from, sp.before.to);
  const base = { days, elapsed: sp.elapsed, state: sp.state, before };
  if (sp.state === "too-soon") return { ...base, after: null, change: null, controlChange: null, adjusted: null, verdict: "too-soon" };
  const after = sideOf(series, sp.after.from, sp.after.to);
  if (before.n < minReadings || after.n < minReadings || before.value == null || after.value == null) {
    return { ...base, after, change: null, controlChange: null, adjusted: null, verdict: before.n + after.n === 0 ? "no-readings" : "too-few" };
  }
  const change = r1(after.value - before.value);
  let controlChange: number | null = null;
  if (control?.length) {
    const cb = sideOf(control, sp.before.from, sp.before.to);
    const ca = sideOf(control, sp.after.from, sp.after.to);
    if (cb.n >= minReadings && ca.n >= minReadings && cb.value != null && ca.value != null) controlChange = r1(ca.value - cb.value);
  }
  const adjusted = r1(change - (controlChange ?? 0));
  const verdict: Verdict = -adjusted >= FLAT_BELOW_POSITIONS ? "improved" : -adjusted <= -FLAT_BELOW_POSITIONS ? "declined" : "flat";
  return { ...base, after, change, controlChange, adjusted, verdict };
}

// --- counts (clicks, impressions) -------------------------------------------------------------------------------------------------

export interface CountPoint {
  day: string;
  clicks: number;
  impressions: number;
}
export interface CountSide {
  total: number;
  perDay: number;
  /** Days in the side. */
  days: number;
}
export interface CountWin {
  /** True when the store starts too late for a before side (under MIN_BEFORE_DAYS stored days): no number is given. */
  historyShort?: boolean;
  days: number;
  elapsed: number;
  state: WinState;
  before: CountSide;
  after: CountSide | null;
  /** The change in the daily average, %; null when there was nothing before to take a percentage of. */
  changePct: number | null;
  /** Clicks only: judged on the clicks' change (never on impressions). */
  verdict: Verdict;
}

const sumSide = (pts: readonly CountPoint[], from: string, to: string, key: "clicks" | "impressions"): CountSide => {
  const days = Math.max(0, daysBetween(from, to) + 1);
  const total = pts.filter((p) => p.day >= from && p.day <= to).reduce((a, p) => a + (p[key] ?? 0), 0);
  return { total, perDay: days ? r1((total / days) * 100) / 100 : 0, days };
};

/**
 * One count window (clicks or impressions): the daily average before against the daily average after. `settledTo` is the last day Search
 * Console has settled (today − SETTLED_LAG_DAYS): the "after" never reads past it. `firstDay` is the store's first day: the before side
 * starts there at the earliest, and is "not enough history" when that leaves under MIN_BEFORE_DAYS.
 */
export function countWindow(series: readonly CountPoint[], key: "clicks" | "impressions", day: string, settledTo: string, days: number, firstDay?: string | null): CountWin {
  const sp = spanOf(day, settledTo, days);
  const beforeFrom = firstDay && firstDay > sp.before.from ? firstDay : sp.before.from;
  const before = sumSide(series, beforeFrom, sp.before.to, key);
  const base = { days, elapsed: sp.elapsed, state: sp.state, before };
  if (sp.state === "too-soon") return { ...base, after: null, changePct: null, verdict: "too-soon" };
  if (before.days < MIN_BEFORE_DAYS) return { ...base, after: sumSide(series, sp.after.from, sp.after.to, key), changePct: null, verdict: "too-few", historyShort: true };
  const after = sumSide(series, sp.after.from, sp.after.to, key);
  const changePct = before.perDay > 0 ? Math.round(((after.perDay - before.perDay) / before.perDay) * 1000) / 10 : null;
  if (key !== "clicks") return { ...base, after, changePct, verdict: "flat" };
  // From none to plenty is a real result (the page had no clicks); a percentage is not taken of zero.
  if (before.total + after.total < MIN_CLICKS_FOR_VERDICT) return { ...base, after, changePct, verdict: before.total + after.total === 0 && !series.length ? "no-readings" : "too-few" };
  if (changePct == null) return { ...base, after, changePct, verdict: after.total >= MIN_CLICKS_FOR_VERDICT ? "improved" : "too-few" };
  return { ...base, after, changePct, verdict: changePct >= FLAT_BELOW_PCT ? "improved" : changePct <= -FLAT_BELOW_PCT ? "declined" : "flat" };
}

// --- one keyword's row ----------------------------------------------------------------------------------------------------------------

export type Device = "desktop" | "mobile";
export interface KeywordRow {
  keyword: string;
  /** Where it came from: tracked (the roster), named (the note names it), search-console (the page ranks for it). */
  source: "tracked" | "named" | "search-console";
  /** The page it is meant to win, when it has one. */
  page: string | null;
  /** Google rank checks, one entry per device the checks have (computer first). */
  google: { device: Device; windows: PosWin[] }[];
  /** The Maps check position (101 = not in the top 100). Null: no map checks of it. */
  maps: PosWin[] | null;
  gscPosition: PosWin[] | null;
  clicks: CountWin[] | null;
  impressions: CountWin[] | null;
}

/** The row's verdict for window `i`: Google (computer first), else Search Console's position, else the first thing said. */
export function rowVerdict(r: KeywordRow, i: number): { verdict: Verdict; basis: string | null } {
  const cands: { verdict: Verdict; basis: string }[] = [
    ...r.google.map((g) => ({ verdict: g.windows[i].verdict, basis: g.device === "mobile" ? "Google (phone)" : "Google (computer)" })),
    ...(r.gscPosition ? [{ verdict: r.gscPosition[i].verdict, basis: "Search Console position" }] : []),
  ];
  const decisive = cands.find((c) => c.verdict === "improved" || c.verdict === "declined" || c.verdict === "flat");
  if (decisive) return decisive;
  if (cands.length) return { verdict: cands[0].verdict, basis: cands[0].basis };
  return { verdict: r.clicks?.[i]?.verdict ?? "no-readings", basis: r.clicks ? "Search Console clicks" : null };
}

export interface Summary {
  keywords: number;
  improved: number;
  declined: number;
  flat: number;
  tooSoon: number;
  tooFew: number;
  noReadings: number;
}
export function summarize(rows: readonly KeywordRow[], i: number): Summary {
  const s: Summary = { keywords: rows.length, improved: 0, declined: 0, flat: 0, tooSoon: 0, tooFew: 0, noReadings: 0 };
  for (const r of rows) {
    const v = rowVerdict(r, i).verdict;
    if (v === "improved") s.improved++;
    else if (v === "declined") s.declined++;
    else if (v === "flat") s.flat++;
    else if (v === "too-soon") s.tooSoon++;
    else if (v === "too-few") s.tooFew++;
    else s.noReadings++;
  }
  return s;
}

// --- words --------------------------------------------------------------------------------------------------------------------------------

/** "12 → 6" (positions; 21 reads "20+", the map's 101 "100+"). */
export function posText(v: number | null | undefined, maps = false): string {
  if (v == null) return "—";
  const cap = maps ? NOT_IN_MAPS : NOT_IN_GOOGLE;
  return v >= cap ? `${cap - 1}+` : String(r1(v));
}
export function posChangeText(w: PosWin, maps = false): string {
  if (w.state === "too-soon") return "Too soon";
  if (w.before.value == null && w.after?.value == null) return "—";
  const b = posText(w.before.value, maps);
  const a = w.after ? posText(w.after.value, maps) : "—";
  return `${b} → ${a}`;
}
/** "▲ 6" (better), "▼ 3" (worse) or "no clear change"; the beyond-control change when there is a control. */
export function posMoveText(w: PosWin): string {
  if (w.adjusted == null) return "";
  if (w.verdict === "flat") return "no clear change";
  return `${w.adjusted < 0 ? "▲" : "▼"} ${Math.abs(w.adjusted)}`;
}
export function countChangeText(w: CountWin): string {
  if (w.state === "too-soon") return "Too soon";
  if (w.historyShort) return "Not enough history before";
  const b = Math.round(w.before.total);
  const a = w.after ? Math.round(w.after.total) : 0;
  return `${b} → ${a}`;
}
export function countMoveText(w: CountWin): string {
  if (w.state === "too-soon" || !w.after || w.historyShort) return "";
  if (w.changePct == null) return w.after.total > 0 ? "from none" : "";
  return `${w.changePct > 0 ? "+" : ""}${w.changePct}% a day`;
}
/** "so far: 14 of 28 days" for a window that is not over; "" when complete. */
export function stateText(days: number, elapsed: number, state: WinState): string {
  if (state === "too-soon") return `too soon (${elapsed} of ${days} days)`;
  if (state === "so-far") return `so far: ${elapsed} of ${days} days`;
  return `${days} days`;
}
export const WINDOW_NOTE = `${BEFORE_DAYS} days before the day against the first 28, 56 or 90 days after it (the day itself in neither). A window not over yet reads as far as it got ("so far"); under 7 days is too soon. A position is the middle of the days' checks. Search Console is read to its last settled day (${SETTLED_LAG_DAYS} days back) and only from the first day stored, so its windows can read "so far" while Google's are complete, and a client whose history starts late says "not enough history before". Correlation, not proof: other changes in the window are listed.`;
