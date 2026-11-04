// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// Reports R5: one style for every client (plain language, on-your-website vs away-from-it work, "The honest part", print and phone rules).
// The Shop Positioner `seo-report-deck` skill is not on this machine, so this follows the plan's own style rules (docs/REPORTS-PLAN.md §4).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_r5_check.ts
import assert from "node:assert/strict";
import { buildReport, honestPart, plainNote, prettyLocation, legacyRenderReportHtml as renderReportHtml, type ReportInput } from "../src/lib/report/monthly";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const input = (name: string, o: Partial<ReportInput> = {}): ReportInput => ({
  client: { id: name, name, domain: `${name.toLowerCase().replace(/\W/g, "")}.example` }, month: "2026-10", today: "2026-11-05", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [], ...o,
});
const styleOf = (html: string) => html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
const bare = (html: string) => withoutBrandFurniture(html);

{
  assert.equal(prettyLocation("Naples,Florida,United States"), "Naples, Florida");
  assert.equal(prettyLocation("Naples, FL"), "Naples, FL");
  assert.equal(prettyLocation("United States"), "United States", "a lone country is kept");
  assert.equal(prettyLocation("Fort Myers, Florida, USA"), "Fort Myers, Florida");
  ok("a stored place name reads like a person writes it");
}

{
  const work = [
    { id: "a", kind: "redirect", title: "t", status: "done", doneOn: "2026-10-03", clientLine: "Combined two Estero pages into one." },
    { id: "b", kind: "internal-links", title: "t", status: "done", doneOn: "2026-10-04", clientLine: "Added links from 3 pages." },
    { id: "c", kind: "guest-post", title: "t", status: "done", doneOn: "2026-10-05", clientLine: "Placed an article on a local blog." },
    { id: "d", kind: "gmb-photos", title: "t", status: "done", doneOn: "2026-10-06", clientLine: "Added 19 photos to your Google Business Profile." },
  ];
  const r = buildReport(input("The Shop", { work }));
  const html = renderReportHtml(r);
  const on = html.indexOf("The on-page work"), off = html.indexOf("The off-page work");
  assert.ok(on > 0 && off > on, "on-page first, then off-page");
  assert.ok(html.indexOf("Combined two Estero pages") > on && html.indexOf("Combined two Estero pages") < off, "a redirect is on the website");
  assert.ok(html.indexOf("Added links from 3 pages") < off, "internal links are on the website");
  assert.ok(html.indexOf("Placed an article") > off && html.indexOf("Added 19 photos") > off, "articles and the Google profile are away from it");
  const onlyOff = renderReportHtml(buildReport(input("The Shop", { work: [work[2]] })));
  assert.doesNotMatch(onlyOff, /The on-page work/, "an empty side is not shown");
  ok("work is split into the on-page and the off-page work, each side only when it has something");
}

{
  const rep = buildReport(input("The Shop", {
    links: [{ id: "l", vendor: "v", target: "/x/", anchor: "a", status: "lost", cost: 50 } as never],
    issues: [{ id: "i", status: "open", severity: "high", title: "x" } as never],
  }));
  const h = honestPart({ ...rep, didItWork: [{ line: "Title change on your ceramic page.", doneOn: "2026-09-04", after: 28, verdict: "flat", verdictText: "No clear change", note: "Indicative, not proof." }, { line: "Better page.", doneOn: "2026-09-05", after: 28, verdict: "improved", verdictText: "Up", note: "" }] });
  assert.ok(h.attention.some((x) => /not shown a gain yet/i.test(x)), "work that did not move is said plainly, in one line");
  assert.ok(!h.attention.some((x) => /Better page/.test(x)), "what worked is not listed as a problem");
  const html = renderReportHtml({ ...rep, didItWork: [] });
  assert.match(html, /<section class="honest">/);
  assert.match(html, /Google makes about four major algorithm updates a year/, "the timelines paragraph is in every report");
  assert.match(html, /About these numbers/, "the notes are kept under it");
  assert.doesNotMatch(html, /Notes on these numbers/);
  ok("the honest part: what did not move, what the numbers cannot say; what worked is not in it");
}

{
  const a = renderReportHtml(buildReport(input("Alpha Auto")));
  const b = renderReportHtml(buildReport(input("Bravo Tint", { preparedBy: "Some Agency" })));
  assert.equal(styleOf(a), styleOf(b), "one stylesheet for every client");
  assert.match(a, /<meta name="viewport" content="width=device-width,initial-scale=1">/);
  assert.match(a, /@media screen and \(max-width:560px\)/, "a phone layout");
  assert.match(a, /@media print/);
  assert.match(a, /@page\{size:A4;margin:0\}/, "A4, and no page margin for a browser to print its address in");
  assert.match(a, /print-color-adjust:exact/);
  assert.match(a, /Section 1 \u00b7 The short version/);
  assert.doesNotMatch(a, /<script|<link |src="http|@import|url\(http/i, "self-contained: no scripts, no outside files");
  assert.doesNotMatch(bare(a + b), /Shop\s*Positioner|disavow/i, "the agency is on its cover, footer and closing panel only");
  assert.match(a, /&copy; Shop Positioner LLC 2026/, "the footer is on every page");
  assert.match(b, /prepared by Some Agency/, "the agency's name shows only when the owner typed it as Prepared by");
  assert.doesNotMatch(a, /prepared by/);
  ok("one stylesheet for every client, a phone layout, print rules, no outside files, no agency name unless typed");
}
console.log("report_r5_check: all passed");
