// The screens' Analytics logic, without a browser: the Pages columns (joined to Search Console pages by the shared key, absent for a client
// without Analytics), the period a screen asks for, the words and notes, and the "Clicks but no leads" issue (one per page, never twice).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ga4_screens_check.ts
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { periodOfSelection } from "../src/views/ga4/usePeriod.ts";
import { ga4PageColumns, ga4PageStats, pageNumbersOf, withGa4Columns } from "../src/views/ga4/pageNumbers.tsx";
import { Ga4Fine, approxTip, fmtRate, GA4_WORDS } from "../src/views/ga4/bits.tsx";
import { noLeadsIssue, noLeadsSeverity, isNoLeadsIssue, NO_LEADS_PREFIX } from "../src/lib/issues/noLeads.ts";

const html = (el) => renderToStaticMarkup(el);
const row = (page, sessions, engaged, leads) => ({ page, host: page.split("/")[0], path: `/${page.split("/").slice(1).join("/")}`, sessions, engaged, engSeconds: sessions * 30, keyEvents: leads, leads, stayed: sessions ? engaged / sessions : 0, leadRate: sessions ? leads / sessions : 0, avgSeconds: 30 });
const numbers = (rows, extra = {}) => ({ ready: true, byKey: new Map(rows.map((r) => [r.page, r])), range: null, approx: [], error: null, ...extra });
const NOT_READY = { ready: false, byKey: new Map(), range: null, approx: [], error: null };

// --- the period a screen follows ------------------------------------------------------------------------------------------------------
{
  const snaps = [{ id: "s1", rangeStart: "2026-03-01", rangeEnd: "2026-03-28" }, { id: "s2" }];
  assert.deepEqual(periodOfSelection("s1", snaps), { start: "2026-03-01", end: "2026-03-28" });
  assert.equal(periodOfSelection("s2", snaps), null, "an export with no dates has no Analytics period");
  assert.equal(periodOfSelection(null, snaps), null);
  assert.equal(periodOfSelection("nope", snaps), null);
  const fixed = periodOfSelection("range:p_1:2026-03-01:2026-03-28", snaps);
  assert.deepEqual(fixed, { start: "2026-03-01", end: "2026-03-28" });
  const last = periodOfSelection("range:p_1:last:28", snaps);
  assert.ok(last && last.start < last.end);
}

// --- Pages: absent, not empty -----------------------------------------------------------------------------------------------------------
{
  const base = [{ id: "page" }, { id: "clicks" }, { id: "plan" }];
  assert.equal(withGa4Columns(base, (r) => r.page, NOT_READY), base, "a client without Analytics gets the very same columns (same array)");
  const cols = withGa4Columns(base, (r) => r.page, numbers([]));
  assert.deepEqual(cols.map((c) => c.id), ["page", "clicks", "ga4Visits", "ga4Stayed", "ga4Leads", "ga4LeadRate", "plan"], "four columns before the action column");
  const shown = cols.filter((c) => c.id.startsWith("ga4")).map((c) => [c.id, !!c.meta.defaultHidden]);
  assert.deepEqual(shown, [["ga4Visits", false], ["ga4Stayed", true], ["ga4Leads", false], ["ga4LeadRate", true]], "Visits and Leads shown, the others behind Columns");
}

// --- the numbers join Search Console pages by the shared key ------------------------------------------------------------------------------
{
  const n = numbers([row("x.com/ppf", 612, 330, 38), row("x.com/", 905, 410, 20)]);
  const a = pageNumbersOf(n, "https://www.x.com/ppf/?utm_source=GBP");
  assert.equal(a.sessions, 612);
  assert.equal(a.leads, 38);
  assert.equal(pageNumbersOf(n, "https://x.com/").sessions, 905, "the home page joins");
  assert.equal(pageNumbersOf(n, "https://x.com/never-visited").sessions, 0, "a page with no visits from Google has zeros");
  const cols = ga4PageColumns((r) => r.url, n);
  const visits = cols.find((c) => c.id === "ga4Visits");
  const leadRate = cols.find((c) => c.id === "ga4LeadRate");
  assert.equal(visits.accessorFn({ url: "https://www.x.com/ppf/" }), 612, "sortable by the number itself");
  assert.equal(leadRate.accessorFn({ url: "https://www.x.com/ppf/" }), 38 / 612, "the rate is the screen's one formula, not recomputed here");
  assert.match(html(visits.cell({ getValue: () => 612, row: { original: { url: "https://x.com/ppf" } } })), /612/);
  assert.equal(visits.meta.exportValue({ url: "https://x.com/ppf" }), 612);
  const stats = ga4PageStats(n, "https://x.com/ppf");
  assert.deepEqual(stats.map((s) => s.label), ["Visits", "Leads", "Stayed", "Lead rate"]);
  assert.match(html(React.createElement("div", null, stats[1].value)), /38/);
}

// --- the words and the notes under a table ---------------------------------------------------------------------------------------------------
{
  assert.equal(GA4_WORDS.visits.label, "Visits");
  assert.match(GA4_WORDS.visits.tip, /sessions in Google Analytics/);
  assert.equal(fmtRate(0.042), "4.2%");
  assert.equal(fmtRate(0.5393), "54%");
  assert.equal(fmtRate(null), "—");
  assert.equal(html(React.createElement(Ga4Fine, {})), "", "nothing to say, nothing drawn");
  const range = { start: "2026-03-01", end: "2026-03-28", storedFrom: "2026-03-10", storedThrough: "2026-03-28", startsLater: "2026-03-10", endsEarlier: null };
  const late = html(React.createElement(Ga4Fine, { range }));
  assert.match(late, /Analytics from 10 Mar 2026/, "when Analytics starts inside the period, it says so instead of showing a fake zero");
  const approx = [{ day: "2026-03-12", reasons: ["other-row", "thresholded"] }];
  assert.match(html(React.createElement(Ga4Fine, { approx })), /approx\./);
  assert.match(approxTip(approx), /1 day in this period are approximate: .*rare rows.*small counts/);
}

// --- "Clicks but no leads": one issue per page, never by itself ------------------------------------------------------------------------------
{
  const ctx = { period: { start: "2026-03-01", end: "2026-03-28" }, leadEvents: ["click_call"], now: 1_000, today: "2026-03-30", random: () => "r" };
  const a = noLeadsIssue("p_1", { page: "https://www.x.com/ppf/?x=1", visits: 412 }, ctx);
  const b = noLeadsIssue("p_1", { page: "x.com/ppf", visits: 400 }, ctx);
  assert.equal(a.id, b.id, "the same page is the same issue, however it is written");
  assert.equal(a.id, "iss|p_1|ga4-no-leads|x.com/ppf");
  assert.ok(isNoLeadsIssue(a));
  assert.ok(a.dedupeKey.startsWith(NO_LEADS_PREFIX));
  assert.notEqual(noLeadsIssue("p_2", { page: "x.com/ppf", visits: 5 }, ctx).id, a.id, "another client's issue is another issue");
  assert.equal(a.status, "open");
  assert.equal(a.category, "content");
  assert.equal(a.severity, "high");
  assert.equal(a.url, "https://www.x.com/ppf/?x=1");
  assert.match(a.title, /^\/ppf gets visits from Google but no leads$/);
  assert.match(a.evidence, /412 visits from Google search between 2026-03-01 and 2026-03-28/);
  assert.match(a.evidence, /click_call/);
  assert.doesNotMatch(`${a.title} ${a.clientLine} ${a.evidence}`, /disavow|session|engaged|key event/i, "plain words");
  assert.equal(noLeadsSeverity(99), "low");
  assert.equal(noLeadsSeverity(100), "medium");
  assert.equal(noLeadsSeverity(300), "high");
}

console.log("ga4 screens check: ok");
