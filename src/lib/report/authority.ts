// ---------------------------------------------------------------------------
// The client report's "Authority and traffic" section (docs/COMPETITOR-RESEARCH.md): the client's Domain Rating (or DataForSEO's own rank) and its
// estimated organic traffic, now and a year ago, beside each chosen competitor's. From what the research store holds (the owner's paid reads of
// Ahrefs or DataForSEO, stored dated); nothing is read or bought for the report. Left out when nothing is stored for the client. Pure.
// Nothing is invented: a site with no stored months is not listed, a figure a source did not give is "—", the source and the date of the last read
// are said, and the traffic figure is called an estimate.
// ---------------------------------------------------------------------------

import { buildSeries, change, metricValue, type AuthorityRow } from "../research/authority.ts";
import { TO_CONFIRM } from "./brand/plain.ts";

export interface AuthoritySite {
  domain: string;
  /** the client's own site */
  isClient: boolean;
  source: string;
  /** "Domain Rating" (Ahrefs) or "DataForSEO rank" */
  measure: string;
  /** the month the figures are for (yyyy-mm) */
  latestMonth: string;
  authority: number | null;
  authorityBefore: number | null;
  authorityChange: number | null;
  traffic: number | null;
  trafficBefore: number | null;
  trafficChange: number | null;
  /** the month "earlier" is from: a year before when stored, else the first month stored */
  since: string;
}
export interface AuthorityReportPart {
  /** the day of the newest read behind the figures (yyyy-mm-dd) */
  asOf: string | null;
  sites: AuthoritySite[];
}

/** What GET /api/research/authority answers (the parts this reads). */
export interface AuthorityViewLike {
  domain: string | null;
  competitors: readonly string[];
  rows: readonly AuthorityRow[];
  reads?: readonly { domain: string; at: number; status?: string }[];
  switch?: { source?: string | null };
}

/** The part for a report month: only months up to it count, so a rebuilt older report does not read the future. Null when the client has nothing stored. */
export function buildAuthorityPart(view: AuthorityViewLike | null | undefined, month: string): AuthorityReportPart | null {
  if (!view?.domain) return null;
  const rows = view.rows.filter((r) => r.month <= month);
  const series = buildSeries({ client: view.domain, competitors: view.competitors, rows, prefer: view.switch?.source ?? null });
  const sites: AuthoritySite[] = [];
  for (const s of series) {
    if (!s.source || !s.last) continue;
    const a = change(s, "authority", 12);
    const t = change(s, "traffic", 12);
    if (a.now == null && t.now == null) continue;
    // "Earlier" must be an earlier month: with only the latest month in the year's window there is nothing to compare.
    const since = a.since ?? t.since ?? s.last.month;
    const earlier = s.points.length > 1 && since < s.last.month;
    const tChange = earlier ? t.delta : null;
    sites.push({
      domain: s.domain,
      isClient: s.role === "client",
      source: s.source,
      measure: s.authorityLabel,
      latestMonth: s.last.month,
      authority: metricValue(s.last, "authority"),
      authorityBefore: earlier ? a.before : null,
      authorityChange: earlier ? a.delta : null,
      traffic: s.last.orgTraffic ?? null,
      trafficBefore: earlier ? t.before : null,
      trafficChange: tChange,
      since,
    });
  }
  // The client first: a report with only competitors would not be about the client.
  if (!sites.some((x) => x.isClient)) return null;
  const domains = new Set(sites.map((x) => x.domain));
  const at = Math.max(0, ...(view.reads ?? []).filter((r) => r.status !== "failed" && domains.has(r.domain)).map((r) => r.at));
  return { asOf: at ? new Date(at).toISOString().slice(0, 10) : null, sites };
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const fmt = (n: number) => n.toLocaleString("en-US");
const roundTo = (n: number) => fmt(Math.round(n * 10) / 10);
const delta = (n: number | null) => (n == null ? null : n === 0 ? "no change" : `${n > 0 ? "+" : "\u2212"}${fmt(Math.abs(Math.round(n * 10) / 10))}`);
const cls = (n: number | null) => (n == null || n === 0 ? "" : n > 0 ? "good" : "bad");
const monthName = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
};

/**
 * The section, in the report's plain voice: the third-party score is a "site strength score" with one sentence saying what it is, the tools are not
 * named, and a figure we do not have is TO CONFIRM (for a competitor, whose figure a tool did not give, "Not available").
 */
export function renderAuthorityHtml(a: AuthorityReportPart): string {
  const client = a.sites.find((x) => x.isClient)!;
  const dated = a.asOf ? `, last read on ${esc(a.asOf)}` : "";
  const cellFor = (x: AuthoritySite, v: string | null, extra = "") => (v == null ? (x.isClient ? `<td class="n tc">${TO_CONFIRM}</td>` : `<td class="n was">Not available</td>`) : `<td class="n${extra ? ` ${extra}` : ""}">${esc(v)}</td>`);
  const rows = a.sites
    .map((x) => {
      const tag = x.measure !== client.measure ? ` <span class="tag">different scale</span>` : "";
      return `<tr><td>${x.isClient ? "<strong>This site</strong> " : ""}${esc(x.domain)}${tag}</td>${cellFor(x, x.authority == null ? null : roundTo(x.authority))}<td class="n was">${x.authorityBefore == null ? (x.isClient ? `<span class="tc">${TO_CONFIRM}</span>` : "Not available") : roundTo(x.authorityBefore)}<div class="sub">${esc(monthName(x.since))}</div></td>${cellFor(x, delta(x.authorityChange), cls(x.authorityChange))}${cellFor(x, x.traffic == null ? null : roundTo(x.traffic))}${cellFor(x, x.trafficBefore == null ? null : roundTo(x.trafficBefore))}${cellFor(x, delta(x.trafficChange), cls(x.trafficChange))}</tr>`;
    })
    .join("");
  return `<section><h2>How strong the site looks, next to the competition</h2><p class="sub">How strong ${esc(client.domain)} looks next to the sites it is compared with, and how many visits from Google search each is estimated to get, now against an earlier month${dated}. The strength score runs from 0 to 100, higher is stronger. Both figures are estimates from an outside tool, not this site's own numbers, and move a little from month to month.</p><div class="table-wrap"><table><thead><tr><th>Site</th><th class="n">Strength score</th><th class="n">Earlier</th><th class="n">Change</th><th class="n">Visits a month (est.)</th><th class="n">Earlier</th><th class="n">Change</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
