// Gathers what a monthly client report needs (monthly.ts) from the two places it
// lives — the lifetime Search Console store (through three small readers the
// caller supplies: the app's fetch, the MCP's gsc client) and the vault's tables —
// so the app and the MCP build the same report from the same numbers.

import type { LinkPlanItem, PrRelease } from "../db.ts";
import type { SyndicationRecord } from "../pr/syndicationRows.ts";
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
  issue?: readonly (ReportIssue & { projectId: string; fixedOn?: string; updatedAt?: number })[];
}

const totalsOf = (s: { clicks: number; impressions: number; ctr: number; position: number | null }): Totals => ({ clicks: s.clicks, impressions: s.impressions, ctr: s.ctr, position: s.position === null || s.position === 0 ? null : Math.round(s.position * 10) / 10 });
/** A summary with no stored days has nothing in it: that is "no data", not a month of zeros. */
const hasData = (t: Totals) => t.clicks > 0 || t.impressions > 0;

export async function gatherReport(o: {
  client: { id: string; name: string; domain?: string };
  month: string;
  today: string;
  preparedBy?: string;
  readers: GscReaders | null;
  gscNote?: string;
  tables: ReportTables;
  workNotes?: ReportInput["workNotes"];
}): Promise<ReportInput> {
  const { client, month, today, tables } = o;
  const mine = <T extends { projectId: string }>(rows: readonly T[] | undefined) => (rows ?? []).filter((r) => r.projectId === client.id);
  let gsc: GscPart | null = null;
  let gscNote = o.gscNote;
  if (o.readers) {
    const p = reportPeriods(month, today);
    if (!p.period) {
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
        const hasPrev = hasData(prev);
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
          yoyTotals: hasData(yoy) ? yoy : null,
          pagesNow,
          pagesPrev,
          queriesNow,
          queriesPrev,
        };
      }
    }
  }
  const issues = mine(tables.issue).map((i) => ({ status: i.status, severity: i.severity, firstSeen: i.firstSeen, fixedOn: i.fixedOn ?? (i.status === "fixed" && i.updatedAt ? new Date(i.updatedAt).toISOString().slice(0, 10) : undefined) }));
  return {
    client,
    month,
    today,
    ...(o.preparedBy ? { preparedBy: o.preparedBy } : {}),
    gsc,
    ...(gscNote ? { gscNote } : {}),
    work: mine(tables.workItem),
    ...(o.workNotes ? { workNotes: o.workNotes } : {}),
    links: mine(tables.linkPlanItem),
    prReleases: mine(tables.prRelease),
    syndication: mine(tables.syndication),
    issues,
  };
}

export { monthRange, prevMonth, yearAgo };
