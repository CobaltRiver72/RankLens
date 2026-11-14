// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// The monthly client report (src/lib/report/monthly.ts), pure.
// Run: node test/client_report_check.mjs
import assert from "node:assert/strict";
import { buildReport, monthRange, nextMonthOf, prevMonth, legacyRenderReportHtml as renderReportHtml, reportPeriods, yearAgo } from "../src/lib/report/monthly.ts";
import { gatherReport } from "../src/lib/report/gather.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const C = "https://c.example";
const T = (clicks, impressions, position) => ({ clicks, impressions, ctr: impressions ? clicks / impressions : 0, position });

// --- the calendar ---------------------------------------------------------------------
assert.deepEqual(monthRange("2026-02"), { start: "2026-02-01", end: "2026-02-28" });
assert.deepEqual(monthRange("2028-02"), { start: "2028-02-01", end: "2028-02-29" });
assert.equal(prevMonth("2026-01"), "2025-12");
assert.equal(nextMonthOf("2026-12"), "2027-01");
assert.equal(yearAgo("2026-09"), "2025-09");
{
  const settled = reportPeriods("2026-09", "2026-10-10");
  assert.deepEqual(settled.period, { start: "2026-09-01", end: "2026-09-30" });
  assert.equal(settled.partial, false);
  const early = reportPeriods("2026-09", "2026-10-02");
  assert.equal(early.period.end, "2026-09-29", "Search Console lags 3 days: the last days of the month aren't settled");
  assert.equal(early.partial, true);
  assert.deepEqual(early.prevPeriod, { start: "2026-08-01", end: "2026-08-29" }, "a month still in progress is compared with the same elapsed days");
  assert.deepEqual(early.prevPeriod, { start: "2026-08-01", end: "2026-08-29" }, "partial months compare the same elapsed days");
  assert.deepEqual(early.yoyPeriod, { start: "2025-09-01", end: "2025-09-29" });
  const noSettledDays = reportPeriods("2026-10", "2026-10-02");
  assert.equal(noSettledDays.period, null, "there is no settled day in a brand-new month yet");
  assert.deepEqual(noSettledDays.prevPeriod, { start: "2026-09-01", end: "2026-09-30" });
}
ok("month ranges, leap years, the 3-day Search Console lag, and fair partial-month comparisons");

const base = {
  client: { id: "p1", name: "Test Detailer", domain: "c.example" },
  month: "2026-09",
  today: "2026-10-10",
  gsc: {
    period: { start: "2026-09-01", end: "2026-09-30" },
    prevPeriod: { start: "2026-08-01", end: "2026-08-31" },
    yoyPeriod: { start: "2025-09-01", end: "2025-09-30" },
    totals: T(1200, 24000, 5.5),
    prevTotals: T(1000, 22000, 6.1),
    yoyTotals: T(600, 15000, 8),
    pagesNow: [
      { page: `${C}/ceramic/`, clicks: 400, impressions: 7000, position: 4 },
      { page: `${C}/ppf/`, clicks: 150, impressions: 3000, position: 6 },
      { page: `${C}/old/`, clicks: 20, impressions: 900, position: 12 },
      { page: `${C}/new/`, clicks: 60, impressions: 800, position: 9 },
    ],
    pagesPrev: [
      { page: `${C}/ceramic/`, clicks: 300, impressions: 6000, position: 5 },
      { page: `${C}/ppf/`, clicks: 148, impressions: 3000, position: 6 },
      { page: `${C}/old/`, clicks: 90, impressions: 1500, position: 7 },
    ],
    queriesNow: [
      { query: "ceramic coating test city", clicks: 300, impressions: 5000, position: 3.2 },
      { query: "test detailer", clicks: 200, impressions: 400, position: 1, branded: true },
      { query: "ppf test city", clicks: 30, impressions: 500, position: 8.4 },
      { query: "window tint", clicks: 5, impressions: 300, position: 14 },
    ],
    queriesPrev: [
      { query: "ceramic coating test city", clicks: 250, impressions: 4800, position: 3.4 },
      { query: "ppf test city", clicks: 3, impressions: 200, position: 13.5 },
    ],
  },
  work: [
    { id: "w1", kind: "title-meta", title: "Rewrite the ceramic title", status: "done", area: "onpage", subjectKind: "page", subjectValue: `${C}/ceramic/`, doneOn: "2026-09-04", observed: "Looked better in the SERP" },
    { id: "w2", kind: "blog", title: "Blog: how long does ceramic coating last", status: "done", area: "content", doneOn: "2026-09-18" },
    { id: "w3", kind: "copy", title: "Done in August", status: "done", area: "onpage", doneOn: "2026-08-30" },
    { id: "w4", kind: "copy", title: "Refresh /old/", status: "planned", area: "onpage", plannedFor: "2026-10", notes: "Clicks down 78% (90 → 20) on /old/.", dedupeKey: "plan:2026-10:decline:old" },
    { id: "w7", kind: "outreach", title: "Chase the vendor", status: "planned", area: "offpage", plannedFor: "2026-10", notes: "Vendor wants 20% more; client is slow to approve" },
    { id: "w5", kind: "monthly-report", title: "Monthly SEO report for 2026-10", status: "planned", area: "reporting", plannedFor: "2026-10" },
    { id: "w6", kind: "copy", title: "Dropped idea", status: "dropped", area: "onpage", plannedFor: "2026-10" },
  ],
  workNotes: { w1: { verdict: "improved", note: "Up after the work (28 days; the whole site moved +5% in the same days). Indicative, not proof." }, w2: { verdict: "too-soon", note: "too soon" } },
  links: [
    { id: "l1", projectId: "p1", month: "2026-09", targetPage: `${C}/ceramic/`, anchorType: "partial", anchorText: "ceramic coating", vendorDomain: "newsy.example", status: "verified", price: 200, fees: 20, currency: "USD", paidAt: "2026-09-02", liveAt: "2026-09-05", liveUrl: "https://newsy.example/x", createdAt: 1, updatedAt: 1 },
    { id: "l2", projectId: "p1", month: "2026-09", targetPage: `${C}/ppf/`, anchorType: "exact", anchorText: "ppf", vendorDomain: "blog.example", status: "lost", price: 80, currency: "USD", createdAt: 1, updatedAt: 1 },
    { id: "l3", projectId: "p1", month: "2026-09", targetPage: `${C}/ppf/`, anchorType: "exact", status: "planned", createdAt: 1, updatedAt: 1 },
    { id: "l4", projectId: "p1", month: "2026-09", targetPage: `${C}/ppf/`, anchorType: "exact", status: "cancelled", price: 999, createdAt: 1, updatedAt: 1 },
    { id: "l5", projectId: "p1", month: "2026-08", targetPage: `${C}/`, anchorType: "branded", status: "verified", price: 50, createdAt: 1, updatedAt: 1 },
  ],
  prReleases: [],
  syndication: [],
  issues: [
    { status: "open", severity: "high" },
    { status: "open", severity: "low" },
    { status: "fixed", severity: "medium", fixedOn: "2026-09-12" },
    { status: "fixed", severity: "medium", fixedOn: "2026-07-01" },
  ],
};

// --- the report as data ---------------------------------------------------------------
{
  const r = buildReport(base);
  assert.equal(r.monthLabel, "September 2026");
  assert.equal(r.search.vsPrevious.clicks, 20, "primary comparison uses monthly totals");
  assert.equal(r.search.dailyChange.clicks,24,"daily-rate comparison is retained separately: 1200/30 versus 1000/31");
  assert.equal(r.search.comparisonBasis,"monthly totals");
  assert.ok(r.notes.some(n=>/monthly totals/.test(n)),"says which comparison basis is primary");
  assert.equal(r.search.vsPrevious.position, -0.6, "position moved up 0.6 places");
  assert.equal(r.search.vsLastYear.clicks, 100);
  assert.deepEqual(r.search.wins.pages.map((p) => [pageKeyOf(p.page), p.gained]), [["/ceramic/", 100], ["/new/", 60]], "pages that gained 10+ clicks and 20%+ in monthly totals; the steady one is left out");
  assert.deepEqual(r.search.wins.reachedPageOne.map((k) => [k.query, k.before]), [["ppf test city", 13.5]], "keywords newly on page 1 (brand left out; one that was already there isn't a win; position 14 isn't page 1)");
  assert.deepEqual(r.search.watch.pages.map((p) => [pageKeyOf(p.page), p.lost]), [["/old/", 70]], "page loss compares monthly totals: 90 to 20");
  assert.equal(r.search.topQueries[0].query, "ceramic coating test city");
  assert.equal(r.search.topQueries.find((q) => q.branded).query, "test detailer");
  assert.equal(r.search.partial, false);
  assert.match(r.headline[0], /1,200 people clicked through to your site from Google in September 2026, up 20% compared with August\. You appeared in Google 24,000 times/);
  assert.ok(r.headline.some((h) => /search reached page 1 of Google/.test(h)));
  assert.ok(r.headline.some((h) => /2 pieces of work finished/.test(h)));
  ok("traffic against last month and last year, pages that gained, keywords that reached page 1, what to watch");
}
function pageKeyOf(u) { return new URL(u).pathname; }
{
  const r = buildReport(base);
  assert.equal(r.work.total, 2, "only work done in September; not August, not planned");
  assert.deepEqual(r.work.byArea.map((a) => a.label), ["On-page", "Content"]);
  const w = r.work.byArea[0].items[0];
  assert.equal(w.subject, "/ceramic/");
  assert.equal(w.observed, "Looked better in the SERP");
  assert.match(w.earlyRead, /Indicative, not proof/);
  assert.equal(r.work.byArea[1].items[0].earlyRead, undefined, "a 'too soon' reading is not shown");
  assert.deepEqual(r.workGroups.map((g) => g.label), ["Page improvements"], "title-meta and blog are both page improvements");
  assert.equal(r.workGroups[0].items.length, 2);
  assert.equal(r.workGroups[0].items[0].line, "Page titles and search descriptions on your ceramic page.", "no client line: what kind of work, and where; never the internal title");
  ok("work done in the month by area, the operator's own words, and an early read only when there is one");
}
{
  const r = buildReport(base);
  assert.equal(r.links.planned, 3, "cancelled links aren't counted; other months aren't either");
  assert.equal(r.links.live, 1, "a lost link is not live");
  assert.equal(r.links.verified, 1);
  assert.equal(r.links.lostOrWrong, 1);
  assert.equal(r.links.committed, "$300");
  assert.equal(r.links.paid, "$220");
  assert.equal(r.links.items.length, 1, "only links that are up are listed");
  assert.equal(r.pr, null);
  assert.deepEqual(r.issues, { open: 2, openHighOrCritical: 1 }, "issues carry no fixed-on date, so only what is open is reported");
  assert.deepEqual(r.next.items.map((n) => n.title), ["Improve the content on your page.", "Get new links to your website from other trusted sites."], "next month's planned items, not dropped ones: the client line or the kind's plain future-tense line (FIX 17 stage 5), never the internal title; agency housekeeping (the monthly report) is never a client priority");
  assert.match(r.next.items[0].why, /Clicks down 78%/, "a drafted item's reason is shown");
  assert.ok(!r.next.items[1].why, "an operator's own notes are internal: never printed in a client's report");
  assert.doesNotMatch(renderReportHtml(r), /slow to approve/);
  ok("links and spend for the month (cancelled left out), issues, and next month's plan");
}

// --- honesty -------------------------------------------------------------------------------
{
  const partial = buildReport({ ...base, today: "2026-10-02", gsc: { ...base.gsc, period: { start: "2026-09-01", end: "2026-09-29" } } });
  assert.equal(partial.search.partial, true);
  assert.ok(partial.notes.some((n) => /last days of September 2026 aren't settled/.test(n)));
  const noPrev = buildReport({ ...base, gsc: { ...base.gsc, prevTotals: null, pagesPrev: [], queriesPrev: [] } });
  assert.equal(noPrev.search.vsPrevious, null);
  assert.ok(noPrev.notes.some((n) => /We have no Google numbers for August 2026/.test(n)));
  assert.doesNotMatch(noPrev.headline[0], /vs|on August/);
  // #48: a first month (nothing usable before it) is not a month of wins
  const firstMonth = buildReport({ ...base, gsc: { ...base.gsc, prevTotals: null } });
  assert.deepEqual([firstMonth.search.wins.pages.length, firstMonth.search.wins.reachedPageOne.length], [0, 0], "no month before: no page 'gained', no keyword 'reached page 1'");
  assert.ok(!firstMonth.headline.some((h) => /reached page 1/.test(h)));
  // #48: last month's keyword list was cut at the limit, so a keyword missing from it may have been ranking: not claimed as new
  const filler = Array.from({ length: 1000 }, (_, n) => ({ query: `filler ${n}`, clicks: 2, impressions: 40, position: 30 }));
  const cut = buildReport({ ...base, gsc: { ...base.gsc, queriesNow: [...base.gsc.queriesNow, { query: "tint test city", clicks: 1, impressions: 90, position: 7 }], queriesPrev: [...base.gsc.queriesPrev, ...filler] } });
  assert.deepEqual(cut.search.wins.reachedPageOne.map((k) => k.query), ["ppf test city"], "only the keyword seen below page 1 last month; the one missing from a cut list isn't 'not ranking'");
  const cutPages = buildReport({ ...base, gsc: { ...base.gsc, pagesPrev: [...base.gsc.pagesPrev, ...Array.from({ length: 500 }, (_, n) => ({ page: `${C}/f${n}/`, clicks: 3, impressions: 50, position: 20 }))] } });
  assert.deepEqual(cutPages.search.wins.pages.map((p) => pageKeyOf(p.page)), ["/ceramic/"], "a page missing from a cut list isn't 'new'");
  const none = buildReport({ ...base, gsc: null, gscNote: "This client isn't connected to Search Console (the user connects it on Imports).", work: [], links: [], issues: [] });
  assert.equal(none.search, null);
  assert.ok(none.notes[0].includes("isn't connected"));
  assert.equal(none.work.total, 0);
  assert.deepEqual(none.headline, ["No traffic numbers, finished work or placements are on record for September 2026."]);
  ok("partial months, a missing previous month, and no Search Console are said plainly; nothing invented");
}

// --- the page --------------------------------------------------------------------------------
{
  const html = renderReportHtml(buildReport({ ...base, preparedBy: "Acme Agency" }));
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<title>Test Detailer, September 2026 SEO report<\/title>/);
  assert.match(html, /prepared by Acme Agency/);
  assert.doesNotMatch(buildReport(base).preparedBy ?? "", /./, "no agency name is added by default");
  assert.doesNotMatch(renderReportHtml(buildReport(base)), /prepared by/);
  assert.doesNotMatch(html, /<script|https?:\/\/[^"' ]+\.(css|js|png)/, "one self-contained page: no scripts, no external files");
  assert.match(html, /Pages that gained/);
  assert.match(html, /Searches that reached page 1/);
  assert.match(html, /The on-page work/);
  assert.match(html, /<h2>Did it work\?<\/h2>/);
  assert.match(html, /Up after the work/);
  assert.match(html, /<h4>Page improvements<\/h4>/, "work is grouped the way a shop owner thinks of it");
  assert.doesNotMatch(html, /Rewrite the ceramic title/, "the internal title is never what a client reads");
  assert.match(html, /@media print/);
  const evil = renderReportHtml(buildReport({ ...base, client: { id: "p1", name: '<img src=x onerror=alert(1)> & "Co"' } }));
  assert.doesNotMatch(evil, /<img src=x/, "client names are escaped");
  assert.match(evil, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;Co&quot;/);
  assert.doesNotMatch(renderReportHtml(buildReport(base)), /disavow/i, "no disavow anywhere");
  ok("a self-contained printable page, escaped, with the agency name only when it is passed in");
}

// A requested current-month report has no settled GSC window during its first
// three days. It must still build its non-GSC sections without an invalid range.
{
  let reads = 0;
  const input = await gatherReport({
    client: { id: "p1", name: "Test Detailer" },
    month: "2026-10",
    today: "2026-10-02",
    readers: {
      summary: async () => { reads++; return T(10, 100, 5); },
      pages: async () => { reads++; return []; },
      queries: async () => { reads++; return []; },
    },
    tables: {},
  });
  assert.equal(input.gsc, null);
  assert.equal(reads, 0, "never sends a reversed or unsettled Search Console range");
  assert.match(buildReport(input).notes[0], /No settled Search Console days/);
  ok("current-month reports avoid invalid GSC ranges before the first settled day");
}

// Only inside the stored, synced history (lib/gsc/coverage.ts): a stopped client shows no numbers, a
// half-stored previous month is no comparison, and disavow work never reaches a client.
{
  let reads = 0;
  const readers = {
    summary: async () => { reads++; return T(100, 1000, 5); },
    pages: async () => { reads++; return []; },
    queries: async () => { reads++; return []; },
  };
  const stopped = await gatherReport({ client: { id: "p1", name: "Test Detailer" }, month: "2026-09", today: "2026-10-10", readers, tables: {}, range: { ok: false, reason: "This client's Search Console isn't being synced, so its stored numbers aren't current." } });
  assert.equal(stopped.gsc, null);
  assert.equal(reads, 0, "nothing read for a client that isn't synced");
  assert.match(buildReport(stopped).notes[0], /isn't being synced/);
  const ended = await gatherReport({ client: { id: "p1", name: "Test Detailer" }, month: "2026-09", today: "2026-10-10", readers, tables: {}, range: { ok: true, from: "2025-06-01", to: "2026-09-20" } });
  assert.equal(ended.gsc, null, "history ends inside the month: no partial month");
  assert.match(buildReport(ended).notes[0], /doesn't fully cover September 2026/);
  const halfPrev = await gatherReport({ client: { id: "p1", name: "Test Detailer" }, month: "2026-09", today: "2026-10-10", readers, tables: {}, range: { ok: true, from: "2026-08-15", to: "2026-10-07" } });
  assert.ok(halfPrev.gsc, "the month itself is covered");
  assert.equal(halfPrev.gsc.prevTotals, null, "August is half stored: no comparison");
  assert.equal(halfPrev.gsc.yoyTotals, null, "last September isn't stored");

  const withDisavow = buildReport({ ...base, work: [...base.work, { id: "wd", kind: "disavow", title: "Disavow spam domains", status: "done", area: "links", doneOn: "2026-09-10" }, { id: "wd2", kind: "copy", title: "Prepare disavow file", status: "planned", plannedFor: "2026-10" }] });
  assert.doesNotMatch(JSON.stringify(withDisavow), /disavow/i, "disavow work is never in a client report");
  assert.doesNotMatch(renderReportHtml(withDisavow), /disavow/i);
  const w = buildReport(base).search.watch.pages;
  assert.ok(w.length && w.every((p) => typeof p.onNextPlan === "boolean"), "each watched page says whether it is on next month's plan");
  ok("report numbers only inside the stored history; no disavow work; watched pages say if they're planned");
}

console.log("client report checks passed");
