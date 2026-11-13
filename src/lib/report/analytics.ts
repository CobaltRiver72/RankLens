// Visits and leads from Google (Google Analytics) in the monthly client report (docs/GA4-PLAN.md F10): the month against the month before,
// and the pages that brought the leads. Pure. The numbers are read, never worked out here: visits, the share that stayed, leads and leads per
// visit come from the server's one set of formulas (src/lib/ga4/numbers.ts) inside each SnapGa4; the only arithmetic is the change against
// the month before, through `changeRatio`.
//
// Written for a shop owner: "visits from Google", "stayed", "leads" — never "sessions" or "key events". A client without Analytics has no
// part at all (the report is exactly what it was before).

import { changeRatio } from "../ga4/numbers.ts";
import type { SnapGa4 } from "./snapshot.ts";
import { esc, kpi } from "./brand/parts.ts";
import { pageName } from "./brand/plain.ts";
import { leadSources, type LeadSourceRow } from "./leadPages.ts";
import { pageLabels } from "./pageUrl.ts";

export interface AnalyticsInput {
  /** The report's month. */
  month: SnapGa4;
  /** The month before, when Analytics covers it too. */
  previous: SnapGa4 | null;
}

/** One figure this month, last month's, and the change (percent, one decimal; null with nothing to compare with). */
export interface AnalyticsFigure {
  now: number;
  prev: number | null;
  changePct: number | null;
}
export interface AnalyticsPart {
  period: { start: string; end: string };
  previousPeriod: { start: string; end: string } | null;
  visits: AnalyticsFigure;
  /** 0–1: the share of visits that stayed and looked around. */
  stayed: AnalyticsFigure;
  /** Absent when no events count as leads for this client: leads are then not counted, and the report does not say 0. */
  leads: AnalyticsFigure | null;
  /** Leads per visit; null when leads are unconfigured or this period has no Google visits. */
  leadRate: AnalyticsFigure | null;
  /** Pages that brought leads (landing page of the visit); "Form sent" holds leads with no real landing page. See leadPages.ts. */
  topPages: LeadSourceRow[];
  /** Some days of the month are approximate (Google folded, sampled or withheld some rows). */
  approx: boolean;
  timeZone?: string | null; leadEvents?: string[]; comparisonBasis?: string; dailyChange?: {visits:number|null;leads:number|null};
}

const days = (p: { start: string; end: string }) => Math.round((Date.parse(`${p.end}T00:00:00Z`) - Date.parse(`${p.start}T00:00:00Z`)) / 86_400_000) + 1;
const pct1 = (frac: number | null) => (frac == null ? null : Math.round(frac * 1000) / 10);

/** The part of the report, or null when the month has no visits to talk about. */
export function buildAnalytics(a: AnalyticsInput | null | undefined): AnalyticsPart | null {
  if (!a?.month) return null;
  const m = a.month;
  const p = a.previous && a.previous.timeZone===m.timeZone && JSON.stringify(a.previous.leadEvents)===JSON.stringify(m.leadEvents) ? a.previous : null;
  // Last month's figure scaled to this month's days (31 days against 30 is not a rise), as the Search Console part does.
  const k = p ? days(m.period) / days(p.period) : 1;
  const fig = (now: number, prev: number | null, scale: boolean): AnalyticsFigure => ({ now, prev, changePct: prev == null ? null : pct1(changeRatio(scale ? prev * k : prev, now)) });
  const counted = m.leadEvents.length > 0;
  return {
    period: m.period, timeZone:m.timeZone, leadEvents:m.leadEvents, comparisonBasis:"monthly totals", dailyChange:{visits:p?pct1(changeRatio(p.google.visits*k,m.google.visits)):null,leads:p&&counted?pct1(changeRatio(p.google.leads*k,m.google.leads)):null},
    previousPeriod: p ? p.period : null,
    visits: fig(m.google.visits, p?.google.visits ?? null, false),
    stayed: fig(m.google.stayed, p?.google.stayed ?? null, false),
    leads: counted ? fig(m.google.leads, p && p.leadEvents.length ? p.google.leads : null, false) : null,
    leadRate: counted && m.google.visits > 0 ? fig(m.google.leadRate, p && p.leadEvents.length && p.google.visits > 0 ? p.google.leadRate : null, false) : null,
    topPages: counted ? leadSources(m.topPages) : [],
    approx: (m.approxDays ?? 0) > 0,
  };
}

/** The lines this part offers the report's opening, with a weight like the others (monthly.ts). */
export function analyticsHeadline(a: AnalyticsPart, monthLabel: string): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  const fmt = (n: number) => n.toLocaleString("en-US");
  if (a.leads && a.leads.now > 0) {
    out.push({ s: 70, t: `${fmt(a.leads.now)} lead${a.leads.now === 1 ? "" : "s"} from Google in ${monthLabel}${a.leads.prev != null ? ` (${fmt(a.leads.prev)} the month before)` : ""}.` });
  } else if (a.visits.changePct != null && a.visits.changePct >= 10) {
    out.push({ s: 50, t: `Visits from Google rose ${a.visits.changePct}% to ${fmt(a.visits.now)}.` });
  }
  return out;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const rate = (r: number) => `${Math.round(r * (r >= 0.1 ? 100 : 1000)) / (r >= 0.1 ? 1 : 10)}%`;
const sgn = (n: number | null) => (n === null ? "" : `${n > 0 ? "+" : ""}${n}% vs last month`);
const tone = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "good" : "bad");

/** The report's section. */
export function renderAnalyticsHtml(a: AnalyticsPart): string {
  const kp = [
    kpi("Visits from Google", fmt(a.visits.now), sgn(a.visits.changePct), tone(a.visits.changePct)),
    kpi("Stayed and looked around", rate(a.stayed.now), a.stayed.prev != null ? `${rate(a.stayed.prev)} last month` : ""),
    ...(a.leads ? [kpi("Leads", fmt(a.leads.now), sgn(a.leads.changePct), tone(a.leads.changePct))] : []),
    ...(a.leadRate ? [kpi("Leads per visit", rate(a.leadRate.now), a.leadRate.prev != null ? `${rate(a.leadRate.prev)} last month` : "")] : []),
  ];
  return `<section><h2>Visits and leads from Google</h2><p class="sub">People who came to the site from a Google search, and what they did next: ${esc(a.period.start)} to ${esc(a.period.end)}.${a.leads ? " A lead is a phone call, a form or a booking made from a visit." : ""}</p>
<div class="kpis">${kp.join("")}</div>
${a.topPages.length ? `<h3>Pages that brought the leads</h3><div class="table-wrap"><table><thead><tr><th>Page</th><th class="n">Visits</th><th class="n">Leads</th></tr></thead><tbody>${(() => { const names = pageLabels(a.topPages.map((x) => x.page), (pg) => pageName(pg, { cap: true })); return a.topPages.map((p, i) => `<tr><td>${esc(p.label ?? names[i])}</td><td class="n">${p.visits == null ? "–" : fmt(p.visits)}</td><td class="n good">${fmt(p.leads)}</td></tr>`).join(""); })()}</tbody></table></div>` : ""}
${a.approx ? `<p class="sub">Some days this month are approximate (Google did not give every detail), so read these numbers as close, not exact.</p>` : ""}</section>`;
}
