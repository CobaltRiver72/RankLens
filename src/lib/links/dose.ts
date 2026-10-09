// ---------------------------------------------------------------------------
// "What happened when I got X links" (docs/DATA-PLAN.md §5.4).
//
// Per target page: the links that went live each month, beside where its keywords ranked 30, 60 and 90 days later.
// Across pages and clients: page-months grouped by links gained that month (0, 1–2, 3–5, 6+), and for each group the median change
// in position 30/60/90 days on, set beside the page-months that gained none. Also split by the kind of link and by anchor type.
// A group of fewer than 5 pages says "too few to say", never a number.
//
// What it does NOT do: say a link caused a move. The page-months with no links in them (and none in the two months before) are the
// comparison; a gain beyond theirs is a pattern. Links are those RankLens knows went live (the Link Plan's `liveAt`); links that came
// by themselves are not here. Free sources only.
//
// Pure and erasable TypeScript: the server and the MCP load it.
// ---------------------------------------------------------------------------

import { pageKey } from "../rank/trackedPositions.ts";
import { web2Kind } from "../backlinks/web2Hosts.ts";
import { isDirectory } from "../rank/competitors.ts";
import { addDays, sideOf, type Pt } from "../work/outcomes.ts";

export const HORIZONS = [30, 60, 90] as const;
export const MIN_PAGES = 5;
/** Readings needed around each end of a measurement (a position check a day makes this about a week). */
export const MIN_READINGS = 5;

export type LinkKind = "web2" | "directory" | "pr" | "paid";
export const LINK_KIND_LABEL: Record<LinkKind, string> = { web2: "Web 2.0 blog", directory: "Directory or citation", pr: "Press release", paid: "Paid post or guest post" };
export const GROUPS = [
  { key: "0", label: "No links", min: 0, max: 0 },
  { key: "1-2", label: "1–2 links", min: 1, max: 2 },
  { key: "3-5", label: "3–5 links", min: 3, max: 5 },
  { key: "6+", label: "6 or more links", min: 6, max: Infinity },
] as const;
export type GroupKey = (typeof GROUPS)[number]["key"];

export interface LinkIn {
  projectId: string;
  targetPage: string;
  /** yyyy-mm-dd: the first day it was seen live. */
  liveAt?: string;
  anchorType?: string;
  liveUrl?: string;
  vendorDomain?: string;
  notes?: string;
}

const hostOf = (u?: string) => {
  try {
    return u ? new URL(u.includes("://") ? u : `https://${u}`).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

/** What sort of link it is, read from the address it is on (and a note naming a press release). A label, not a verdict. */
export function linkKindOf(l: Pick<LinkIn, "liveUrl" | "vendorDomain" | "notes">): LinkKind {
  const where = l.liveUrl || l.vendorDomain || "";
  if (web2Kind(where)) return "web2";
  const host = hostOf(where);
  if (host && isDirectory(host)) return "directory";
  if (/press release|\bpr\b|syndicat/i.test(l.notes ?? "")) return "pr";
  return "paid";
}

export interface PageSeries {
  projectId: string;
  /** pageKey of the page. */
  page: string;
  /** The page's keywords' mean daily position (lower is better). */
  series: readonly Pt[];
}

export interface Unit {
  projectId: string;
  page: string;
  /** yyyy-mm */
  month: string;
  links: number;
  group: GroupKey;
  /** The day the month's measurement starts from: the first link's day, or the 15th for a month with none. */
  anchor: string;
  /** All of the month's links of one kind / anchor type, else "mixed"; "none" for a month without links. */
  kind: LinkKind | "mixed" | "none";
  anchorType: string | "mixed" | "none";
  before: number | null;
  /** The position at +30/+60/+90 days (null: not ready or too few readings). */
  after: Record<number, number | null>;
  /** after − before: negative is up. */
  change: Record<number, number | null>;
}

const monthOf = (d: string) => d.slice(0, 7);
const groupOf = (n: number): GroupKey => (GROUPS.find((g) => n >= g.min && n <= g.max) ?? GROUPS[3]).key;
const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};
const prevMonth = (m: string, k = 1): string => {
  let cur = m;
  for (let i = 0; i < k; i++) {
    const [y, mo] = cur.split("-").map(Number);
    cur = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
  }
  return cur;
};

/** The position around a day: the median of the readings in the week either side. */
function positionAround(series: readonly Pt[], day: string): { value: number | null; n: number } {
  return sideOf(series, addDays(day, -6), addDays(day, 6));
}

/**
 * Every (page, month) from each page's first reading to today, with the links it gained and where it ranked before and after.
 * A month with no links counts as a comparison only if the page also got none in the two months before it.
 */
export function buildUnits(o: { links: readonly LinkIn[]; pages: readonly PageSeries[]; today: string }): Unit[] {
  const out: Unit[] = [];
  const byPage = new Map<string, LinkIn[]>();
  for (const l of o.links) {
    if (!l.liveAt) continue;
    const k = `${l.projectId}|${pageKey(l.targetPage)}`;
    byPage.set(k, [...(byPage.get(k) ?? []), l]);
  }
  for (const ps of o.pages) {
    const readings = ps.series.filter((p) => p.value != null);
    if (readings.length < MIN_READINGS * 2) continue;
    const mine = byPage.get(`${ps.projectId}|${ps.page}`) ?? [];
    const perMonth = new Map<string, LinkIn[]>();
    for (const l of mine) perMonth.set(monthOf(l.liveAt as string), [...(perMonth.get(monthOf(l.liveAt as string)) ?? []), l]);
    // From the month after the first reading (so a "before" exists) to the last month with room for a first look.
    let m = monthOf(addDays(readings[0].day, 35));
    const last = monthOf(o.today);
    for (; m <= last; m = nextMonth(m)) {
      const gained = perMonth.get(m) ?? [];
      const n = gained.length;
      // A comparison month: no links this month nor in the two before it (a link's effect is slow).
      if (n === 0 && (perMonth.get(prevMonth(m)) || perMonth.get(prevMonth(m, 2)))) continue;
      const anchor = n ? [...gained].map((l) => l.liveAt as string).sort()[0] : `${m}-15`;
      // …nor any in the 90 days it is followed for: a "no links" month whose +30/60/90 readings fall after a link is not one.
      if (n === 0 && mine.some((l) => (l.liveAt as string) > anchor && (l.liveAt as string) <= addDays(anchor, 90))) continue;
      const bef = sideOf(ps.series, addDays(anchor, -28), addDays(anchor, -1));
      const after: Record<number, number | null> = {};
      const change: Record<number, number | null> = {};
      for (const h of HORIZONS) {
        const day = addDays(anchor, h);
        const ready = addDays(day, 6) <= o.today;
        const a = ready ? positionAround(ps.series, day) : { value: null, n: 0 };
        const ok = ready && bef.n >= MIN_READINGS && a.n >= MIN_READINGS && bef.value != null && a.value != null;
        after[h] = ok ? (a.value as number) : null;
        change[h] = ok ? Math.round(((a.value as number) - (bef.value as number)) * 10) / 10 : null;
      }
      const kinds = new Set(gained.map(linkKindOf));
      const anchors = new Set(gained.map((l) => l.anchorType ?? "unknown"));
      out.push({
        projectId: ps.projectId,
        page: ps.page,
        month: m,
        links: n,
        group: groupOf(n),
        anchor,
        kind: n === 0 ? "none" : kinds.size === 1 ? [...kinds][0] : "mixed",
        anchorType: n === 0 ? "none" : anchors.size === 1 ? [...anchors][0] : "mixed",
        before: bef.n >= MIN_READINGS ? bef.value : null,
        after,
        change,
      });
    }
  }
  return out;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
}

export interface Cell {
  /** How many page-months it is made of. */
  n: number;
  /** How many distinct pages those are: fewer than 5 is "too few to say" for this horizon. */
  pages: number;
  /** The median change in position (negative is up); null when too few pages have a reading at this horizon. */
  median: number | null;
  tooFew: boolean;
}
export interface GroupRow {
  key: string;
  label: string;
  /** Distinct pages in it. */
  pages: number;
  units: number;
  cells: Record<number, Cell>;
  /** The median change beyond the no-links group's at the same horizon (negative is up). */
  beyondNone: Record<number, number | null>;
  /** No horizon has 5 pages with a reading: a pattern is not yet a finding, and no number is shown. */
  tooFew: boolean;
}

/** The readings at one horizon: only page-months that HAVE one count, and the pages they come from (this month's links have none yet). */
function cellOf(units: readonly Unit[], h: number): Cell & { xs: number[] } {
  const read = units.filter((u) => u.change[h] != null);
  const xs = read.map((u) => u.change[h] as number);
  const pages = new Set(read.map((u) => `${u.projectId}|${u.page}`)).size;
  const tooFew = pages < MIN_PAGES;
  return { n: xs.length, pages, median: tooFew ? null : median(xs), tooFew, xs };
}

function row(key: string, label: string, units: readonly Unit[], none: Record<number, number | null>): GroupRow {
  const pages = new Set(units.map((u) => `${u.projectId}|${u.page}`)).size;
  const cells: Record<number, Cell> = {};
  const beyondNone: Record<number, number | null> = {};
  for (const h of HORIZONS) {
    const { xs: _xs, ...c } = cellOf(units, h);
    cells[h] = c;
    beyondNone[h] = c.median == null || none[h] == null ? null : Math.round((c.median - (none[h] as number)) * 10) / 10;
  }
  return { key, label, pages, units: units.length, cells, beyondNone, tooFew: HORIZONS.every((h) => cells[h].tooFew) };
}

export interface DoseTable {
  today: string;
  clients: number;
  pages: number;
  units: number;
  groups: GroupRow[];
  byKind: GroupRow[];
  byAnchor: GroupRow[];
  note: string;
}

/** The dose table: page-months grouped by links gained, and split by kind and anchor type. */
export function doseTable(units: readonly Unit[], today: string): DoseTable {
  const noneUnits = units.filter((u) => u.group === "0");
  const noneMed: Record<number, number | null> = {};
  // The comparison itself needs 5 pages with a reading, or "beyond no links" would rest on one page.
  for (const h of HORIZONS) noneMed[h] = cellOf(noneUnits, h).median;
  const groups = GROUPS.map((g) => row(g.key, g.label, units.filter((u) => u.group === g.key), noneMed));
  const gained = units.filter((u) => u.links > 0);
  const kinds = [...new Set(gained.map((u) => u.kind))].filter((k): k is LinkKind | "mixed" => k !== "none").sort();
  const anchors = [...new Set(gained.map((u) => u.anchorType))].filter((a) => a !== "none").sort();
  return {
    today,
    clients: new Set(units.map((u) => u.projectId)).size,
    pages: new Set(units.map((u) => `${u.projectId}|${u.page}`)).size,
    units: units.length,
    groups,
    byKind: kinds.map((k) => row(k, k === "mixed" ? "Mixed kinds in one month" : LINK_KIND_LABEL[k], gained.filter((u) => u.kind === k), noneMed)),
    byAnchor: anchors.map((a) => row(a, a === "mixed" ? "Mixed anchor types in one month" : `${a} anchors`, gained.filter((u) => u.anchorType === a), noneMed)),
    note: "A pattern, not proof: the comparison is page-months that gained no links (and none in the two months before). Links are those RankLens saw go live. Fewer than 5 pages in a group is 'too few to say'. The kind of link is read from the address it is on.",
  };
}

/** One page's months, newest first: links gained and where it ranked before and 30/60/90 days after. */
export function pageView(units: readonly Unit[], projectId: string, page: string) {
  return units
    .filter((u) => u.projectId === projectId && u.page === pageKey(page))
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((u) => ({ month: u.month, links: u.links, kind: u.kind, before: u.before, after30: u.after[30], after60: u.after[60], after90: u.after[90], change30: u.change[30], change60: u.change[60], change90: u.change[90] }));
}
