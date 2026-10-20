// ---------------------------------------------------------------------------
// "The result so far" on a change Log entry: what the rank, clicks or map coverage did since it, from the daily points RankLens already
// stores (server/learnData.mjs series). It is the SAME reading as the "What changed after" table (src/lib/work/beforeAfter.ts): the 28 days
// before the day against the days since (as far as the 28, 56 or 90-day window has got), the same minimum readings, the same flat band and the
// same words ("Better after the change", "Too soon", "Too few readings to tell"). It never claims the entry caused the move (a result is beside
// it, not proof). Pure.
// ---------------------------------------------------------------------------

import { AFTER_WINDOWS, BEFORE_DAYS, CLICKS_VERDICT_TEXT, FLAT_BELOW_POSITIONS, MIN_READINGS, TOO_SOON_DAYS, VERDICT_TEXT, daysBetween, spanOf, stateText, type Verdict } from "../work/beforeAfter.ts";
import { RULES, sideOf } from "../work/outcomes.ts";
import { FLAT_BELOW_PCT, MIN_CLICKS_FOR_VERDICT } from "../work/results.ts";
import type { ChangeEntry, Measure, ResultLine } from "./types.ts";

export interface DayPoint {
  day: string;
  value: number | null;
}

export const MEASURE_LABEL: Record<Measure, string> = { rank: "Average rank", clicks: "Clicks a day", coverage: "Map coverage" };

/** Days of readings compared before the day (the table's), and the window's days after it. */
export { BEFORE_DAYS };
export const SOON_DAYS = TOO_SOON_DAYS;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Which measures say something about an entry. A reading, a payment or an import is not a change to measure. */
export function measuresFor(e: Pick<ChangeEntry, "kind" | "subject" | "dayOnly">): Measure[] {
  if (e.kind === "checks" || e.kind === "spend" || e.kind === "imports" || e.kind === "settings") return [];
  if (e.kind === "gbp") return ["coverage", "rank"];
  if (e.subject?.kind === "keyword") return ["rank", "coverage"];
  return ["rank", "clicks"];
}

function line(measure: Measure, before: number | null, after: number | null, days: number | null, tone: ResultLine["tone"], text: string): ResultLine {
  return { measure, label: MEASURE_LABEL[measure], before, after, days, text, tone };
}

const fmt = (m: Measure, v: number) => (m === "coverage" ? `${Math.round(v)}%` : String(round1(v)));

/** The window an entry is read against: the shortest of 28, 56, 90 that is not over yet, else the widest. */
function windowFor(since: number): number {
  return AFTER_WINDOWS.find((w) => since <= w) ?? AFTER_WINDOWS[AFTER_WINDOWS.length - 1];
}

/**
 * One measure since a day. `points` are the daily values (any order); `today` is yyyy-mm-dd. Before = the middle of the 28 days before the day;
 * after = the middle of the days since (up to the window of 28, 56 or 90 days it is in). Clicks are the daily average and need enough of them.
 */
export function resultSince(measure: Measure, points: readonly DayPoint[] | null | undefined, atDay: string, today: string): ResultLine {
  const since = Math.max(0, daysBetween(atDay, today));
  if (since < SOON_DAYS) return line(measure, null, null, since, "soon", `Too soon: ${since < 1 ? "today" : `${since} day${since === 1 ? "" : "s"} since`}. Look again in a week.`);
  const pts = (points ?? []).filter((p): p is { day: string; value: number } => p.value != null && Number.isFinite(p.value));
  if (!pts.length) return line(measure, null, null, since, "none", "No readings stored for this.");
  const win = windowFor(since);
  const sp = spanOf(atDay, today, win);
  const b = sideOf(pts, sp.before.from, sp.before.to);
  const a = sideOf(pts, sp.after.from, sp.after.to);
  const when = `${stateText(win, sp.elapsed, sp.state)}, against the ${BEFORE_DAYS} days before`;
  if (measure === "clicks") {
    // The daily clicks: their mean (not the middle: a day with none is a real zero), and enough clicks in all to say anything.
    const mean = (from: string, to: string) => {
      const xs = pts.filter((p) => p.day >= from && p.day <= to).map((p) => p.value);
      return { n: xs.length, total: xs.reduce((x, y) => x + y, 0), mean: xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null };
    };
    const cb = mean(sp.before.from, sp.before.to);
    const ca = mean(sp.after.from, sp.after.to);
    if (cb.mean == null || ca.mean == null) return line(measure, cb.mean == null ? null : round1(cb.mean), ca.mean == null ? null : round1(ca.mean), since, "none", cb.mean == null ? "No readings from before it." : "No readings since.");
    const bm = round1(cb.mean);
    const am = round1(ca.mean);
    if (cb.total + ca.total < MIN_CLICKS_FOR_VERDICT) return line(measure, bm, am, since, "none", `${MEASURE_LABEL[measure]} ${bm} → ${am}: ${CLICKS_VERDICT_TEXT["too-few"]} (${when}).`);
    const pct = bm > 0 ? ((am - bm) / bm) * 100 : null;
    const v: Verdict = pct == null ? (am > 0 ? "improved" : "flat") : pct >= FLAT_BELOW_PCT ? "improved" : pct <= -FLAT_BELOW_PCT ? "declined" : "flat";
    return line(measure, bm, am, since, v === "improved" ? "up" : v === "declined" ? "down" : "flat", `${MEASURE_LABEL[measure]} ${bm} → ${am}: ${VERDICT_TEXT[v]} (${when}).`);
  }
  const min = measure === "rank" ? MIN_READINGS.rank : RULES.coverage.minPerSide;
  if (b.n + a.n === 0) return line(measure, null, null, since, "none", "No readings in these days.");
  if (b.value == null || a.value == null || b.n < min || a.n < min) return line(measure, b.value, a.value, since, "none", `${MEASURE_LABEL[measure]}: ${VERDICT_TEXT["too-few"]} (${b.n} readings before, ${a.n} since).`);
  const change = round1(a.value - b.value);
  const flat = measure === "rank" ? FLAT_BELOW_POSITIONS : RULES.coverage.flatBelow;
  const good = measure === "rank" ? -change : change;
  const v: Verdict = good >= flat ? "improved" : good <= -flat ? "declined" : "flat";
  return line(measure, b.value, a.value, since, v === "improved" ? "up" : v === "declined" ? "down" : "flat", `${MEASURE_LABEL[measure]} ${fmt(measure, b.value)} → ${fmt(measure, a.value)}: ${VERDICT_TEXT[v]} (${when}).`);
}

/** The lines for an entry from the series it asked for, `series[measure]` → daily points. */
export function resultsFor(e: Pick<ChangeEntry, "kind" | "subject" | "dayOnly" | "chart" | "at">, series: Partial<Record<Measure, readonly DayPoint[] | null>>, today: string): ResultLine[] {
  const day = e.chart?.day ?? new Date(e.at).toISOString().slice(0, 10);
  return measuresFor(e)
    .map((m) => ({ m, pts: series[m] }))
    .filter((x) => x.pts !== undefined)
    .map((x) => resultSince(x.m, x.pts, day, today));
}
