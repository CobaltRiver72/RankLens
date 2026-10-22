// ---------------------------------------------------------------------------
// "Did it work?" for finished work (roadmap §3.5).
//
// When a work item is marked done, compare the page's (or keyword's, or the
// site's) clicks, impressions and position in the 28 days before and after its
// `doneOn` date, from the stored Search Console history — the same windows and
// the same honesty as a link's Results (lib/placement/results.ts): the day it
// was done is in neither side, a window whose "after" isn't settled yet is not
// a result, and the Google updates, annotations and other work in the window
// are always listed beside it. Never proof, always "indicative".
//
// Two things beyond a link's Results:
//   - The same windows for the WHOLE SITE are put beside a page or keyword
//     result, and the verdict is judged against them: a page that rose 30% in a
//     month the whole site rose 30% did not "work".
//   - Over many items, which KINDS of work tend to move things (byKind).
//
// Pure: no database, no network. The app and the MCP both fetch the series.
// ---------------------------------------------------------------------------

import { googleUpdatesInRange, type GoogleUpdateView } from "../placement/googleUpdates.ts";
import { RESULT_WINDOWS, addDays, windowResult, type AnnotationRow, type DayPoint, type WindowResult } from "../placement/results.ts";

/** Only these subjects have a Search Console series to read. */
export type MeasurableSubject = "page" | "keyword" | "site";

export interface WorkLike {
  id: string;
  projectId: string;
  kind: string;
  title: string;
  status: string;
  subjectKind: string;
  subjectValue?: string;
  doneOn?: string;
}

/** Below this many clicks (before + after, in the window), a percentage change is noise. */
export const MIN_CLICKS_FOR_VERDICT = 30;
/** A change smaller than this (in %), and a position move smaller than POSITION_MOVE, is "flat". */
export const FLAT_BELOW_PCT = 10;
export const POSITION_MOVE = 1;

export type WorkVerdict = "improved" | "declined" | "flat" | "mixed" | "too-little-data" | "too-soon" | "incomplete-data" | "not-measurable" | "no-history";

export const VERDICT_TEXT: Record<WorkVerdict, string> = {
  improved: "Up after the work",
  declined: "Down after the work",
  flat: "No clear change",
  mixed: "Mixed: clicks and position disagree",
  "too-little-data": "Too few clicks to tell",
  "too-soon": "Too soon: the first 28 days aren't settled yet",
  "incomplete-data": "Search Console data doesn't fully cover this window (not synced, stopped or still downloading)",
  "not-measurable": "Not measurable from Search Console",
  "no-history": "No Search Console history for this",
};

/** What can be read for an item: the subject it is about, or why nothing can. */
export function measurable(w: WorkLike): { ok: true; subject: MeasurableSubject } | { ok: false; verdict: WorkVerdict; why: string } {
  if (w.status !== "done" || !w.doneOn) return { ok: false, verdict: "not-measurable", why: "Not done yet: no done date on record." };
  if (w.subjectKind === "site") return { ok: true, subject: "site" };
  if (w.subjectKind === "page" && w.subjectValue) return { ok: true, subject: "page" };
  if (w.subjectKind === "keyword" && w.subjectValue) return { ok: true, subject: "keyword" };
  return { ok: false, verdict: "not-measurable", why: `Work on a ${w.subjectKind || "general"} subject has no Search Console series to compare.` };
}


export interface SideBySide {
  /** The window's clicks change for the item's own subject (%), null when there was nothing before. */
  own: number | null;
  /** The same window for the whole site (%), null when the site series wasn't given or had nothing before. */
  site: number | null;
  /** The subject's change judged against the site's: (1 + own) / (1 + site) - 1, in %. Equals `own` with no site figure. */
  adjusted: number | null;
  /** Position change (negative = moved up) of the subject judged against the site's: own - site. Equals own's with no site figure. */
  positionAdjusted: number | null;
  /** Set when the site lost so much in the window (%, at or below -90) that it can't be used as a comparison. `site` is then null. */
  siteLost?: number;
}
/** A site whose clicks fell by this much (%) or more over a window is not used to judge a page against. */
export const CONTROL_FLOOR_PCT = -90;

export function againstSite(own: WindowResult, site: WindowResult | null): SideBySide {
  const o = own.change?.clicks ?? null;
  // A site that lost (nearly) every click can't be divided by: (1 + own) / (1 + site) with a site at -98.8% multiplies the page's own change by about 80, so a page
  // that fell 10% would read +700% "against the site". A site that lost 90% or more of its clicks in the window (a rebuild, a hacked site cleaned out, a migration)
  // is not a control: nothing to judge against, and the figure is not shown as a comparison.
  const sRaw = site?.ready ? (site.change?.clicks ?? null) : null;
  const unusable = sRaw !== null && sRaw <= CONTROL_FLOOR_PCT;
  const s = unusable ? null : sRaw;
  if (unusable) return { own: o, site: null, adjusted: null, positionAdjusted: null, siteLost: sRaw };
  const op = own.change?.position ?? null;
  const sp = site?.ready ? (site.change?.position ?? null) : null;
  const positionAdjusted = op === null ? null : sp === null ? op : Math.round((op - sp) * 10) / 10;
  if (o === null) return { own: null, site: s, adjusted: null, positionAdjusted };
  if (s === null) return { own: o, site: null, adjusted: o, positionAdjusted };
  return { own: o, site: s, adjusted: Math.round(((1 + o / 100) / (1 + s / 100) - 1) * 1000) / 10, positionAdjusted };
}

/** The verdict from one ready window. */
export function verdictOf(own: WindowResult, vs: SideBySide): WorkVerdict {
  if (!own.ready) return "too-soon";
  const clicks = own.before.clicks + (own.after?.clicks ?? 0);
  // From nothing to something. A percentage can't be taken of zero, so `adjusted` is null and this used to be filed as "too few clicks
  // to tell" — which hid the biggest wins there are, a page that had no clicks and now has plenty. The window is settled and the data
  // covers it (the callers check), so a zero before is a real zero, and enough clicks after it is a result.
  if (own.before.clicks === 0 && (own.after?.clicks ?? 0) >= MIN_CLICKS_FOR_VERDICT) {
    const pos = vs.positionAdjusted;
    return pos !== null && pos >= POSITION_MOVE ? "mixed" : "improved";
  }
  if (clicks < MIN_CLICKS_FOR_VERDICT || vs.adjusted === null) return "too-little-data";
  const pos = vs.positionAdjusted; // negative = moved up, against the site's own position move
  const clicksUp = vs.adjusted >= FLAT_BELOW_PCT;
  const clicksDown = vs.adjusted <= -FLAT_BELOW_PCT;
  const posUp = pos !== null && pos <= -POSITION_MOVE;
  const posDown = pos !== null && pos >= POSITION_MOVE;
  if ((clicksUp && posDown) || (clicksDown && posUp)) return "mixed";
  if (clicksUp || posUp) return "improved";
  if (clicksDown || posDown) return "declined";
  return "flat";
}

export interface WorkOverlaps {
  googleUpdates: GoogleUpdateView[];
  annotations: { date: string; kind: string; label: string }[];
  /** Other finished work on the same subject (or the whole site) in the window. */
  otherWork: { doneOn: string; title: string; kind: string }[];
}

/** Everything else that happened around the done date, from the start of the widest before-window to the end of the widest after-window. */
export function overlapsAround(args: {
  item: WorkLike;
  start: string;
  end: string;
  googleUpdates: readonly GoogleUpdateView[];
  annotations: readonly Pick<AnnotationRow, "projectId" | "date" | "kind" | "label" | "url">[];
  workItems: readonly WorkLike[];
  pageKey: (u: string) => string;
  today?: string;
}): WorkOverlaps {
  const { item, start, end } = args;
  const same = (w: WorkLike) => {
    if (w.subjectKind === "site" || item.subjectKind === "site") return true; // site-wide work touches every page
    if (w.subjectKind !== item.subjectKind) return false;
    if (item.subjectKind === "page") return args.pageKey(w.subjectValue ?? "") === args.pageKey(item.subjectValue ?? "");
    return (w.subjectValue ?? "").toLowerCase() === (item.subjectValue ?? "").toLowerCase();
  };
  return {
    googleUpdates: googleUpdatesInRange(args.googleUpdates, start, end, args.today),
    annotations: args.annotations
      .filter((a) => a.projectId === item.projectId && a.date >= start && a.date <= end)
      // A note tied to another page isn't an overlap for this one.
      .filter((a) => item.subjectKind !== "page" || a.kind !== "note" || !a.url || args.pageKey(a.url) === args.pageKey(item.subjectValue ?? ""))
      .map((a) => ({ date: a.date, kind: a.kind, label: a.label }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    otherWork: args.workItems
      .filter((w) => w.id !== item.id && w.projectId === item.projectId && w.status === "done" && w.doneOn && w.doneOn >= start && w.doneOn <= end && same(w))
      .map((w) => ({ doneOn: w.doneOn as string, title: w.title, kind: w.kind }))
      .sort((a, b) => a.doneOn.localeCompare(b.doneOn)),
  };
}

export interface WorkResult {
  itemId: string;
  kind: string;
  title: string;
  subject: MeasurableSubject | null;
  doneOn: string | null;
  verdict: WorkVerdict;
  /** The window the verdict rests on (28 days when it is settled; else the first settled one), null when none. */
  basis: number | null;
  windows: WindowResult[];
  /** The same windows for the whole site (page and keyword work only). */
  siteWindows: WindowResult[];
  /** Per window: the subject's change, the site's, and the subject's judged against the site's. */
  versusSite: SideBySide[];
  overlaps: WorkOverlaps | null;
  /** "indicative-not-proof" whenever anything else happened in the window; never a stronger claim. */
  label: "indicative-not-proof" | "no-overlap-found" | "no-result";
  note: string;
}

const hasOverlap = (o: WorkOverlaps | null) => !!o && (o.googleUpdates.length > 0 || o.annotations.length > 0 || o.otherWork.length > 0);
/** What else happened in the window, in counts (the note can reach a client's report, where nothing else lists them; labels and titles are internal). */
const overlapSummary = (o: WorkOverlaps) => {
  const n = (k: number, one: string, many: string) => (k ? `${k === 1 ? "a" : k} ${k === 1 ? one : many}` : "");
  return [n(o.googleUpdates.length, "Google update", "Google updates"), n(o.annotations.length, "change on record", "changes on record"), n(o.otherWork.length, "other piece of work", "other pieces of work")].filter(Boolean).join(", ");
};

/**
 * One finished item's result.
 * @param series      the subject's daily series (the page's, the keyword's, or the site's)
 * @param siteSeries  the whole site's daily series, to judge a page or keyword against (optional)
 */
/**
 * The rest of the site: the site's day minus the subject's own, so a page that
 * is most of a small site isn't judged against itself. Position stays the
 * site's (it can't be subtracted).
 */
export function restOfSite(site: readonly DayPoint[], own: readonly DayPoint[]): DayPoint[] {
  const mine = new Map(own.map((d) => [d.date, d]));
  return site.map((d) => {
    const m = mine.get(d.date);
    return m ? { date: d.date, clicks: Math.max(0, d.clicks - m.clicks), impressions: Math.max(0, d.impressions - m.impressions), position: d.position } : d;
  });
}

export function workResult(
  item: WorkLike,
  o: {
    series: readonly DayPoint[];
    siteSeries?: readonly DayPoint[];
    today: string;
    overlaps?: WorkOverlaps | null;
    /** The days the stored history covers (lib/gsc/coverage.ts usableRange). A window outside it is never read. */
    range?: { from: string; to: string } | null;
  },
): WorkResult {
  const m = measurable(item);
  const base = { itemId: item.id, kind: item.kind, title: item.title, doneOn: item.doneOn ?? null };
  if (!m.ok) return { ...base, subject: null, verdict: m.verdict, basis: null, windows: [], siteWindows: [], versusSite: [], overlaps: null, label: "no-result", note: m.why };
  const doneOn = item.doneOn as string;
  // No rows at all: for a page or keyword inside a history known to be complete, that is zero clicks
  // (it fell out of Google); without that knowledge, or for the whole site, there is simply no history.
  if (!o.series.length && (!o.range || (m.subject !== "page" && m.subject !== "keyword"))) return { ...base, subject: m.subject, verdict: "no-history", basis: null, windows: [], siteWindows: [], versusSite: [], overlaps: o.overlaps ?? null, label: "no-result", note: VERDICT_TEXT["no-history"] };
  // A window counts only when its every day is inside the stored, settled history.
  const inRange = (w: WindowResult) => !o.range || (w.before.start >= o.range.from && addDays(doneOn, w.days) <= o.range.to);
  const readable = (w: WindowResult): WindowResult => (w.ready && !inRange(w) ? { ...w, ready: false, after: null, change: null } : w);
  const windows = RESULT_WINDOWS.map((d) => readable(windowResult(o.series, doneOn, d, o.today)));
  const rest = m.subject === "site" || !o.siteSeries?.length ? null : restOfSite(o.siteSeries, o.series);
  const siteWindows = rest ? RESULT_WINDOWS.map((d) => readable(windowResult(rest, doneOn, d, o.today))) : [];
  const versusSite = windows.map((w, i) => againstSite(w, siteWindows[i] ?? null));
  // The verdict rests on the first readable window, preferring the shortest: it is the least muddied by what comes later.
  const at = windows.findIndex((w) => w.ready);
  // Not readable: too soon if the 28-day window simply isn't settled; otherwise the data doesn't cover it.
  const firstSettled = windowResult(o.series, doneOn, RESULT_WINDOWS[0], o.today).ready;
  const verdict: WorkVerdict = at === -1 ? (firstSettled ? "incomplete-data" : "too-soon") : verdictOf(windows[at], versusSite[at]);
  const overlaps = o.overlaps ?? null;
  const label = verdict === "too-soon" || verdict === "no-history" || verdict === "incomplete-data" ? "no-result" : hasOverlap(overlaps) ? "indicative-not-proof" : "no-overlap-found";
  const note =
    verdict === "too-soon" || verdict === "incomplete-data"
      ? VERDICT_TEXT[verdict]
      : `${VERDICT_TEXT[verdict]} (${RESULT_WINDOWS[at]} days${versusSite[at].site !== null ? `; the rest of the site moved ${versusSite[at].site! > 0 ? "+" : ""}${versusSite[at].site}% in the same days` : ""}).${m.subject === "site" ? " Work on the whole site has nothing to compare it with: a season or a Google change would read the same." : ""} ${label === "indicative-not-proof" ? `Indicative, not proof: other changes happened in the window (${overlapSummary(overlaps!)}).` : "No other recorded change in the window — still a correlation, not proof."}`;
  return { ...base, subject: m.subject, verdict, basis: at === -1 ? null : RESULT_WINDOWS[at], windows, siteWindows, versusSite, overlaps, label, note };
}

/** The dates a series must cover to read an item's widest windows. */
export function seriesRange(doneOn: string): { start: string; end: string } {
  const widest = RESULT_WINDOWS[RESULT_WINDOWS.length - 1];
  return { start: addDays(doneOn, -widest), end: addDays(doneOn, widest) };
}

export interface KindSummary {
  kind: string;
  measured: number;
  improved: number;
  declined: number;
  flat: number;
  mixed: number;
  /** Not counted above: too soon, too few clicks, no history. */
  unreadable: number;
  /** Median of the verdict window's site-adjusted clicks change (%), over the measured ones. */
  medianAdjustedClicksPct: number | null;
  /** Fewer than 5 measured: a pattern, not yet a finding. */
  tooFewToSay: boolean;
}

/** Which kinds of work tend to move things, across many results. */
export function byKind(results: readonly WorkResult[]): KindSummary[] {
  const map = new Map<string, WorkResult[]>();
  for (const r of results) {
    if (r.verdict === "not-measurable") continue;
    map.set(r.kind, [...(map.get(r.kind) ?? []), r]);
  }
  const out: KindSummary[] = [];
  for (const [kind, rs] of map) {
    const read = rs.filter((r) => r.verdict === "improved" || r.verdict === "declined" || r.verdict === "flat" || r.verdict === "mixed");
    // (too soon, too few clicks, incomplete data and no history are "unreadable")
    const adj = read.map((r) => r.versusSite[r.windows.findIndex((w) => w.days === r.basis)]?.adjusted).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    const med = adj.length ? (adj.length % 2 ? adj[(adj.length - 1) / 2] : Math.round(((adj[adj.length / 2 - 1] + adj[adj.length / 2]) / 2) * 10) / 10) : null;
    out.push({
      kind,
      measured: read.length,
      improved: read.filter((r) => r.verdict === "improved").length,
      declined: read.filter((r) => r.verdict === "declined").length,
      flat: read.filter((r) => r.verdict === "flat").length,
      mixed: read.filter((r) => r.verdict === "mixed").length,
      unreadable: rs.length - read.length,
      medianAdjustedClicksPct: med,
      tooFewToSay: read.length < 5,
    });
  }
  return out.sort((a, b) => b.measured - a.measured || a.kind.localeCompare(b.kind));
}
