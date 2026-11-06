// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// Google Analytics in the reports (docs/GA4-PLAN.md F10): the frozen snapshot carries visits and leads when the client has them, the monthly
// report gets a plain "Visits and leads from Google" section, "Since we started" compares start with now. A client without Analytics, and a
// snapshot written before Analytics, read exactly as before.
// Run: node test/ga4_report_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assemble } from "../src/lib/report/snapshot.ts";
import { buildReport, legacyRenderReportHtml as renderReportHtml, htmlRuleProblem } from "../src/lib/report/monthly.ts";
import { buildSinceReport, renderSinceHtml, sinceFigures } from "../src/lib/report/since.ts";
import { buildAnalytics } from "../src/lib/report/analytics.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const client = { id: "p1", name: "Test Detailer", domain: "c.example" };

const ga4 = (o = {}) => ({
  source: "Google Analytics",
  day: o.start ?? "2026-09-01",
  dayTo: o.end ?? "2026-09-30",
  period: { start: o.start ?? "2026-09-01", end: o.end ?? "2026-09-30" },
  timeZone: "America/New_York",
  leadEvents: o.leadEvents ?? ["click_call", "generate_lead"],
  google: { visits: o.visits ?? 900, stayed: o.stayed ?? 0.54, leads: o.leads ?? 45, leadRate: o.leadRate ?? 0.05 },
  all: { visits: (o.visits ?? 900) * 2, stayed: 0.5, leads: (o.leads ?? 45) + 10, leadRate: 0.03 },
  topPages: o.topPages ?? [{ page: "c.example/ppf", visits: 400, leads: 30 }, { page: "c.example/", visits: 300, leads: 10 }],
  ...(o.approxDays ? { approxDays: o.approxDays } : {}),
});

const input = {
  client,
  month: "2026-09",
  today: "2026-10-10",
  gsc: null,
  gscNote: "No Search Console here.",
  work: [{ id: "w1", kind: "blog", title: "Blog: ceramic coating cost", status: "done", area: "content", doneOn: "2026-09-18" }],
  links: [],
  prReleases: [],
  syndication: [],
  issues: [],
};

// --- the snapshot: with, without, and an old one ----------------------------------------------------------------------------------
{
  const spec = { kind: "month", month: "2026-09" };
  const withGa = assemble(spec, client, { ga4: ga4() }, 1);
  assert.equal(withGa.ga4.google.leads, 45);
  assert.equal(withGa.version, 1, "the snapshot version does not change: fields are only added");
  const without = assemble(spec, client, {}, 1);
  assert.equal("ga4" in without, false, "a client without Analytics has a snapshot exactly as before");
  assert.equal(JSON.stringify(without), JSON.stringify(assemble(spec, client, { ga4: null }, 1)));
  ok("a snapshot carries visits and leads when the client has them, and is unchanged when it does not");
}

// --- the monthly report -----------------------------------------------------------------------------------------------------------
{
  // Without Analytics: the page is the page it was before this change (the GA-1 version of monthly.ts is the golden).
  let golden = null;
  const tmp = path.join(root, "src/lib/report/monthly_golden_tmp.ts");
  try {
    fs.writeFileSync(tmp, execFileSync("git", ["show", "f134336:src/lib/report/monthly.ts"], { cwd: root, encoding: "utf8" }));
    golden = await import(`../src/lib/report/monthly_golden_tmp.ts?${Date.now()}`);
  } catch (e) {
    console.log(`  (skipped the byte-for-byte check against the GA-1 report: ${String(e.message).split("\n")[0]})`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  const html = renderReportHtml(buildReport(input));
  if (golden) {
    assert.equal(html, golden.renderReportHtml(golden.buildReport(input)), "no Analytics: the same page, byte for byte");
    assert.equal(JSON.stringify(buildReport(input)), JSON.stringify(golden.buildReport(input)), "and the same report data");
    ok("a client without Analytics gets the same report, byte for byte, as before");
  }
  assert.equal(renderReportHtml(buildReport({ ...input, analytics: null })), html);
  assert.ok(!/Google Analytics|Visits and leads/.test(html), "absent, not empty");

  const a = { month: ga4(), previous: ga4({ start: "2026-08-01", end: "2026-08-31", visits: 810, leads: 30, stayed: 0.5, leadRate: 0.0375 }) };
  const r = buildReport({ ...input, analytics: a });
  assert.ok(r.analytics, "the report holds the part");
  assert.equal(r.analytics.visits.now, 900);
  assert.equal(r.analytics.visits.prev, 810);
  // Monthly totals lead; daily-rate comparisons remain separate and explicitly labeled.
  assert.equal(r.analytics.visits.changePct, 11.1);
  assert.equal(r.analytics.dailyChange.visits,14.8);
  assert.equal(r.analytics.leads.changePct, 50);
  assert.equal(r.analytics.dailyChange.leads,55);
  assert.equal(r.analytics.comparisonBasis,"monthly totals");
  const page = renderReportHtml(r);
  assert.match(page, /<h2>Visits and leads from Google<\/h2>/);
  assert.match(page, /Visits from Google/);
  assert.match(page, /Pages that brought the leads/);
  assert.match(page, /<td>Ppf page<\/td>/, "a page is shown by its name, never its address");
  assert.match(page, /your website visits data, our ranking checks/, "the notes name the source, in plain words");
  assert.ok(r.headline.some((h) => /45 leads from Google in September 2026 \(30 the month before\)/.test(h)));
  assert.equal(htmlRuleProblem(page), null, "the page breaks no hard rule");
  assert.ok(!/session|key event|engaged/i.test(page.replace(/<style[\s\S]*?<\/style>/g, "")), "plain words: no GA4 jargon on the page");
  ok("the monthly report gets visits and leads from Google, plainly worded, with separate total and daily-rate changes");

  // no previous month: nothing to compare with, no invented change
  const first = buildReport({ ...input, analytics: { month: ga4(), previous: null } });
  assert.equal(first.analytics.visits.changePct, null);
  assert.ok(!/vs last month/.test(renderReportHtml(first).split("Visits and leads from Google")[1].split("</section>")[0]));
  // no lead events: visits only, leads are not counted (not "0 leads")
  const noLeads = buildReport({ ...input, analytics: { month: ga4({ leadEvents: [], leads: 0, leadRate: 0, topPages: [] }), previous: null } });
  assert.equal(noLeads.analytics.leads, null);
  assert.ok(!/<div class="kl">Leads<\/div>/.test(renderReportHtml(noLeads)));
  // approximate days are said
  assert.match(renderReportHtml(buildReport({ ...input, analytics: { month: ga4({ approxDays: 2 }), previous: null } })), /approximate/);
  // A measured zero is retained and differs from unavailable Analytics.
  assert.equal(buildAnalytics({ month: ga4({ visits: 0 }), previous: null }).visits.now,0);
  assert.equal(buildAnalytics(null),null);
  // a connected client whose month Analytics cannot cover: said under "About these numbers", no section
  const gap = buildReport({ ...input, analyticsNote: "Google Analytics starts on 2026-09-10, after 2026-09-01." });
  assert.equal(gap.analytics, undefined);
  assert.ok(gap.notes.some((n) => /not in this report: Google Analytics starts on 2026-09-10/.test(n)));
  ok("no previous month, no lead events, approximate days and a month Analytics doesn't cover are each handled honestly");
}

// --- since we started -------------------------------------------------------------------------------------------------------------
{
  const startSpec = { kind: "start", day: "2026-02-01" };
  const nowSpec = { kind: "now", day: "2026-10-10" };
  const baseWith = assemble(startSpec, client, { ga4: ga4({ start: "2026-01-04", end: "2026-01-31", visits: 400, leads: 12, stayed: 0.4, leadRate: 0.03 }) }, 1);
  const nowWith = assemble(nowSpec, client, { ga4: ga4({ start: "2026-09-10", end: "2026-10-07", visits: 900, leads: 45 }) }, 2);
  const f = sinceFigures(baseWith, nowWith);
  assert.deepEqual(f.ga4Visits, { base: 400, now: 900 });
  assert.deepEqual(f.ga4Leads, { base: 12, now: 45 });
  const rep = buildSinceReport({ client, startedOn: "2026-02-01", baselineId: 1, baseline: baseWith, now: nowWith, work: [] });
  assert.ok(rep.headline.some((h) => /Visits from Google: 400 .* 900 .*\(\+125%\)/.test(h)), rep.headline.join(" | "));
  assert.ok(rep.headline.some((h) => /Leads from Google: 12 at the start, 45 now/.test(h)));
  const page = renderSinceHtml(rep);
  assert.match(page, /<h2>Visits and leads from Google<\/h2>/);
  assert.match(page, /was 400/);
  assert.equal(htmlRuleProblem(page), null);

  // the start predates Analytics: only "now" is shown, and the page says why the start has none (never a fake zero)
  const baseNo = { ...assemble(startSpec, client, {}, 1), gaps: ["Google Analytics starts on 2026-03-01, after 2026-01-04, so there are no visit or lead numbers for 2026-01-04 to 2026-01-31."] };
  const f2 = sinceFigures(baseNo, nowWith);
  assert.deepEqual(f2.ga4Visits, { base: null, now: 900 });
  const rep2 = buildSinceReport({ client, startedOn: "2026-02-01", baselineId: 1, baseline: baseNo, now: nowWith, work: [] });
  assert.ok(!rep2.headline.some((h) => /Visits from Google/.test(h)), "nothing is claimed about a side that has no number");
  const page2 = renderSinceHtml(rep2);
  assert.match(page2, /At the starting point: TO CONFIRM\. Your website visits data starts on 2026-03-01/);
  assert.ok(!/was 0/.test(page2));
  assert.ok(rep2.notes.some((n) => /Google Analytics starts on 2026-03-01/.test(n)), "the gap is also in 'About these numbers'");

  // neither has it: no key, no section, same page as before
  const f3 = sinceFigures(assemble(startSpec, client, {}, 1), assemble(nowSpec, client, {}, 2));
  assert.equal("ga4Visits" in f3, false);
  assert.ok(!/Visits and leads from Google/.test(renderSinceHtml(buildSinceReport({ client, startedOn: "2026-02-01", baselineId: 1, baseline: assemble(startSpec, client, {}, 1), now: assemble(nowSpec, client, {}, 2), work: [] }))));
  ok("since we started: start against now, an honest 'not available' where Analytics did not exist yet, nothing for a client without it");
}

// --- an old frozen snapshot (written before Analytics existed) still reads everywhere ---------------------------------------------
{
  const old = JSON.parse(JSON.stringify(assemble({ kind: "month", month: "2026-08" }, client, { work: { source: "w", day: "2026-08-31", doneToDate: 3 } }, 1)));
  delete old.ga4;
  const nowSnap = assemble({ kind: "now", day: "2026-10-10" }, client, { ga4: ga4() }, 2);
  assert.doesNotThrow(() => sinceFigures(old, nowSnap));
  assert.doesNotThrow(() => renderSinceHtml(buildSinceReport({ client, startedOn: "2026-08-01", baselineId: 1, baseline: old, now: nowSnap, work: [] })));
  assert.doesNotThrow(() => renderSinceHtml(buildSinceReport({ client, startedOn: "2026-08-01", baselineId: 1, baseline: old, now: JSON.parse(JSON.stringify(old)), work: [] })));
  ok("a snapshot frozen before Analytics still reads");
}
console.log("ga4 report check: ok");
