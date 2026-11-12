// ---------------------------------------------------------------------------
// "Our goal for next month" in the monthly client report: a goal for the client's overall search visibility and, when wanted, for each place a customer
// finds a shop (Google results, Google map, Map grid, AI answers, Google's AI box), each with an optional one-line note.
//
// Goals belong to the month they are FOR (the target month). The report for month M shows (a) the goals set for M, against where the client landed in M, and
// (b) the goals set for M+1. A person (or Claude, through the MCP) sets them explicitly: `suggestGoals` only proposes numbers and writes nothing. Pure.
// ---------------------------------------------------------------------------

import { SHARE_PLACES, type SharePlace } from "../market/share.ts";
import { esc } from "./brand/parts.ts";
import { plainText as P } from "./brand/plain.ts";
import { SHARE_PLACE_WORD } from "./marketCharts.ts";
import type { MarketSharePart } from "./marketShare.ts";
import { clientTextProblem } from "./custom.ts";

export type GoalPlace = "overall" | SharePlace;
export interface GoalTarget {
  /** 0..100: the share (or the average in a place) the client is aiming for. */
  target: number;
  /** One line, in plain words. */
  note?: string;
}
export interface GoalMeasurementBasis { calculationVersion:string; cohort:string }
export interface GoalSet {
  /** Snapshot of the measurement definition at the owner's explicit save, never a generated target. */
  measurementBasis?: GoalMeasurementBasis;
  overall?: GoalTarget;
  places?: Partial<Record<SharePlace, GoalTarget>>;
}

/** A goal missed by no more than this many points is "close", not "missed". */
export const CLOSE_WITHIN = 5;
export const MAX_GOAL_NOTE = 140;

export type GoalVerdict = "hit" | "close" | "missed" | "unknown";

/** Hit when the client reached it, close when it is within CLOSE_WITHIN points below, missed otherwise; unknown when the place was not measured (never a zero). */
export function goalVerdict(target: number, actual: number | null | undefined): GoalVerdict {
  if (actual == null || !Number.isFinite(actual)) return "unknown";
  if (actual >= target) return "hit";
  return target - actual <= CLOSE_WITHIN ? "close" : "missed";
}

export interface GoalRow {
  key: GoalPlace;
  word: string;
  target: number;
  note?: string;
  /** Where the client stands in this place (the month's reading), null when not measured. */
  actual: number | null;
  verdict: GoalVerdict;
  comparisonVerified?: boolean;
  comparisonReason?: string;
}
export interface GoalsPart {
  comparison?: {verified:boolean;reason:string;savedBasis?:GoalMeasurementBasis;currentBasis:GoalMeasurementBasis|null};
  /** Goals that were set for the report's own month, against where the client landed. Null: none were set. */
  lastMonth: { month: string; rows: GoalRow[]; sofar: boolean } | null;
  /** Goals for the month after. `now` is where the client stands today in each. Null: none set yet. */
  next: { month: string; rows: GoalRow[] } | null;
}

const PLACE_ORDER: GoalPlace[] = ["overall", ...SHARE_PLACES];
export const goalWord = (k: GoalPlace) => (k === "overall" ? "Search visibility" : SHARE_PLACE_WORD[k]);

/** What the client reads in each place now: the donut's overall share and each bar's average. */
export function readingsOf(p: MarketSharePart | null | undefined): Partial<Record<GoalPlace, number>> {
  const out: Partial<Record<GoalPlace, number>> = {};
  if (!p) return out;
  out.overall = p.overall.share;
  for (const b of p.charts?.bars ?? []) out[b.place] = b.value;
  return out;
}

const rowsOf = (g: GoalSet, readings: Partial<Record<GoalPlace, number>>): GoalRow[] =>
  PLACE_ORDER.flatMap((k) => {
    const t = k === "overall" ? g.overall : g.places?.[k];
    if (!t) return [];
    const actual = readings[k] ?? null;
    return [{ key: k, word: goalWord(k), target: t.target, ...(t.note ? { note: t.note } : {}), actual, verdict: goalVerdict(t.target, actual) }];
  });

const has = (g: GoalSet | null | undefined): g is GoalSet => !!g && (!!g.overall || Object.keys(g.places ?? {}).length > 0);

/** The report's goals part: last month's goals against the reading, and next month's goals. Null when neither month has any. */
export function buildGoalsPart(i: { month: string; nextMonth: string; last: GoalSet | null | undefined; next: GoalSet | null | undefined; marketShare: MarketSharePart | null | undefined; measurementBasis?:GoalMeasurementBasis|null }): GoalsPart | null {
  const readings = readingsOf(i.marketShare);
  // Old direct pure calls preserve their existing behavior. Production always supplies the current measurement definition.
  const verify=Object.prototype.hasOwnProperty.call(i,'measurementBasis');
  const saved=i.last?.measurementBasis,current=i.measurementBasis??null;
  const partialOverall=!!i.last?.overall && i.marketShare?.overall.was!=null && i.marketShare.overall.markets < i.marketShare.markets.length+i.marketShare.more;
  const verified=!partialOverall&&!!saved&&!!current&&saved.calculationVersion===current.calculationVersion&&saved.cohort===current.cohort;
  const reason=partialOverall?'The overall reading covers only the markets comparable with the earlier month, while the saved goal has no matching subset definition. The target is preserved and its result is not verified.':verified?'The saved goal and current reading use the same measurement set.':!saved?'The goal has no saved measurement set. The current reading and target are shown, but their comparison is not verified.':!current?'The current measurement set is unavailable. The target is preserved and no result is claimed.':'The measured searches, services, weights or source settings changed. The current reading and saved target are shown, but their comparison is not verified.';
  const comparison=verify&&has(i.last)?{verified,reason,...(saved?{savedBasis:saved}:{}),currentBasis:current}:undefined;
  const lastMonth=has(i.last)?{month:i.month,rows:rowsOf(i.last,readings).map(row=>verify&&!verified?{...row,verdict:'unknown' as const,comparisonVerified:false,comparisonReason:reason}:row),sofar:!!i.marketShare?.sofar}:null;
  const next=has(i.next)?{month:i.nextMonth,rows:rowsOf(i.next,readings)}:null;
  return lastMonth||next?{lastMonth,next,...(comparison?{comparison}:{})}:null;
}

/**
 * A starting point for next month's goals: overall a few points up, each measured place a few more, capped at 100. It writes nothing: a person or Claude sets
 * the goals explicitly (and can change every number).
 */
export function suggestGoals(p: MarketSharePart | null | undefined, o: { overallStep?: number; placeStep?: number } = {}): GoalSet | null {
  if (!p) return null;
  const up = (n: number, step: number) => Math.min(100, Math.round(n) + step);
  const set: GoalSet = { overall: { target: up(p.overall.share, o.overallStep ?? 3) } };
  const places: Partial<Record<SharePlace, GoalTarget>> = {};
  for (const b of p.charts?.bars ?? []) places[b.place] = { target: up(b.value, o.placeStep ?? 5) };
  if (Object.keys(places).length) set.places = places;
  return set;
}

/** Clean a goal set coming from a form or a tool: whole numbers 0..100, known places only, one-line notes in plain words. Throws a sentence a person can act on. */
export function normaliseGoals(raw: unknown): GoalSet {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Goals are an object: { overall?: { target, note? }, places?: { organic?, mapPack?, grid?, ai?, aiOverview? } }.");
  const g = raw as Record<string, unknown>;
  for (const k of Object.keys(g)) if (k !== "overall" && k !== "places" && k !== "measurementBasis") throw new Error(`Unknown goal field "${k}": use overall and places.`);
  const one = (v: unknown, label: string): GoalTarget => {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${label}: give { target: 0-100, note? }.`);
    const t = v as Record<string, unknown>;
    const n = Number(t.target);
    if (t.target === null || t.target === "" || !Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${label}: the goal must be a number from 0 to 100.`);
    const out: GoalTarget = { target: Math.round(n) };
    if (t.note != null && String(t.note).trim()) {
      const note = String(t.note).replace(/\s+/g, " ").trim();
      if (note.length > MAX_GOAL_NOTE) throw new Error(`${label}: the note is at most ${MAX_GOAL_NOTE} characters, one line.`);
      const why = clientTextProblem(note, { label: `${label} note`, max: MAX_GOAL_NOTE });
      if (why) throw new Error(why);
      out.note = note;
    }
    return out;
  };
  const out: GoalSet = {};
  if(g.measurementBasis!=null){const basis=g.measurementBasis as Record<string,unknown>;if(!basis||typeof basis!=='object'||Array.isArray(basis)||typeof basis.calculationVersion!=='string'||!basis.calculationVersion||basis.calculationVersion.length>160||typeof basis.cohort!=='string'||!basis.cohort||basis.cohort.length>200000)throw new Error('The saved goal measurement set needs a calculation version and the measured cohort.');out.measurementBasis={calculationVersion:basis.calculationVersion,cohort:basis.cohort};}
  if (g.overall != null) out.overall = one(g.overall, "Overall share");
  if (g.places != null) {
    if (typeof g.places !== "object" || Array.isArray(g.places)) throw new Error("places is an object keyed by place.");
    const places: Partial<Record<SharePlace, GoalTarget>> = {};
    for (const [k, v] of Object.entries(g.places as Record<string, unknown>)) {
      if (!(SHARE_PLACES as readonly string[]).includes(k)) throw new Error(`Unknown place "${k}": use ${SHARE_PLACES.join(", ")}.`);
      if (v != null) places[k as SharePlace] = one(v, SHARE_PLACE_WORD[k as SharePlace]);
    }
    if (Object.keys(places).length) out.places = places;
  }
  if (!has(out)) throw new Error("Give at least one goal (overall, or a place).");
  return out;
}

const VERDICT_WORD: Record<GoalVerdict, string> = { hit: "Hit", close: "Close", missed: "Missed", unknown: "Not measured" };
const VERDICT_SOFAR: Record<GoalVerdict, string> = { hit: "Hit so far", close: "Close so far", missed: "Not there yet", unknown: "Not measured" };
const VERDICT_CLASS: Record<GoalVerdict, string> = { hit: "good", close: "was", missed: "bad", unknown: "was" };

/** "Goal 30%, we reached 32%: hit." The sentence form of one row, for the page and for a reader who skips the table. */
const goalValue=(r:GoalRow,n:number)=>['overall','organic','mapPack'].includes(r.key)?`${n} out of 100`:`${n}%`;
export function goalSentence(r: GoalRow, sofar = false): string {
  if(r.comparisonVerified===false)return `${r.word}: goal ${goalValue(r,r.target)}; current reading ${r.actual==null?"not measured":goalValue(r,r.actual)}. Comparison not verified because the measurement set is different or was not recorded.`;
  const word = (sofar ? VERDICT_SOFAR : VERDICT_WORD)[r.verdict].toLowerCase();
  return r.actual == null ? `${r.word}: goal ${goalValue(r,r.target)}, not measured.` : `${r.word}: goal ${goalValue(r,r.target)}, we ${sofar ? "have reached" : "reached"} ${goalValue(r,r.actual)}: ${word}.`;
}

const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
const note = (r: GoalRow) => (r.note ? `<div class="sub">${esc(P(r.note))}</div>` : "");

/** The section "Our goal for next month". Empty when there are no goals at all. */
export function renderGoalsHtml(g: GoalsPart | null | undefined, labels: { month: string; next: string }): string {
  if (!g) return "";
  const last = g.lastMonth
    ? `<h3>The goals for ${esc(labels.month)}</h3>${table('<th>Where</th><th class="n">Goal</th><th class="n">We reached</th><th>Result</th>', g.lastMonth.rows.map((r) => `<tr><td>${esc(r.word)}${note(r)}</td><td class="n">${goalValue(r,r.target)}</td><td class="now n">${r.actual == null ? "Not measured" : goalValue(r,r.actual)}</td><td class="${VERDICT_CLASS[r.verdict]}"><strong>${esc(r.comparisonVerified===false?"Comparison not verified":(g.lastMonth!.sofar ? VERDICT_SOFAR : VERDICT_WORD)[r.verdict])}</strong></td></tr>`).join(""))}<p class="sub">${esc(g.lastMonth.rows.map((r) => goalSentence(r, g.lastMonth!.sofar)).join(" "))} ${g.comparison?.verified===false?esc(g.comparison.reason):`A goal is hit when we reach it and close when we are within ${CLOSE_WITHIN} points of it.`}</p>`
    : "";
  const next = g.next
    ? `<h3>Our goals for ${esc(labels.next)}</h3>${table('<th>Where</th><th class="n">Where you are now</th><th class="n">Our goal</th>', g.next.rows.map((r) => `<tr><td>${esc(r.word)}${note(r)}</td><td class="n">${r.actual == null ? "Not measured" : goalValue(r,r.actual)}</td><td class="now n">${goalValue(r,r.target)}</td></tr>`).join(""))}<p class="sub">Score changes are measured in score points; map coverage changes are percentage points. These are not a share of sales. A goal is an aim, not a promise: Google and the other places change on their own too.</p>`
    : "";
  return `<section><h2>Our goal for next month</h2>${last}${next}</section>`;
}
