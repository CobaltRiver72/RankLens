// ---------------------------------------------------------------------------
// "The result so far" on a change Log entry: what the rank, clicks or map coverage did since it, from the daily points RankLens already
// stores (server/learnData.mjs series). The same plain comparison everywhere: the two weeks before the day against the latest week. It says
// "too soon" under a week, and "no readings" when the store has none; it never claims the entry caused the move (a result is beside it, not
// proof: the Chart's "Did it work?" is the controlled reading). Pure.
// ---------------------------------------------------------------------------

import type { ChangeEntry, Measure, ResultLine } from "./types.ts";

export interface DayPoint {
  day: string;
  value: number | null;
}

export const MEASURE_LABEL: Record<Measure, string> = { rank: "Average rank", clicks: "Clicks a day", coverage: "Map coverage" };
const BETTER: Record<Measure, "lower" | "higher"> = { rank: "lower", clicks: "higher", coverage: "higher" };

/** Days of readings compared on each side. */
export const BEFORE_DAYS = 14;
export const AFTER_DAYS = 7;
/** Under this many days since the entry there is nothing to say yet. */
export const SOON_DAYS = 7;

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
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

const fmt = (m: Measure, v: number) => (m === "coverage" ? `${Math.round(v)}%` : m === "clicks" ? String(round1(v)) : String(round1(v)));

/**
 * One measure since a day. `points` are the daily values (any order); `today` is yyyy-mm-dd. Before = the mean of the 14 days before the day
 * (the last reading in the 45 days before when those days have none); after = the mean of the latest 7 days of readings.
 */
export function resultSince(measure: Measure, points: readonly DayPoint[] | null | undefined, atDay: string, today: string): ResultLine {
  const since = Math.round((ms(today) - ms(atDay)) / DAY);
  if (since < SOON_DAYS) return line(measure, null, null, since, "soon", `Too soon: ${since < 1 ? "today" : `${since} day${since === 1 ? "" : "s"} since`}. Look again in a week.`);
  const pts = (points ?? []).filter((p): p is { day: string; value: number } => p.value != null && Number.isFinite(p.value)).sort((a, b) => a.day.localeCompare(b.day));
  if (!pts.length) return line(measure, null, null, since, "none", "No readings stored for this.");
  const t0 = ms(atDay);
  const beforeRows = pts.filter((p) => ms(p.day) < t0 && ms(p.day) >= t0 - BEFORE_DAYS * DAY);
  const lastBefore = [...pts].reverse().find((p) => ms(p.day) < t0 && ms(p.day) >= t0 - 45 * DAY);
  const before = beforeRows.length ? mean(beforeRows.map((p) => p.value)) : (lastBefore?.value ?? null);
  const latest = pts[pts.length - 1];
  if (ms(latest.day) < t0) return line(measure, before, null, since, "none", "No readings since.");
  const afterRows = pts.filter((p) => ms(p.day) > ms(latest.day) - AFTER_DAYS * DAY && ms(p.day) >= t0);
  const after = mean(afterRows.map((p) => p.value));
  if (before == null || after == null) return line(measure, before, after, since, "none", before == null ? "No readings from before it." : "No readings since.");
  const delta = round1(after) - round1(before);
  const better = BETTER[measure] === "lower" ? delta < 0 : delta > 0;
  // A move under a tenth of a position, or under 5% of the level (for clicks and coverage), is "about the same".
  const small = Math.abs(delta) < (measure === "rank" ? 0.5 : Math.max(0.5, Math.abs(before) * 0.05));
  const tone: ResultLine["tone"] = small ? "flat" : better ? "up" : "down";
  const words = small ? "about the same" : better ? (measure === "rank" ? "better" : "up") : measure === "rank" ? "worse" : "down";
  return line(measure, round1(before), round1(after), since, tone, `${MEASURE_LABEL[measure]} ${fmt(measure, before)} → ${fmt(measure, after)} (${words}) in the ${since} days since`);
}

/** The lines for an entry from the series it asked for, `series[measure]` → daily points. */
export function resultsFor(e: Pick<ChangeEntry, "kind" | "subject" | "dayOnly" | "chart" | "at">, series: Partial<Record<Measure, readonly DayPoint[] | null>>, today: string): ResultLine[] {
  const day = e.chart?.day ?? new Date(e.at).toISOString().slice(0, 10);
  return measuresFor(e)
    .map((m) => ({ m, pts: series[m] }))
    .filter((x) => x.pts !== undefined)
    .map((x) => resultSince(x.m, x.pts, day, today));
}
