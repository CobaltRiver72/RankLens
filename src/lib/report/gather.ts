// Gathers what a monthly client report needs (monthly.ts) from the two places it
// lives — the lifetime Search Console store (through three small readers the
// caller supplies: the app's fetch, the MCP's gsc client) and the vault's tables —
// so the app and the MCP build the same report from the same numbers.

import type { LinkPlanItem, PrRelease } from "../db.ts";
import type { SyndicationRecord } from "../pr/syndicationRows.ts";
import { covers, type UsableRange } from "../gsc/coverage.ts";
import type { Issue } from "../issues/model.ts";
import type { IssueEvent } from "../issues/history.ts";
import { buildIssuesMonth, isClientIssue } from "../issues/month.ts";
import type { WorkVerdict } from "../work/results.ts";
import type { ReportLocalInput } from "./local.ts";
import { monthLabel, prevMonth, reportPeriods, type GscPart, type PageRow, type QueryRow, type ReportInput, type ReportIssue, type ReportWork, type Totals, yearAgo, monthRange } from "./monthly.ts";

export interface GscReaders {
  summary(start: string, end: string): Promise<{ clicks: number; impressions: number; ctr: number; position: number | null }>;
  pages(start: string, end: string): Promise<PageRow[]>;
  queries(start: string, end: string): Promise<QueryRow[]>;
}

export interface ReportTables {
  workItem?: readonly (ReportWork & { projectId: string })[];
  linkPlanItem?: readonly LinkPlanItem[];
  prRelease?: readonly PrRelease[];
  syndication?: readonly SyndicationRecord[];
  issue?: readonly (ReportIssue & { projectId: string })[];
  /** The issue register's history (server/historyStore.mjs): every status change, dated. Without it the month's list reads each issue's own dates. */
  issueEvents?: readonly IssueEvent[];
}

const totalsOf = (s: { clicks: number; impressions: number; ctr: number; position: number | null }): Totals => ({ clicks: s.clicks, impressions: s.impressions, ctr: s.ctr, position: s.position === null || s.position === 0 ? null : Math.round(s.position * 10) / 10 });
/** A summary with no stored days has nothing in it: that is "no data", not a month of zeros. */
const hasData = (t: Totals) => t.clicks > 0 || t.impressions > 0;

export async function gatherReport(o: {
  client: { id: string; name: string; domain?: string; cities?: string[]; knownQueryAreas?: string[] };
  month: string;
  today: string;
  preparedBy?: string;
  readers: GscReaders | null;
  gscNote?: string;
  tables: ReportTables;
  workNotes?: ReportInput["workNotes"];
  /** The AI visibility part for the month (src/lib/ai/report.ts), from the server's AI store. Absent: no section. */
  ai?: ReportInput["ai"];
  /** Rankings (start of the month against the end) and notable changes in Google's results, from the market store (server/reportData.mjs). */
  rankings?: ReportInput["rankings"];
  /** The client's Domain Rating and traffic against its competitors (src/lib/report/authority.ts buildAuthorityPart), from the research store. Left out: no section. */
  authority?: ReportInput["authority"];
  market?: ReportInput["market"];
  /** The Business Profile against the top 3 (src/lib/report/gbpPart.ts). Left out: no section. */
  gbp?: ReportInput["gbp"];
  /** AI answers for the tracked searches (src/lib/report/aiSearch.ts). Left out: no section. */
  aiKeywords?: ReportInput["aiKeywords"];
  /** How much of each market the client holds (src/lib/report/marketShare.ts buildMarketShare), from the stored snapshots. Left out: no section. */
  marketShare?: ReportInput["marketShare"];
  /** Parts the owner took out of this report. */
  hidden?: ReportInput["hidden"];
  /** Visits and leads from Google for the month and the month before (server: /api/ga4/screens/snapshot). Left out for a client without Analytics. */
  analytics?: ReportInput["analytics"];
  analyticsNote?: string;
  /** The days the stored, synced history covers (lib/gsc/coverage.ts). Without it, no traffic numbers. */
  range?: UsableRange;
  /** The map grid, Business Profile, AI answers and Google pictures (lib/report/local.ts readLocalInput). Left out: no local sections. */
  local?: ReportLocalInput;
  /** "What Google did after" the month's earlier fixes, by issue id (src/lib/issues/month.ts issueAsWork, read with src/lib/work/results.ts). */
  issueAfter?: Record<string, { verdict: WorkVerdict; note: string }>;
}): Promise<ReportInput> {
  const { client, month, today, tables } = o;
  const mine = <T extends { projectId: string }>(rows: readonly T[] | undefined) => (rows ?? []).filter((r) => r.projectId === client.id);
  let gsc: GscPart | null = null;
  let gscNote = o.gscNote;
  if (o.readers && o.range && !o.range.ok) {
    gscNote = o.range.reason;
  } else if (o.readers) {
    const p = reportPeriods(month, today);
    if (p.period && o.range?.ok && !covers(o.range, p.period.start, p.period.end)) {
      gscNote = `The stored Search Console history doesn't fully cover ${monthLabel(month)} (stored ${o.range.from} to ${o.range.to}), so the report shows no traffic numbers rather than partial ones.`;
    } else if (!p.period) {
      gscNote = `No settled Search Console days are available yet for ${monthLabel(month)} (Google reports with a delay of about 3 days).`;
    } else {
      const [nowRaw, prevRaw, yoyRaw] = await Promise.all([
        o.readers.summary(p.period.start, p.period.end),
        o.readers.summary(p.prevPeriod.start, p.prevPeriod.end),
        o.readers.summary(p.yoyPeriod.start, p.yoyPeriod.end),
      ]);
      const now = totalsOf(nowRaw);
      const prev = totalsOf(prevRaw);
      const yoy = totalsOf(yoyRaw);
      if (!hasData(now)) {
        gscNote = `Search Console has no stored data for ${client.name} in ${month}${gscNote ? ` (${gscNote})` : ""}.`;
      } else {
        // A comparison only against a period the stored history wholly covers: a half-stored month would read as a rise.
        const prevCovered = !o.range?.ok || covers(o.range, p.prevPeriod.start, p.prevPeriod.end);
        const yoyCovered = !o.range?.ok || covers(o.range, p.yoyPeriod.start, p.yoyPeriod.end);
        const hasPrev = hasData(prev) && prevCovered;
        const [pagesNow, queriesNow, pagesPrev, queriesPrev] = await Promise.all([
          o.readers.pages(p.period.start, p.period.end),
          o.readers.queries(p.period.start, p.period.end),
          hasPrev ? o.readers.pages(p.prevPeriod.start, p.prevPeriod.end) : Promise.resolve([]),
          hasPrev ? o.readers.queries(p.prevPeriod.start, p.prevPeriod.end) : Promise.resolve([]),
        ]);
        gsc = {
          period: p.period,
          prevPeriod: p.prevPeriod,
          yoyPeriod: p.yoyPeriod,
          totals: now,
          prevTotals: hasPrev ? prev : null,
          yoyTotals: hasData(yoy) && yoyCovered ? yoy : null,
          pagesNow,
          pagesPrev,
          queriesNow,
          queriesPrev,
        };
      }
    }
  }
  // A crawl's "notice" and the firewall-blocked rule (LinkMap) are left out of what a client reads and counts.
  const issueRows = mine(tables.issue).filter((i) => isClientIssue(i as { lmSeverity?: string; rule?: string }));
  const issues = issueRows.map((i) => ({ status: i.status, severity: i.severity, firstSeen: i.firstSeen }));
  // The month's issues: found, fixed (by the issue's own fixed day, else its history), still open at month end, set aside, and what Google did after.
  const issuesMonth = issueRows.length ? buildIssuesMonth({ issues: issueRows as unknown as Issue[], events: (tables.issueEvents ?? []).filter((e) => e.client === client.id), month, after: o.issueAfter }) : null;
  return {
    client,
    month,
    today,
    ...(o.preparedBy ? { preparedBy: o.preparedBy } : {}),
    gsc,
    ...(gscNote ? { gscNote } : {}),
    work: mine(tables.workItem),
    ...(o.workNotes ? { workNotes: o.workNotes } : {}),
    ...(o.ai ? { ai: o.ai } : {}),
    ...(o.rankings ? { rankings: o.rankings } : {}),
    ...(o.authority ? { authority: o.authority } : {}),
    ...(o.market?.length ? { market: o.market } : {}),
    ...(o.gbp ? { gbp: o.gbp } : {}),
    ...(o.aiKeywords ? { aiKeywords: o.aiKeywords } : {}),
    ...(o.marketShare ? { marketShare: o.marketShare } : {}),
    ...(o.hidden?.length ? { hidden: o.hidden } : {}),
    links: mine(tables.linkPlanItem),
    prReleases: mine(tables.prRelease),
    syndication: mine(tables.syndication),
    issues,
    ...(issuesMonth ? { issuesMonth } : {}),
    ...(o.local ? { local: o.local } : {}),
    ...(o.analytics ? { analytics: o.analytics } : {}),
    ...(o.analyticsNote ? { analyticsNote: o.analyticsNote } : {}),
  };
}

export { monthRange, prevMonth, yearAgo };
