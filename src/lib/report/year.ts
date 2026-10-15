// ---------------------------------------------------------------------------
// "Year in review" (docs/DATA-PLAN.md §6): a client's monthly frozen summaries as trends, the biggest wins, what worked best for the client, and room for
// next year's plan. It reads ONLY stored snapshots (the baseline and the monthly summaries), never today's live numbers, so it never shifts when a
// matching rule changes. It can only be complete after 12 months: until then it says how many months it covers.
//
// "What worked best" comes from the playbook table (patterns across every client: how often a kind of change was followed by a gain beyond the site's own
// trend). It is labelled as patterns, not proof. When no pattern has enough measured changes to say anything, that section is left out.
//
// Pure. The agency's name is never in it unless the caller passes `preparedBy`; "disavow" never is.
// ---------------------------------------------------------------------------

import { esc, REPORT_CSS, monthLabel } from "./monthly.ts";
import { matchedRanks, sameScanGrid, type Snapshot } from "./snapshot.ts";

const fmt = (n: number) => n.toLocaleString("en-US");
const r1 = (n: number) => Math.round(n * 10) / 10;
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const daysIn = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

/** One month (or the starting point) as a row of trend figures. Null where the snapshot holds nothing for it. */
export interface TrendRow {
  /** yyyy-mm for a month; "start" for the baseline. */
  key: string;
  label: string;
  clicksPerDay: number | null;
  impressionsPerDay: number | null;
  tracked: number | null;
  page1: number | null;
  top3: number | null;
  mapTop3Share: number | null;
  aiNamedPct: number | null;
  reviews: number | null;
  rating: number | null;
  referringDomains: number | null;
  workDone: number | null;
  /** Site issues found, fixed and still open as of that month (null: the snapshot was written before issues were kept). */
  issuesFound?: number | null;
  issuesFixed?: number | null;
  issuesOpen?: number | null;
}

/**
 * One snapshot's figures. With `against` (the snapshot the keywords were first read in), page 1 and top 3 count only the keywords read in both,
 * and `tracked` is how many that is: keywords added later don't read as a rise.
 */
export function trendRow(s: Snapshot, key: string, label: string, against?: Snapshot | null): TrendRow {
  // The average is over one family of grids: RankLens's own scans when there are any, else the imported ones (never both in one number).
  const scored = (s.mapGrid?.scans ?? []).filter((x) => x.shareTop3 != null);
  const grid = scored.some((x) => !x.source) ? scored.filter((x) => !x.source) : scored;
  const days = s.search ? daysIn(s.search.period.start, s.search.period.end) : 0;
  const m = against === undefined ? undefined : matchedRanks(against?.rankings, s.rankings);
  const ranks = m === undefined ? { tracked: s.rankings?.tracked ?? null, page1: s.rankings?.googlePage1 ?? null, top3: s.rankings?.googleTop3 ?? null } : m?.compared ? { tracked: m.compared, page1: m.now.page1, top3: m.now.top3 } : { tracked: null, page1: null, top3: null };
  return {
    key,
    label,
    clicksPerDay: s.search && days ? r1(s.search.clicks / days) : null,
    impressionsPerDay: s.search && days ? r1(s.search.impressions / days) : null,
    ...ranks,
    mapTop3Share: grid.length ? Math.round(grid.reduce((n, x) => n + (x.shareTop3 as number), 0) / grid.length) : null,
    aiNamedPct: s.ai?.named.of ? Math.round((s.ai.named.hits / s.ai.named.of) * 100) : null,
    reviews: s.gbp?.reviews ?? null,
    rating: s.gbp?.rating ?? null,
    referringDomains: s.links?.referringDomains ?? null,
    workDone: s.work?.doneToDate ?? null,
    issuesFound: s.issues === undefined ? null : (s.issues?.totals.found ?? 0),
    issuesFixed: s.issues === undefined ? null : (s.issues?.totals.fixed ?? 0),
    issuesOpen: s.issues === undefined ? null : (s.issues?.totals.open ?? 0),
  };
}

export interface Win {
  text: string;
  /** Where the numbers come from and which days. */
  source: string;
}

/** The biggest improvements between the starting point (or the first month) and the newest month: only gains, only from stored numbers. */
export function biggestWins(first: Snapshot | null, newest: Snapshot | null, best: { month: string; snap: Snapshot } | null, startLabel: string): Win[] {
  if (!first || !newest || first === newest) return [];
  const wins: { score: number; w: Win }[] = [];
  // Keywords: the biggest climbs, and any that reached page 1 or the top 3.
  if (first.rankings && newest.rankings) {
    const now = new Map(newest.rankings.keywords.map((k) => [`${k.keyword}|${k.location ?? ""}`, k]));
    for (const k of first.rankings.keywords) {
      const n = now.get(`${k.keyword}|${k.location ?? ""}`);
      if (!n || n.google.pos == null) continue;
      const a = k.google.pos;
      const top3 = n.google.pos <= 3 && (a == null || a > 3);
      const p1 = n.google.pos <= 10 && (a == null || a > 10);
      const gain = a == null ? 0 : a - n.google.pos;
      if (!top3 && !p1 && gain < 5) continue;
      wins.push({
        score: (top3 ? 300 : p1 ? 200 : 100) + gain,
        w: {
          text: `“${k.keyword}” went from ${a == null ? "outside the results read" : `#${a}`} to #${n.google.pos} on Google${top3 ? ", into the top 3" : p1 ? ", onto page 1" : ""}.`,
          source: `Google rank checks, ${k.google.day ?? first.asOf} and ${n.google.day ?? newest.asOf}`,
        },
      });
    }
  }
  // Clicks: the best month against the 28 days before the start.
  if (first.search && best?.snap.search) {
    const a = trendRow(first, "a", "").clicksPerDay;
    const b = trendRow(best.snap, "b", "").clicksPerDay;
    if (a != null && b != null && b > a && a > 0) wins.push({ score: 250 + Math.min(100, Math.round(((b - a) / a) * 100)), w: { text: `Clicks from Google a day rose from ${a} (${startLabel}) to ${b} in ${monthLabel(best.month)}, the best month so far.`, source: "Google Search Console" } });
  }
  // Map: keywords whose share of the top 3 rose by 10 points or more.
  if (first.mapGrid && newest.mapGrid) {
    const now = new Map(newest.mapGrid.scans.map((s) => [s.keyword, s]));
    for (const s of first.mapGrid.scans) {
      const n = now.get(s.keyword);
      if (!n || s.shareTop3 == null || n.shareTop3 == null || !sameScanGrid(s, n) || n.shareTop3 - s.shareTop3 < 10) continue;
      wins.push({ score: 150 + (n.shareTop3 - s.shareTop3), w: { text: `On the map, “${s.keyword}”: the shop is in the top 3 at ${n.shareTop3}% of the spots around it, up from ${s.shareTop3}%.`, source: `Google Maps scans, ${s.day} and ${n.day}` } });
    }
  }
  if (first.ai?.named.of && newest.ai?.named.of) {
    const a = Math.round((first.ai.named.hits / first.ai.named.of) * 100);
    const b = Math.round((newest.ai.named.hits / newest.ai.named.of) * 100);
    if (b - a >= 10) wins.push({ score: 120 + (b - a), w: { text: `AI answers name the business in ${newest.ai.named.hits} of ${newest.ai.named.of} answers, up from ${first.ai.named.hits} of ${first.ai.named.of}.`, source: `AI answers, ${first.ai.day} and ${newest.ai.day}` } });
  }
  if (first.gbp?.reviews != null && newest.gbp?.reviews != null && newest.gbp.reviews - first.gbp.reviews >= 5) wins.push({ score: 110 + (newest.gbp.reviews - first.gbp.reviews), w: { text: `${newest.gbp.reviews - first.gbp.reviews} new Google reviews (${first.gbp.reviews} to ${newest.gbp.reviews}).`, source: `Google Maps listing, ${first.gbp.day} and ${newest.gbp.day}` } });
  if (first.links?.referringDomains != null && newest.links?.referringDomains != null && newest.links.referringDomains - first.links.referringDomains >= 5) wins.push({ score: 100 + (newest.links.referringDomains - first.links.referringDomains), w: { text: `${newest.links.referringDomains - first.links.referringDomains} more websites link to the site (${first.links.referringDomains} to ${newest.links.referringDomains}).`, source: "Backlink imports, by first-seen date" } });
  return wins.sort((a, b) => b.score - a.score).slice(0, 6).map((x) => x.w);
}

/** One line of the playbook table: a kind of change, across every client. */
export interface PlaybookPattern {
  label: string;
  /** Changes of this kind that were measured. */
  measured: number;
  /** How many of them were followed by a gain beyond the site's own trend. */
  gains: number;
  /** The median size of those gains, in plain words ("+3 places"), when known. */
  typical?: string | null;
}

export interface YearReport {
  version: 1;
  client: { id: string; name: string; domain?: string };
  startedOn: string;
  /** The newest month covered (yyyy-mm). */
  through: string | null;
  monthsCovered: number;
  complete: boolean;
  baseline: TrendRow | null;
  series: TrendRow[];
  wins: Win[];
  /** What worked best across every client, or null when the playbook has too little to say. */
  patterns: PlaybookPattern[] | null;
  headline: string[];
  notes: string[];
  preparedBy?: string;
  /** Site issues found and fixed since the start, by category, as of the newest month (null when no issue is on record). */
  issuesByCategory?: { category: string; label: string; found: number; fixed: number }[] | null;
}

export function buildYearReport(o: {
  client: YearReport["client"];
  startedOn: string;
  baseline: Snapshot | null;
  /** The client's monthly summaries, oldest first. */
  summaries: readonly Snapshot[];
  patterns?: readonly PlaybookPattern[] | null;
  preparedBy?: string;
}): YearReport {
  const months = [...o.summaries].filter((s) => s.month).sort((a, b) => (a.month as string).localeCompare(b.month as string)).slice(-12);
  // Keyword counts follow the keywords read at the start (or in the first month that has rank checks): adding keywords isn't a rise.
  const ref = o.baseline?.rankings ? o.baseline : (months.find((s) => s.rankings) ?? null);
  const series = months.map((s) => trendRow(s, s.month as string, monthLabel(s.month as string), ref));
  const base = o.baseline ? trendRow(o.baseline, "start", `Start, ${longDay(o.baseline.asOf)}`, ref) : null;
  const newest = months[months.length - 1] ?? null;
  const first = o.baseline ?? months[0] ?? null;
  const bestRow = [...months].filter((s) => s.search).sort((a, b) => (trendRow(b, "", "").clicksPerDay ?? 0) - (trendRow(a, "", "").clicksPerDay ?? 0))[0];
  const wins = biggestWins(first, newest, bestRow ? { month: bestRow.month as string, snap: bestRow } : null, o.baseline ? "28 days before the start" : "the first month");
  const complete = months.length >= 12;
  const notes: string[] = [];
  if (!complete) notes.push(`This review covers ${months.length} month${months.length === 1 ? "" : "s"}${months.length ? ` (${monthLabel(months[0].month as string)} to ${monthLabel(newest!.month as string)})` : ""}. A full year in review needs 12 months of stored summaries.`);
  if (months.some((m) => m.backfilled)) notes.push("Some monthly figures were written after their month, from what was stored then (the monthly summaries began after the work did).");
  notes.push("Each month's figures are frozen when they are written, so they do not move when a matching rule later changes.");
  if (ref) notes.push(`Keywords on page 1 and in the top 3 count the keywords checked ${ref === o.baseline ? "at the start" : "in the first month"} and again that month, so keywords added later don't read as a rise.`);
  if (months.some((m) => m.ai?.platforms.some((p) => p.apiAnswer))) notes.push("Claude and Perplexity answers come from the providers' APIs: they may differ from what the apps show a person.");
  const patterns = o.patterns && o.patterns.length ? [...o.patterns] : null;
  const head: string[] = [];
  if (base && series.length) {
    const last = series[series.length - 1];
    if (base.clicksPerDay != null && last.clicksPerDay != null) head.push(`Clicks from Google a day: ${base.clicksPerDay} before the start, ${last.clicksPerDay} in ${last.label}.`);
    const ranks = matchedRanks(o.baseline?.rankings, newest?.rankings);
    if (ranks?.compared) head.push(`Keywords on page 1 of Google: ${ranks.base.page1} of ${ranks.compared} at the start, ${ranks.now.page1} of the same ${ranks.compared} in ${last.label}.`);
    if (last.issuesFound && last.issuesFixed != null) head.push(`Site issues: ${last.issuesFound} found and ${last.issuesFixed} fixed by ${last.label}${last.issuesOpen != null ? `, ${last.issuesOpen} still open` : ""}.`);
    if (base.reviews != null && last.reviews != null) head.push(`Google reviews: ${base.reviews} at the start, ${last.reviews} in ${last.label}.`);
  }
  if (wins.length) head.push(`${wins.length} win${wins.length === 1 ? "" : "s"} worth naming (below).`);
  return {
    version: 1,
    client: o.client,
    startedOn: o.startedOn,
    through: newest?.month ?? null,
    monthsCovered: months.length,
    complete,
    baseline: base,
    series,
    wins,
    patterns,
    headline: head.slice(0, 5),
    notes,
    issuesByCategory: newest?.issues?.byCategory?.length ? newest.issues.byCategory.map((c) => ({ category: c.category, label: c.label, found: c.found, fixed: c.fixed })) : null,
    ...(o.preparedBy ? { preparedBy: o.preparedBy } : {}),
  };
}

// --- the page ----------------------------------------------------------------------------------------------------------------------

/** A small line chart as inline SVG (no script, prints cleanly). `values` may hold nulls: they leave a gap. */
export function sparkline(values: readonly (number | null)[], opts: { startValue?: number | null; suffix?: string } = {}): string {
  const W = 300;
  const H = 70;
  const pad = 6;
  const real = values.filter((v): v is number => v != null);
  const all = [...real, ...(opts.startValue != null ? [opts.startValue] : [])];
  if (!real.length) return `<div class="sub">No stored figures yet.</div>`;
  const lo = Math.min(0, ...all);
  const hi = Math.max(...all, lo + 1);
  const x = (i: number) => (values.length === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (values.length - 1));
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
  const segs: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v == null) {
      if (cur.length) segs.push(cur.join(" "));
      cur = [];
    } else cur.push(`${r1(x(i))},${r1(y(v))}`);
  });
  if (cur.length) segs.push(cur.join(" "));
  const dots = values.map((v, i) => (v == null ? "" : `<circle cx="${r1(x(i))}" cy="${r1(y(v))}" r="2.6" fill="var(--accent)"/>`)).join("");
  const base = opts.startValue != null ? `<line x1="${pad}" x2="${W - pad}" y1="${r1(y(opts.startValue))}" y2="${r1(y(opts.startValue))}" stroke="var(--mute)" stroke-dasharray="4 3" stroke-width="1"/>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Trend, ${real.length} months" preserveAspectRatio="none">${base}${segs.map((s) => `<polyline points="${s}" fill="none" stroke="var(--accent)" stroke-width="1.8"/>`).join("")}${dots}</svg>`;
}

const YEAR_CSS = `.trends{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.trend{border:1px solid var(--line);border-radius:10px;padding:10px 12px;break-inside:avoid}.trend .kl{margin-bottom:2px}.trend .sub{margin:2px 0 0}
.plan{border:1px dashed var(--line);border-radius:10px;padding:10px 14px}.plan .rule{border-bottom:1px solid var(--line);height:26px}`;

export function renderYearHtml(r: YearReport): string {
  const sections: string[] = [];
  sections.push(`<div class="short"><p class="eyebrow">Year in review in short</p>${r.headline.length ? `<ul class="headline">${r.headline.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : `<p>There are not yet enough stored months to say anything.</p>`}</div>`);
  if (!r.complete) sections.push(`<p class="sub"><strong>${r.monthsCovered} of 12 months covered.</strong> This review will be complete after 12 months of stored summaries; until then it shows what is there.</p>`);
  const start = r.baseline;
  const chart = (label: string, f: (t: TrendRow) => number | null, suffix = "") => {
    const vals = r.series.map(f);
    const last = [...vals].reverse().find((v) => v != null);
    return `<div class="trend"><div class="kl">${esc(label)}</div>${sparkline(vals, { startValue: start ? f(start) : null })}<div class="sub">${start && f(start) != null ? `Start ${esc(String(f(start)))}${esc(suffix)} · ` : ""}${last != null ? `latest ${esc(String(last))}${esc(suffix)}` : ""}</div></div>`;
  };
  if (r.series.length) {
    sections.push(`<section><h2>Month by month</h2><p class="src" style="color:var(--mute);font-size:12px">Each point is a monthly summary written once at the end of its month. The dashed line is the starting point (${start ? esc(longDay(r.startedOn)) : "not written"}).</p><div class="trends">${chart("Clicks from Google a day", (t) => t.clicksPerDay)}${chart("Keywords on page 1", (t) => t.page1)}${chart("Keywords in Google's top 3", (t) => t.top3)}${chart("Map: share of spots in the top 3", (t) => t.mapTop3Share, "%")}${chart("AI answers naming the business", (t) => t.aiNamedPct, "%")}${chart("Google reviews", (t) => t.reviews)}${chart("Websites linking to the site", (t) => t.referringDomains)}${chart("Work finished to date", (t) => t.workDone)}${r.series.some((t) => t.issuesFound) ? chart("Site issues still open", (t) => t.issuesOpen ?? null) + chart("Site issues fixed to date", (t) => t.issuesFixed ?? null) : ""}</div>
<div class="table-wrap"><table><thead><tr><th>Month</th><th class="n">Clicks a day</th><th class="n">Page 1</th><th class="n">Top 3</th><th class="n">Map top 3</th><th class="n">AI named</th><th class="n">Reviews</th><th class="n">Rating</th></tr></thead><tbody>${[...(start ? [start] : []), ...r.series].map((t) => `<tr><td>${esc(t.label)}</td><td class="n">${t.clicksPerDay ?? "—"}</td><td class="n">${t.page1 == null ? "—" : `${t.page1}${t.tracked ? ` of ${t.tracked}` : ""}`}</td><td class="n">${t.top3 ?? "—"}</td><td class="n">${t.mapTop3Share == null ? "—" : `${t.mapTop3Share}%`}</td><td class="n">${t.aiNamedPct == null ? "—" : `${t.aiNamedPct}%`}</td><td class="n">${t.reviews == null ? "—" : fmt(t.reviews)}</td><td class="n">${t.rating ?? "—"}</td></tr>`).join("")}</tbody></table></div></section>`);
  }
  if (r.issuesByCategory?.length) sections.push(`<section><h2>Site issues, found and fixed</h2><p class="sub">Every problem found on the website since we started, by kind, as of the newest month. Source: the issue register and its history.</p><div class="table-wrap"><table><thead><tr><th>Kind of problem</th><th class="n">Found</th><th class="n">Fixed</th></tr></thead><tbody>${r.issuesByCategory.map((c) => `<tr><td>${esc(c.label)}</td><td class="n">${c.found}</td><td class="n">${c.fixed}</td></tr>`).join("")}</tbody></table></div></section>`);
  if (r.wins.length) sections.push(`<section><h2>The biggest wins</h2><ul class="work">${r.wins.map((w) => `<li><strong>${esc(w.text)}</strong><div class="sub">Source: ${esc(w.source)}</div></li>`).join("")}</ul></section>`);
  if (r.patterns?.length) {
    sections.push(`<section><h2>What has worked best</h2><p class="sub">Patterns across the businesses RankLens watches: how often each kind of change was followed by a gain beyond the site's own trend. Patterns, not proof: other things change at the same time.</p><div class="table-wrap"><table><thead><tr><th>Kind of change</th><th class="n">Measured</th><th class="n">Followed by a gain</th><th>Typical gain</th></tr></thead><tbody>${r.patterns.map((p) => `<tr><td>${esc(p.label)}</td><td class="n">${p.measured}</td><td class="n">${p.gains} of ${p.measured}</td><td>${esc(p.typical ?? "—")}</td></tr>`).join("")}</tbody></table></div></section>`);
  }
  sections.push(`<section><h2>Next year's plan</h2><p class="sub">Room to write it with the client.</p><div class="plan">${[1, 2, 3, 4, 5, 6].map(() => '<div class="rule"></div>').join("")}</div></section>`);
  if (r.notes.length) sections.push(`<section class="notes"><h2>About these numbers</h2><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></section>`);
  const title = `${r.client.name} — year in review`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
${REPORT_CSS}${YEAR_CSS}
</style></head><body><main><header><h1>${esc(r.client.name)}</h1><div class="sub">Year in review — work began ${esc(longDay(r.startedOn))}${r.through ? ` · through ${esc(monthLabel(r.through))}` : ""}${r.client.domain ? ` · ${esc(r.client.domain)}` : ""}${r.preparedBy ? ` · prepared by ${esc(r.preparedBy)}` : ""}</div></header>${sections.join("")}<footer>${esc(r.client.name)} · year in review. Figures come from the frozen monthly summaries (Google Search Console, the ranking checks, Google Maps scans, AI answers and the work records), where this site has them.</footer></main></body></html>`;
}
