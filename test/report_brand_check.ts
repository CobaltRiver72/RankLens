// The Shop Positioner brand on every report RankLens draws (src/lib/report/brand/): the agency's skin and section order, its plain voice and its
// hard rules, on the monthly report, "Since we started", the year in review, the portfolio and the links summary. Pure: no server.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_brand_check.ts
import assert from "node:assert/strict";
import { JARGON, NEVER_TACTICS, TO_CONFIRM, plainText, noEmDash } from "../src/lib/report/brand/plain";
import { assetsBlock, withoutAssets, withoutBrandFurniture } from "../src/lib/report/brand/skin";
import { htmlRuleProblem, renderReportHtml, buildReport, type ReportInput } from "../src/lib/report/monthly";
import { renderSinceHtml } from "../src/lib/report/since";
import { renderYearHtml } from "../src/lib/report/year";
import { buildPortfolio, renderPortfolioHtml } from "../src/lib/report/portfolio";
import { renderBacklinkReportHtml } from "../src/lib/backlinks/clientReportHtml";
import { CLIENT, monthlyInput, monthlyReport, sinceReport, yearReport } from "./lib/brandFixture";

const ok = (m: string) => console.log(`  ✓ ${m}`);
/** What a reader sees: the page without its styles, scripts and tags. */
const visible = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&middot;/g, "·").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const hits = (text: string, terms: readonly string[]) => terms.filter((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text));

const pages: Record<string, string> = {
  monthly: renderReportHtml(monthlyReport()),
  since: renderSinceHtml(sinceReport()),
  year: renderYearHtml(yearReport()),
  links: renderBacklinkReportHtml({
    reportName: CLIENT.name,
    date: "2026-11-05",
    dateText: "Nov 5, 2026",
    totalLinks: 120,
    totalDomains: 80,
    confirmed: 30,
    multiSource: 45,
    coveragePct: 40,
    buckets: [{ label: "Confirmed in Google's own data and by another source", count: 30 }],
    top: [{ domain: "naplesnews.example", target: "/ceramic-coating/", strength: 52 }, { domain: "swfldirectory.example", target: null, strength: null }],
    notListed: 3,
    unchecked: 12,
    onlyInGoogle: 0,
  }),
};

// --- the skin: the agency's fonts and logos, embedded, nothing fetched ---------------------------------------------------------------------
for (const [name, html] of Object.entries(pages)) {
  assert.match(html, /@font-face\{font-family:'Orbitron'[^}]*src:url\('data:font\/ttf;base64,/, `${name}: Orbitron is in the page`);
  assert.match(html, /--logo-lockup:url\('data:image\/png;base64,/, `${name}: the corner logo is in the page`);
  assert.match(html, /--logo-mark-black:url\('data:image\/png;base64,/, `${name}: the watermark mark`);
  assert.match(html, /--logo-mark-white:url\('data:image\/png;base64,/, `${name}: the cover mark`);
  assert.match(html, /class="sp-head"><div class="lockup"/, `${name}: the logo row repeats on every printed page`);
  assert.match(html, /class="sp-ghost"/, `${name}: the ghost watermark`);
  assert.match(html, /&copy; Shop Positioner LLC 20\d\d &nbsp;\|&nbsp; shoppositioner\.com/, `${name}: the footer`);
  assert.match(html, /<div class="cover">[\s\S]*SEO Progress Report/, `${name}: the black cover`);
  for (const hex of ["#ED1E24", "#0B0B0D", "#1B1E22", "#5C6168", "#9A9A9A", "#D9D9D9", "#F5F5F5"]) assert.ok(html.includes(hex), `${name}: the kit's ${hex}`);
  assert.match(html, /@page\{size:A4;margin:0\}/, `${name}: A4, no page margin for a browser to print its address in`);
  assert.match(html, /@media print/, `${name}: print rules`);
  assert.doesNotMatch(html, /<script|<link |@import|src="https?:|url\(['"]?https?:|<iframe/i, `${name}: self-contained: no scripts, no remote font or file`);
  assert.ok(html.length < 400_000, `${name}: a stored page stays a sensible size (${html.length})`);
}
ok("every report: Orbitron and the three logos embedded, the logo row and footer on every page, the kit's colours, A4, nothing fetched");

// --- the words: no em dash, no jargon, no agency name inside the report -------------------------------------------------------------------
const portfolio = renderPortfolioHtml(buildPortfolio({ generatedOn: "2026-11-05", rows: [], preparedBy: "Demo Agency" }));
for (const [name, html] of Object.entries({ ...pages, portfolio })) {
  assert.ok(!html.includes("—") && !/&mdash;/i.test(html), `${name}: not one em dash anywhere in the page`);
}
for (const [name, html] of Object.entries(pages)) {
  const text = visible(html);
  assert.deepEqual(hits(text, JARGON), [], `${name}: no SEO jargon the kit bans`);
  assert.deepEqual(hits(text, NEVER_TACTICS), [], `${name}: no off-page tactic named`);
  assert.doesNotMatch(text, /RankLens|Ahrefs|Semrush|DataForSEO|Search Console|disavow/i, `${name}: no tool or internal name`);
  assert.equal(htmlRuleProblem(html, null), null, `${name}: no agency name or disavow inside the report`);
  assert.doesNotMatch(withoutBrandFurniture(html), /shop\s*positioner/i, `${name}: the agency is named on its cover, footer and closing panel only`);
}
ok("no em dash, none of the kit's banned jargon, no tool or product name, and the agency's name only in its own furniture");

// --- the voice's rules, one by one ---------------------------------------------------------------------------------------------------------
assert.equal(noEmDash("clicks up — a lot"), "clicks up, a lot");
assert.equal(plainText("5,000 impressions and a 4% CTR"), "5,000 appearances and a 4% share that clicked");
assert.equal(plainText("A 301 redirect and a canonical tag"), "A permanent forward and a preferred-page setting");
assert.equal(plainText("RankLens saw it done"), "We saw it done");
assert.equal(plainText("Redirected the old page"), "Forwarded the old page");
assert.equal(plainText(plainText("Backlinks from referring domains")), "Links from other websites from websites linking to the site", "safe to run twice");
for (const [name, html] of Object.entries(pages)) {
  if (name === "links") continue;
  assert.match(html, /Google makes about four major algorithm updates a year plus small unannounced changes daily\. We do not control the algorithm/, `${name}: the timelines paragraph is in every report`);
}
ok("the wording filter turns jargon into plain words (and is safe to run twice); every report carries the Google-updates paragraph");

// --- the kit's section order, numbered ------------------------------------------------------------------------------------------------------
{
  const m = pages.monthly;
  const at = (s: string | RegExp) => m.search(s);
  const order = [/Section 1 · The short version/, /Section 2 &middot; Where you rank now/, /Section 3 &middot; The honest part/, /Section 4 &middot; What was done, on the site/, /Section 5 &middot; What was done, off the site/, /Section 6 &middot; What happens next/].map(at);
  assert.ok(order.every((n) => n > 0), "all six sections are numbered");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "cover, short version, where you rank, honest part, on-page, off-page, what happens next");
  assert.ok(m.indexOf("The on-page work") < m.indexOf("The off-page work"), "on-page work and off-page work are separate sections");
  assert.ok(m.indexOf("Section 6") < m.indexOf('class="close"'), "the black closing panel ends it");
  assert.equal((m.match(/class="askbox"/g) ?? []).length, 0, "the red ask box only exists when there is an ask (never invented)");
  assert.match(m, /<div class="stats">(<div class="stat">.*?<\/div>){2,4}<\/div>/, "a row of stat boxes under the short version");
  ok("the kit's slide order: short version, where you rank, the honest part, on-page, off-page, what happens next, then the close");
}

// --- the honest part: every decline paired with what is being done, and the chart from real numbers -------------------------------------------
{
  const m = pages.monthly;
  assert.match(m, /<section class="honest"><div class="eyebrow">[^<]*<\/div><h2>What looks off, and what we are doing about it<\/h2>/);
  assert.match(m, /What the numbers say/);
  assert.match(m, /What we are doing about it\./);
  assert.match(m, /lost 61\.3% of its clicks[\s\S]*It is on next month(?:'|&#39;)s plan\./, "a page that lost clicks is paired with what is planned for it");
  assert.match(m, /<figure class="chart"><div class="chart-title">Last month set to 100<\/div>/, "the appearances against clicks chart, last month set to 100");
  assert.match(m, /<rect [^>]*fill="#9A9A9A"[\s\S]*<rect [^>]*fill="#ED1E24"/, "last month in grey, this month in red");
  const flat = renderReportHtml(buildReport(monthlyInput({ gsc: { ...monthlyInput().gsc!, totals: { clicks: 410, impressions: 9000, ctr: 0.05, position: 12 }, prevTotals: { clicks: 400, impressions: 7000, ctr: 0.05, position: 12 }, pagesNow: [], pagesPrev: [] }, issues: [], rankings: null, ai: null, links: [], analytics: null })));
  assert.match(flat, /You appeared in Google \d+(\.\d+)?% more often than last month, and the number of people clicking through stayed about the same/, "appearances up, clicks flat: said plainly");
  const noChart = renderReportHtml(buildReport(monthlyInput({ gsc: null, analytics: null })));
  assert.doesNotMatch(noChart, /class="chart"/, "no chart without real numbers on both sides");
  ok("the honest part: a dark band, the declines each paired with what is being done, the last-month-set-to-100 chart in grey and red, only from real figures");
}

// --- a number we do not have says TO CONFIRM -----------------------------------------------------------------------------------------------------
{
  const noPos = renderReportHtml(buildReport(monthlyInput({ gsc: { ...monthlyInput().gsc!, totals: { clicks: 412, impressions: 9800, ctr: 0.04, position: null } } })));
  assert.match(visible(noPos), new RegExp(`Average place on Google\\s*${TO_CONFIRM}|${TO_CONFIRM}\\s*Average place on Google`), "a missing average place is TO CONFIRM");
  assert.match(noPos, /<div class="kv tc">TO CONFIRM<\/div>/);
  assert.ok(!/(?:>|\s)0(?:\.0)?<\/div><div class="kl">Average place/.test(noPos), "never a zero in its place");
  const strength = renderBacklinkReportHtml({ reportName: "X", date: "2026-11-05", dateText: "Nov 5, 2026", totalLinks: 1, totalDomains: 1, confirmed: 0, multiSource: 0, coveragePct: null, buckets: [], top: [{ domain: "a.example", target: "/", strength: null }], notListed: 0, unchecked: 0, onlyInGoogle: 0 });
  assert.equal((strength.match(/TO CONFIRM/g) ?? []).length >= 2, true, "a missing score and a missing share are TO CONFIRM on the links summary");
  const s = sinceReport();
  const withoutStart = renderSinceHtml({ ...s, baseline: { ...s.baseline, ga4: undefined }, now: { ...s.now, ga4: { source: "Google Analytics", day: "2026-11-05", period: { start: "2026-10-09", end: "2026-11-05" }, timeZone: null, leadEvents: [], google: { visits: 500, stayed: 0.5, leads: 0, leadRate: 0 }, all: { visits: 900, stayed: 0.5, leads: 0, leadRate: 0 }, topPages: [] } as never } });
  assert.match(withoutStart, /At the starting point: TO CONFIRM\./, "a starting point with no figure says so, not a zero");
  ok("a figure RankLens does not hold prints TO CONFIRM (red, capitals) in a stat box, a table cell or a sentence, never a guess and never a zero");
}

// --- nothing empty, and an older stored report still opens ------------------------------------------------------------------------------------
{
  const bare = renderReportHtml(buildReport({ client: CLIENT, month: "2026-10", today: "2026-11-05", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [] }));
  assert.doesNotMatch(bare, /What Google sent you|Visits and leads|next to the competition|Google Business Profile|AI visibility|Visibility on the map|The on-page work|The off-page work/, "no data: no empty branded section");
  assert.match(bare, /class="cover"/);
  assert.match(bare, /Google makes about four major algorithm updates/, "the standing paragraph still closes the report");
  // a report stored before this skin: no builtOn, no startedOn, a headline with an em dash and the old words
  const stored = JSON.parse(JSON.stringify(monthlyReport())) as Record<string, unknown>;
  delete stored.builtOn;
  delete stored.startedOn;
  delete stored.didItWork;
  delete stored.market;
  stored.headline = ["412 clicks and 9,800 impressions from Google in October 2026 — clicks up 2% on September 2026.", "3 keywords reached page 1."];
  const old = renderReportHtml(stored as never);
  assert.ok(!old.includes("—"), "an older report's em dash is gone");
  assert.match(visible(old), /9,800 appearances/, "and its old words are plain");
  assert.doesNotMatch(visible(old), /impression|keyword/i);
  assert.match(old, /class="cover"/);
  ok("a client with no Google, Analytics or research data gets no empty branded section; a report stored before the skin still opens, in the skin, in plain words");
}

// --- the page keeps whole sections together ----------------------------------------------------------------------------------------------------
{
  assert.match(pages.monthly, /<section class="keep">/, "short sections are kept whole on a page");
  assert.match(pages.monthly, /section\.honest\{break-inside:avoid\}/);
  assert.match(pages.monthly, /tr\{break-inside:avoid\}/);
  assert.match(pages.monthly, /thead\{display:table-header-group\}/, "a table that has to cross a page repeats its header");
  const longTable = renderReportHtml(buildReport(monthlyInput({ rankings: { ...monthlyInput().rankings!, keywords: Array.from({ length: 30 }, (_, i) => ({ ...monthlyInput().rankings!.keywords[0], keyword: `search ${i}` })) } })));
  assert.match(longTable, /<table class="long">/, "a table too long for a page is allowed to cross it");
  ok("print rules: short sections stay whole, rows never split, a long table crosses a page with its header repeated");
}

// --- the stored page and the model's copy ------------------------------------------------------------------------------------------------------
{
  const light = withoutAssets(pages.monthly);
  assert.ok(light.length < pages.monthly.length - 80_000 && !light.includes("base64,AAEAAAAV"), "the copy a model reads leaves the embedded font and logos out");
  assert.ok(assetsBlock().includes('id="sp-assets"'));
  ok("the fonts and logos live in one block, so a reader that only needs the words can leave it out");
}

console.log("report_brand_check: all passed");
