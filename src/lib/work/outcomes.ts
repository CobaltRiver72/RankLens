// ---------------------------------------------------------------------------
// "Did it work?" for the measures other than Search Console clicks (docs/DATA-PLAN.md §5.3): where the page's keywords ranked each
// day (the daily rank checks), how much of the map grid the shop held (the grid scans), and how often AI named the client.
//
// The same honesty as lib/work/results.ts:
//   - the 28, 56 and 90 days BEFORE the day against the same number AFTER it, the day itself in neither side;
//   - a window whose "after" has not happened yet is "too soon", never a result;
//   - a window with too few readings on either side is "too few to tell", never a number;
//   - the CONTROL: the same windows for keywords whose pages had no change near the day. A ranking that rose with the rest of the
//     client did not "work": the verdict is judged on the change minus the control's change;
//   - whatever else happened around the day is listed beside it, and the label says "indicative, not proof" whenever anything did.
//
// Pure and erasable TypeScript: the server and the MCP load it.
// ---------------------------------------------------------------------------

export const WINDOWS = [28, 56, 90] as const;
const DAY = 86_400_000;

export type MeasureId = "rank" | "coverage" | "ai" | "gsc-position";
export type Better = "higher" | "lower";

export interface Rule {
  /** Readings needed on EACH side of the day to say anything. */
  minPerSide: number;
  /** A change smaller than this (in the measure's own unit) is "no clear change". */
  flatBelow: number;
  better: Better;
  unit: string;
  label: string;
}

/** The rules per measure. Rank in positions (1 = top); coverage and AI in percentage points. */
export const RULES: Record<MeasureId, Rule> = {
  rank: { minPerSide: 7, flatBelow: 1, better: "lower", unit: "positions", label: "Daily rank checks" },
  "gsc-position": { minPerSide: 14, flatBelow: 1, better: "lower", unit: "positions", label: "Search Console position" },
  coverage: { minPerSide: 2, flatBelow: 5, better: "higher", unit: "points of the grid in the top 3", label: "Map grid" },
  ai: { minPerSide: 2, flatBelow: 10, better: "higher", unit: "points of AI answers naming the client", label: "AI Visibility" },
};

export type Verdict = "improved" | "declined" | "flat" | "too-soon" | "too-little-data" | "no-history";

export const VERDICT_TEXT: Record<Verdict, string> = {
  improved: "Better after the change",
  declined: "Worse after the change",
  flat: "No clear change",
  "too-soon": "Too soon: the days it needs have not all passed yet",
  "too-little-data": "Too few readings to tell",
  "no-history": "Nothing stored for this",
};

export interface Pt {
  day: string;
  value: number | null;
}

export interface Side {
  /** The median of the readings in the window. */
  value: number | null;
  /** How many readings it is made of. */
  n: number;
}

export interface OutcomeWindow {
  days: number;
  ready: boolean;
  before: Side;
  after: Side | null;
  /** after − before, in the measure's unit. Negative is up for a position. */
  change: number | null;
  /** The same for the control, when there is one with enough readings. */
  controlChange: number | null;
  /** change − controlChange: what the change did beyond what everything else did. */
  adjusted: number | null;
  verdict: Verdict;
}

export interface Outcome {
  measure: MeasureId;
  label: string;
  unit: string;
  better: Better;
  eventDay: string;
  windows: OutcomeWindow[];
  /** The window the verdict rests on: the shortest one that is ready, null when none. */
  basis: number | null;
  verdict: Verdict;
  /** What the control was, or why there is none. */
  control: { kind: "untouched-keywords"; members: number } | { kind: "none"; why: string };
  /** "indicative-not-proof" whenever anything else happened in the window. */
  label2: "indicative-not-proof" | "no-overlap-found" | "no-result";
  note: string;
  /** The change beyond the control in the basis window, or null: the number the playbook table is made of. */
  gain: number | null;
}

const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(dayMs(d) + n * DAY).toISOString().slice(0, 10);

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const r1 = (n: number) => Math.round(n * 10) / 10;

/** The readings in [from, to] (inclusive), as a side. */
export function sideOf(series: readonly Pt[], from: string, to: string): Side {
  const xs = series.filter((p) => p.value != null && p.day >= from && p.day <= to).map((p) => p.value as number);
  const m = median(xs);
  return { value: m == null ? null : r1(m), n: xs.length };
}

/** One series per member, averaged by day (a day with no reading for a member is left out of that day). */
export function meanSeries(members: readonly (readonly Pt[])[]): Pt[] {
  const by = new Map<string, { s: number; n: number }>();
  for (const m of members) for (const p of m) if (p.value != null) by.set(p.day, { s: (by.get(p.day)?.s ?? 0) + p.value, n: (by.get(p.day)?.n ?? 0) + 1 });
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, v]) => ({ day, value: r1(v.s / v.n) }));
}

function windowOf(series: readonly Pt[], control: readonly Pt[] | null, rule: Rule, eventDay: string, today: string, days: number): OutcomeWindow {
  const before = sideOf(series, addDays(eventDay, -days), addDays(eventDay, -1));
  const endsOn = addDays(eventDay, days);
  const ready = endsOn <= today;
  if (!ready) return { days, ready, before, after: null, change: null, controlChange: null, adjusted: null, verdict: "too-soon" };
  const after = sideOf(series, addDays(eventDay, 1), endsOn);
  if (before.n < rule.minPerSide || after.n < rule.minPerSide || before.value == null || after.value == null) {
    return { days, ready, before, after, change: null, controlChange: null, adjusted: null, verdict: before.n + after.n === 0 ? "no-history" : "too-little-data" };
  }
  const change = r1(after.value - before.value);
  let controlChange: number | null = null;
  if (control) {
    const cb = sideOf(control, addDays(eventDay, -days), addDays(eventDay, -1));
    const ca = sideOf(control, addDays(eventDay, 1), endsOn);
    // The control must have enough readings itself; a control read from two days is not a control.
    if (cb.n >= rule.minPerSide && ca.n >= rule.minPerSide && cb.value != null && ca.value != null) controlChange = r1(ca.value - cb.value);
  }
  const adjusted = r1(change - (controlChange ?? 0));
  const good = rule.better === "lower" ? -adjusted : adjusted;
  const verdict: Verdict = good >= rule.flatBelow ? "improved" : good <= -rule.flatBelow ? "declined" : "flat";
  return { days, ready, before, after, change, controlChange, adjusted, verdict };
}

/**
 * One finished change's outcome on one measure.
 * @param series   the subject's readings (the page's keywords, the keyword, the client)
 * @param control  readings of what did not change (keywords of other pages with no change near the day), or null when there is none
 * @param overlaps how many other events were within 90 days either side (the label says so; the list is the caller's)
 */
export function outcomeOf(o: { measure: MeasureId; series: readonly Pt[]; control?: readonly Pt[] | null; controlMembers?: number; noControlWhy?: string; eventDay: string; today: string; overlaps?: number }): Outcome {
  const rule = RULES[o.measure];
  const control = o.control && o.control.length ? o.control : null;
  const windows = WINDOWS.map((d) => windowOf(o.series, control, rule, o.eventDay, o.today, d));
  // The verdict rests on the shortest window that is ready and has enough readings, else the first ready one, else "too soon".
  const readable = windows.find((w) => w.ready && w.adjusted !== null);
  const firstReady = windows.find((w) => w.ready);
  const basisWindow = readable ?? firstReady ?? null;
  const verdict: Verdict = basisWindow ? basisWindow.verdict : "too-soon";
  const usedControl = !!basisWindow && basisWindow.controlChange !== null;
  const controlInfo: Outcome["control"] = usedControl ? { kind: "untouched-keywords", members: o.controlMembers ?? 0 } : { kind: "none", why: control ? "the untouched keywords had too few readings in these days" : o.noControlWhy ?? "nothing was left untouched to compare with" };
  const label2: Outcome["label2"] = verdict === "too-soon" || verdict === "too-little-data" || verdict === "no-history" ? "no-result" : (o.overlaps ?? 0) > 0 ? "indicative-not-proof" : "no-overlap-found";
  const unit = rule.unit;
  let note: string;
  if (verdict === "too-soon" || verdict === "too-little-data" || verdict === "no-history") note = VERDICT_TEXT[verdict];
  else {
    const w = basisWindow as OutcomeWindow;
    const dir = (n: number) => `${n > 0 ? "+" : ""}${n}`;
    note = `${VERDICT_TEXT[verdict]} (${w.days} days: ${w.before.value} → ${w.after!.value}, ${dir(w.change!)} ${unit}${usedControl ? `; the untouched keywords moved ${dir(w.controlChange!)}, so beyond them ${dir(w.adjusted!)}` : "; no untouched keywords to compare with, so this includes anything else that moved"}). ${label2 === "indicative-not-proof" ? "Indicative, not proof: other changes happened in the window (listed)." : "No other recorded change in the window — still a correlation, not proof."}`;
  }
  return { measure: o.measure, label: rule.label, unit, better: rule.better, eventDay: o.eventDay, windows, basis: basisWindow && (basisWindow.ready) ? basisWindow.days : null, verdict, control: controlInfo, label2, note, gain: verdict === "improved" || verdict === "declined" || verdict === "flat" ? (basisWindow as OutcomeWindow).adjusted : null };
}
