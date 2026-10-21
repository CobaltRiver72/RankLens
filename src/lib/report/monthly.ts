// ---------------------------------------------------------------------------
// The monthly client report (roadmap §3.6): one per client, every one built from
// the same numbers RankLens already holds — Search Console for the month against
// the month before (and the same month last year when it is stored), the work
// logged as done in the month, the links and press releases with their costs,
// the open issues, and what is planned next.
//
// Pure: callers gather the inputs; this builds the report as data
// (`buildReport`) and renders it as one self-contained, print-friendly HTML page
// (`renderReportHtml`) — the app, the server route and the MCP all show the same
// thing. Nothing is invented: a section with no data says why and is left short,
// "early read" results are labelled indicative, and the agency's name is whatever
// the caller passes as `preparedBy` (never added here).
// ---------------------------------------------------------------------------

import { formatMoney, prSpend, spendSummary } from "../placement/costs.ts";
import { addDays } from "../placement/results.ts";
import { monthSyndicationReport, type SyndicationRecord } from "../pr/syndicationRows.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import type { LinkPlanItem, PrRelease } from "../db.ts";
import { OPEN_ISSUE_STATUSES } from "../issues/model.ts";
import { issuesHeadline, renderIssuesMonthHtml, type IssuesMonth } from "../issues/month.ts";
import { AREA_LABEL, AREA_ORDER, kindLabel, type WorkArea } from "../work/types.ts";
import type { WorkVerdict } from "../work/results.ts";
import { LOCAL_CSS, buildLocalSections, localHeadline, renderLocalHtml, type LocalSections, type ReportLocalInput } from "./local.ts";
import type { AiReportPart } from "../ai/report.ts";
import type { RankingsPart } from "./rankings.ts";
import { renderAuthorityHtml, type AuthorityReportPart } from "./authority.ts";
import { SIDE_LABEL, buildDidItWork, buildWorkGroups, defaultLine, type DidItWork, type WorkGroup } from "./workGroups.ts";
import { safeLine } from "./evidence.ts";
import { ruleBrokenBy } from "../placement/guards.ts";
import { analyticsHeadline, buildAnalytics, renderAnalyticsHtml, type AnalyticsInput, type AnalyticsPart } from "./analytics.ts";

export interface Totals {
  clicks: number;
  impressions: number;
  /** 0–1. */
  ctr: number;
  position: number | null;
}
export interface PageRow {
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}
export interface QueryRow {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  branded?: boolean;
}
export interface GscPart {
  period: { start: string; end: string };
  prevPeriod: { start: string; end: string };
  yoyPeriod?: { start: string; end: string } | null;
  totals: Totals;
  prevTotals: Totals | null;
  yoyTotals?: Totals | null;
  pagesNow: readonly PageRow[];
  pagesPrev: readonly PageRow[];
  queriesNow: readonly QueryRow[];
  queriesPrev: readonly QueryRow[];
}
export interface ReportWork {
  id: string;
  kind: string;
  title: string;
  status: string;
  area?: string;
  subjectKind?: string;
  subjectValue?: string;
  plannedFor?: string;
  doneOn?: string;
  observed?: string;
  notes?: string;
  /** Drafted items ("plan:…") keep their reason in notes; any other item's notes are internal and never printed. */
  dedupeKey?: string;
  /** The plain line a client reads (src/lib/report/evidence.ts), and how the item came to be done. */
  clientLine?: string;
  doneBy?: string;
  proof?: { source: string; at: string; before?: string; after?: string };
}
export interface ReportIssue {
  status: string;
  severity: string;
  firstSeen?: string;
}
export interface ReportInput {
  client: { id: string; name: string; domain?: string };
  /** yyyy-mm. */
  month: string;
  today: string;
  /** Printed under the title, e.g. the agency's name. Never defaulted. */
  preparedBy?: string;
  /** null: no Search Console for this client. */
  gsc: GscPart | null;
  gscNote?: string;
  work: readonly ReportWork[];
  /** "Did it work?" readings by work item id, when computed (src/lib/work/results.ts). */
  workNotes?: Record<string, { verdict: WorkVerdict; note: string; basis?: number | null }>;
  links: readonly LinkPlanItem[];
  prReleases: readonly PrRelease[];
  syndication: readonly SyndicationRecord[];
  issues: readonly ReportIssue[];
  /** What was found, fixed, left open and set aside in the month, from the issue register and its history (src/lib/issues/month.ts). Absent: the old count of open issues. */
  issuesMonth?: IssuesMonth | null;
  /** The map grid, Business Profile, AI answers and Google pictures the caller read (src/lib/report/local.ts). Absent: no local sections. */
  local?: ReportLocalInput;
  /** What the AIs said about the client in the month (src/lib/ai/report.ts), when AI tracking has answers for it. Absent: no section. */
  ai?: AiReportPart | null;
  /** Tracked keywords at the start of the month against the end, Google and the map pack (src/lib/report/rankings.ts, built by the server). */
  rankings?: RankingsPart | null;
  /** The client's Domain Rating and estimated traffic against its competitors', from the research store (src/lib/report/authority.ts). Absent: no section. */
  authority?: AuthorityReportPart | null;
  /** Notable changes in Google's results for the client's keywords this month. */
  market?: readonly { keyword: string; day: string; text: string }[];
  /** Visits and leads from Google (Google Analytics): the month and the month before, read by the server. Absent for a client without Analytics: the report is then what it always was. */
  analytics?: AnalyticsInput | null;
  /** Why the visits-and-leads part is missing for a client that has Analytics ("Analytics starts on …"). Said under "About these numbers". */
  analyticsNote?: string;
}

const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);
/** What the report's Search Console readers ask for (mcp/tools/clientReport.mjs, lib/gsc/clientSearchData.ts): the top 500 pages and 1,000 keywords by clicks. */
const PAGE_LIST_LIMIT = 500;
const QUERY_LIST_LIMIT = 1000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => n.toLocaleString("en-US");

export function monthRange(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}
export const prevMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
export const nextMonthOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
export const yearAgo = (month: string) => `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}
/** The month's Search Console periods: the month to its last settled day (3-day lag), the month before, the same month last year. */
const daysInMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const firstOf = (month: string) => `${month}-01`;
const monthAtDay = (month: string, day: number) => `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, "0")}`;

export function reportPeriods(month: string, today: string) {
  const cur = monthRange(month);
  const settled = addDays(today, -3);
  const end = cur.end <= settled ? cur.end : settled;
  const period = end < cur.start ? null : { start: cur.start, end };
  // When the requested month is still in progress, compare the same elapsed
  // calendar days in the previous month and year. A partial current month
  // against a full previous month makes a plausible but misleading headline.
  const elapsedDay = period && end < cur.end ? Number(period.end.slice(-2)) : 0;
  const previousMonth = prevMonth(month);
  const lastYearMonth = yearAgo(month);
  return {
    period,
    partial: end < cur.end,
    prevPeriod: elapsedDay ? { start: firstOf(previousMonth), end: monthAtDay(previousMonth, elapsedDay) } : monthRange(previousMonth),
    yoyPeriod: elapsedDay ? { start: firstOf(lastYearMonth), end: monthAtDay(lastYearMonth, elapsedDay) } : monthRange(lastYearMonth),
  };
}

// --- the report as data -------------------------------------------------------------

export interface Change {
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  /** Negative = moved up. */
  position: number | null;
}
const changeOf = (a: Totals, b: Totals | null | undefined): Change | null =>
  b && (b.clicks || b.impressions)
    ? { clicks: pct(a.clicks, b.clicks), impressions: pct(a.impressions, b.impressions), ctr: b.ctr ? pct(a.ctr, b.ctr) : null, position: a.position !== null && b.position !== null ? r1(a.position - b.position) : null }
    : null;

const daysOf = (p: { start: string; end: string }) => Math.round((Date.parse(`${p.end}T00:00:00Z`) - Date.parse(`${p.start}T00:00:00Z`)) / 86_400_000) + 1;
/** The other period's totals scaled to this period's length, so a 31-day month isn't "up 3%" on a 30-day one by the calendar alone. */
const perDay = (t: Totals | null | undefined, from: { start: string; end: string } | null | undefined, to: { start: string; end: string }): Totals | null | undefined => {
  if (!t || !from) return t;
  const k = daysOf(to) / daysOf(from);
  return k === 1 ? t : { ...t, clicks: t.clicks * k, impressions: t.impressions * k };
};

/** Work the client report never shows: disavowing links is not a service RankLens offers or reports. */
export const isReportableWork = (w: { kind: string; title: string }) => w.kind !== "disavow" && !/disavow/i.test(w.title);

export interface ClientReport {
  client: { id: string; name: string; domain?: string };
  month: string;
  monthLabel: string;
  preparedBy?: string;
  headline: string[];
  search: null | {
    period: { start: string; end: string };
    partial: boolean;
    totals: Totals;
    vsPrevious: Change | null;
    previous: Totals | null;
    vsLastYear: Change | null;
    lastYear: Totals | null;
    wins: {
      pages: { page: string; clicks: number; before: number; gained: number; changePct: number | null }[];
      reachedPageOne: { query: string; position: number; before: number | null; impressions: number }[];
    };
    watch: { pages: { page: string; clicks: number; before: number; lost: number; changePct: number | null; onNextPlan: boolean }[] };
    topQueries: { query: string; clicks: number; impressions: number; position: number; branded: boolean }[];
  };
  work: { total: number; byArea: { area: string; label: string; items: { title: string; kind: string; doneOn: string; subject?: string; observed?: string; earlyRead?: string }[] }[] };
  links: null | {
    planned: number;
    live: number;
    verified: number;
    lostOrWrong: number;
    committed: string;
    paid: string;
    costPerVerified: string;
    items: { vendor: string; status: string; target: string; anchor: string; liveUrl?: string; cost: string; liveAt?: string }[];
  };
  pr: null | { releases: { headline: string; status: string; placements: number; live: number; independentSources: number; cost?: string }[]; spend: string; summary: string };
  issues: { open: number; openHighOrCritical: number };
  /** The month's issues: found, fixed, still open, set aside, and what Google did after earlier fixes. Absent in reports stored before issues were kept. */
  issuesMonth?: IssuesMonth | null;
  /** Where the shop shows on the map, its Business Profile against the businesses it is compared with, AI answers, pictures of Google's results. */
  local?: LocalSections;
  ai: AiReportPart | null;
  rankings: RankingsPart | null;
  /** Visits and leads from Google for the month against the month before. Absent for a client without Analytics. */
  analytics?: AnalyticsPart;
  /** Domain Rating and estimated traffic, the client against its competitors. Absent in reports stored before it existed, and when nothing is stored. */
  authority?: AuthorityReportPart;
  /** The month's finished work in a shop owner's groups, as the plain lines a client reads. */
  workGroups: WorkGroup[];
  didItWork: DidItWork[];
  market: { keyword: string; day: string; text: string }[];
  next: { month: string; monthLabel: string; items: { title: string; why?: string }[]; more: number };
  notes: string[];
}

const pathOf = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};
/** Live to the client: the link is up. Lost and wrong-target links are counted apart, never as live. */
const LIVEISH = new Set(["live", "verified"]);

export function buildReport(i: ReportInput): ClientReport {
  const notes: string[] = [];
  // Candidate headline lines with a weight; the report opens on the 3–5 biggest changes and wins.
  const cand: { s: number; t: string }[] = [];
  const head = (s: number, t: string) => void cand.push({ s, t });
  const next = nextMonthOf(i.month);

  const work = i.work.filter(isReportableWork);
  const plannedNext = work.filter((w) => (w.status === "planned" || w.status === "doing") && w.plannedFor === next);

  // --- Search Console ---
  let search: ClientReport["search"] = null;
  if (i.gsc) {
    const g = i.gsc;
    const periods = reportPeriods(i.month, i.today);
    // No usable month before (a first month, or one only half stored): nothing to compare with, so no page "gained" and no keyword "reached page 1".
    // Every page and keyword would otherwise read as new.
    const hasPrev = !!g.prevTotals;
    // The lists are the top pages and keywords by clicks, cut at a limit. Missing from last month's list means "none last month" only when the list
    // wasn't cut: it is short, or it reaches down to pages with no clicks (pages) / keywords seen once with no click (keywords).
    const prevPagesWhole = g.pagesPrev.length < PAGE_LIST_LIMIT / 2 || g.pagesPrev.some((p) => p.clicks === 0);
    const prevQueriesWhole = g.queriesPrev.length < QUERY_LIST_LIMIT / 2 || g.queriesPrev.some((q) => q.clicks === 0 && q.impressions <= 1);
    // Last month's clicks scaled to this month's days, as the totals are: 31 days against 30 (or a month still settling) isn't a gain or a loss.
    const k = daysOf(g.period) / daysOf(g.prevPeriod);
    const prevByPage = new Map(g.pagesPrev.map((p) => [pageKey(p.page), p]));
    const nowByPage = new Map(g.pagesNow.map((p) => [pageKey(p.page), p]));
    const gains = (hasPrev ? g.pagesNow : [])
      .map((p) => ({ page: p.page, clicks: p.clicks, prev: prevByPage.get(pageKey(p.page)) }))
      .filter((p) => p.prev || prevPagesWhole)
      .map(({ prev, ...p }) => ({ ...p, before: prev?.clicks ?? 0 }))
      .map((p) => ({ ...p, gained: Math.round(p.clicks - p.before * k), changePct: pct(p.clicks, p.before * k) }))
      .filter((p) => p.gained >= 10 && (p.before === 0 || (p.changePct ?? 0) >= 20))
      .sort((a, b) => b.gained - a.gained)
      .slice(0, 5);
    const losses = g.pagesPrev
      .map((p) => ({ page: p.page, before: p.clicks, clicks: nowByPage.get(pageKey(p.page))?.clicks ?? 0 }))
      .map((p) => ({ ...p, lost: Math.round(p.before * k - p.clicks), changePct: pct(p.clicks, p.before * k) }))
      .filter((p) => p.before >= 30 && p.lost >= 10 && (p.changePct ?? 0) <= -25)
      .sort((a, b) => b.lost - a.lost)
      .slice(0, 3);
    const prevQ = new Map(g.queriesPrev.map((q) => [q.query, q]));
    const reached = (hasPrev ? g.queriesNow : [])
      .filter((q) => !q.branded && q.position <= 10 && q.impressions >= 50)
      .filter((q) => prevQ.has(q.query) || prevQueriesWhole)
      .map((q) => ({ query: q.query, position: r1(q.position), before: prevQ.get(q.query) ? r1(prevQ.get(q.query)!.position) : null, impressions: q.impressions }))
      .filter((q) => q.before === null || q.before > 10)
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 5);
    search = {
      period: g.period,
      partial: periods.partial,
      totals: g.totals,
      vsPrevious: changeOf(g.totals, perDay(g.prevTotals, g.prevPeriod, g.period)),
      previous: g.prevTotals,
      vsLastYear: changeOf(g.totals, perDay(g.yoyTotals, g.yoyPeriod, g.period)),
      lastYear: g.yoyTotals ?? null,
      wins: { pages: gains, reachedPageOne: reached },
      watch: { pages: losses.map((p) => ({ ...p, onNextPlan: plannedNext.some((w) => w.subjectKind === "page" && !!w.subjectValue && pageKey(w.subjectValue) === pageKey(p.page)) })) },
      topQueries: [...g.queriesNow].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 10).map((q) => ({ query: q.query, clicks: q.clicks, impressions: q.impressions, position: r1(q.position), branded: !!q.branded })),
    };
    if (g.prevTotals && daysOf(g.prevPeriod) !== daysOf(g.period)) notes.push(`${monthLabel(i.month)} has ${daysOf(g.period)} days counted and ${monthLabel(prevMonth(i.month))} ${daysOf(g.prevPeriod)}, so the month-on-month changes are per day.`);
    if (periods.partial) notes.push(`Search Console numbers run to ${g.period.end}: the last days of ${monthLabel(i.month)} aren't settled yet (Google reports with a delay of about 3 days).`);
    const c = search.vsPrevious;
    head(95, `${fmt(g.totals.clicks)} clicks and ${fmt(g.totals.impressions)} impressions from Google in ${monthLabel(i.month)}${c?.clicks != null ? ` — clicks${g.prevTotals && daysOf(g.prevPeriod) !== daysOf(g.period) ? " per day" : ""} ${c.clicks >= 0 ? "up" : "down"} ${Math.abs(c.clicks)}% on ${monthLabel(prevMonth(i.month))}` : ""}.`);
    if (!g.prevTotals || (!g.prevTotals.clicks && !g.prevTotals.impressions)) notes.push(`No Search Console data is stored for ${monthLabel(prevMonth(i.month))}, so there is no month-on-month comparison.`);
    if (search.wins.reachedPageOne.length && !i.rankings?.summary.reachedPage1.length) head(80, `${search.wins.reachedPageOne.length} keyword${search.wins.reachedPageOne.length === 1 ? "" : "s"} reached page 1.`);
  } else {
    notes.push(plainNote(i.gscNote) ?? "This site isn't connected to Search Console yet, so the report has no traffic numbers.");
  }

  // --- work done in the month ---
  const done = work.filter((w) => w.status === "done" && w.doneOn && w.doneOn.startsWith(i.month));
  const areaOf = (w: ReportWork) => (w.area as WorkArea | undefined) ?? "onpage";
  const byArea = AREA_ORDER.map((area) => ({
    area,
    label: AREA_LABEL[area],
    items: done
      .filter((w) => areaOf(w) === area)
      .sort((a, b) => (a.doneOn as string).localeCompare(b.doneOn as string))
      .map((w) => {
        const n = i.workNotes?.[w.id];
        return {
          title: w.title,
          kind: kindLabel(w.kind),
          doneOn: w.doneOn as string,
          ...(w.subjectValue ? { subject: w.subjectKind === "page" ? pathOf(w.subjectValue) : w.subjectValue } : {}),
          ...(w.observed ? { observed: w.observed } : {}),
          ...(n && ["improved", "declined", "flat", "mixed"].includes(n.verdict) ? { earlyRead: n.note } : {}),
        };
      }),
  })).filter((a) => a.items.length);
  const workGroups = buildWorkGroups(done);
  const monthEnd = monthRange(i.month).end;
  const recentDone = work.filter((w) => w.status === "done" && w.doneOn && w.doneOn <= monthEnd && w.doneOn >= addDays(monthEnd, -100));
  const didItWork = buildDidItWork(recentDone, i.workNotes, monthEnd);
  if (done.length) head(40, `${done.length} piece${done.length === 1 ? "" : "s"} of work finished${workGroups.length > 1 ? `: ${workGroups.slice(0, 3).map((g) => `${g.label.toLowerCase()} (${g.items.length})`).join(", ")}` : ""}.`);

  // --- links ---
  const monthLinks = i.links.filter((l) => l.month === i.month && l.status !== "cancelled");
  let links: ClientReport["links"] = null;
  if (monthLinks.length) {
    const s = spendSummary(monthLinks);
    links = {
      planned: monthLinks.length,
      live: monthLinks.filter((l) => LIVEISH.has(l.status)).length,
      verified: s.verifiedLinks,
      lostOrWrong: s.lostOrWrong,
      committed: formatMoney(s.committed),
      paid: formatMoney(s.paid),
      costPerVerified: formatMoney(s.costPerVerifiedAllIn),
      items: monthLinks
        .filter((l) => LIVEISH.has(l.status))
        .map((l) => ({ vendor: l.vendorDomain ?? "—", status: l.status, target: pathOf(l.targetPage), anchor: l.anchorText ?? "", ...(l.liveUrl ? { liveUrl: l.liveUrl } : {}), cost: formatMoney({ [(l.currency || "USD").toUpperCase()]: (l.price ?? 0) + (l.fees ?? 0) }), ...(l.liveAt ? { liveAt: l.liveAt } : {}) })),
    };
    if (s.verifiedLinks) head(60, `${s.verifiedLinks} link${s.verifiedLinks === 1 ? "" : "s"} verified live.`);
  }

  // --- press releases ---
  const rels = i.prReleases.filter((r) => r.month === i.month && r.status !== "superseded" && r.status !== "draft");
  let pr: ClientReport["pr"] = null;
  if (rels.length) {
    const rep = monthSyndicationReport(i.prReleases.filter((r) => r.month === i.month), i.syndication);
    pr = {
      releases: rels.map((r) => {
        const mine = rep.rows.filter((row) => i.syndication.find((s) => s.id === row.id)?.prReleaseId === r.id);
        return { headline: r.headline, status: r.status, placements: mine.length, live: mine.filter((row) => row.state === "live").length, independentSources: new Set(mine.filter((row) => row.state === "live").map((row) => row.network)).size, ...(r.distribution?.cost ? { cost: formatMoney({ [(r.distribution.currency || "USD").toUpperCase()]: r.distribution.cost }) } : {}) };
      }),
      spend: formatMoney(prSpend(rels)),
      summary: `${rep.summary.totalPlacements} placements, ${rep.summary.live} live, from ${rep.summary.independentSources} independent source${rep.summary.independentSources === 1 ? "" : "s"}`,
    };
    for (const w of rep.summary.warnings) notes.push(w);
    if (rep.summary.totalPlacements) head(55, `Press release: ${pr.summary}.`);
  }

  // --- AI visibility ---
  const ai = i.ai && i.ai.runs > 0 ? i.ai : null;
  if (ai) {
    const hits = ai.platforms.reduce((n, p) => n + p.named.hits, 0);
    const of = ai.platforms.reduce((n, p) => n + p.named.of, 0);
    head(50, `AI answers named ${i.client.name} in ${hits} of ${of} answers read this month.`);
    for (const n of ai.notes) notes.push(n);
  }

  // --- rankings: the tracked keywords, start of the month against the end ---
  const rankings = i.rankings && i.rankings.keywords.length ? i.rankings : null;
  if (rankings) {
    const r = rankings.summary;
    const list = (xs: string[]) => `${xs.slice(0, 3).join(", ")}${xs.length > 3 ? ` and ${xs.length - 3} more` : ""}`;
    if (r.reachedTop3.length) head(90, `${r.reachedTop3.length} keyword${r.reachedTop3.length === 1 ? "" : "s"} reached the top 3 on Google: ${list(r.reachedTop3)}.`);
    if (r.mapReachedTop3.length) head(88, `${r.mapReachedTop3.length} keyword${r.mapReachedTop3.length === 1 ? "" : "s"} reached the top 3 in the Google Maps pack: ${list(r.mapReachedTop3)}.`);
    if (r.reachedPage1.length) head(85, `${r.reachedPage1.length} keyword${r.reachedPage1.length === 1 ? "" : "s"} reached page 1 of Google: ${list(r.reachedPage1)}.`);
    if (r.googlePage1Now) head(r.reachedPage1.length ? 45 : 60, `${r.googlePage1Now} of ${r.tracked} tracked keywords are on page 1 of Google${r.comparable ? ` (${r.googlePage1Start} of ${r.comparable} at the start of the month)` : ""}.`);
    notes.push("Rankings come from the checks RankLens stored in the month: the first near the start and the last near the end. 'Not found' means not in the results read, not necessarily nowhere.");
  }
  // --- authority: Domain Rating and estimated traffic against the competitors (only what the research store holds) ---
  const authority = i.authority && i.authority.sites.length ? i.authority : null;
  const market = (i.market ?? []).map((m) => ({ keyword: m.keyword, day: m.day, text: safeLine(m.text, `Google's results for "${m.keyword}" changed.`) }));

  // --- visits and leads from Google (only a client with Analytics has this part) ---
  const analytics = buildAnalytics(i.analytics);
  if (analytics) {
    for (const c of analyticsHeadline(analytics, monthLabel(i.month))) head(c.s, c.t);
    notes.push("Visits and leads from Google come from Google Analytics: a visit is one person's trip to the site, and a lead is a phone call, a form or a booking made during one. Analytics and Search Console count in different ways, so the two sets of numbers are close, not identical.");
  } else if (i.analyticsNote) {
    notes.push(`Visits and leads from Google are not in this report: ${i.analyticsNote}`);
  }

  // --- issues ---
  const open = i.issues.filter((x) => (OPEN_ISSUE_STATUSES as readonly string[]).includes(x.status));
  const issues = { open: open.length, openHighOrCritical: open.filter((x) => x.severity === "high" || x.severity === "critical").length };
  const issuesMonth = i.issuesMonth ?? null;
  if (issuesMonth) for (const t of issuesHeadline(issuesMonth)) head(58, t);

  // --- the local sections (map grid, Business Profile, pictures) ---
  let local: LocalSections | undefined;
  if (i.local) {
    const l = buildLocalSections(i.local, i.month);
    if (l.grid || l.gbp || l.shots.length) {
      local = l;
      for (const t of localHeadline(l)) head(75, t);
    }
  }

  // --- next month ---
  const planned = plannedNext;
  const nextPlan = { month: next, monthLabel: monthLabel(next), items: planned.slice(0, 8).map((w) => { const why = whyOf(w); return { title: safeLine(w.clientLine || defaultLine(w), defaultLine(w)), ...(why ? { why } : {}) }; }), more: Math.max(0, planned.length - 8) };

  // The biggest first (ties keep the order they were found in), at most five.
  const headline = cand.map((c, n) => ({ ...c, n })).sort((a, b) => b.s - a.s || a.n - b.n).slice(0, 5).map((c) => c.t);
  if (!headline.length) headline.push(`No traffic numbers, finished work or placements are on record for ${monthLabel(i.month)}.`);
  return { client: i.client, month: i.month, monthLabel: monthLabel(i.month), ...(i.preparedBy ? { preparedBy: i.preparedBy } : {}), headline, search, work: { total: done.length, byArea }, links, pr, issues, ...(issuesMonth ? { issuesMonth } : {}), ai, rankings, ...(analytics ? { analytics } : {}), ...(authority ? { authority } : {}), workGroups, didItWork, market, ...(local ? { local } : {}), next: nextPlan, notes };
}

// --- HTML ----------------------------------------------------------------------------------

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
/** A position change in words a client reads right: a lower number is higher on Google. */
function placesText(delta: number): string {
  if (delta === 0) return "no change vs last month";
  const n = Math.abs(delta);
  return `${delta < 0 ? "up" : "down"} ${n} place${n === 1 ? "" : "s"} vs last month`;
}

const sgn = (n: number | null, suffix = "%") => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}${suffix}`);
const tone = (n: number | null, invert = false) => (n === null || n === 0 ? "" : (n > 0) !== invert ? "good" : "bad");

/**
 * The last check before a report is saved: the rendered page's visible text must not break a hard rule (the agency's name, "disavow"), whatever
 * built it (a vendor name, an anchor, a headline, a title). The owner's own "Prepared by" is the one place the agency may be named.
 */
export function htmlRuleProblem(html: string, preparedBy?: string | null): "agency-name" | "disavow" | null {
  let t = html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ");
  const by = preparedBy?.trim();
  if (by) t = t.split(`prepared by ${esc(by)}`).join(" ");
  const decode = (x: string) => x.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" })[e as string]!);
  // Tags dropped two ways: glued (so "Shop<b></b>Positioner" is one word) and spaced (so list items don't run together).
  for (const joined of [t.replace(/<[^>]*>/g, ""), t.replace(/<[^>]*>/g, " ")]) {
    const hit = ruleBrokenBy(decode(joined));
    if (hit) return hit;
  }
  return null;
}

/** The reason a drafted item carries, if it has one a client can read: internal lines ("RankLens saw on …") and anything that breaks a hard rule are left out. */
function whyOf(w: { dedupeKey?: string; notes?: string }): string {
  if (!w.dedupeKey?.startsWith("plan:") || !w.notes) return "";
  const t = w.notes.split("\n").filter((l) => !/^RankLens saw on /.test(l)).join(" ").replace(/\s+/g, " ").trim();
  return t && t.length < 220 && !ruleBrokenBy(t) ? t : "";
}

/** A note written for the person running RankLens, made fit for the client who reads the report: no instructions about this app. */
export function plainNote(n: string | undefined): string | undefined {
  if (!n) return n;
  return n.replace(/\s*\((?:the user )?connects? it on Imports\)/i, "").replace(/\bThis client isn't\b/, "This site isn't").replace(/\s+,/g, ",").replace(/\.\s*,/, ",");
}

/** "Naples,Florida,United States" → "Naples, Florida": how a person writes a place, not how a rank check stores it. */
export function prettyLocation(raw: string): string {
  const parts = raw.split(",").map((x) => x.trim()).filter(Boolean);
  while (parts.length > 1 && /^(united states( of america)?|usa|us)$/i.test(parts[parts.length - 1])) parts.pop();
  return parts.join(", ");
}

/** "The honest part": what has not moved, what did not work yet, and what the numbers cannot say. Built only from data the report already holds. */
export function honestPart(r: ClientReport): { attention: string[]; notes: string[] } {
  const attention: string[] = [];
  if (r.links?.lostOrWrong) attention.push(`${r.links.lostOrWrong} link${r.links.lostOrWrong === 1 ? " is" : "s are"} lost or ${r.links.lostOrWrong === 1 ? "points" : "point"} to the wrong page, and ${r.links.lostOrWrong === 1 ? "is" : "are"} being chased.`);
  for (const d of r.didItWork) {
    if (d.verdict === "improved") continue;
    attention.push(`${d.line} (done ${d.doneOn}): ${d.verdictText.toLowerCase()} after ${d.after} days. ${d.note}`.replace(/\s+/g, " ").trim());
  }
  const slipped = r.rankings?.summary.leftPage1 ?? [];
  if (slipped.length) attention.push(`${slipped.length} keyword${slipped.length === 1 ? " slipped" : "s slipped"} off page 1 this month: ${slipped.slice(0, 5).join(", ")}${slipped.length > 5 ? " and more" : ""}.`);
  if (r.issues.openHighOrCritical) attention.push(`${r.issues.openHighOrCritical} high-priority site issue${r.issues.openHighOrCritical === 1 ? " is" : "s are"} still open.`);
  return { attention, notes: r.notes };
}

/** The one report style, the same for every client: plain, calm, readable on a phone, and clean on paper. */
export const REPORT_CSS = `:root{color-scheme:light;--ink:#1b1f2a;--mute:#566070;--line:#e3e6ec;--accent:#4338ca;--soft:#f4f5fb;--good:#047857;--bad:#be123c;--bg:#fff}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:820px;margin:0 auto;padding:28px 18px 56px}header{border-bottom:3px solid var(--accent);padding-bottom:14px;margin-bottom:20px}
h1{margin:0 0 2px;font-size:28px;line-height:1.2;overflow-wrap:anywhere}h2{font-size:19px;margin:0 0 4px;line-height:1.3}h3{font-size:15px;margin:18px 0 4px}h4{font-size:13.5px;margin:12px 0 2px;color:var(--mute);font-weight:600}
section{margin:30px 0;padding-top:18px;border-top:1px solid var(--line)}.sub{color:var(--mute);font-size:13px;margin:2px 0 8px}
.short{background:var(--soft);border-radius:10px;padding:14px 18px 8px;margin:0 0 8px}.eyebrow{margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--accent)}
.headline{margin:0 0 8px;padding-left:20px;font-size:16.5px}.headline li{margin:5px 0}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:10px 0}
.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.kl{color:var(--mute);font-size:12.5px}.kv{font-size:24px;font-weight:650;line-height:1.25}.kc{font-size:12.5px;color:var(--mute)}
.good{color:var(--good)}.bad{color:var(--bad)}table{width:100%;border-collapse:collapse;font-size:13.5px;margin:6px 0}th,td{text-align:left;padding:7px 8px;border-top:1px solid var(--line);vertical-align:top}
th{color:var(--mute);font-weight:600;font-size:12.5px;border-top:0}.n{text-align:right;font-variant-numeric:tabular-nums}.tag{background:#eef0f6;color:var(--mute);border-radius:4px;padding:0 5px;font-size:11.5px;white-space:nowrap}
ul.work{margin:4px 0;padding-left:20px}ul.work li{margin:5px 0}.d{color:var(--mute);font-variant-numeric:tabular-nums}.early{font-style:italic}.side{margin-top:6px}
.notes{background:var(--soft);border-radius:10px;padding:16px 18px 10px;border-top:0}.notes h3:first-of-type{margin-top:8px}.notes ul{margin:4px 0;padding-left:20px}.notes li{margin:5px 0}.table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
footer{margin-top:36px;padding-top:12px;border-top:1px solid var(--line);color:var(--mute);font-size:12.5px}
@media(max-width:560px){body{font-size:16px}main{padding:18px 14px 40px}h1{font-size:23px}.headline{font-size:16.5px}.kpis{grid-template-columns:1fr 1fr}.kv{font-size:21px}table{font-size:13px}th,td{padding:6px}}
@page{margin:14mm}
@media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-size:12px}main{max-width:none;padding:0}section{break-inside:auto;margin:18px 0}h2,h3,h4{break-after:avoid}tr,.kpi,.short,li{break-inside:avoid}.table-wrap{overflow:visible}.kpis{grid-template-columns:repeat(4,1fr)}a{color:inherit;text-decoration:none}}`;

/** One self-contained page: inline CSS, print-friendly, no scripts, no external files. */
export function renderReportHtml(r: ClientReport): string {
  const kpi = (label: string, value: string, change?: string, cls = "") => `<div class="kpi"><div class="kl">${esc(label)}</div><div class="kv">${esc(value)}</div>${change ? `<div class="kc ${cls}">${esc(change)}</div>` : ""}</div>`;
  const s = r.search;
  const sections: string[] = [];
  sections.push(`<div class="short"><p class="eyebrow">This month in short</p><ul class="headline">${r.headline.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>`);
  if (s) {
    const v = s.vsPrevious;
    const y = s.vsLastYear;
    sections.push(`<section><h2>Search traffic</h2><p class="sub">${esc(s.period.start)} to ${esc(s.period.end)}${s.partial ? " (the last days aren't settled yet)" : ""}</p>
<div class="kpis">${kpi("Clicks", fmt(s.totals.clicks), v ? `${sgn(v.clicks)} vs last month` : "", tone(v?.clicks ?? null))}${kpi("Impressions", fmt(s.totals.impressions), v ? `${sgn(v.impressions)} vs last month` : "", tone(v?.impressions ?? null))}${kpi("Click-through rate", `${r1(s.totals.ctr * 100)}%`, v?.ctr != null ? `${sgn(v.ctr)} vs last month` : "", tone(v?.ctr ?? null))}${kpi("Average position", s.totals.position === null ? "—" : String(s.totals.position), v?.position != null ? placesText(v.position) : "", tone(v?.position ?? null, true))}</div>
${y ? `<p class="sub">Against ${esc(monthLabel(yearAgo(r.month)))}: clicks ${esc(sgn(y.clicks))}, impressions ${esc(sgn(y.impressions))}.</p>` : ""}
${s.wins.pages.length ? `<h3>Pages that gained</h3><div class="table-wrap"><table><thead><tr><th>Page</th><th class="n">Clicks</th><th class="n">Last month</th><th class="n">Change</th></tr></thead><tbody>${s.wins.pages.map((p) => `<tr><td>${esc(pathOf(p.page))}</td><td class="n">${fmt(p.clicks)}</td><td class="n">${fmt(p.before)}</td><td class="n good">${p.changePct === null ? "new" : esc(sgn(p.changePct))}</td></tr>`).join("")}</tbody></table></div>` : ""}
${s.wins.reachedPageOne.length ? `<h3>Keywords that reached page 1</h3><div class="table-wrap"><table><thead><tr><th>Keyword</th><th class="n">Position</th><th class="n">Before</th><th class="n">Impressions</th></tr></thead><tbody>${s.wins.reachedPageOne.map((k) => `<tr><td>${esc(k.query)}</td><td class="n good">${k.position}</td><td class="n">${k.before ?? "not ranking"}</td><td class="n">${fmt(k.impressions)}</td></tr>`).join("")}</tbody></table></div>` : ""}
${s.topQueries.length ? `<h3>Top searches</h3><div class="table-wrap"><table><thead><tr><th>Search</th><th class="n">Clicks</th><th class="n">Impressions</th><th class="n">Position</th></tr></thead><tbody>${s.topQueries.map((q) => `<tr><td>${esc(q.query)}${q.branded ? ' <span class="tag">brand</span>' : ""}</td><td class="n">${fmt(q.clicks)}</td><td class="n">${fmt(q.impressions)}</td><td class="n">${q.position}</td></tr>`).join("")}</tbody></table></div>` : ""}
${s.watch.pages.length ? `<h3>Watching</h3><p class="sub">Pages that lost clicks this month.</p><div class="table-wrap"><table><thead><tr><th>Page</th><th class="n">Clicks</th><th class="n">Last month</th><th class="n">Change</th></tr></thead><tbody>${s.watch.pages.map((p) => `<tr><td>${esc(pathOf(p.page))}${p.onNextPlan ? ` <span class="sub">(on next month's plan)</span>` : ""}</td><td class="n">${fmt(p.clicks)}</td><td class="n">${fmt(p.before)}</td><td class="n bad">${esc(sgn(p.changePct))}</td></tr>`).join("")}</tbody></table></div>` : ""}</section>`);
  }
  if (r.analytics) sections.push(renderAnalyticsHtml(r.analytics));
  if (r.rankings) {
    const k = r.rankings;
    const pos = (n: number | null) => (n == null ? "not found" : `#${n}`);
    const move = (a: number | null, b: number | null) => (a == null || b == null ? "" : a === b ? "no change" : `${a > b ? "up" : "down"} ${Math.abs(a - b)}`);
    const moveCls = (a: number | null, b: number | null) => (a == null || b == null || a === b ? "" : a > b ? "good" : "bad");
    sections.push(`<section><h2>Rankings</h2><p class="sub">Where the keywords RankLens tracks stood near the start of ${esc(r.monthLabel)} and near the end. #1 is the top. ${k.summary.comparable < k.summary.tracked ? `${k.summary.tracked - k.summary.comparable} keyword${k.summary.tracked - k.summary.comparable === 1 ? " was" : "s were"} only checked once this month, so ${k.summary.tracked - k.summary.comparable === 1 ? "it has" : "they have"} no start to compare.` : ""}</p>
<div class="kpis">${kpi("On page 1 of Google", `${k.summary.googlePage1Now} of ${k.summary.tracked}`, k.summary.comparable ? `${k.summary.googlePage1Start} of ${k.summary.comparable} at the start` : "")}${kpi("In Google's top 3", String(k.summary.googleTop3Now), k.summary.reachedTop3.length ? `${k.summary.reachedTop3.length} newly` : "", k.summary.reachedTop3.length ? "good" : "")}${kpi("In the map pack's top 3", String(k.summary.mapTop3Now), k.summary.mapReachedTop3.length ? `${k.summary.mapReachedTop3.length} newly` : "", k.summary.mapReachedTop3.length ? "good" : "")}</div>
<div class="table-wrap"><table><thead><tr><th>Keyword</th><th>Google, start → end</th><th>Map pack, start → end</th></tr></thead><tbody>${k.keywords.map((w) => `<tr><td>${esc(w.keyword)}${w.location ? ` <span class="sub">${esc(prettyLocation(w.location))}</span>` : ""}</td><td>${w.comparable ? `${esc(pos(w.google.start))} → ` : ""}<strong>${esc(pos(w.google.end))}</strong> ${move(w.google.start, w.google.end) ? `<span class="${moveCls(w.google.start, w.google.end)}">${esc(move(w.google.start, w.google.end))}</span>` : ""}</td><td>${w.comparable ? `${esc(pos(w.map.start))} → ` : ""}<strong>${esc(pos(w.map.end))}</strong> ${move(w.map.start, w.map.end) ? `<span class="${moveCls(w.map.start, w.map.end)}">${esc(move(w.map.start, w.map.end))}</span>` : ""}</td></tr>`).join("")}</tbody></table></div></section>`);
  }
  if (r.authority) sections.push(renderAuthorityHtml(r.authority));
  if (r.local) sections.push(renderLocalHtml(r.local));
  if (r.workGroups.length) {
    const side = (k: WorkGroup["side"]) => {
      const gs = r.workGroups.filter((g) => g.side === k);
      if (!gs.length) return "";
      return `<div class="side"><h3>${esc(SIDE_LABEL[k].title)}</h3>${SIDE_LABEL[k].sub ? `<p class="sub">${esc(SIDE_LABEL[k].sub)}</p>` : ""}${gs.map((g) => `<h4>${esc(g.label)}</h4><ul class="work">${g.items.map((w) => `<li><span class="d">${esc(w.doneOn)}</span> <strong>${esc(w.line)}</strong>${w.proven ? ` <span class="tag">seen by RankLens</span>` : ""}${w.beforeAfter ? `<div class="sub">${esc(w.beforeAfter)}</div>` : ""}</li>`).join("")}</ul>`).join("")}</div>`;
    };
    sections.push(`<section><h2>Work completed</h2><p class="sub">${r.work.total} item${r.work.total === 1 ? "" : "s"} finished in ${esc(r.monthLabel)}. "Seen by RankLens" means RankLens saw it done (a verified link, a live page, a change on Google), not just that it was ticked off.</p>${side("site")}${side("off")}${side("other")}</section>`);
  }
  if (r.didItWork.length) {
    sections.push(`<section><h2>Did it work?</h2><p class="sub">Work finished about 4, 8 and 13 weeks ago, read against Search Console. Indicative: a few weeks of data is a hint, not a promise.</p><div class="table-wrap"><table><thead><tr><th>Work</th><th>Done</th><th class="n">Read after</th><th>What the numbers say</th></tr></thead><tbody>${r.didItWork.map((d) => `<tr><td>${esc(d.line)}</td><td class="d">${esc(d.doneOn)}</td><td class="n">${d.after} days</td><td><strong>${esc(d.verdictText)}</strong><div class="sub">${esc(d.note)}</div></td></tr>`).join("")}</tbody></table></div></section>`);
  }
  if (r.links) {
    sections.push(`<section><h2>Links</h2><div class="kpis">${kpi("Planned", String(r.links.planned))}${kpi("Live", String(r.links.live))}${kpi("Verified", String(r.links.verified))}${kpi("Spend", r.links.committed, r.links.costPerVerified !== "—" ? `${r.links.costPerVerified} per verified link` : "")}</div>${r.links.lostOrWrong ? `<p class="sub bad">${r.links.lostOrWrong} link${r.links.lostOrWrong === 1 ? " is" : "s are"} lost or ${r.links.lostOrWrong === 1 ? "points" : "point"} to the wrong page and ${r.links.lostOrWrong === 1 ? "is" : "are"} being chased.</p>` : ""}${r.links.items.length ? `<div class="table-wrap"><table><thead><tr><th>Site</th><th>Page linked</th><th>Anchor</th><th>Status</th><th class="n">Cost</th></tr></thead><tbody>${r.links.items.map((l) => `<tr><td>${esc(l.vendor)}</td><td>${esc(l.target)}</td><td>${esc(l.anchor)}</td><td>${esc(l.status)}</td><td class="n">${esc(l.cost)}</td></tr>`).join("")}</tbody></table></div>` : ""}</section>`);
  }
  if (r.pr) {
    sections.push(`<section><h2>Press release</h2><p class="sub">${esc(r.pr.summary)}${r.pr.spend !== "—" ? ` · distribution ${esc(r.pr.spend)}` : ""}</p><div class="table-wrap"><table><thead><tr><th>Release</th><th>Status</th><th class="n">Placements</th><th class="n">Live</th><th class="n">Independent sources</th></tr></thead><tbody>${r.pr.releases.map((p) => `<tr><td>${esc(p.headline)}</td><td>${esc(p.status)}</td><td class="n">${p.placements}</td><td class="n">${p.live}</td><td class="n">${p.independentSources}</td></tr>`).join("")}</tbody></table></div></section>`);
  }
  if (r.ai) {
    const a = r.ai;
    const named = (x: { hits: number; of: number }) => `${x.hits} of ${x.of}`;
    const chg = (n: number | null) => (n === null ? "first month read" : n === 0 ? "no change" : `${n > 0 ? "up" : "down"} ${Math.abs(n)} points`);
    const mood = a.sentiment ? Object.entries(a.sentiment).map(([pl, t]) => `${esc(a.platforms.find((p) => p.platform === pl)?.label ?? pl)}: ${t.positive} positive, ${t.neutral} neutral, ${t.negative} negative`).join(" · ") : "";
    sections.push(`<section><h2>AI visibility</h2><p class="sub">When people ask ChatGPT, Gemini and Google's AI the questions customers ask, this is how often ${esc(r.client.name)} is named (${a.runs} answers read in ${esc(r.monthLabel)}).</p><div class="table-wrap"><table><thead><tr><th>Where</th><th class="n">Named in</th><th class="n">Site cited in</th><th class="n">Average position</th><th>Change</th></tr></thead><tbody>${a.platforms.map((p) => `<tr><td>${esc(p.label)}${p.apiAnswer ? ` <span class="sub">(API answer)</span>` : ""}</td><td class="n">${esc(named(p.named))}</td><td class="n">${esc(named(p.cited))}</td><td class="n">${p.avgRank === null ? "—" : `#${p.avgRank}`}</td><td>${esc(chg(p.changePoints))}</td></tr>`).join("")}</tbody></table></div>${a.lost.length ? `<h3>No longer named</h3><ul class="work">${a.lost.map((c) => `<li>${esc(c.platform)}: “${esc(c.prompt)}” <span class="sub">(was ${esc(named(c.before))}, now ${esc(named(c.now))})</span></li>`).join("")}</ul>` : ""}${a.gained.length ? `<h3>Newly named</h3><ul class="work">${a.gained.map((c) => `<li>${esc(c.platform)}: “${esc(c.prompt)}” <span class="sub">(was ${esc(named(c.before))}, now ${esc(named(c.now))})</span></li>`).join("")}</ul>` : ""}${a.topSources.length ? `<h3>Sites the AIs cite most</h3><p class="sub">Other sites these answers lean on, apart from ${esc(r.client.name)}'s own. Worth checking whether the business is listed on them: RankLens can't tell that from the answers alone.</p><p class="sub">${a.topSources.map((s) => `${esc(s.domain)} (${s.citations})`).join(" · ")}</p>` : ""}${mood ? `<h3>How the sentences about ${esc(r.client.name)} read</h3><p class="sub">${mood}</p>` : ""}</section>`);
  }
  if (r.market.length) {
    sections.push(`<section><h2>Changes in Google's results</h2><p class="sub">Google changed what it shows for some of the searches that matter to this business. Worth knowing; we are watching these.</p><ul class="work">${r.market.map((m) => `<li><span class="d">${esc(m.day)}</span> ${esc(m.text)}</li>`).join("")}</ul></section>`);
  }
  if (r.issuesMonth) {
    sections.push(renderIssuesMonthHtml(r.issuesMonth, r.monthLabel));
  } else if (r.issues.open) {
    sections.push(`<section><h2>Site issues</h2><p class="sub">${r.issues.open} open${r.issues.openHighOrCritical ? ` (${r.issues.openHighOrCritical} high priority)` : ""}.</p></section>`);
  }
  if (r.next.items.length) {
    sections.push(`<section><h2>Next month — ${esc(r.next.monthLabel)}</h2><ul class="work">${r.next.items.map((n) => `<li><strong>${esc(n.title)}</strong>${n.why ? `<div class="sub">${esc(n.why)}</div>` : ""}</li>`).join("")}</ul>${r.next.more ? `<p class="sub">…and ${r.next.more} more.</p>` : ""}</section>`);
  }
  const honest = honestPart(r);
  if (honest.attention.length || honest.notes.length) {
    sections.push(`<section class="notes"><h2>The honest part</h2><p class="sub">What has not moved yet, and what these numbers can and cannot tell you.</p>${honest.attention.length ? `<h3>Needs attention</h3><ul class="work">${honest.attention.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}${honest.notes.length ? `<h3>About these numbers</h3><ul>${honest.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}</section>`);
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.client.name)} — ${esc(r.monthLabel)}</title><style>
${REPORT_CSS}${LOCAL_CSS}
</style></head><body><main><header><h1>${esc(r.client.name)}</h1><div class="sub">Monthly SEO report — ${esc(r.monthLabel)}${r.client.domain ? ` · ${esc(r.client.domain)}` : ""}${r.preparedBy ? ` · prepared by ${esc(r.preparedBy)}` : ""}</div></header>${sections.join("")}<footer>${esc(r.client.name)} · ${esc(r.monthLabel)}. Figures come from Google Search Console, ${r.analytics ? "Google Analytics, " : ""}the ranking checks and the work records, where this site has them. Where a number is not available, the report says so.</footer></main></body></html>`;
}
