// ---------------------------------------------------------------------------
// Round 7 §4.1–4.2: what a link (or release) did — the reason all of this is
// stored.
//
// The live date: the first day the link was seen live (status live or
// verified). It is kept on the item as `liveAt` and never moves, and it is
// dated on the client's timeline as an annotation (kind "links"), so it shows
// next to rank and Search Console changes. linkLiveAnnotation() makes that
// row; its id is fixed per item, so writing it twice changes nothing.
//
// Before/after, at 28, 56 and 90 days: the target page's clicks, impressions
// and position (and its tracked keywords') in the N days before the live date
// against the N days after it. A window whose "after" side isn't settled yet
// (Search Console lags ~3 days) is reported as not ready, never as a result.
//
// Always beside it: what else happened in the same window — Google updates
// (googleUpdates.ts), the client's other annotations, and work done on the
// same page. When anything overlaps the result is labelled "indicative, not
// proof"; even when nothing does, a before/after is a correlation.
//
// Pure. Shared by the app and the MCP.
// ---------------------------------------------------------------------------

import type { LinkPlanItem } from "../linkplan/model.ts";

/** The annotation fields used here (db.ts's Annotation, which Node can't load from there). */
export interface AnnotationRow {
  id: string;
  projectId: string;
  date: string;
  label: string;
  kind: string;
  url?: string;
  createdAt?: number;
  updatedAt?: number;
  createdBy?: string;
  updatedBy?: string;
  evidence?: string;
}
import { googleUpdatesInRange, type GoogleUpdateView } from "./googleUpdates.ts";

export const RESULT_WINDOWS = [28, 56, 90] as const;
export const LIVE_STATUSES = new Set(["live", "verified"]);
/** Search Console's last settled day is about 3 days back. */
export const SETTLED_LAG_DAYS = 3;

const DAY_MS = 86_400_000;
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => isoDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/**
 * The fields to set on an item whose status is changing (app or MCP): its
 * live date the first time it goes live or verified. Never moved afterwards.
 */
export function liveAtPatch(before: Pick<LinkPlanItem, "liveAt" | "status"> | null | undefined, after: Pick<LinkPlanItem, "status">, today: string): { liveAt?: string } {
  if (before?.liveAt) return {};
  if (!LIVE_STATUSES.has(after.status)) return {};
  return { liveAt: today };
}

export const linkAnnotationId = (itemId: string) => `ann|link-live|${itemId}`;

/** The "link went live" annotation for an item, or null while it has no live date. */
export function linkLiveAnnotation(item: LinkPlanItem, actor: string, now: number): AnnotationRow | null {
  if (!item.liveAt) return null;
  const where = item.liveUrl ? hostOf(item.liveUrl) : item.vendorDomain || "a placement";
  return {
    id: linkAnnotationId(item.id),
    projectId: item.projectId,
    date: item.liveAt,
    kind: "links",
    label: `Link live: ${where} → ${pathOf(item.targetPage)}${item.anchorText ? ` ("${item.anchorText}")` : ""}`,
    url: item.targetPage,
    createdAt: now,
    updatedAt: now,
    createdBy: actor,
    updatedBy: actor,
    evidence: item.liveUrl ?? `link plan item ${item.id}`,
  };
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname || "/";
  } catch {
    return u;
  }
};

// --- before / after ---------------------------------------------------------------

export interface DayPoint {
  date: string;
  clicks: number;
  impressions: number;
  /** Impression-weighted average position that day; 0 when no impressions. */
  position: number;
}

export interface PeriodTotals {
  start: string;
  end: string;
  clicks: number;
  impressions: number;
  /** Impression-weighted over the period; null with no impressions. */
  position: number | null;
  days: number;
}

export function totalsOf(series: readonly DayPoint[], start: string, end: string): PeriodTotals {
  let clicks = 0;
  let impressions = 0;
  let posW = 0;
  let days = 0;
  for (const d of series) {
    if (d.date < start || d.date > end) continue;
    days++;
    clicks += d.clicks;
    impressions += d.impressions;
    posW += d.position * d.impressions;
  }
  return { start, end, clicks, impressions, position: impressions ? Math.round((posW / impressions) * 10) / 10 : null, days };
}

export interface WindowResult {
  days: number;
  /** false: the "after" side isn't settled yet — no result. */
  ready: boolean;
  before: PeriodTotals;
  after: PeriodTotals | null;
  change: { clicks: number | null; impressions: number | null; position: number | null } | null;
}

const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);

/** One window's before/after around the live date (the live day itself is in neither). */
export function windowResult(series: readonly DayPoint[], liveAt: string, days: number, today: string): WindowResult {
  const before = totalsOf(series, addDays(liveAt, -days), addDays(liveAt, -1));
  const afterEnd = addDays(liveAt, days);
  const settled = addDays(today, -SETTLED_LAG_DAYS);
  if (afterEnd > settled) return { days, ready: false, before, after: null, change: null };
  const after = totalsOf(series, addDays(liveAt, 1), afterEnd);
  return {
    days,
    ready: true,
    before,
    after,
    change: {
      clicks: pct(after.clicks, before.clicks),
      impressions: pct(after.impressions, before.impressions),
      // Positions: negative is better (moved up).
      position: after.position !== null && before.position !== null ? Math.round((after.position - before.position) * 10) / 10 : null,
    },
  };
}

export interface Overlaps {
  googleUpdates: GoogleUpdateView[];
  annotations: { date: string; kind: string; label: string }[];
  workDone: { doneOn: string; title: string; kind: string }[];
}

/**
 * Everything else that happened between the start of the widest before-window
 * and the end of the widest after-window.
 */
export function overlapsFor(args: {
  item: LinkPlanItem;
  start: string;
  end: string;
  googleUpdates: readonly GoogleUpdateView[];
  annotations: readonly Pick<AnnotationRow, "id" | "projectId" | "date" | "kind" | "label" | "url">[];
  workItems: readonly { projectId: string; status: string; doneOn?: string; title: string; kind: string; subjectKind?: string; subjectValue?: string }[];
  pageKey: (u: string) => string;
  today?: string;
}): Overlaps {
  const { item, start, end } = args;
  const target = args.pageKey(item.targetPage);
  return {
    googleUpdates: googleUpdatesInRange(args.googleUpdates, start, end, args.today),
    annotations: args.annotations
      .filter((a) => a.projectId === item.projectId && a.id !== linkAnnotationId(item.id) && a.date >= start && a.date <= end)
      .filter((a) => a.kind !== "note" || !a.url || args.pageKey(a.url) === target)
      .map((a) => ({ date: a.date, kind: a.kind, label: a.label }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    workDone: args.workItems
      .filter((w) => w.projectId === item.projectId && w.status === "done" && w.doneOn && w.doneOn >= start && w.doneOn <= end)
      .filter((w) => w.subjectKind !== "page" || !w.subjectValue || args.pageKey(w.subjectValue) === target || !target)
      .map((w) => ({ doneOn: w.doneOn as string, title: w.title, kind: w.kind }))
      .sort((a, b) => a.doneOn.localeCompare(b.doneOn)),
  };
}

export type ResultLabel = "not-live" | "not-ready" | "indicative-not-proof" | "no-overlap-found";

export function resultLabel(windows: readonly WindowResult[] | null, overlaps: Overlaps | null): ResultLabel {
  if (!windows) return "not-live";
  if (!windows.some((w) => w.ready)) return "not-ready";
  if (overlaps && (overlaps.googleUpdates.length || overlaps.annotations.length || overlaps.workDone.length)) return "indicative-not-proof";
  return "no-overlap-found";
}

export const RESULT_LABEL_TEXT: Record<ResultLabel, string> = {
  "not-live": "Not live yet: no live date on record.",
  "not-ready": "Too soon: the first 28 days after going live aren't settled in Search Console yet.",
  "indicative-not-proof": "Indicative, not proof: other changes happened in the same window (listed).",
  "no-overlap-found": "No other recorded change in the window — still a correlation, not proof.",
};
