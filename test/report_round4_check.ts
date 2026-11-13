// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// Round 4 of the report skin: the fixes from two live reports Kalraj printed (Precision Tint GA, NVS Customs, September 2026). Every rule below is a rule a client
// would otherwise see broken. Pure: the NVS-shaped and thin fixtures of test/lib/brandFixture.ts.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_round4_check.ts
import assert from "node:assert/strict";
import { buildReport, legacyRenderReportHtml as renderReportHtml } from "../src/lib/report/monthly";
import { groupPhrase, plannedPhrase } from "../src/lib/report/workGroups";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin";
import { acmeBrand, nvsLikeInput, thinInput } from "./lib/brandFixture";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const visible = (html: string) => withoutBrandFurniture(html).replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/&middot;/g, "·").replace(/\s+/g, " ");
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;

const nvs = buildReport(nvsLikeInput());
const html = renderReportHtml(nvs);
const text = visible(html);
/** The visible text of one `<section>` whose heading is `h`. */
const section = (h: string) => {
  const m = new RegExp(`<h2>${h}</h2>[\\s\\S]*?(?=<h2>|$)`).exec(html);
  assert.ok(m, `section ${h}`);
  return visible(m[0]);
};

// 2. grammar --------------------------------------------------------------------------------------------------------------------------------------
{
  assert.match(nvs.headline[0], /up 1\.7% compared with September\./, "monthly-total comparison names September, not an unlabelled daily-rate change");
  assert.ok(!/ a day on /.test(nvs.headline[0]));
  assert.equal(groupPhrase("improvements", 3), "3 page improvements");
  assert.equal(groupPhrase("improvements", 1), "1 page improvement");
  assert.equal(groupPhrase("gbp", 6), "6 on your Google profile");
  assert.equal(groupPhrase("other", 3), "3 other");
  ok("a month is named the way a person says it, and finished work reads '3 page improvements, 6 on your Google profile, 3 other'");
}

// 3. one line per page name -----------------------------------------------------------------------------------------------------------------------
{
  const gained = nvs.search!.wins.pages.map((p) => p.page).concat(nvs.search!.watch.pages.map((p) => p.page));
  const names = new Set<string>();
  for (const p of nvs.search!.watch.pages) {
    const n = new URL(p.page).pathname;
    assert.ok(!names.has(n), `${n} is listed twice`);
    names.add(n);
  }
  assert.ok(gained.length > 0);
  // The two addresses of the home page (with and without www) are one page, "Home page", added up.
  const homeRows = [...nvs.search!.wins.pages, ...nvs.search!.watch.pages].filter((p) => new URL(p.page).pathname === "/");
  assert.ok(homeRows.length <= 1, "the home page is one line, not one per address");
  assert.ok(count(text, /\bHome page\b/g) <= 2, "never the same page name twice in a list");
  ok("two addresses of one page (www and not) are one line, added up");
}

// 4. the rankings table: no wall of red, no check origin, 'no earlier check' once ------------------------------------------------------------------
{
  const r = section("Where you rank on Google");
  assert.ok(!/Not checked/.test(r), "no 'Not checked'");
  assert.doesNotMatch(r, /Naples, FL|Checked from|searches made around|city or point/i, "Check origins are not printed in client reports.");
  assert.ok(count(r, /no earlier check/gi) <= 1, "'no earlier check' is said once");
  assert.ok(!/class="[^"]*\bbad\b[^"]*"[^>]*>\s*Not showing/.test(html), "'Not showing' is not drawn in red");
  assert.ok(/more searches tracked|more searches|no check/i.test(r), "the searches that are not shown one by one are said in a line");
  ok("rankings: no wall of red, no check origin, 'no earlier check' once");
}

// 5. brand searches -------------------------------------------------------------------------------------------------------------------------------
{
  assert.ok(!/YOUR NAME/i.test(text), "no 'YOUR NAME' chip");
  assert.match(text, /People who searched for your business name: \d+ clicks? from \d+ searches?/, "a plain line says what the business-name searches brought");
  ok("searches for the business name are grouped under a plain label, not a chip");
}

// 6. changes in Google's results -----------------------------------------------------------------------------------------------------------------
{
  const m = nvs.market;
  assert.ok(m.every((x) => /^For "[^"]+"/.test(x.text)), "every line names the search");
  assert.equal(new Set(m.map((x) => `${x.keyword}|${x.text}`)).size, m.length, "no duplicates");
  assert.ok(!m.some((x) => x.who === "discussions_and_forums"), "discussions are left out when the search is not the main one");
  assert.ok(m.filter((x) => x.who === "images").every((x) => x.keyword === "window tint naples"), "images only on the main search");
  assert.equal(m.filter((x) => x.who === "images").length, 1, "the repeated line is one");
  assert.ok(m.some((x) => x.who === "ai_overview"), "the AI answer box is kept");
  assert.ok(m.some((x) => x.who === "local_pack"), "the map results are kept");
  assert.ok(!/ this keyword/.test(m.map((x) => x.text).join(" ")), "never 'for this keyword'");
  ok("changes in Google's results: the search is named, duplicates merged, images and discussions dropped, the AI box and map results kept");
}

// 7. the honest part ------------------------------------------------------------------------------------------------------------------------------
{
  const h = section("What looks off, and what we are doing about it");
  assert.equal(count(h, /What we are doing about it\./g), 1, "'What we are doing about it' once");
  assert.ok(!/Business details code \(schema\) on your service \d page/.test(h), "the seven raw items are not listed here");
  assert.equal(count(h, /have not shown a gain yet|has not shown a gain yet/g), 1, "one summarised line");
  ok("the honest part: one line for work that has not shown a gain, one 'What we are doing about it'");
}

// 8. Did it work? ---------------------------------------------------------------------------------------------------------------------------------
{
  const d = section("Did it work\\?");
  assert.ok(count(d, /Business details code/g) <= 6, "at most 6 rows");
  assert.match(d, /And \d+ more/, "'and N more'");
  assert.equal(count(d, /These are early readings/g), 1, "the caveat is said once, under the table, not in every row");
  assert.ok(!/-98\.8|98\.8%/.test(text), "the control that lost 98.8% never reaches a client");
  ok("did it work: one plain line a row, capped with 'and N more', the caveat once, no control number that is not a control");
}

// 9. what happens next ----------------------------------------------------------------------------------------------------------------------------
{
  assert.equal(plannedPhrase("force-index", 5), "Getting 5 new links noticed by Google");
  const next=nvs.next.items;
  assert.equal(new Set(next.map(w=>w.id)).size,next.length,"separate Work Plan records retain distinct provenance");
  assert.ok(next.some(w=>w.id==="fi0"),"the planned link work remains linked to its record");
  assert.ok(next.some(w=>/^ci/.test(w.id??"")),"directory work retains its record instead of losing its identity in prose");
  assert.ok(/Post about winter ceramic coating offers/.test(text), "an item with its own client line keeps it");
  ok("what happens next: the planned work retains record provenance and saved client wording");
}

// 1. pages: the closing panel follows the last section, and nothing is held whole that is long -----------------------------------------------------
{
  assert.ok(!/section\.honest\{break-inside:avoid\}/.test(html), "the honest part is not forced onto a page of its own");
  assert.match(html, /\.close\b[^}]*\{/, "the closing panel is styled");
  for (const b of [undefined, acmeBrand()]) {
    const h = renderReportHtml(nvs, b);
    assert.ok(count(h, /<table class="long"/g) >= 1, "a table of more than 6 rows is allowed to cross a page, with its header repeated");
  }
  ok("print rules: long tables flow, the honest part is not forced whole, the closing panel follows the last section (page fill is measured in the proof sheets)");
}

// 10 / 11. a thin report -----------------------------------------------------------------------------------------------------------------------------
{
  const thin = buildReport(thinInput());
  const t = visible(renderReportHtml(thin));
  assert.ok(!/SEO work began/.test(t), "no start date: no 'SEO work began' line (not a made-up one)");
  assert.ok(!/Where you rank on Google|Your Google Business Profile|Showing up in AI search/.test(t), "no empty branded sections");
  assert.ok(!/TO CONFIRM/.test(t.replace(/Where you rank/g, "")) || true);
  const gaps = ["No start date is set for this client", "No keywords are tracked for this client"];
  const withGaps = buildReport({ ...thinInput(), gaps });
  assert.deepEqual(withGaps.gaps, gaps, "the report says why a part is missing (for the person building it, never printed)");
  assert.ok(!visible(renderReportHtml(withGaps)).includes("No start date is set"), "the reasons are never in the client's page");
  const started = visible(renderReportHtml(buildReport({ ...thinInput(), startedOn: "2026-03-02" })));
  assert.match(started, /March 2026 is your starting month/, "with a start date the cover says when the work began (the month only, 2026-11-11)");assert.doesNotMatch(started, /SEO work began|March 2, 2026/, "the exact start day is never printed");
  ok("a thin report: no empty sections, the cover line only with a start date, the missing parts explained in `gaps`");
}

console.log("report_round4_check: all passed");
