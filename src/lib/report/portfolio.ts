// ---------------------------------------------------------------------------
// The CEO portfolio (docs/DATA-PLAN.md §6): every client's start against now, one line each, with totals (clicks gained, keywords on page 1, map
// coverage) and the playbook table across all clients.
//
// INTERNAL: it may name the agency and it is never sent to a client (it says so on every page). It reads only stored snapshots: each client's baseline
// against its newest monthly summary, so it is instant and its numbers are the frozen ones. A client with no baseline or no summary yet is listed, with
// what is missing, never with a made-up figure.
//
// Pure.
// ---------------------------------------------------------------------------

import { esc, monthLabel } from "./monthly.ts";
import { renderBrandDoc, type BrandSection } from "./brand/skin.ts";
import { kpi, statRow } from "./brand/parts.ts";
import { TO_CONFIRM } from "./brand/plain.ts";
import { trendRow, type PlaybookPattern } from "./year.ts";
import { matchedRanks, type Snapshot } from "./snapshot.ts";
import { formatMoney, type Money } from "../costs/model.ts";
import type { CostsSection } from "../costs/report.ts";

const r1 = (n: number) => Math.round(n * 10) / 10;
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const sgn = (n: number | null, suffix = "") => (n === null ? TO_CONFIRM : `${n > 0 ? "+" : ""}${r1(n)}${suffix}`);
const tone = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "good" : "bad");

export interface PortfolioRow {
  client: { id: string; name: string };
  startedOn: string | null;
  /** The month of the newest summary the "now" side comes from (yyyy-mm), or null. */
  nowMonth: string | null;
  /** Clicks from Google a day: the 28 days before the start, and the newest month. */
  clicksPerDay: { base: number | null; now: number | null };
  page1: { base: number | null; now: number | null; tracked: number | null };
  top3: { base: number | null; now: number | null };
  mapTop3: { base: number | null; now: number | null };
  aiNamed: { base: number | null; now: number | null };
  reviews: { base: number | null; now: number | null };
  /** Site issues as of the newest monthly summary (null: that summary was written before issues were kept). */
  issues?: { found: number; fixed: number; open: number; high: number } | null;
  /** What is missing for this client, in plain words ("no start date yet"), empty when both sides are stored. */
  missing: string[];
  /** The one line: start against now, in words. */
  line: string;
}

export function portfolioRow(client: { id: string; name: string }, startedOn: string | null, baseline: Snapshot | null, newest: Snapshot | null): PortfolioRow {
  const b = baseline ? trendRow(baseline, "start", "") : null;
  const n = newest ? trendRow(newest, newest.month ?? "", "") : null;
  const missing: string[] = [];
  if (!startedOn) missing.push("no start date yet");
  else if (!baseline) missing.push("starting point not written yet");
  if (!newest) missing.push("no monthly summary yet");
  const bits: string[] = [];
  if (b?.clicksPerDay != null && n?.clicksPerDay != null) bits.push(`clicks a day ${b.clicksPerDay} → ${n.clicksPerDay}`);
  // Page 1 and top 3 over the keywords checked both at the start and in the newest month: keywords added since aren't a rise.
  const ranks = matchedRanks(baseline?.rankings, newest?.rankings);
  if (ranks?.compared) bits.push(`page 1: ${ranks.base.page1} → ${ranks.now.page1} of ${ranks.compared}`);
  if (b?.mapTop3Share != null && n?.mapTop3Share != null) bits.push(`map top 3: ${b.mapTop3Share}% → ${n.mapTop3Share}%`);
  if (b?.reviews != null && n?.reviews != null) bits.push(`reviews ${b.reviews} → ${n.reviews}`);
  return {
    client,
    startedOn,
    nowMonth: newest?.month ?? null,
    clicksPerDay: { base: b?.clicksPerDay ?? null, now: n?.clicksPerDay ?? null },
    page1: ranks?.compared ? { base: ranks.base.page1, now: ranks.now.page1, tracked: ranks.compared } : { base: null, now: null, tracked: null },
    top3: ranks?.compared ? { base: ranks.base.top3, now: ranks.now.top3 } : { base: null, now: null },
    mapTop3: { base: b?.mapTop3Share ?? null, now: n?.mapTop3Share ?? null },
    aiNamed: { base: b?.aiNamedPct ?? null, now: n?.aiNamedPct ?? null },
    reviews: { base: b?.reviews ?? null, now: n?.reviews ?? null },
    issues: newest?.issues ? { found: newest.issues.totals.found, fixed: newest.issues.totals.fixed, open: newest.issues.totals.open, high: newest.issues.totals.openHighOrCritical } : null,
    missing,
    line: bits.length ? bits.join(" · ") : missing.join(", ") || "not enough stored to compare",
  };
}

export interface PortfolioTotals {
  /** Clients with both sides stored (the totals count only these). */
  compared: number;
  clients: number;
  /** Sum over compared clients of the change in clicks a day, times 30: roughly the clicks a month gained. */
  clicksPerMonthGained: number | null;
  page1: { base: number; now: number } | null;
  top3: { base: number; now: number } | null;
  /** Average share of map spots in the top 3, over compared clients that have it. */
  mapTop3: { base: number; now: number; clients: number } | null;
  reviewsGained: number | null;
}

export function portfolioTotals(rows: readonly PortfolioRow[]): PortfolioTotals {
  const both = (p: { base: number | null; now: number | null }) => p.base != null && p.now != null;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const click = rows.filter((r) => both(r.clicksPerDay));
  const p1 = rows.filter((r) => both(r.page1));
  const t3 = rows.filter((r) => both(r.top3));
  const map = rows.filter((r) => both(r.mapTop3));
  const rev = rows.filter((r) => both(r.reviews));
  return {
    compared: rows.filter((r) => !r.missing.length).length,
    clients: rows.length,
    clicksPerMonthGained: click.length ? Math.round(sum(click.map((r) => (r.clicksPerDay.now as number) - (r.clicksPerDay.base as number))) * 30) : null,
    page1: p1.length ? { base: sum(p1.map((r) => r.page1.base as number)), now: sum(p1.map((r) => r.page1.now as number)) } : null,
    top3: t3.length ? { base: sum(t3.map((r) => r.top3.base as number)), now: sum(t3.map((r) => r.top3.now as number)) } : null,
    mapTop3: map.length ? { base: Math.round(sum(map.map((r) => r.mapTop3.base as number)) / map.length), now: Math.round(sum(map.map((r) => r.mapTop3.now as number)) / map.length), clients: map.length } : null,
    reviewsGained: rev.length ? sum(rev.map((r) => (r.reviews.now as number) - (r.reviews.base as number))) : null,
  };
}

export interface PortfolioReport {
  version: 1;
  generatedOn: string;
  preparedBy?: string;
  rows: PortfolioRow[];
  totals: PortfolioTotals;
  patterns: PlaybookPattern[] | null;
  /** "Costs and savings" (docs/COSTS-PLAN.md §5): this month against last, by category, per client, money saved and the 12-month trend. Null when the costs store is not running. */
  costs: CostsSection | null;
}

export function buildPortfolio(o: { generatedOn: string; rows: readonly PortfolioRow[]; patterns?: readonly PlaybookPattern[] | null; preparedBy?: string; costs?: CostsSection | null }): PortfolioReport {
  const rows = [...o.rows].sort((a, b) => a.client.name.localeCompare(b.client.name));
  return { version: 1, generatedOn: o.generatedOn, ...(o.preparedBy ? { preparedBy: o.preparedBy } : {}), rows, totals: portfolioTotals(rows), patterns: o.patterns && o.patterns.length ? [...o.patterns] : null, costs: o.costs ?? null };
}

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const moneyWeight = (m: Money) => Object.values(m).reduce((a, b) => a + b, 0);

/** The month against the last, in words, per currency: "up $120 (12%) on September". */
function againstLast(c: CostsSection): string {
  const parts = Object.keys(c.change)
    .sort()
    .filter((cur) => c.change[cur].amount !== 0)
    .map((cur) => {
      const ch = c.change[cur];
      const word = ch.amount > 0 ? "up" : "down";
      return `${word} ${formatMoney({ [cur]: Math.abs(ch.amount) })}${ch.pct == null ? "" : ` (${Math.abs(Math.round(ch.pct))}%)`}`;
    });
  return parts.length ? `${parts.join(", ")} on ${monthName(c.previousMonth)}` : `the same as ${monthName(c.previousMonth)}`;
}

/** The "Costs and savings" section of the CEO report. Internal: it names vendors and clients. */
export function renderCostsSection(c: CostsSection): string {
  const peak = Math.max(0, ...c.trend.map((t) => moneyWeight(t.total)));
  const cats = c.byCategory.length ? `<div class="table-wrap"><table><thead><tr><th>Category</th><th class="n">${esc(monthName(c.month))}</th></tr></thead><tbody>${c.byCategory.map((x) => `<tr><td>${esc(x.label)}</td><td class="n">${esc(formatMoney(x.total))}</td></tr>`).join("")}</tbody></table></div>` : `<p class="sub">Nothing is on record for ${esc(monthName(c.month))} yet.</p>`;
  const perClient = c.perClient.length
    ? `<div class="table-wrap"><table><thead><tr><th>Client</th><th class="n">Its own costs</th><th class="n">Share of shared costs</th><th class="n">Total</th></tr></thead><tbody>${c.perClient.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${esc(formatMoney(x.own))}</td><td class="n">${esc(formatMoney(x.share))}</td><td class="n"><strong>${esc(formatMoney(x.total))}</strong></td></tr>`).join("")}</tbody></table></div><p class="sub">Shared costs (${esc(formatMoney(c.sharedTotal))} this month) are split evenly across the ${c.activeClients} active clients.</p>`
    : `<p class="sub">No active client to carry a cost this month.</p>`;
  const trend = `<div class="table-wrap"><table><thead><tr><th>Month</th><th class="n">Total</th><th></th></tr></thead><tbody>${c.trend.map((t) => `<tr><td>${esc(monthName(t.month))}</td><td class="n">${esc(formatMoney(t.total))}</td><td style="width:40%"><div class="bar" style="width:${peak ? Math.max(1, Math.round((moneyWeight(t.total) / peak) * 100)) : 0}%"></div></td></tr>`).join("")}</tbody></table></div>`;
  const saved = Object.keys(c.saved).length
    ? `<p><strong>${esc(c.savedText)}</strong> a month, against buying the tools these replace (${esc(formatMoney(Object.fromEntries(Object.entries(c.wouldCost).map(([k, v]) => [k, v.low]))))}–${esc(formatMoney(Object.fromEntries(Object.entries(c.wouldCost).map(([k, v]) => [k, v.high]))))} for them, less ${esc(formatMoney(c.spentOnMatching))} spent on the matching features).</p><p class="sub">A range, not an exact figure: the other tools' prices come from review sites${c.oldestCheckDays != null ? ` (the oldest was checked ${c.oldestCheckDays} days ago)` : ""} and change.</p>`
    : `<p class="sub">No comparison price is set, so nothing is saved against: add the tools you would otherwise buy on the Costs screen.</p>`;
  return `<section><h2>Costs and savings</h2><div class="kpis">${kpi(`Spent in ${monthName(c.month)}`, formatMoney(c.totals), c.partial ? "so far this month" : againstLast(c))}${kpi(`Last month (${monthName(c.previousMonth)})`, formatMoney(c.previousTotals), c.partial ? againstLast(c) : "")}${kpi("Measured by RankLens", formatMoney(c.measured), `${formatMoney(c.entered)} entered by hand`)}${kpi("Saved against other tools", c.savedText, "a range, not exact")}</div><h3>By category</h3>${cats}<h3>Cost per client</h3>${perClient}<h3>Money saved</h3>${saved}<h3>The last 12 months</h3>${trend}<p class="sub">${c.notes.map(esc).join(" ")}</p></section>`;
}

export function renderPortfolioHtml(r: PortfolioReport): string {
  const t = r.totals;
  const sec: BrandSection[] = [];
  const add = (group: string, html: string) => void (html && sec.push({ group, html }));
  const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const statsBoxes = [t.clicksPerMonthGained != null ? kpi("Clicks gained a month", sgn(t.clicksPerMonthGained), "change in clicks a day, times 30", tone(t.clicksPerMonthGained)) : "", t.page1 ? kpi("Keywords on page 1", `${t.page1.now}`, `was ${t.page1.base} at the starts`, tone(t.page1.now - t.page1.base)) : "", t.top3 ? kpi("Keywords in Google's top 3", `${t.top3.now}`, `was ${t.top3.base}`, tone(t.top3.now - t.top3.base)) : "", t.mapTop3 ? kpi("Map coverage", `${t.mapTop3.now}%`, `was ${t.mapTop3.base}% (average over ${t.mapTop3.clients} clients)`, tone(t.mapTop3.now - t.mapTop3.base)) : "", t.reviewsGained != null ? kpi("Google reviews gained", sgn(t.reviewsGained), "", tone(t.reviewsGained)) : ""].join("");
  add("totals", `<section><h2>Totals</h2><div class="kpis">${statsBoxes}</div><p class="sub">Source: each client's locked starting point against its newest frozen monthly summary. Clicks compare the 28 days before the start with the newest month, per day.</p></section>`);
  add("clients", `<section><h2>Every client</h2>${table('<th>Client</th><th>Since</th><th class="n">Clicks a day</th><th class="n">Page 1</th><th class="n">Map top 3</th><th class="n">AI named</th><th class="n">Reviews</th><th class="n">Site issues</th><th>Against</th>', r.rows
    .map((x) => {
      const cell = (p: { base: number | null; now: number | null }, suffix = "") => (p.base == null || p.now == null ? `<span class="tc">${TO_CONFIRM}</span>` : `<span class="was">${p.base}${suffix}</span> \u2192 <strong>${p.now}${suffix}</strong>`);
      // A client with no starting point or no summary has nothing to compare: one line saying what is missing, not a row of TO CONFIRM.
      if (!x.startedOn || !x.nowMonth) return `<tr><td>${esc(x.client.name)}</td><td>${x.startedOn ? esc(longDay(x.startedOn)) : '<span class="tc">' + TO_CONFIRM + "</span>"}</td><td colspan="7" class="was">Not compared yet${x.missing.length ? `: ${esc(x.missing.join(", "))}` : ""}</td></tr>`;
      return `<tr><td>${esc(x.client.name)}${x.missing.length ? `<div class="sub">${esc(x.missing.join(", "))}</div>` : ""}</td><td>${esc(longDay(x.startedOn))}</td><td class="n">${cell(x.clicksPerDay)}</td><td class="n">${x.page1.base == null || x.page1.now == null ? `<span class="tc">${TO_CONFIRM}</span>` : `<span class="was">${x.page1.base}</span> \u2192 <strong>${x.page1.now}</strong> of ${x.page1.tracked ?? "?"}`}</td><td class="n">${cell(x.mapTop3, "%")}</td><td class="n">${cell(x.aiNamed, "%")}</td><td class="n">${cell(x.reviews)}</td><td class="n">${x.issues ? `${x.issues.open} open${x.issues.high ? ` (${x.issues.high} high)` : ""}<div class="sub">${x.issues.fixed} of ${x.issues.found} fixed</div>` : `<span class="tc">${TO_CONFIRM}</span>`}</td><td>${esc(monthLabel(x.nowMonth))}</td></tr>`;
    })
    .join(""))}</section>`);
  if (r.costs) add("costs", renderCostsSection(r.costs));
  if (r.patterns?.length) add("worked", `<section><h2>What has worked best, across every client</h2><p class="sub">How often each kind of change was followed by a gain beyond the site's own trend. Patterns, not proof: other things change at the same time.</p>${table('<th>Kind of change</th><th class="n">Measured</th><th class="n">Followed by a gain</th><th>Typical gain</th>', r.patterns.map((p) => `<tr><td>${esc(p.label)}</td><td class="n">${p.measured}</td><td class="n">${p.gains} of ${p.measured}</td>${p.typical ? `<td>${esc(p.typical)}</td>` : `<td class="tc">${TO_CONFIRM}</td>`}</tr>`).join(""))}</section>`);
  else add("worked", `<section class="notes"><h2>What has worked best</h2><p class="sub">The playbook table has no kind of change with enough measured results to say anything yet. It fills in as changes are logged and measured.</p></section>`);
  const subBits = [esc(longDay(r.generatedOn)), r.preparedBy ? `prepared by ${esc(r.preparedBy)}` : "", "internal, never sent to a client"].filter(Boolean);
  return renderBrandDoc({
    title: "Portfolio, start against now",
    year: Number(r.generatedOn.slice(0, 4)),
    cover: { eyebrow: "Shop Positioner &nbsp;&middot;&nbsp; Internal Report", lines: ["Portfolio", "Start against now"], red: "Internal", sub: subBits.join(" &nbsp;&middot;&nbsp; ") },
    short: { eyebrow: "Internal \u00b7 not for clients", title: "Every client at a glance", bullets: [`<li><b>${t.compared} of ${t.clients} clients have a starting point and a monthly summary to compare.</b> <span>The totals count only those.</span></li>`], stats: statRow([]) },
    sections: sec,
    groups: [{ key: "totals", label: "Totals" }, { key: "clients", label: "Every client" }, { key: "costs", label: "Costs and savings" }, { key: "worked", label: "What has worked best" }],
    closing: { eyebrow: "Shop Positioner &nbsp;&middot;&nbsp; Internal", line1: "Built from frozen numbers.", line2: "Never sent to a client.", note: "Built from each client's starting point and monthly summaries; a client missing either is listed with what is missing." },
  });
}
