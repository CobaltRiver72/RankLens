import { nativePriorityGroups, groupedPriorityBacklog, type NativePriorityGroup } from './priorityGroups.ts';
import { workMonthHtml, workMonthLabel } from './workDate.ts';
import { dayInZone, getOwnerZone } from "../ui/format.ts";
import type { DataState } from "./measurement.ts";
import { phoneReport } from "./phoneView.ts";
import { renderV2, renderV2CatalogHtml, v2Sections, reportLeftOut as v2LeftOut } from "./layoutV2.ts";
import { resolveEditorial, noteHtml, glossaryEntries, glossaryHtml, type ReportEditorial } from "./editorial.ts";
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
// "early read" results are labelled indicative, and a number we do not have says TO CONFIRM.
//
// The page is the agency's own report (src/lib/report/brand/: the Shop Positioner skin, the kit's section order, its plain voice). The agency's
// name is on the cover, the footer and the closing panel only (the kit: "On reports and decks: yes"); inside the report it is still never written,
// and `preparedBy` is whatever the caller passes (never added here).
// ---------------------------------------------------------------------------

import { reportCopy, clientWorkVolumeHtml, clientPresentationHtml } from "./content.ts";
import { SP_BRAND, type BrandSpec } from "./brand/brands.ts";
import { formatMoney, spendSummary } from "../placement/costs.ts";
import { addDays } from "../placement/results.ts";
import { publicationCampaigns, type PublicationCampaign } from "../pr/publicationEvidence.ts";
import { publicationObservationDay, publicationStateOfRow, monthSyndicationReport, type SyndicationRecord } from "../pr/syndicationRows.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import { pointsToOf } from "../linkplan/gbpListing.ts";
import type { LinkPlanItem, PrRelease } from "../db.ts";
import { OPEN_ISSUE_STATUSES } from "../issues/model.ts";
import { issuesHeadline, renderIssuesMonthHtml, type IssuesMonth } from "../issues/month.ts";
import { AREA_LABEL, AREA_ORDER, kindLabel, type WorkArea } from "../work/types.ts";
import type { WorkVerdict } from "../work/results.ts";
import { buildLocalSections, isHiddenGridNote, localHeadline, renderLocalSections, type LocalSections, type ReportLocalInput } from "./local.ts";
import type { AiReportPart } from "../ai/report.ts";
import type { RankingsPart } from "./rankings.ts";
import { renderAuthorityHtml, type AuthorityReportPart } from "./authority.ts";
import { BRAND_CSS, COVER_EYEBROW, KIT_GROUPS, renderBrandDoc, withoutBrandFurniture } from "./brand/skin.ts";
import { percentChange, pointChange, pointsText } from "./change.ts";
import { mergePageRows } from "./pageUrl.ts";
import { bullet, esc as brandEsc, honestBlock, indexedBars, kpi, statRow } from "./brand/parts.ts";
import { renderRankingsHtml, rankingsHeadline } from "./rankingsHtml.ts";
import { explainRankingCoverage } from "./headlineNumbers.ts";
import { INTERNAL_KINDS, kindNextLine } from "../work/kindLines.ts";
import { internalWording } from "./clientCopy.ts";
import { renderGbpHtml, gbpHeadline, gbpDeclines, type GbpReportPart } from "./gbpPart.ts";
import { renderAiSearchHtml, renderAiKeywordsHtml, aiHeadline, aiDeclines, aiTotalOf, type AiKeywordsPart } from "./aiSearch.ts";
import { TO_CONFIRM, figure, pageName, plainText as P, prettyLocation } from "./brand/plain.ts";
import { buildDidItWork, buildWorkGroups, defaultLine, groupPhrase, internalSetupLine, TRACKING_KINDS, type DidItWork, type WorkGroup } from "./workGroups.ts";
import { safeLine } from "./evidence.ts";
import { reportMonthOf, showsInReport } from "../work/months.ts";
import { isReviewReplyLine, suppressNewReviews } from "./reviewQuality.ts";
import { sayWeReplied } from "./neverEmpty.ts";
import { settingsOf } from "./settings.ts";
import { ruleBrokenBy } from "../placement/guards.ts";
import { marketShareDeclines, marketShareHeadline, renderMarketShareHtml, type MarketSharePart } from "./marketShare.ts";
import { renderGoalsHtml, type GoalsPart } from "./goals.ts";
import { CUSTOM_GROUP, layOut, withId, type IdSection, type ReportCustom } from "./custom.ts";
import { applySelection } from "./selectionApply.ts";
import { renderKpiHtml, METRICS, type KpiResult } from "./kpi.ts";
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
  brandClass?: string;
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
  projectId?: string;
  kind: string;
  title: string;
  status: string;
  priority?: string;
  area?: string;
  subjectKind?: string;
  subjectValue?: string;
  plannedFor?: string;
  doneOn?: string;
  doneMonth?: string;
  startedOn?: string;
  startedMonth?: string;
  /** Which month's report shows the item (default: the month it finished). */
  reportMonth?: string;
  /** false: never in a client report. */
  reportEligible?: boolean;
  prReleaseId?: string;
  deliveredCount?: number;
  observed?: string;
  notes?: string;
  /** Drafted items ("plan:…") keep their reason in notes; any other item's notes are internal and never printed. */
  dedupeKey?: string;
  /** The plain line a client reads (src/lib/report/evidence.ts), and how the item came to be done. */
  clientLine?: string;
  doneBy?: string;
  stepKey?: string;
  dueOn?: string; owner?: string; planStatus?: string; reason?: string; cadence?: string; dueRule?: string; targetService?: string; source?: string;
  proof?: { source: string; at: string; before?: string; after?: string; actor?:string;ownership?:string;evidence?:string };
}
export interface ReportIssue {
  status: string;
  severity: string;
  firstSeen?: string;
}
export type ReportDataStates = Record<string,{state:DataState;reason:string}>;
export interface ReportInput {
  dataStates?: ReportDataStates;
  client: { id: string; name: string; domain?: string; cities?: string[]; knownQueryAreas?: string[]; seo?:boolean };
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
  market?: readonly { keyword: string; day: string; text: string; /** "feature-appear", "feature-gone" or "page-type-change" (server/reportData.mjs); absent in a report stored before. */ kind?: string; /** The feature that came or went ("ai_overview", "local_pack", "images" ...). */ who?: string }[];
  /** Visits and leads from Google (Google Analytics): the month and the month before, read by the server. Absent for a client without Analytics: the report is then what it always was. */
  analytics?: AnalyticsInput | null;
  /** Why the visits-and-leads part is missing for a client that has Analytics ("Analytics starts on …"). Said under "About these numbers". */
  analyticsNote?: string;
  /** The day SEO work began for this client (yyyy-mm-dd), when it is set: printed on the cover. Never guessed. */
  startedOn?: string;
  /** The Business Profile against the top 3 (src/lib/report/gbpPart.ts), from the stored reads. Absent: no section. */
  gbp?: GbpReportPart | null;
  /** Each tracked search typed to the AI tools and read off Google's AI box, against the month before (src/lib/report/aiSearch.ts). Absent: no section. */
  aiKeywords?: AiKeywordsPart | null;
  /** How much of each market the client holds, with the change since last month (src/lib/report/marketShare.ts), from the stored snapshots. Absent: no section. */
  marketShare?: MarketSharePart | null;
  /** Parts the owner took out of this report ("marketShare"): kept in the data, left out of the page, the headline and the honest part. */
  hidden?: readonly string[];
  /** Why a part is not in this report, for the person reviewing it (never printed): "No keywords are tracked for this client", "No start date is set". */
  gaps?: readonly string[];
}

const pct = (a: number, b: number) => percentChange(a, b);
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

export interface ReportLinkEvidence {vendor:string;status:string;/** What the link points to (FIX 16). Absent: a website link. For a link to the Google listing `target` is the words "Google listing". */pointsTo?:'website'|'listing'|'both';target:string;anchor:string;liveUrl?:string;cost:string;liveAt?:string;evidenceOn?:string;dateBasis?:string}
export interface ReportPublicationUpdate {releaseId?:string;headline:string;kind:"submitted"|"verified-copy"|"owner-confirmed-copy";on:string;url?:string}
export interface ClientReport {
  dataStates?: ReportDataStates;
  readiness?: import("./health.ts").ReportReadiness;
  /** FIX 17: where the finished report disagrees with itself (src/lib/report/consistency.ts), stored with the draft; Approve is refused while it lists anything. */
  consistency?: import("./consistency.ts").Consistency;
  /** What this report leaves out and why (Fix 15), for the Reports screen only. Never printed in the client's page. */
  leftOut?: import("./neverEmpty.ts").LeftOut[];
  policy?: {version:string;name:string;comparisonBasis:string;[key:string]:unknown};
  clientPackage?: import('../packages/model.ts').ClientPackage;
  /** Set when the client's package shows no AI data (src/lib/report/aiOff.ts): the page leaves every trace of AI out. */
  aiOff?: boolean;
  nextClientPackage?: import("../packages/model.ts").ClientPackage;
  setup?: {asOf:string;baselineOn:string|null;keywords:number;scheduledGrids:number;completedScans:number;prompts:number;answers:number;services:{name:string;url?:string;state:string;query?:string;queries?:string[];date?:string}[];version:string;cohort:string};
  firstLook?: import('./firstLook.ts').FirstLookPart;
  editorial?: ReportEditorial;
  glossary?: ReturnType<typeof glossaryEntries>;
  client: { id: string; name: string; domain?: string; cities?: string[]; knownQueryAreas?: string[]; seo?:boolean };
  month: string;
  monthLabel: string;
  preparedBy?: string;
  headline: string[];
  builtHeadline?: string[];
  search: null | {
    period: { start: string; end: string };
    partial: boolean;
    timeZone?: string; comparisonBasis?: string; previousPeriod?: {start:string;end:string}; dailyChange?: Change | null;
    queryCoverage?: {clicks:number;propertyClicks:number;unavailableClicks:number|null;unclassifiedClicks:number;nonBrandClicks:number;note:string};
    queryRows?: QueryRow[]; previousQueryRows?:QueryRow[]; pageRows?: PageRow[]; previousPageRows?: PageRow[];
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
    topQueries: { query: string; clicks: number; impressions: number; position: number; branded: boolean; brandClass?:string }[];
    /** Clicks from searches for the business's own name (and how many such searches), which the top-searches list leaves out. Absent in a report stored before it. */
    brand?: { clicks: number; searches: number };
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
    items: ReportLinkEvidence[];
    /** Links by what they point to; a link planned for both is counted on each side (FIX 16). */
    bySide?: Record<'website'|'listing',{planned:number;live:number;verified:number}>;
    afterMonth?: ReportLinkEvidence[];
    undated?: {vendor:string;target:string;status:string}[];
    sourceTimeZone?: string;
  };
  publicationCampaigns?: PublicationCampaign[];
  pr: null | { releases: { id?: string; headline: string; status: string; placements: number; live: number; independentSources: number; sentAt?: string; approvedOn?:string;verifiedOn?:string;service?: string; cost?: string }[]; spend: string; summary: string;afterMonth?:ReportPublicationUpdate[];undated?:{releaseId?:string;headline:string;status:string;reason:string}[];sourceTimeZone?:string };
  issues: { open: number; openHighOrCritical: number };
  /** The month's issues: found, fixed, still open, set aside, and what Google did after earlier fixes. Absent in reports stored before issues were kept. */
  issuesMonth?: IssuesMonth | null;
  /** Where the shop shows on the map, its Business Profile against the businesses it is compared with, AI answers, pictures of Google's results. */
  local?: LocalSections;
  publicationReview?: {id:string;headline:string;status:string;submittedOn:string}[];
  ai: AiReportPart | null;
  rankings: RankingsPart | null;
  /** Visits and leads from Google for the month against the month before. Absent for a client without Analytics. */
  analytics?: AnalyticsPart;
  /** The Business Profile against the top 3: reviews, posts and photos, the checklist, visits from the profile, fake listings, rating over time. Absent: no section. */
  gbp?: GbpReportPart;
  /** AI answers for the tracked searches. Absent: no section. */
  aiKeywords?: AiKeywordsPart;
  /** Your share of the market: per market the five places, the change since last month and who leads. Absent: no section. */
  marketShare?: MarketSharePart;
  /** Parts the owner took out of this report before approving it ("marketShare"). The part stays in the data; the page leaves it out. */
  hidden?: string[];
  /** The part of `hidden` the owner's own toggle chose (the rest is left out by the client's preferences or this draft's edits). Absent: all of it. */
  hiddenByOwner?: string[];
  /** Goals for the month (against where the client landed) and for the month after (src/lib/report/goals.ts). Set by the server from the stored goals. Absent: no goals section. */
  goals?: GoalsPart;
  /** The numbers of the chart blocks (src/lib/report/kpi.ts), read from stored data when the report was built. */
  kpis?: KpiResult[];
  /** This client's preferences and this draft's edits as they were when the page was made: the order, hidden sections, notes, custom blocks, pictures (src/lib/report/custom.ts). */
  custom?: ReportCustom;
  /** Why a part is missing, for the reviewer: not printed in the report. */
  gaps?: string[];
  /** Domain Rating and estimated traffic, the client against its competitors. Absent in reports stored before it existed, and when nothing is stored. */
  authority?: AuthorityReportPart;
  /** The day the report was built (yyyy-mm-dd) and the day SEO work began, for the cover. Absent in reports stored before the cover existed. */
  builtOn?: string;
  startedOn?: string;
  /** The month's finished work in a shop owner's groups, as the plain lines a client reads. */
  workGroups: WorkGroup[];
  didItWork: DidItWork[];
  market: { keyword: string; day: string; text: string; kind?: string; who?: string }[];
  next: { month: string; monthLabel: string; groups?:NativePriorityGroup[]; items: { title: string; why?: string; id?: string; kind?:string; status?:string; owner?:string; dueOn?:string; planStatus?:string; target?:string; cadence?:string; dueRule?:string; plannedFor?:string }[]; more: number; backlog?: {id:string;title:string;kind?:string;status:string;plannedFor?:string;dueOn?:string}[] };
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
  const cand: { s: number; t: string; g?: string }[] = [];
  /** `g` names the area a line speaks for (traffic, rank, gbp, ai): the opening gives each area that has a line its best one before it fills up by weight. */
  const head = (s: number, t: string, g?: string) => void cand.push({ s, t, ...(g ? { g } : {}) });
  const next = nextMonthOf(i.month);

  const work = i.work.filter(w => !i.startedOn || !w.doneOn || w.doneOn >= i.startedOn).filter(isReportableWork).filter(showsInReport).filter((w) => !suppressNewReviews(i.month) || !isReviewReplyLine(w.clientLine || defaultLine(w))).filter((w) => !sayWeReplied(w.clientLine || defaultLine(w)) && !sayWeReplied(w.title)); // Fix 13: the agency never replies to Google reviews
  const plannedNext = work.filter((w) => (w.status === "planned" || w.status === "doing") && !!w.plannedFor && w.plannedFor <= next).sort((a,b)=>Number(a.planStatus==="proposed")-Number(b.planStatus==="proposed") || Number(a.source==="monthly-standard-v3")-Number(b.source==="monthly-standard-v3"));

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
    const k = 1;
    // Two addresses of one page (the home page with and without "index", with and without "www") are one page to a shop owner: they get the same name, so they are summed
    // before any line is written, not listed twice ("The home page lost 53% ... The home page lost 39%").
    const mergeByName = (rows: readonly PageRow[]): PageRow[] => {
      const by = new Map<string, PageRow>();
      for (const r of rows) {
        const key = nameKey(r.page);
        const cur = by.get(key);
        by.set(key, cur ? { page: cur.clicks >= r.clicks ? cur.page : r.page, clicks: cur.clicks + r.clicks, impressions: cur.impressions + r.impressions, position: Math.min(cur.position, r.position) } : r);
      }
      return [...by.values()];
    };
    const pagesNow = mergeByName(g.pagesNow);
    const pagesPrev = mergeByName(g.pagesPrev);
    const prevByPage = new Map(pagesPrev.map((p) => [nameKey(p.page), p]));
    const nowByPage = new Map(pagesNow.map((p) => [nameKey(p.page), p]));
    const gains = (hasPrev ? pagesNow : [])
      .map((p) => ({ page: p.page, clicks: p.clicks, prev: prevByPage.get(nameKey(p.page)) }))
      .filter((p) => p.prev || prevPagesWhole)
      .map(({ prev, ...p }) => ({ ...p, before: prev?.clicks ?? 0 }))
      .map((p) => ({ ...p, gained: Math.round(p.clicks - p.before * k), changePct: pct(p.clicks, p.before * k) }))
      .filter((p) => p.gained >= 10 && (p.before === 0 || (p.changePct ?? 0) >= 20))
      .sort((a, b) => b.gained - a.gained)
      .slice(0, 5);
    const losses = pagesPrev
      .map((p) => ({ page: p.page, before: p.clicks, clicks: nowByPage.get(nameKey(p.page))?.clicks ?? 0 }))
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
      vsPrevious: changeOf(g.totals, g.prevTotals),
      comparisonBasis:"monthly totals", timeZone:"America/Los_Angeles", previousPeriod:g.prevPeriod, dailyChange:changeOf(g.totals, perDay(g.prevTotals, g.prevPeriod, g.period)),
      queryRows:[...g.queriesNow], previousQueryRows:[...g.queriesPrev], pageRows:mergePageRows(g.pagesNow), previousPageRows:mergePageRows(g.pagesPrev),
      queryCoverage:(()=>{const clicks=g.queriesNow.reduce((n,q)=>n+q.clicks,0);return {clicks,propertyClicks:g.totals.clicks,unavailableClicks:clicks<=g.totals.clicks?g.totals.clicks-clicks:null,unclassifiedClicks:g.queriesNow.filter(q=>q.brandClass==="unclassified").reduce((n,q)=>n+q.clicks,0),nonBrandClicks:g.queriesNow.filter(q=>q.brandClass==="non-brand"||q.brandClass==="excluded-competitor").reduce((n,q)=>n+q.clicks,0),note:"Query rows can omit private searches and use a different aggregation. The remainder is unavailable query coverage, not proven non-brand."};})(),
      previous: g.prevTotals,
      vsLastYear: changeOf(g.totals, g.yoyTotals),
      lastYear: g.yoyTotals ?? null,
      wins: { pages: gains, reachedPageOne: reached },
      watch: { pages: losses.map((p) => ({ ...p, onNextPlan: plannedNext.some((w) => w.subjectKind === "page" && !!w.subjectValue && pageKey(w.subjectValue) === pageKey(p.page)) })) },
      brand: (() => {
        const b = g.queriesNow.filter((q) => q.branded);
        return { clicks: b.reduce((n, q) => n + q.clicks, 0), searches: b.length };
      })(),
      topQueries: [...g.queriesNow].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 10).map((q) => ({ query: q.query, clicks: q.clicks, impressions: q.impressions, position: r1(q.position), branded: !!q.branded, brandClass:q.brandClass })),
    };
    if (g.prevTotals && daysOf(g.prevPeriod) !== daysOf(g.period)) notes.push(`${monthLabel(i.month)} has ${daysOf(g.period)} days counted and ${monthLabel(prevMonth(i.month))} ${daysOf(g.prevPeriod)}, so changes compare monthly totals. Daily-rate changes are recorded separately.`);
    if (periods.partial) notes.push(`Google's numbers run to ${g.period.end}: the last days of ${monthLabel(i.month)} aren't settled yet (Google reports with a delay of about 3 days).`);
    const c = search.vsPrevious;
    head(95, `${fmt(g.totals.clicks)} people clicked through to your site from Google in ${monthLabel(i.month)}${c?.clicks != null ? `, ${c.clicks >= 0 ? "up" : "down"} ${Math.abs(c.clicks)}% compared with ${monthWord(prevMonth(i.month), i.month)}` : ""}. You appeared in Google ${fmt(g.totals.impressions)} times${c?.clicks != null && c.clicks <= -DIP ? ". We saw the dip, and the honest part below says what we are doing about it" : ""}.`, "traffic");
    if (!g.prevTotals || (!g.prevTotals.clicks && !g.prevTotals.impressions)) notes.push(`We have no Google numbers for ${monthLabel(prevMonth(i.month))}, so there is no comparison with the month before.`);
    if (search.wins.reachedPageOne.length && !i.rankings?.summary.reachedPage1.length) head(80, `${search.wins.reachedPageOne.length} search${search.wins.reachedPageOne.length === 1 ? "" : "es"} reached page 1 of Google.`);
  } else {
    notes.push(plainNote(i.gscNote) ?? "This site isn't connected to Google's search data yet, so the report has no traffic numbers.");
  }

  // --- work done in the month ---
  const unsupported = work.filter(w=>w.status==='done' && reportMonthOf(w)===i.month && w.doneBy==='evidence' && (!w.proof?.at || !w.proof.source || ['gbp-change','gbp-replies','recorded-external'].includes(w.proof.source) && w.proof.ownership!=='agency'));
  if(unsupported.length)notes.push(`Completed-work evidence needs review: ${unsupported.length} saved records lack dated agency evidence and are excluded from completed totals.`);
  const done = work.filter((w) => w.status === "done" && (reportMonthOf(w) === i.month) && (!!w.doneOn || (w.doneBy === "owner" && !!w.doneMonth && i.month <= i.today.slice(0,7) && (!i.startedOn || i.startedOn.slice(0,7) <= i.month || w.reportMonth===i.month || w.doneBy==="owner"))) && !unsupported.some(x=>x.id===w.id));
  const areaOf = (w: ReportWork) => (w.area as WorkArea | undefined) ?? "onpage";
  const byArea = AREA_ORDER.map((area) => ({
    area,
    label: AREA_LABEL[area],
    items: done
      .filter((w) => areaOf(w) === area)
      .sort((a, b) => (a.doneOn || a.doneMonth || "").localeCompare(b.doneOn || b.doneMonth || ""))
      .map((w) => {
        const n = i.workNotes?.[w.id];
        return {
          title: w.title,
          kind: kindLabel(w.kind),
          doneOn: (w.doneOn || w.doneMonth) as string,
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
  // The headline counts what the page lists. RankLens's own tracking housekeeping (a baseline saved, a first scan received, monitoring stored) is not work done for
  // the client: the page says it in ONE line, in the client's starting month only, so the headline counts it once there and never in later months.
  const isHousekeeping = (w: ReportWork) => TRACKING_KINDS.has(w.kind) || internalSetupLine((w as { clientLine?: string }).clientLine || defaultLine(w));
  const clientDone = done.filter((w) => !isHousekeeping(w));
  const trackingLine = !!i.startedOn && i.startedOn.slice(0, 7) === i.month && done.some((w) => TRACKING_KINDS.has(w.kind));
  const pieces = clientDone.length + (trackingLine ? 1 : 0);
  const pieceGroups = [...buildWorkGroups(clientDone).slice(0, 4).map((g) => groupPhrase(g.key, g.items.length)), ...(trackingLine ? ["1 tracking setup"] : [])];
  if (pieces) head(40, `${pieces} piece${pieces === 1 ? "" : "s"} of work finished${pieceGroups.length > 1 ? `: ${pieceGroups.join(", ")}` : ""}.`);

  // --- links: plan/budget month and dated live evidence are distinct ---
  const validDay=(raw:string|undefined)=>{const day=String(raw??'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day+'T00:00:00Z'))&&new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day?day:null;};
  const timestampDay=(at:number|undefined)=>typeof at==='number'&&Number.isFinite(at)&&at>0?dayInZone(at):null;
  const linkDay=(l:LinkPlanItem)=>validDay(l.liveAt)||timestampDay(l.verifiedAt)||(l.lastCheck?.outcome==='verified'?timestampDay(l.lastCheck.checkedAt):null);
  const availableLinks=i.links.filter(l=>l.status!=='cancelled');
  const monthLinks=availableLinks.filter(l=>l.month===i.month);
  const datedLinks=availableLinks.filter(l=>LIVEISH.has(l.status)&&linkDay(l));
  const monthlyLive=datedLinks.filter(l=>linkDay(l)!.slice(0,7)===i.month&&linkDay(l)!<=i.today);
  const laterLive=datedLinks.filter(l=>l.month<=i.month&&linkDay(l)!>monthEnd&&linkDay(l)!<=i.today);
  const undatedLinks=availableLinks.filter(l=>l.month<=i.month&&LIVEISH.has(l.status)&&!linkDay(l));
  const linkRow=(l:LinkPlanItem):ReportLinkEvidence=>({vendor:l.vendorDomain??'another site',status:l.status,...(pointsToOf(l)!=='website'?{pointsTo:pointsToOf(l)}:{}),target:pointsToOf(l)==='listing'?'Google listing':pathOf(l.targetPage),anchor:l.anchorText??'',...(l.liveUrl?{liveUrl:l.liveUrl}:{}),cost:formatMoney({[(l.currency||'USD').toUpperCase()]:(l.price??0)+(l.fees??0)}),...(validDay(l.liveAt)?{liveAt:validDay(l.liveAt)!}:{}),evidenceOn:linkDay(l)??undefined,dateBasis:validDay(l.liveAt)?'Recorded live date':'Verification recorded'});
  let links:ClientReport['links']=null;
  if(monthLinks.length||monthlyLive.length||laterLive.length||undatedLinks.length){
    const plannedSpend=spendSummary(monthLinks),measuredSpend=spendSummary(monthlyLive);
    links={planned:monthLinks.length,live:monthlyLive.length,verified:measuredSpend.verifiedLinks,lostOrWrong:plannedSpend.lostOrWrong,committed:formatMoney(plannedSpend.committed),paid:formatMoney(plannedSpend.paid),costPerVerified:formatMoney(measuredSpend.costPerVerifiedAllIn),items:monthlyLive.map(linkRow),afterMonth:laterLive.map(linkRow),undated:undatedLinks.map(l=>({vendor:l.vendorDomain??'another site',target:pointsToOf(l)==='listing'?'Google listing':pathOf(l.targetPage),status:l.status})),sourceTimeZone:getOwnerZone()};
    // FIX 16: the two kinds are never mixed. A link planned for both counts on each side; the headline says each in its own words.
    const sideOf=(rows:LinkPlanItem[],side:'website'|'listing')=>rows.filter(l=>side==='listing'?pointsToOf(l)!=='website':pointsToOf(l)!=='listing');
    const verifiedIn=(rows:LinkPlanItem[])=>rows.filter(l=>l.status==='verified'||l.lastCheck?.outcome==='verified');
    const verifiedLive=verifiedIn(monthlyLive);
    links.bySide={website:{planned:sideOf(monthLinks,'website').length,live:sideOf(monthlyLive,'website').length,verified:sideOf(verifiedLive,'website').length},listing:{planned:sideOf(monthLinks,'listing').length,live:sideOf(monthlyLive,'listing').length,verified:sideOf(verifiedLive,'listing').length}};
    const wv=links.bySide.website.verified,gv=links.bySide.listing.verified;
    if(measuredSpend.verifiedLinks){
      if(!gv)head(60,`${measuredSpend.verifiedLinks} link${measuredSpend.verifiedLinks===1?' was':'s were'} checked and confirmed live in ${monthLabel(i.month)}.`);
      else head(60,`${[wv?`${wv} link${wv===1?'':'s'} to your website`:'',`${gv} link${gv===1?'':'s'} to your Google listing`].filter(Boolean).join(' and ')} ${wv+gv===1?'was':'were'} checked and confirmed live in ${monthLabel(i.month)}.`);
    }
  }
  for(const l of datedLinks.filter(l=>l.month<=i.month&&linkDay(l)!>i.today))notes.push(`Publication needs review: a link to ${pathOf(l.targetPage)} has a future saved evidence date ${linkDay(l)}. It is outside this month's totals.`);

  // --- press releases: approval, recorded submission and verified copies retain their own dates ---
  const publicCampaigns = publicationCampaigns(i.client.id, i.month, i.today, i.prReleases, i.syndication);
  const publicIds = new Set(publicCampaigns.map(c=>c.releaseId));
  const publicationConflicts=i.prReleases.filter(r=>!publicIds.has(r.id)&&r.status==='draft'&&r.distribution?.sentAt&&(r.month===i.month||validDay(r.distribution.sentAt)?.slice(0,7)===i.month));
  for(const r of publicationConflicts)notes.push(`Publication needs review: "${r.headline}" is a draft with a recorded submission date of ${r.distribution?.sentAt}. Approval and publication are not verified.`);
  const releaseDay=(r:PrRelease)=>validDay(r.distribution?.sentAt);
  const observationDay=(s:SyndicationRecord)=>publicationStateOfRow(s,i.today).state === "live" ? publicationObservationDay(s,i.today) : timestampDay(s.firstSeenAt)||timestampDay(s.lastCheckedAt);
  const releasable=i.prReleases.filter(r=>['sent','published'].includes(r.status));
  const relevantIds=new Set(releasable.filter(r=>releaseDay(r)?.slice(0,7)===i.month||i.syndication.some(s=>s.prReleaseId===r.id&&observationDay(s)?.slice(0,7)===i.month)).map(r=>r.id));
  const rels=releasable.filter(r=>relevantIds.has(r.id));
  const datedMonthlyCopies=i.syndication.filter(s=>relevantIds.has(s.prReleaseId)&&observationDay(s)?.slice(0,7)===i.month&&observationDay(s)!<=i.today);
  const afterMonth:ReportPublicationUpdate[]=[];
  for(const r of releasable.filter(r=>r.month<=nextMonthOf(i.month))){
    const submitted=releaseDay(r);
    if(submitted&&submitted>monthEnd&&submitted<=i.today)afterMonth.push({releaseId:r.id,headline:r.headline,kind:'submitted',on:submitted});
    // Network/page deduplication is shared with the existing publication evidence system.
    const later=monthSyndicationReport([r],i.syndication.filter(s=>s.prReleaseId===r.id&&observationDay(s)!>monthEnd&&observationDay(s)!<=i.today),i.today);
    for(const copy of later.rows.filter(s=>s.state==='live')) {const row=i.syndication.find(s=>s.id===copy.id)!;const on=observationDay(row);if(on)afterMonth.push({releaseId:r.id,headline:r.headline,kind:publicationStateOfRow(row,i.today).checkerState==='live'?'verified-copy':'owner-confirmed-copy',on,url:copy.url});}
  }
  const undatedPublication=releasable.filter(r=>r.month<=i.month&&!releaseDay(r)).map(r=>({releaseId:r.id,headline:r.headline,status:r.status,reason:'No actual submission date is recorded; excluded from monthly sent totals.'}));
  for(const placement of i.syndication.filter(s=>!observationDay(s))){const r=releasable.find(r=>r.id===placement.prReleaseId&&r.month<=i.month);if(r)undatedPublication.push({releaseId:r.id,headline:r.headline,status:r.status,reason:'A saved placement has no verification date; excluded from dated publication totals.'});}
  let pr:ClientReport['pr']=null;
  if(rels.length||afterMonth.length||undatedPublication.length){
    const rep=monthSyndicationReport(rels,datedMonthlyCopies,i.today);
    pr={releases:rels.map(r=>{const mine=rep.rows.filter(row=>i.syndication.find(s=>s.id===row.id)?.prReleaseId===r.id);const live=mine.filter(row=>row.state==='live');const verified=live.filter(row=>row.checkerState==='live');return {id:r.id,headline:r.headline,status:r.status,sentAt:r.distribution?.sentAt,approvedOn:timestampDay(r.approvedAt)??undefined,verifiedOn:verified.length?observationDay(i.syndication.find(s=>s.id===verified[0].id)!)??undefined:undefined,placements:mine.length,live:live.length,independentSources:new Set(live.map(row=>row.network)).size};}),spend:'—',summary:`${rep.summary.totalPlacements} dated places, ${rep.summary.live} confirmed live, on ${rep.summary.independentSources} different websites`,afterMonth:afterMonth.sort((a,b)=>a.on.localeCompare(b.on)),undated:undatedPublication,sourceTimeZone:getOwnerZone()};
    for(const warning of rep.summary.warnings)notes.push(warning);
    if(rep.summary.live)head(55,`Your press release had ${rep.summary.live} copies confirmed live in ${monthLabel(i.month)}, on ${rep.summary.independentSources} different website${rep.summary.independentSources===1?'':'s'}.`);
  }

  // --- AI visibility ---
  const ai = i.ai && (i.ai.runs > 0 || (i.ai.unread??0)>0) ? i.ai : null;
  if (ai) {
    for (const n of ai.notes) notes.push(n);
  }

  // --- rankings: the tracked keywords, start of the month against the end ---
  const rankings = i.rankings && (i.rankings.keywords.length || i.rankings.cohortKeywords?.length) ? i.rankings : null;
  if (rankings) {
    for (const c of rankingsHeadline(rankings)) head(c.s, explainRankingCoverage(c.t,rankings.summary), "rank");
    notes.push("Rankings come from the checks we stored in the month: the first near the start and the last near the end. 'Not showing' means not in the results we read, not necessarily nowhere.");
  }
  // --- authority: Domain Rating and estimated traffic against the competitors (only what the research store holds) ---
  const authority = i.authority && i.authority.sites.length ? i.authority : null;
  const gbp = i.gbp ?? null;
  if (gbp) for (const c of gbpHeadline(gbp)) head(c.s, c.t, "gbp");
  const marketShare = i.marketShare ?? null;
  if (marketShare && !i.hidden?.includes("marketShare")) for (const c of marketShareHeadline(marketShare)) head(c.s, c.t, "market");
  const aiKeywords = i.aiKeywords ?? null;
  for (const c of aiHeadline(ai, aiKeywords, i.client.name)) head(c.s, c.t, "ai");
  const market = marketLines(i.market ?? [], new Set((rankings?.keywords ?? []).filter((k) => k.tier === 1).map((k) => k.keyword.trim().toLowerCase())));

  // --- visits and leads from Google (only a client with Analytics has this part) ---
  const analytics = buildAnalytics(i.analytics);
  if (analytics) {
    for (const c of analyticsHeadline(analytics, monthLabel(i.month))) head(c.s, c.t);
    notes.push("Visits and leads from Google come from your website visits data: a visit is one person's trip to the site, and lead events are the client's configured website actions, not unique customers. That count and Google's search data are made in different ways, so the two sets of numbers are close, not identical.");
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
    notes.push(...(i.local.notes??[]).filter(isHiddenGridNote));
    const l = buildLocalSections(i.local, i.month);
    if (l.grid || l.gbp || l.shots.length) {
      local = l;
      for (const t of localHeadline(l)) head(75, t);
    }
  }

  // --- next month ---
  const listing=plannedNext.find(w=>['gmb-services','gmb-categories','gmb-hours'].includes(w.kind));
  const posts=plannedNext.find(w=>w.kind==='gmb-post');
  const ownerSpecific=plannedNext.filter(w=>w.priority==='high' && w.source!=='monthly-standard-v3' && !['gmb-services','gmb-categories','gmb-hours','gmb-post'].includes(w.kind)).sort((a,b)=>String(b.plannedFor??'').localeCompare(String(a.plannedFor??'')))[0];
  const specific=ownerSpecific ?? plannedNext.find(w=>w.subjectKind==='page' && ['faq','copy','service-page','new-page','headings','title-meta'].includes(w.kind) && w.source!=='monthly-standard-v3') ?? plannedNext.find(w=>w.stepKey==='client');
  const primary=[listing,posts,specific].filter((w):w is ReportWork=>!!w);
  const planned=[...primary,...plannedNext.filter(w=>!primary.some(p=>p.id===w.id))];
  // Keep each priority linked to its real record. Overdue items retain their original status and due date.
  // FIX 17 stage 5 follow-up: an item with no client line of its own says what its KIND says (future tense); an internal title is never printed; housekeeping kinds are not priorities.
  const nextWords=(w:ReportWork)=>kindNextLine(w.kind)??defaultLine(w);
  const planLines = planned.filter(w=>!INTERNAL_KINDS.has(w.kind)).map(w=>{const why=w.reason&&!ruleBrokenBy(w.reason)&&!internalWording(w.reason)?w.reason:whyOf(w);return {id:w.id,kind:w.kind,title:safeLine(w.clientLine || nextWords(w),nextWords(w)),...(why?{why}:{}),status:w.status,owner:w.owner || "Unassigned agency role",dueOn:w.dueOn,planStatus:w.planStatus || "recorded",target:w.subjectValue || w.targetService,cadence:w.cadence,dueRule:w.dueRule,plannedFor:w.plannedFor};});
  const groups=nativePriorityGroups(i.client.id,next,i.work);
  if(groups?.some(group=>group.items.some(item=>item.planStatus!=='approved'||!item.owner||item.owner.startsWith('Unassigned'))))notes.push('Work preparation needs review: Confirm ownership and plan approval for the grouped Work Plan records. Saved work dates and statuses are unchanged.');
  const nextPlan:ClientReport['next'] = { month: next, monthLabel: monthLabel(next), ...(groups?{groups}:{}), items: planLines.slice(0, 8), more: Math.max(0, planLines.length - 8), backlog:plannedNext.filter(w=>w.plannedFor!<next && !primary.some(p=>p.id===w.id) && !INTERNAL_KINDS.has(w.kind)).map(w=>({id:w.id,kind:w.kind,title:safeLine(w.clientLine || nextWords(w),nextWords(w)),status:w.status,plannedFor:w.plannedFor,dueOn:w.dueOn})) };
  nextPlan.backlog=groupedPriorityBacklog(nextPlan);

  // The biggest first (ties keep the order they were found in), at most five.
  const ranked = cand.map((c, n) => ({ ...c, n })).sort((a, b) => b.s - a.s || a.n - b.n);
  const chosen = new Set<number>();
  for (const g of ["traffic", "rank", "gbp", "ai", "market"]) {
    const best = ranked.find((c) => c.g === g);
    if (best) chosen.add(best.n);
  }
  for (const c of ranked) if (chosen.size < 5) chosen.add(c.n);
  const headline = ranked.filter((c) => chosen.has(c.n)).slice(0, 5).map((c) => c.t);
  if (!headline.length) headline.push(`No traffic numbers, finished work or placements are on record for ${monthLabel(i.month)}.`);
  return { ...(i.dataStates?{dataStates:i.dataStates}:{}), client: i.client, month: i.month, monthLabel: monthLabel(i.month), ...(i.preparedBy ? { preparedBy: i.preparedBy } : {}), ...(i.today ? { builtOn: i.today } : {}), ...(i.startedOn ? { startedOn: i.startedOn } : {}), headline, search, publicationReview:publicationConflicts.map(r=>({id:r.id,headline:r.headline,status:r.status,submittedOn:r.distribution!.sentAt!})), work: { total: done.length, byArea }, links, pr, publicationCampaigns: publicCampaigns, issues, ...(issuesMonth ? { issuesMonth } : {}), ai, rankings, ...(analytics ? { analytics } : {}), ...(gbp ? { gbp } : {}), ...(aiKeywords ? { aiKeywords } : {}), ...(marketShare ? { marketShare } : {}), ...(i.hidden?.length ? { hidden: [...i.hidden] } : {}), ...(i.gaps?.length ? { gaps: [...i.gaps] } : {}), ...(authority ? { authority } : {}), workGroups, didItWork, market, ...(local ? { local } : {}), next: nextPlan, notes };
}

// --- HTML ----------------------------------------------------------------------------------

export const esc = brandEsc;
/** A position change in words a client reads right: a lower number is higher on Google. */
function placesText(delta: number): string {
  if (delta === 0) return "no change vs last month";
  const n = Math.abs(delta);
  return `${delta < 0 ? "up" : "down"} ${n} place${n === 1 ? "" : "s"} vs last month`;
}

/** A change as a signed percentage, or "" when there is nothing to compare with (never a made-up zero). */
const sgn = (n: number | null, suffix = "%") => (n === null ? "" : `${n > 0 ? "+" : ""}${n}${suffix}`);
const vs = (n: number | null, what = "vs last month") => (n === null ? "" : `${sgn(n)} ${what}`);
const tone = (n: number | null, invert = false) => (n === null || n === 0 ? "" : (n > 0) !== invert ? "good" : "bad");
const shortDay = (d: string) => /^\d{4}-\d{2}$/.test(d) ? monthLabel(d) : new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** A change in clicks smaller than this (in percent) is "about the same", not a dip: a month of 31 days against 30 moves the per-day figure by itself. */
const DIP = 2;
/** What names a page: its name ("the home page"), or its address when it has no readable name (so unreadable pages are never merged into one). */
const nameKey = (u: string) => {
  const n = pageName(u);
  // An address with no readable name is "the website page" (it was "a page on your site"): either way it keeps its own key.
  return n === "the website page" || n === "a page on your site" ? pageKey(u) : n;
};
const FEATURE_WORDS: Record<string, string> = { ai_overview: "an AI answer box", local_pack: "the map results", people_also_ask: "People also ask", video: "videos", featured_snippet: "a featured answer", knowledge_graph: "a knowledge panel", top_stories: "top stories", images: "images", shopping: "shopping results", popular_products: "popular products", twitter: "tweets", discussions_and_forums: "discussions and forums", perspectives: "perspectives" };
/**
 * The changes in Google's results a client reads: each says WHICH search it is about, a change Google made for a main search is kept whatever it is, and on any other
 * search only an AI answer box or the map results coming or going matter to a shop owner (images, videos, discussions do not). The same line is printed once.
 */
export function marketLines(items: readonly { keyword: string; day: string; text: string; kind?: string; who?: string }[], main: ReadonlySet<string>): { keyword: string; day: string; text: string; kind?: string; who?: string }[] {
  const seen = new Set<string>();
  const out: { keyword: string; day: string; text: string; kind?: string; who?: string }[] = [];
  for (const m of items) {
    const kw = m.keyword.trim();
    const isMain = main.has(kw.toLowerCase());
    const feature = m.who ? FEATURE_WORDS[m.who] : undefined;
    let text: string;
    if (m.kind === "feature-appear" || m.kind === "feature-gone") {
      if (!isMain && m.who !== "ai_overview" && m.who !== "local_pack") continue;
      text = `For "${kw}", Google ${m.kind === "feature-appear" ? "now shows" : "no longer shows"} ${feature ?? "a new box"}.`;
    } else if (m.kind === "page-type-change") {
      if (!isMain) continue;
      text = `For "${kw}": ${m.text.replace(/\s*Check that the target page[\s\S]*$/i, "").replace(/^The top 10 changed from/i, "Google's top results changed from")}`;
    } else {
      // A line stored before the kind was kept: the same wording, with the search named.
      text = m.text.replace(/for this (?:search|keyword)/i, `for "${kw}"`);
      if (!/"/.test(text)) text = `For "${kw}": ${text}`;
    }
    const key = `${kw.toLowerCase()}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ keyword: m.keyword, day: m.day, text: safeLine(text, `Google's results for "${kw}" changed.`), ...(m.kind ? { kind: m.kind } : {}), ...(m.who ? { who: m.who } : {}) });
  }
  return out.slice(0, 6);
}
const dayWord = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
/** ONE line for every finished piece of work that has not shown a gain yet, however many there are (the detail is in "Did it work?"). Null when none. */
function notGainedLine(rows: readonly DidItWork[]): string | null {
  const flat = rows.filter((d) => d.verdict !== "improved");
  if (!flat.length) return null;
  const days = flat.map((d) => d.doneOn).sort();
  const when = days[0] === days[days.length - 1] ? `from ${dayWord(days[0])}` : `from ${dayWord(days[0])} to ${dayWord(days[days.length - 1])}`;
  const first = Math.min(...flat.map((d) => d.after));
  return `${flat.length === 1 ? "One change we made" : `${flat.length === 2 ? "Two" : flat.length} changes we made`} ${when} ${flat.length === 1 ? "has" : "have"} not shown a gain yet in the first ${first} days.`;
}
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "August" for the month before one in the same year, "December 2025" across a year end: a sentence names a month the way a person does. */
const monthWord = (m: string, than: string) => (m.slice(0, 4) === than.slice(0, 4) ? new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }) : monthLabel(m));
const COUNT_WORD = ["No", "One", "Two", "Three", "Four", "Five"];

/**
 * The last check before a report is saved: the rendered page's visible text must not break a hard rule (the agency's name, "disavow"), whatever
 * built it (a vendor name, an anchor, a headline, a title). The agency's own furniture (the cover line, the footer, the closing panel: the kit puts
 * the logo and name on every report) and the owner's "Prepared by" are the places the agency may be named.
 */
export function htmlRuleProblem(html: string, preparedBy?: string | null): "agency-name" | "disavow" | null {
  let t = withoutBrandFurniture(html).replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ");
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

export { prettyLocation };

/** "The honest part": what has not moved, what did not work yet, and what the numbers cannot say. Built only from data the report already holds. */
export function honestPart(r: ClientReport): { attention: string[]; notes: string[] } {
  const attention: string[] = [];
  if (r.links?.lostOrWrong) attention.push(`${r.links.lostOrWrong} link${r.links.lostOrWrong === 1 ? " is" : "s are"} lost or ${r.links.lostOrWrong === 1 ? "points" : "point"} to the wrong page, and ${r.links.lostOrWrong === 1 ? "is" : "are"} being chased.`);
  const early = notGainedLine(r.didItWork ?? []);
  if (early) attention.push(early);
  const slipped = r.rankings?.summary.leftPage1 ?? [];
  if (slipped.length) attention.push(`${slipped.length} search${slipped.length === 1 ? " slipped" : "es slipped"} off page 1 this month: ${slipped.slice(0, 5).join(", ")}${slipped.length > 5 ? " and more" : ""}.`);
  if (r.issues.openHighOrCritical) attention.push(`${r.issues.openHighOrCritical} high-priority site issue${r.issues.openHighOrCritical === 1 ? " is" : "s are"} still open.`);
  return { attention, notes: r.notes };
}

/**
 * What the honest part says (kit slide 4): the one thing that looks bad or flat as a sentence, every decline paired with what is being done about it
 * when something specific is on record, and the chart that makes the gap visible (last month set to 100, only from real figures).
 */
export function honestPairs(r: ClientReport): { band: string | null; bandDoing?: string; bandIsDecline: boolean; pairs: { what: string; doing?: string }[]; chart: string } {
  const pairs: { what: string; doing?: string }[] = [];
  const s = r.search;
  const v = s?.vsPrevious ?? null;
  let band: string | null = null;
  if (v?.clicks != null && v.clicks <= -DIP) {
    band = `Clicks from Google were down ${Math.abs(v.clicks)}% compared with ${monthWord(prevMonth(r.month), r.month)}.`;
    pairs.push({ what: band, ...(r.next.items.length ? { doing: `The work lined up for ${r.next.monthLabel} is under What happens next.` } : {}) });
  }
  if (v?.impressions != null && v.impressions >= 15 && v.clicks != null && v.clicks > -DIP && v.clicks <= 3) {
    const gap = `You appeared in Google ${v.impressions}% more often than last month, and the number of people clicking through stayed about the same.`;
    band ??= gap;
    pairs.push({ what: "Seen more, clicked the same." });
  }
  for (const p of s?.watch.pages ?? []) pairs.push({ what: `${sentence(pageName(p.page))} lost ${Math.abs(p.changePct ?? 0)}% of its clicks (${fmt(p.before)} down to ${fmt(p.clicks)}).`, ...(p.onNextPlan ? { doing: "It is on next month's plan." } : {}) });
  const slipped = r.rankings?.summary.leftPage1 ?? [];
  if (slipped.length) pairs.push({ what: `${slipped.length} search${slipped.length === 1 ? " slipped" : "es slipped"} off page 1 this month: ${slipped.slice(0, 5).join(", ")}${slipped.length > 5 ? " and more" : ""}.` });
  if (r.links?.lostOrWrong) pairs.push({ what: `${r.links.lostOrWrong} link${r.links.lostOrWrong === 1 ? " is" : "s are"} lost or ${r.links.lostOrWrong === 1 ? "points" : "point"} to the wrong page.`, doing: "We are chasing " + (r.links.lostOrWrong === 1 ? "it." : "them.") });
  for (const what of aiDeclines(r.ai, r.aiKeywords)) pairs.push({ what });
  for (const what of r.gbp ? gbpDeclines(r.gbp) : []) pairs.push({ what });
  for (const what of r.marketShare && !r.hidden?.includes("marketShare") ? marketShareDeclines(r.marketShare) : []) pairs.push({ what });
  for (const m of r.rankings?.summary.moves?.down ?? []) if (!slipped.some((x) => x === m.keyword)) pairs.push({ what: `${m.keyword} moved down on Google, from ${m.from == null ? "not showing" : `position ${m.from}`} to ${m.to == null ? "not showing" : `position ${m.to}`}.` });
  const early = notGainedLine(r.didItWork ?? []);
  if (early) pairs.push({ what: early, doing: "We are watching them; the detail is under Did it work? below." });
  if (r.issues.openHighOrCritical) pairs.push({ what: `${r.issues.openHighOrCritical} high-priority site issue${r.issues.openHighOrCritical === 1 ? " is" : "s are"} still open.` });
  const hasData = !!(s || r.rankings || r.workGroups?.length);
  // The band is the first decline; the list is the rest, so nothing is said twice.
  let bandDoing: string | undefined;
  const bandIsDecline = pairs.length > 0;
  if (pairs.length) {
    const first = pairs[0];
    if (!band || band === first.what) {
      band = first.what;
      bandDoing = first.doing;
      pairs.shift();
    }
  }
  if (!band && hasData) band = "Nothing in this month's numbers went backwards.";
  // The chart: last month set to 100, only from real figures on both sides.
  const rows: { label: string; before: number; now: number }[] = [];
  if (v?.impressions != null) rows.push({ label: "Times you appeared", before: 100, now: Math.round(100 + v.impressions) });
  if (v?.clicks != null) rows.push({ label: "People who clicked", before: 100, now: Math.round(100 + v.clicks) });
  const lc = r.analytics?.leads?.changePct;
  if (lc != null) rows.push({ label: "Leads", before: 100, now: Math.round(100 + lc) });
  return { band, ...(bandDoing ? { bandDoing } : {}), bandIsDecline, pairs, chart: rows.length >= 2 ? indexedBars(rows) : "" };
}

/** The report's CSS (the agency's own report skin; src/lib/report/brand/skin.ts). Kept under its old name for the other report pages. */
export const REPORT_CSS = BRAND_CSS;

/**
 * Every section of the report with its id, in the order the code builds them, before a client's own order, hidden sections, notes and blocks are laid over them
 * (src/lib/report/custom.ts). The ids are what the Reports screen and the MCP tools name.
 */
export function legacyReportSections(r0: ClientReport, brand: BrandSpec = SP_BRAND): IdSection[] {
  // The report's choices (which keywords, platforms, items) are applied to a copy: the report's own data is never changed.
  const selected = applySelection(r0);
  const hidden = new Set([...(selected.hidden ?? []), ...(selected.custom?.hidden ?? [])]);
  const r = { ...selected, didItWork: (selected.didItWork ?? []).filter(d => !selected.startedOn || d.doneOn >= selected.startedOn) };
  // Auto narratives can only refer to sections that the client can actually see.
  const visible = { ...r, ...(hidden.has("search") ? {search:null} : {}), ...(hidden.has("rankings") ? {rankings:null} : {}), ...(hidden.has("analytics") ? {analytics:undefined} : {}), ...(hidden.has("gbp") ? {gbp:undefined} : {}), ...(hidden.has("ai") ? {ai:null} : {}), ...(hidden.has("aiKeywords") ? {aiKeywords:undefined} : {}), ...(hidden.has("links") ? {links:null} : {}), ...(hidden.has("issues") ? {issues:{open:0,openHighOrCritical:0}} : {}), ...(hidden.has("marketShare") ? {marketShare:undefined} : {}), ...(hidden.has("didItWork") ? {didItWork:[]} : {}), ...(hidden.has("next") ? {next:{...r.next,items:[]}} : {}) };
  const s = r.search;
  const sec: IdSection[] = [];
  const add = (group: string, id: string, html: string) => void (html && sec.push(withId(id, group, html)));
  const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

  // --- where you rank now ---
  if (r.marketShare) add("rank", "marketShare", renderMarketShareHtml(r.marketShare, brand, r.custom?.charts));
  if (r.rankings) add("rank", "rankings", renderRankingsHtml(r.rankings, r.monthLabel));
  if (r.local) for (const x of renderLocalSections(r.local)) if (x.group === "rank") add("rank", x.id, x.html);
  if (s) {
    const v = s.vsPrevious;
    const y = s.vsLastYear;
    const pos = s.totals.position;
    const bq = s.topQueries.filter((q) => q.branded);
    const bl = s.brand ?? (bq.length ? { clicks: bq.reduce((n, q) => n + q.clicks, 0), searches: bq.length } : null);
    add("rank", "search", `<section><h2>What Google sent you</h2><p class="sub">${esc(shortDay(s.period.start))} to ${esc(shortDay(s.period.end))}${s.partial ? " (the last days aren't settled yet)" : ""}. Clicks are people who clicked through to your site; appearances are the times your site was shown in Google.</p>
<div class="kpis">${kpi("Clicks from Google", figure(s.totals.clicks), vs(v?.clicks ?? null), tone(v?.clicks ?? null))}${kpi("Times you appeared in Google", figure(s.totals.impressions), vs(v?.impressions ?? null), tone(v?.impressions ?? null))}${kpi("Share of appearances that got a click", figure(Math.round(s.totals.ctr * 1000) / 10, "%", 1), pointsText(pointChange(s.totals.ctr * 100, s.previous ? s.previous.ctr * 100 : null)), tone(v?.ctr ?? null))}${kpi("Average place on Google", pos === null ? TO_CONFIRM : String(pos), v?.position != null ? placesText(v.position) : "", tone(v?.position ?? null, true))}</div>
${y ? `<p class="sub">Against ${esc(monthLabel(yearAgo(r.month)))}: clicks ${esc(sgn(y.clicks) || TO_CONFIRM)}, appearances ${esc(sgn(y.impressions) || TO_CONFIRM)}.</p>` : ""}
${s.wins.pages.length ? `<h3>Pages that gained</h3>${table('<th>Page</th><th class="n">Clicks</th><th class="n">Last month</th><th class="n">Change</th>', s.wins.pages.map((p) => `<tr><td>${esc(pageName(p.page, { cap: true }))}</td><td class="n">${fmt(p.clicks)}</td><td class="was n">${fmt(p.before)}</td><td class="n good">${p.changePct === null ? "new" : esc(sgn(p.changePct))}</td></tr>`).join(""))}` : ""}
${s.wins.reachedPageOne.length ? `<h3>Searches that reached page 1</h3>${table('<th>Search</th><th class="n">Place now</th><th class="n">Before</th><th class="n">Times shown</th>', s.wins.reachedPageOne.map((q) => `<tr><td>${esc(q.query)}</td><td class="now n">${q.position}</td><td class="was n">${q.before ?? "Not showing"}</td><td class="n">${fmt(q.impressions)}</td></tr>`).join(""))}` : ""}
${s.topQueries.some((q) => !q.branded) || bl?.clicks ? `<h3>Top searches</h3>${s.topQueries.some((q) => !q.branded) ? table('<th>Search</th><th class="n">Clicks</th><th class="n">Times shown</th><th class="n">Place</th>', s.topQueries.filter((q) => !q.branded).map((q) => `<tr><td>${esc(q.query)}</td><td class="n">${fmt(q.clicks)}</td><td class="n">${fmt(q.impressions)}</td><td class="n">${q.position}</td></tr>`).join("")) : ""}${bl?.clicks ? `<p class="sub">People who searched for your business name: ${fmt(bl.clicks)} click${bl.clicks === 1 ? "" : "s"} from ${bl.searches} search${bl.searches === 1 ? "" : "es"}.</p>` : ""}` : ""}</section>`);
  }
  if (r.analytics) add("rank", "analytics", renderAnalyticsHtml(r.analytics));
  const marketShown = marketLines(r.market ?? [], new Set((r.rankings?.keywords ?? []).filter((k) => k.tier === 1).map((k) => k.keyword.trim().toLowerCase())));
  if (marketShown.length) add("rank", "marketChanges", `<section><h2>Changes in Google's results</h2><p class="sub">Google changed what it shows for some of the searches that matter to this business. Worth knowing; we are watching these.</p><ul class="work">${marketShown.map((m) => `<li><span class="d">${esc(shortDay(m.day))}</span> ${esc(P(m.text))}</li>`).join("")}</ul></section>`);

  // --- the honest part ---
  const honest = honestPart(visible);
  const hp = honestPairs(visible);
  add("honest", "honest", honestBlock({ band: hp.band, bandDoing: hp.bandDoing, bandIsDecline: hp.bandIsDecline, chart: hp.chart, pairs: hp.pairs, notes: [...honest.notes, `Figures come from Google's search data, ${r.analytics ? "your website visits data, " : ""}our ranking checks and our work records, where this site has them. A number we do not have says ${TO_CONFIRM}.`] }));
  if (r.didItWork?.length) {
    const say: Record<string, string> = { improved: "Up after the work", declined: "Down after the work", flat: "No clear change yet", mixed: "Mixed: some up, some down" };
    const rows = r.didItWork.slice(0, 6);
    const more = r.didItWork.length - rows.length;
    add("honest", "didItWork", `<section><h2>Did it work?</h2>${table('<th>Work</th><th>Done</th><th>What the numbers say</th>', rows.map((d) => `<tr><td>${esc(P(d.line))}</td><td class="was">${esc(shortDay(d.doneOn))}</td><td><strong>${esc(say[d.verdict] ?? P(d.verdictText))}</strong> <span class="sub">after ${d.after} days</span></td></tr>`).join(""))}${more > 0 ? `<p class="sub">And ${more} more.</p>` : ""}<p class="sub">These are early readings. Google updates and other work we did can move the numbers at the same time, so a few weeks of data is a hint, not proof.</p></section>`);
  }

  // --- what was done, on the site / off the site ---
  const side = (k: WorkGroup["side"]) =>
    (r.workGroups ?? [])
      .filter((g) => g.side === k)
      .map((g) => `<h4>${esc(P(g.label))}</h4><ul class="work">${g.items.map((w) => `<li data-report-key="work.${esc(w.id)}"><span class="d">${esc(workMonthLabel(w.doneOn))}</span> <strong>${esc(P(w.line))}</strong>${w.proven ? ` <span class="tag">Confirmed</span>` : ""}${w.beforeAfter ? `<div class="sub">${esc(w.beforeAfter)}</div>` : ""}</li>`).join("")}</ul>`)
      .join("");
  const siteWork = side("site");
  if (siteWork) add("onpage", "onpageWork", `<section><h2>The on-page work</h2><p class="sub">What was done on your website itself. "Confirmed" means we saw it done (a live page, a change on Google), not just that it was ticked off.</p>${siteWork}</section>`);
  if (r.issuesMonth) add("onpage", "issues", renderIssuesMonthHtml(r.issuesMonth, r.monthLabel));
  else if (r.issues.open) add("onpage", "issues", `<section><h2>Site issues</h2><p class="sub">${r.issues.open} open${r.issues.openHighOrCritical ? `, ${r.issues.openHighOrCritical} of them high priority` : ""}.</p></section>`);

  const offWork = side("off");
  const otherWork = side("other");
  if (offWork || otherWork) add("offpage", "offpageWork", `<section><h2>The off-page work</h2><p class="sub">Links, articles, listings and press: work done away from your website, on other sites and on your Google profile.</p>${offWork}${otherWork ? `<h3>Other work</h3>${otherWork}` : ""}</section>`);
  if (r.links) {
    // FIX 16: links to the website and links to the Google listing are two tables, never one; a link planned for both is in each.
    const web = r.links.items.filter((l) => l.pointsTo !== "listing");
    const listing = r.links.items.filter((l) => l.pointsTo === "listing" || l.pointsTo === "both");
    const status = (l: { status: string }) => l.status.charAt(0).toUpperCase() + l.status.slice(1);
    if (!listing.length) {
      add("offpage", "links", `<section><h2>Links to your website</h2>${r.links.items.length ? table('<th>Site</th><th>Page linked</th><th>Link wording</th><th>Status</th>', r.links.items.map((l) => `<tr><td>${esc(l.vendor)}</td><td>${esc(pageName(l.target, { cap: true }))}</td><td>${esc(l.anchor)}</td><td>${esc(status(l))}</td></tr>`).join("")) : ""}</section>`);
    } else {
      add("offpage", "links", `${web.length ? `<section><h2>Links to your website</h2>${table('<th>Site</th><th>Page linked</th><th>Link wording</th><th>Status</th>', web.map((l) => `<tr><td>${esc(l.vendor)}</td><td>${esc(pageName(l.target, { cap: true }))}</td><td>${esc(l.anchor)}</td><td>${esc(status(l))}</td></tr>`).join(""))}</section>` : ""}<section><h2>Links to your Google listing</h2>${table('<th>Site</th><th>Link wording</th><th>Status</th>', listing.map((l) => `<tr><td>${esc(l.vendor)}</td><td>${esc(l.anchor)}</td><td>${esc(status(l))}</td></tr>`).join(""))}</section>`);
    }
  }
  if (r.pr) {
    add("offpage", "pr", `<section><h2>Press release</h2><p class="sub">Publication details come from saved evidence.</p>${table('<th>Release</th><th>Status</th>', r.pr.releases.map((p) => `<tr><td>${esc(p.headline)}</td><td>${esc(p.status.charAt(0).toUpperCase() + p.status.slice(1))}</td></tr>`).join(""))}</section>`);
  }
  if (r.authority) add("offpage", "authority", renderAuthorityHtml(r.authority));

  // --- your Google Business Profile, then showing up in AI search ---
  if (r.gbp) add("gbp", "gbp", renderGbpHtml(r.gbp, settingsOf(r.custom).fakeListings));
  // The older profile table (the shop next to the businesses it is compared with) is kept only when the review race is not there: it would say the same twice.
  if (r.local && !r.gbp?.businesses.length) for (const x of renderLocalSections(r.local)) if (x.group === "offpage") add("gbp", x.id, x.html);
  if (r.ai) add("ai", "ai", renderAiSearchHtml(r.ai, r.client.name, r.monthLabel));
  if (r.aiKeywords) add("ai", "aiKeywords", renderAiKeywordsHtml(r.aiKeywords));


  // --- what happens next ---
  if (r.goals) add("next", "goals", renderGoalsHtml(r.goals, { month: r.monthLabel, next: monthLabel(nextMonthOf(r.month)) }));
  if (r.next.items.length) {
    add("next", "next", `<section><h2>The next block of work, in order</h2><p class="sub">Planned for ${esc(r.next.monthLabel)}. Work still under way is described as under way: no results are promised here.</p><ol class="steps">${r.next.items.map((n) => `<li><b>${esc(P(n.title))}</b>${n.why ? ` ${esc(P(n.why))}` : ""}</li>`).join("")}</ol>${r.next.more ? `<p class="sub">And ${r.next.more} more.</p>` : ""}</section>`);
  }

  return sec;
}

/** All available numbers; values always come from evidence, labels are editable copy. */
export function reportStats(input: ClientReport) {
  const r=phoneReport(applySelection(input));
  const s = r.search;
  const gone = [...(r.custom?.hidden ?? []), ...(r.hidden ?? [])];
  const off = (...ids: string[]) => ids.some(id => gone.includes(id));
  const stats: { value: string; label: string; id?: string }[] = [];
  if (r.marketShare && !off("marketShare")) stats.push({value:`${r.marketShare.overall.share} of 100`,id:"visibility",label:"search visibility"});
  if (s && !off("search")) stats.push({ value: figure(s.totals.clicks), id: "clicks", label: "clicks from Google" });
  if (r.rankings && !off("rankings")) stats.push({ value: `${r.rankings.summary.googlePage1Now} of ${r.rankings.summary.tracked}`, id: "page1", label: "tracked searches on page 1 of Google" });
  const me = r.gbp?.businesses.find((b) => b.isYou);
  if (!suppressNewReviews(r.month) && me?.newReviews != null && !off("gbp")) stats.push({ value: String(me.newReviews), id: "reviews", label: "new Google reviews" });
  const aiCounted = aiTotalOf(r.ai?.platforms);
  if (aiCounted && !off("ai")) stats.push({ value: `${aiCounted.hits} of ${aiCounted.of}`, id: "ai", label: "AI answers that named you" });
  if (r.analytics?.leads && !off("analytics")) stats.push({ value: figure(r.analytics.leads.now), id: "leads", label: "leads from Google" });
  if (s && !off("search")) stats.push({ value: figure(s.totals.impressions), id: "impressions", label: "times you appeared in Google" });
  return stats;
}

/** One self-contained page: the Shop Positioner report, inline CSS, fonts and logos embedded, no scripts, no external files. */
export function legacyRenderReportHtml(r: ClientReport, brand: BrandSpec = SP_BRAND, automaticCopy = false): string {
  // What the page leaves out: the owner's toggle (`hidden`) and the client's preferences and this draft's edits (`custom.hidden`).
  const gone = [...new Set([...(r.custom?.hidden ?? []), ...(r.hidden ?? [])])];
  // Chart blocks: drawn from the numbers read when the report was built, placed after their section like a text block.
  const kpiBlocks = (r.custom?.kpis ?? []).filter(k=>Object.prototype.hasOwnProperty.call(METRICS,k.metric) && !/\b(?:links?|listings?|citations?|articles?|posts?|placements?|distribution network|publication copies|work|tasks?)\b/i.test(`${k.title??""} ${k.caption??""}`)).flatMap((k) => {
    const res = r.kpis?.find((x) => x.id === k.id);
    return res ? [{ id: k.id, title: k.title ?? "", text: "", after: k.after, html: renderKpiHtml(k, res, brand) }] : [];
  });
  const laid = layOut(legacyReportSections(r, brand), r.custom || gone.length || kpiBlocks.length ? { order: [], notes: {}, charts: { donut: true, bars: true }, ...r.custom, hidden: gone, blocks: [...(r.custom?.blocks ?? []), ...kpiBlocks] } : null);
  // The short version's numbers follow what was left out ("no link numbers").
  // --- the short version ---
  const stats = reportStats(r);
  const chosenStats = r.custom?.numberStrip ? r.custom.numberStrip.flatMap(id => stats.filter(x => x.id === id)) : stats.slice(0,4);
  const n = Math.min(r.headline.length, 5);
  const when = r.builtOn ? longDate(r.builtOn) : r.monthLabel;
  const subBits = [esc(when), r.client.domain ? esc(r.client.domain) : "", r.startedOn ? `SEO work began ${esc(longDate(r.startedOn))}` : "", r.preparedBy ? `prepared by ${esc(r.preparedBy)}` : ""].filter(Boolean);
  const html = renderBrandDoc({
    copyScopes: true,
    sharedGlossary: true,
    opening: "<!--report:note-->",
    title: `${r.client.name}, ${r.monthLabel} SEO report`,
    year: Number((r.builtOn ?? `${r.month}-01`).slice(0, 4)),
    cover: { eyebrow: COVER_EYEBROW, lines: [r.client.name, r.monthLabel], red: "SEO Report", sub: subBits.join(" &nbsp;&middot;&nbsp; ") },
    short: { title: `${COUNT_WORD[n] ?? String(n)} ${n === 1 ? "thing" : "things"} to know this month`, bullets: r.headline.map(bullet), stats: statRow(chosenStats) },
    sections: laid.sections,
    inOrder: laid.inOrder,
    ...(r.custom?.blocks.length ? { groups: [...KIT_GROUPS, CUSTOM_GROUP] } : {}),
    closing: { eyebrow: `{brand} &nbsp;&middot;&nbsp; ${esc(r.client.name)}`, line1: `${r.monthLabel} in review.`, line2: "Here is where you stand." },
  }, brand);
  const edited = automaticCopy ? html : reportCopy(html, r.custom?.clientContent ?? r.custom?.content, r.custom?.draftContent).html;
  const editorial = r.editorial ?? resolveEditorial();
  // Dedicated note/glossary controls keep their source and pinned placement
  // independent from generic section/copy ordering and hiding.
  const withNote = edited.replace("<!--report:note-->", noteHtml(editorial.note));
  const glossary = glossaryHtml(glossaryEntries(withNote, editorial));
  return clientPresentationHtml(workMonthHtml(clientWorkVolumeHtml(withNote.replace("</main>", `${glossary}</main>`))),r.startedOn,r.month,r.search?.period);
}

export const reportSections = v2Sections;
export const reportLeftOut = v2LeftOut;
export const renderReportHtml = renderV2;
/** Internal editor catalog only; never return as a client-facing report. */
export const renderReportCatalogHtml = renderV2CatalogHtml;
