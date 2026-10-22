// Year in review and the CEO portfolio (docs/DATA-PLAN.md §6): pure builders over stored snapshots.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/year_portfolio_check.ts
import assert from "node:assert/strict";
import { assemble, type Snapshot } from "../src/lib/report/snapshot.ts";
import { buildYearReport, renderYearHtml, sparkline, trendRow, type PlaybookPattern } from "../src/lib/report/year.ts";
import { buildPortfolio, portfolioRow, portfolioTotals, renderPortfolioHtml } from "../src/lib/report/portfolio.ts";
import { htmlRuleProblem } from "../src/lib/report/monthly.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const client = { id: "c1", name: "Demo Shop", domain: "demo-shop.invalid" };

/** A snapshot with a few numbers. `kw` is the ceramic keyword's Google position. */
function snap(kind: "start" | "month", when: string, o: { clicks: number; kw: number | null; reviews: number; grid: number; ai: [number, number]; domains: number; work: number; backfilled?: boolean }): Snapshot {
  const spec = kind === "start" ? ({ kind, day: when } as const) : ({ kind, month: when } as const);
  const s = assemble(
    spec,
    client,
    {
      search: { source: "Google Search Console", day: "2026-01-01", period: kind === "start" ? { start: "2026-01-03", end: "2026-01-30" } : { start: `${when}-01`, end: `${when}-30` }, clicks: o.clicks, impressions: o.clicks * 20, ctr: 0.05, position: 12 },
      rankings: { source: "rank checks", day: kind === "start" ? when : `${when}-15`, tracked: 4, googleRead: 4, googlePage1: o.kw != null && o.kw <= 10 ? 1 : 0, googleTop3: o.kw != null && o.kw <= 3 ? 1 : 0, mapRead: 0, mapTop3: 0, keywords: [{ keyword: "ceramic coating naples", location: null, google: { pos: o.kw, day: "2026-02-01" }, map: { pos: null, day: null } }] },
      mapGrid: { source: "maps", day: "2026-02-01", scans: [{ scanId: "g", keyword: "ceramic coating naples", day: "2026-02-01", size: 3, spacingMiles: 1, points: 9, shareTop3: o.grid, foundAt: 100, avgRank: 5, cells: [[1]] }] },
      ai: { source: "ai", day: "2026-02-01", roundId: 1, runs: o.ai[1], named: { hits: o.ai[0], of: o.ai[1] }, platforms: [], answers: [] },
      gbp: { source: "maps listing", day: "2026-02-01", name: "Demo", rating: 4.8, reviews: o.reviews },
      links: { source: "imports", day: when, referringDomains: o.domains, undated: 0, planLive: 0, planVerified: 0 },
      work: { source: "work", day: when, doneToDate: o.work },
    },
    1,
  );
  return o.backfilled ? { ...s, backfilled: true } : s;
}
const months = (n: number) => Array.from({ length: n }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const base = snap("start", "2026-01-31", { clicks: 280, kw: 14, reviews: 50, grid: 0, ai: [1, 8], domains: 100, work: 2 });
const summaries = (n: number) => months(n).map((m, i) => snap("month", m, { clicks: 300 + i * 60, kw: i >= 3 ? 2 : 14 - i, reviews: 50 + i * 4, grid: i * 5, ai: [1 + i, 8], domains: 100 + i * 2, work: 2 + i }));

// --- trend rows ---
const row = trendRow(base, "start", "Start");
assert.equal(row.clicksPerDay, 10, "280 clicks over the 28 days counted is 10 a day");
assert.deepEqual([row.page1, row.top3, row.reviews, row.aiNamedPct], [0, 0, 50, 13]);
ok("a snapshot becomes one row of trend figures (clicks a day, keywords on page 1, reviews, AI named share)");

// --- the sparkline ---
assert.match(sparkline([1, 2, null, 4], { startValue: 1 }), /<svg[\s\S]*polyline[\s\S]*polyline/, "a missing month leaves a gap: two line pieces");
assert.match(sparkline([null, null]), /TO CONFIRM/, "no figure at all is TO CONFIRM, never a flat line at zero");
ok("trend charts are inline SVG, a gap where a month has no figure");

// --- a partial year says how many months it covers ---
const part = buildYearReport({ client, startedOn: "2026-01-31", baseline: base, summaries: summaries(3) });
assert.equal(part.monthsCovered, 3);
assert.equal(part.complete, false);
assert.ok(part.notes.some((n) => /covers 3 months/.test(n) && /needs 12/.test(n)));
const html3 = renderYearHtml(part);
assert.match(html3, /3 of 12 months covered/);
assert.match(html3, /Next year's plan/);
ok("until 12 months are stored it says how many it covers");

// --- a full year, the wins ---
const full = buildYearReport({ client, startedOn: "2026-01-31", baseline: base, summaries: summaries(12) });
assert.equal(full.monthsCovered, 12);
assert.equal(full.complete, true);
assert.ok(!full.notes.some((n) => /needs 12/.test(n)));
const text = full.wins.map((w) => w.text).join("\n");
assert.match(text, /“ceramic coating naples” went from #14 to #2 on Google, into the top 3/);
assert.match(text, /Clicks from Google a day rose from 10 \(28 days before the start\) to /);
assert.match(text, /top 3 at 55% of the spots/, "the map share rose by 10 points or more");
assert.ok(full.wins.every((w) => w.source), "every win names its source");
assert.ok(full.wins.length <= 6);
ok("a full year: the biggest wins, each from stored numbers with its source");

// --- a month written late is flagged ---
const late = buildYearReport({ client, startedOn: "2026-01-31", baseline: base, summaries: [snap("month", "2026-02", { clicks: 320, kw: 12, reviews: 52, grid: 0, ai: [1, 8], domains: 100, work: 3, backfilled: true })] });
assert.ok(late.notes.some((n) => /written after their month/.test(n)));

// --- what worked best: shown only when the playbook has something to say, labelled as patterns ---
const patterns: PlaybookPattern[] = [{ label: "Title rewrite", measured: 14, gains: 9, typical: "+3 places" }];
const withP = renderYearHtml(buildYearReport({ client, startedOn: "2026-01-31", baseline: base, summaries: summaries(12), patterns }));
assert.match(withP, /What has worked best/);
assert.match(withP, /Patterns, not proof/);
assert.match(withP, /9 of 14/);
assert.ok(!/What has worked best/.test(renderYearHtml(full)), "no patterns: no section, not an empty promise");
ok("what worked best appears only with patterns, and says patterns, not proof");

// --- hard rules ---
for (const h of [renderYearHtml(full), withP, html3]) assert.equal(htmlRuleProblem(h), null);
assert.ok(!/isavow/i.test(withP));
assert.match(renderYearHtml(buildYearReport({ client, startedOn: "2026-01-31", baseline: base, summaries: summaries(2), preparedBy: "Demo Agency" })), /prepared by Demo Agency/);
assert.ok(!/prepared by/.test(html3), "the agency is named only when the owner types it");
ok("never the agency's name unless typed, never disavow");

// --- the portfolio ---
const c2 = { id: "c2", name: "Second Shop" };
const newest = summaries(12)[11];
const rows = [
  portfolioRow({ id: "c1", name: "Demo Shop" }, "2026-01-31", base, newest),
  portfolioRow(c2, "2026-03-01", base, null),
  portfolioRow({ id: "c3", name: "Third Shop" }, null, null, null),
];
assert.deepEqual(rows[1].missing, ["no monthly summary yet"]);
assert.deepEqual(rows[2].missing, ["no start date yet", "no monthly summary yet"]);
assert.match(rows[0].line, /clicks a day 10 → /);
const tot = portfolioTotals(rows);
assert.equal(tot.compared, 1, "only clients with both sides count in the totals");
assert.equal(tot.clicksPerMonthGained, Math.round(((300 + 11 * 60) / 30 - 10) * 30));
assert.deepEqual(tot.page1, { base: 0, now: 1 });
assert.equal(tot.reviewsGained, 44);
assert.deepEqual(tot.mapTop3, { base: 0, now: 55, clients: 1 });
const rep = buildPortfolio({ generatedOn: "2026-12-01", rows: [...rows].reverse(), patterns, preparedBy: "Demo Agency" });
assert.deepEqual(rep.rows.map((r) => r.client.name), ["Demo Shop", "Second Shop", "Third Shop"], "sorted by name");
const ph = renderPortfolioHtml(rep);
assert.match(ph, /Internal \u00b7 not for clients/);
assert.match(ph, /Second Shop[\s\S]*no monthly summary yet/);
assert.match(ph, /Title rewrite/);
assert.match(renderPortfolioHtml(buildPortfolio({ generatedOn: "2026-12-01", rows })), /no kind of change with enough measured results/, "no patterns: it says so");
ok("the portfolio: one line per client, totals over the clients that have both sides, what is missing named, the playbook table, internal");

// --- #14: page 1 and top 3 compare the same keywords: 3 more keywords added later, already on page 1, aren't a rise ---
{
  const kw = (keyword: string, pos: number | null) => ({ keyword, location: null, google: { pos, day: "2026-02-01" }, map: { pos: null, day: null } });
  const withKeywords = (s: Snapshot, keywords: ReturnType<typeof kw>[]): Snapshot => ({ ...s, rankings: { ...s.rankings!, tracked: keywords.length, googleRead: keywords.length, googlePage1: keywords.filter((k) => k.google.pos != null && k.google.pos <= 10).length, googleTop3: keywords.filter((k) => k.google.pos != null && k.google.pos <= 3).length, keywords } });
  const start = withKeywords(base, [kw("a", 14), kw("b", 20)]);
  const later = withKeywords(summaries(2)[1], [kw("a", 14), kw("b", 20), kw("c", 2), kw("d", 5), kw("e", 8)]);
  const r = portfolioRow({ id: "c1", name: "Demo Shop" }, "2026-01-31", start, later);
  assert.deepEqual(r.page1, { base: 0, now: 0, tracked: 2 }, "the two keywords read both times: neither moved");
  assert.deepEqual(r.top3, { base: 0, now: 0 });
  const y = buildYearReport({ client, startedOn: "2026-01-31", baseline: start, summaries: [later] });
  assert.deepEqual([y.series[0].page1, y.series[0].tracked], [0, 2], "the month counts the keywords read at the start");
  assert.ok(y.headline.some((h) => /page 1 of Google: 0 of 2 at the start, 0 of the same 2/.test(h)), y.headline.join(" | "));
  ok("#14: page 1 and top 3 compare the keywords read both times; keywords added later aren't a rise");
}

console.log("year_portfolio_check: all passed");
