// ---------------------------------------------------------------------------
// The Work Plan screens as pure functions: which group a row falls in, how a month is counting, what is due this week across every
// client, what to do next. The one-client Work Plan (src/views/WorkPlan.tsx), the all-clients Work screen (src/views/WorkAcross.tsx) and
// the MCP (`work_across_clients`, `list_work_items`) all call these, so what the screen shows and what Claude is told cannot drift.
// Relative imports with extensions and no runtime imports beyond ./model.ts: the MCP loads this file directly through Node.
// ---------------------------------------------------------------------------

import { isOverdue } from "./model.ts";
import type { WorkArea, WorkItem, WorkPriority } from "./types.ts";

export const isOpen = (i: Pick<WorkItem, "status">): boolean => i.status === "planned" || i.status === "doing";

export const PRIORITY_RANK: Record<WorkPriority, number> = { high: 0, medium: 1, low: 2 };

/** yyyy-mm shifted by `n` months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The last day of a yyyy-mm month, as yyyy-mm-dd. */
export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return `${month}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** The Sunday of the week (Monday to Sunday) that `day` falls in. */
export function weekEnd(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0 = Sunday
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? 0 : 7 - dow));
  return d.toISOString().slice(0, 10);
}

/** The day an item is due for sorting: its due day, else the last day of its month. An item with no month sorts first (it is late). */
export function effectiveDue(i: Pick<WorkItem, "dueOn" | "plannedFor">): string {
  if (i.dueOn) return i.dueOn;
  return i.plannedFor ? lastDayOfMonth(i.plannedFor) : "0000-00-00";
}

/** Late: overdue by the due day or the month, or still open with no month at all (it would otherwise sit in no group). */
export function isLate(i: WorkItem, month: string, today: string): boolean {
  return isOverdue(i, month, today) || (isOpen(i) && !i.plannedFor);
}

/** Earliest due first, then high priority first, then oldest first. */
export function compareWork(a: WorkItem, b: WorkItem): number {
  return effectiveDue(a).localeCompare(effectiveDue(b)) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt - b.createdAt;
}

// --- filters -----------------------------------------------------------------

export type StatusFilter = "all" | "planned" | "doing" | "done" | "overdue";
export interface WorkFilter {
  area?: WorkArea | "all";
  status?: StatusFilter;
  priority?: WorkPriority | "all";
  search?: string;
}

/** What the search box looks in: the title, the target, the reason and the notes. */
export function searchText(i: WorkItem): string {
  return [i.title, i.subjectValue, i.kind, i.reason, i.keyword, i.notes, i.evidence].filter(Boolean).join(" ").toLowerCase();
}

export function matchesFilter(i: WorkItem, f: WorkFilter, month: string, today: string, extra = ""): boolean {
  if (f.area && f.area !== "all" && i.area !== f.area) return false;
  if (f.priority && f.priority !== "all" && i.priority !== f.priority) return false;
  if (f.status && f.status !== "all") {
    if (f.status === "overdue") {
      if (!isLate(i, month, today)) return false;
    } else if (i.status !== f.status) return false;
  }
  const q = f.search?.trim().toLowerCase();
  if (q && !`${searchText(i)} ${extra.toLowerCase()}`.includes(q)) return false;
  return true;
}

// --- one client's month ------------------------------------------------------

export interface MonthProgress {
  /** Every counted item: the month's, plus anything from earlier months that is overdue. Dropped items are never counted. */
  total: number;
  planned: number;
  doing: number;
  done: number;
  overdue: number;
  /** Whole percent of `total`; 0 when there is nothing. */
  pct: { planned: number; doing: number; done: number; overdue: number };
}

/** Planned, in progress, done and overdue for `month` (they add up to `total`: an overdue item counts as overdue only). */
export function monthProgress(items: readonly WorkItem[], month: string, currentMonth: string, today: string): MonthProgress {
  const out = { total: 0, planned: 0, doing: 0, done: 0, overdue: 0 };
  for (const i of items) {
    if (i.status === "dropped") continue;
    const late = isLate(i, currentMonth, today);
    const inMonth = i.plannedFor === month;
    if (!inMonth && !(late && (i.plannedFor ?? "") < month)) continue;
    out.total++;
    if (i.status === "done") out.done++;
    else if (late) out.overdue++;
    else if (i.status === "doing") out.doing++;
    else out.planned++;
  }
  const pct = (n: number) => (out.total ? Math.round((n / out.total) * 100) : 0);
  return { ...out, pct: { planned: pct(out.planned), doing: pct(out.doing), done: pct(out.done), overdue: pct(out.overdue) } };
}

export interface PlanGroups {
  /** Late, whatever month they were planned for. */
  overdue: WorkItem[];
  /** The picked month and the two after it. Done items stay in their month; late ones are in `overdue`. */
  months: { month: string; items: WorkItem[] }[];
  /** Open items in no group above: planned beyond the three months, or (when a later month is picked) before it. */
  other: WorkItem[];
  dropped: WorkItem[];
}

export function planGroups(items: readonly WorkItem[], o: { month: string; currentMonth: string; today: string }): PlanGroups {
  const window = [o.month, addMonths(o.month, 1), addMonths(o.month, 2)];
  const g: PlanGroups = { overdue: [], months: window.map((month) => ({ month, items: [] })), other: [], dropped: [] };
  for (const i of items) {
    if (i.status === "dropped") g.dropped.push(i);
    else if (isLate(i, o.currentMonth, o.today) && isOpen(i)) g.overdue.push(i);
    else {
      const slot = g.months.find((m) => m.month === i.plannedFor);
      if (slot) slot.items.push(i);
      else if (isOpen(i)) g.other.push(i);
      // A finished item outside the window lives in the Log.
    }
  }
  g.overdue.sort(compareWork);
  for (const m of g.months) m.items.sort(compareWork);
  g.other.sort(compareWork);
  g.dropped.sort((a, b) => b.updatedAt - a.updatedAt);
  return g;
}

// --- every client ------------------------------------------------------------

export interface AcrossGroups {
  /** Late: past the due day, or (no due day) past the month. Whatever the picked month. */
  overdue: WorkItem[];
  /** Due today. */
  today: WorkItem[];
  /** Due after today and up to the Sunday of this week. */
  thisWeek: WorkItem[];
  /** The rest of the picked month's open work: due later, or with no due day. */
  later: WorkItem[];
}

/** The open work of `month` across the items given, in the four groups; each sorted earliest due first, then by priority. */
export function acrossGroups(items: readonly WorkItem[], o: { month: string; currentMonth: string; today: string }): AcrossGroups {
  const g: AcrossGroups = { overdue: [], today: [], thisWeek: [], later: [] };
  const sunday = weekEnd(o.today);
  for (const i of items) {
    if (!isOpen(i)) continue;
    if (isLate(i, o.currentMonth, o.today)) g.overdue.push(i);
    else if (i.plannedFor === o.month) {
      if (i.dueOn === o.today) g.today.push(i);
      else if (i.dueOn && i.dueOn > o.today && i.dueOn <= sunday) g.thisWeek.push(i);
      else g.later.push(i);
    }
  }
  for (const list of Object.values(g)) list.sort(compareWork);
  return g;
}

/** The next things to do: the earliest due first (a missing due day counts as the end of its month), then high priority first. */
export function nextUp(groups: AcrossGroups, limit = 5): WorkItem[] {
  return [...groups.overdue, ...groups.today, ...groups.thisWeek, ...groups.later].sort(compareWork).slice(0, limit);
}

// --- what a row says ---------------------------------------------------------

export interface WhyLine {
  /** The reason or the number, in one line. Empty when the item carries none. */
  text: string;
  /** Where it came from: "LinkMap", "Search Console, 2026-09-03 to …", a host name. */
  source?: string;
  /** yyyy-mm-dd: the day it was recorded. */
  date?: string;
}

const isoOf = (ms: number): string | undefined => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : undefined);
const firstLine = (s: string): string => s.split("\n").find((l) => l.trim())?.trim() ?? "";

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

/** The "Why / evidence" column: one line, with its source and date. */
export function whyLine(i: Pick<WorkItem, "source" | "reason" | "notes" | "evidence" | "dedupeKey" | "createdAt" | "keyword">): WhyLine {
  const date = isoOf(i.createdAt);
  if (i.source === "linkmap") return { text: i.reason || firstLine((i.notes ?? "").replace(/^Why:\s*/, "")), source: "LinkMap", date };
  // Drafted from the data: the reason (with the numbers) is in the notes, the period read is the evidence.
  if (i.dedupeKey?.startsWith("plan:") && i.notes) return { text: firstLine(i.notes), source: i.evidence || "Draft from data", date };
  const evidence = i.evidence?.trim();
  const source = evidence ? (/^https?:\/\//i.test(evidence) ? hostOf(evidence) : evidence.length > 60 ? `${evidence.slice(0, 57)}…` : evidence) : undefined;
  if (i.reason) return { text: i.reason, source, date };
  if (source) return { text: i.notes ? firstLine(i.notes) : "", source, date };
  return { text: i.notes ? firstLine(i.notes) : "" };
}

/** What the Due column shows: the month, and the day when there is one. */
export function dueParts(i: Pick<WorkItem, "dueOn" | "plannedFor">): { month: string | null; day: string | null } {
  return { month: i.plannedFor ?? null, day: i.dueOn ?? null };
}
