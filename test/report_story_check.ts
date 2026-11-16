// FIX 18 batch 1: story_check.py's text checks are in the gate (each blocks Approve), and R1 (one total per sentence) for the line under the Google results table.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_story_check.ts
import assert from "node:assert/strict";
import { consistencyFindings, consistencyOf, storyFindings, storyText } from "../src/lib/report/consistency.ts";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { printedLines } from "../src/lib/report/consistency.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const f = (lines: string[], head: string[] = []) => storyFindings(lines, head).map((x) => x.what);
const has = (xs: string[], re: RegExp) => xs.some((x) => re.test(x));

// --- each text check of story_check.py ---
assert.ok(has(f(["21 of your 29 searches are in the top 3 on the Google map; this table lists 9 of your 34 searches."]), /two totals for "your searches": 29 and 34/));
assert.deepEqual(f(["21 of your 29 searches are in the top 3 on the Google map; this table lists 9 of your 29 searches."]), [], "the same total twice is fine");
assert.deepEqual(f(["21 of the 29 searches with a Google map reading are in the top 3 on the Google map. This table lists 9 of the 34 searches we track."]), [], "two named sets are fine");
const page = (note: string) => ["8 · Google results", "window tint naples", "#1", "9 · The map", "window tint estero", "In the Google results table this search is the top shop on the map. That is..."].map((l, i) => (i === 5 ? note : l));
assert.ok(has(f(page("In the Google results table this search is the top shop on the map. x")), /"window tint estero".*not a row of that table/));
assert.deepEqual(f(["8 · Google results", "window tint naples", "#1", "In the Google results table this search is the top shop on the map. x", "9 · The map"]), [], "a search that is a row of the table");
for (const [text, re] of [["Choose fitting new types.", /schema jargon/], ["Prepare an SEO blog.", /SEO blog/], ["hidden business and service information", /schema jargon/], ["It went live on local TV news sites.", /local TV news sites/], ["First results are shown above", /First results are shown above/], ["Add the agency email.", /internal wording/], ["Person schema", /internal wording/], ["Redirect 301 pages", /internal wording/]] as const) {
  assert.ok(has(f(["Our work", text]), re), text);
}
assert.ok(has(f(["Your press release appeared on", "Press release", "AP News"]), /placeholder "Press release"/));
assert.ok(has(f(["Weakest", "Weakest"]), /Two map grids are labelled "Weakest"/));
assert.ok(has(f(["Strongest", "x", "Strongest"]), /"Strongest"/));
assert.deepEqual(f(["Strongest", "Weakest"]), []);
const dn = (done: string, next: string) => ["2 · Our work", done, "3 · Next", next];
assert.ok(has(f(dn("Developed a new services structure for your Google listing.", "Review your Google listing against the services you offer.")), /new services structure/));
assert.ok(has(f(dn("Mapped out your Google posts for the coming month.", "Prepare Google listing posts.")), /Mapped out your Google posts/));
assert.ok(has(f(dn("Benchmarked your Google listing against the leading shops.", "Compare your listing with real competing shops.")), /Benchmarked/));
assert.deepEqual(f(dn("Benchmarked your Google listing against the leading shops.", "Use what we found about the top shops to close the gaps on your Google listing.")), [], "a new step is not a repeat");
assert.ok(has(f(["Leads from Google visits", "2", "Leads from those visits", "5"]), /bigger than the whole/));
assert.deepEqual(f(["Leads from Google visits", "9", "Leads from those visits", "5"]), []);
assert.ok(has(f(["No earlier reading", "0% before"]), /No earlier reading/));
// the headline lines are read too (the export puts them first)
assert.ok(has(f(["x"], ["Prepare an SEO blog."]), /SEO blog/));
assert.ok(storyText(["a"], ["h"]).startsWith("Headline"));
ok("story_check.py's checks are in the gate");

// --- they block: part of the stored result's findings ---
{
  const html = `<html><head><title>x</title></head><body><section><div class="ey">3 · Next</div><h2>Next</h2><p>Prepare an SEO blog and a location page.</p></section></body></html>`;
  const c = consistencyOf({ headline: [], client: { name: "Test Shop" }, month: "2026-10" } as never, html);
  assert.ok(c.findings.some((x) => /SEO blog/.test(x.what)));
  assert.equal(c.version, 7);
  ok("a story finding is a finding (it stops Approve)");
}

// --- R1: the line under the Google results table has one total per sentence ---
{
  const r = buildReport(monthlyInput());
  const lines = printedLines(renderReportHtml(r));
  const under = lines.find((l) => /searches with a Google map reading (?:is|are) in the top 3 on the Google map/.test(l))!;
  assert.ok(under, "the line is there");
  assert.doesNotMatch(under, /of your \d+ searches/, "never 'your N searches' with another N beside it");
  assert.deepEqual(storyFindings(lines, r.headline).filter((x) => /two totals/.test(x.what)), []);
  assert.deepEqual(consistencyFindings(r, renderReportHtml(r)).filter((x) => /two totals/.test(x.what)), []);
  ok("R1: the sentence under the table names its sets (N of the M with a map reading; K of the A tracked)");
}
console.log("report_story_check: ok");
