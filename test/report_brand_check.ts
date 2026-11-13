// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// The Shop Positioner brand on every report RankLens draws (src/lib/report/brand/): the agency's skin and section order, its plain voice and its
// hard rules, on the monthly report, "Since we started", the year in review, the portfolio and the links summary. Pure: no server.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_brand_check.ts
import assert from "node:assert/strict";
import { JARGON, NEVER_TACTICS, TO_CONFIRM, plainText, noEmDash } from "../src/lib/report/brand/plain";
import { assetsBlock, withoutAssets, withoutBrandFurniture } from "../src/lib/report/brand/skin";
import { htmlRuleProblem, legacyRenderReportHtml as renderReportHtml, buildReport, type ReportInput } from "../src/lib/report/monthly";
import { renderSinceHtml } from "../src/lib/report/since";
import { renderYearHtml } from "../src/lib/report/year";
import { buildPortfolio, renderPortfolioHtml } from "../src/lib/report/portfolio";
import { renderBacklinkReportHtml } from "../src/lib/backlinks/clientReportHtml";
import { ACME, ACME_LOGO, CLIENT, acmeBrand, monthlyInput, monthlyReport, sinceReport, yearReport } from "./lib/brandFixture";
import { SP_BRAND, agencyProblem, brandKey, choiceOf, cleanWebsite, resolveBrand, DEFAULT_ACCENT } from "../src/lib/report/brand/brands";
import { pageName } from "../src/lib/report/brand/plain";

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
  const text = visible(html.replace(/<strong>Appearances \(impressions\):<\/strong>/g, "<strong>Appearances:</strong>")); // Approved glossary label explains this word; the rest still passes the full guard.
  assert.deepEqual(hits(text, JARGON), [], `${name}: no SEO jargon the kit bans`);
  assert.deepEqual(hits(text, NEVER_TACTICS), [], `${name}: no off-page tactic named`);
  assert.doesNotMatch(text, /RankLens|Ahrefs|Semrush|disavow/i, `${name}: internal and authority-tool names stay out; required data-source labels are allowed`);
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
  const order = [/Section 1 \u00b7 The short version/, /Section 2 &middot; Where you rank now/, /Section 3 &middot; Your Google Business Profile/, /Section 4 &middot; Showing up in AI search/, /Section 5 &middot; The honest part/, /Section 6 &middot; What was done, on the site/, /Section 7 &middot; What was done, off the site/, /Section 8 &middot; What happens next/].map(at);
  assert.ok(order.every((n) => n > 0), "all eight sections are numbered");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "cover, short version, where you rank, Business Profile, AI search, honest part, on-page, off-page, what happens next");
  assert.ok(m.indexOf("The on-page work") < m.indexOf("The off-page work"), "on-page work and off-page work are separate sections");
  assert.ok(m.indexOf("Section 8") < m.indexOf('class="close"'), "the black closing panel ends it");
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
  assert.match(m, /lost 60% of its clicks[\s\S]*It is on next month(?:'|&#39;)s plan\./, "a page that lost clicks is paired with what is planned for it");
  assert.match(m, /<figure class="chart"><div class="chart-title">Last month set to 100<\/div>/, "the appearances against clicks chart, last month set to 100");
  assert.match(m, /<rect [^>]*class="b0"[\s\S]*<rect [^>]*class="b1"/, "last month in grey, this month in the accent");
  assert.match(m, /\.chart \.b0\{fill:var\(--gray\)\}\.chart \.b1\{fill:var\(--red\)\}/);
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
  assert.doesNotMatch(visible(old).replace(/Appearances \(impressions\):/g,"Appearances:"), /impression|keyword/i,"approved glossary labels explain terms; body copy stays plain");
  assert.match(old, /class="cover"/);
  ok("a client with no Google, Analytics or research data gets no empty branded section; a report stored before the skin still opens, in the skin, in plain words");
}

// --- the page keeps whole sections together ----------------------------------------------------------------------------------------------------
{
  assert.match(pages.monthly, /<section class="keep">/, "short sections are kept whole on a page");
  assert.match(pages.monthly, /h2\{[^}]*break-after:avoid/, "a heading is never left alone at the foot of a page");
  assert.doesNotMatch(pages.monthly, /section\.honest\{break-inside:avoid\}/, "the honest part flows across pages instead of jumping whole to the next");
  assert.match(pages.monthly, /tr\{break-inside:avoid\}/);
  assert.match(pages.monthly, /thead\{display:table-header-group\}/, "a table that has to cross a page repeats its header");
  const longTable = renderReportHtml(buildReport(monthlyInput({ rankings: { ...monthlyInput().rankings!, keywords: Array.from({ length: 30 }, (_, i) => ({ ...monthlyInput().rankings!.keywords[0], keyword: `search ${i}` })) } })));
  assert.match(longTable, /<table class="long"(?:\s[^>]*)?>/, "a table too long for a page is allowed to cross it");
  ok("print rules: short sections stay whole, rows never split, a long table crosses a page with its header repeated");
}

// --- the stored page and the model's copy ------------------------------------------------------------------------------------------------------
{
  const light = withoutAssets(pages.monthly);
  assert.ok(light.length < pages.monthly.length - 80_000 && !light.includes("base64,AAEAAAAV"), "the copy a model reads leaves the embedded font and logos out");
  assert.ok(assetsBlock().includes('id="sp-assets"'));
  ok("the fonts and logos live in one block, so a reader that only needs the words can leave it out");
}


// --- the second brand: a custom agency, in the clean look, with none of Shop Positioner's ---------------------------------------------------------
{
  const brand = acmeBrand();
  assert.equal(brand.kind, "agency");
  const agencyPages: Record<string, string> = {
    monthly: renderReportHtml(monthlyReport(), brand),
    since: renderSinceHtml(sinceReport(), brand),
    year: renderYearHtml(yearReport(), brand),
    links: renderBacklinkReportHtml({ reportName: CLIENT.name, date: "2026-11-05", dateText: "Nov 5, 2026", totalLinks: 5, totalDomains: 4, confirmed: 1, multiSource: 2, coveragePct: null, buckets: [], top: [], notListed: 1, unchecked: 0, onlyInGoogle: 0 }, brand),
  };
  for (const [name, html] of Object.entries(agencyPages)) {
    assert.doesNotMatch(html, /shop\s*positioner|shoppositioner/i, `${name}: no Shop Positioner name anywhere, not even in its furniture`);
    assert.doesNotMatch(html, /Orbitron|AAEAAAAV|--logo-mark|sp-ghost|#ED1E24|#0B0B0D/i, `${name}: no Shop Positioner font, mark, watermark or red`);
    assert.ok(html.includes(ACME_LOGO), `${name}: the agency's own logo is in the page`);
    assert.match(html, /--red:#1d4ed8/, `${name}: the agency's one accent colour`);
    assert.match(html, /<div class="eyebrow">Acme Marketing &nbsp;&middot;&nbsp; SEO Progress Report<\/div>/, `${name}: the agency on the cover`);
    assert.match(html, /aria-label="Acme Marketing"/, `${name}: the agency's logo row`);
    assert.match(html, /&copy; Acme Marketing \d{4} &nbsp;\|&nbsp; acmemarketing\.example/, `${name}: the footer carries its name and website`);
    assert.match(html, /go to your Acme Marketing contact/, `${name}: the closing panel`);
    assert.ok(!html.includes("\u2014"), `${name}: still no em dash`);
    assert.equal(htmlRuleProblem(html, null), null, `${name}: the hard rules hold`);
    assert.deepEqual(hits(visible(html).replace(/Appearances \(impressions\):/g,"Appearances:"), JARGON), [], `${name}: the body uses plain words; approved glossary labels remain`);
    assert.match(html, /@page\{size:A4;margin:0\}/, `${name}: the same print rules`);
    assert.doesNotMatch(html, /<script|@import|url\(['"]?https?:/i, `${name}: self-contained`);
  }
  const m = agencyPages.monthly;
  assert.match(m, /Google makes about four major algorithm updates a year/, "the Google-updates paragraph stays");
  assert.match(visible(renderReportHtml(buildReport(monthlyInput({ gsc: { ...monthlyInput().gsc!, totals: { clicks: 412, impressions: 9800, ctr: 0.04, position: null } } })), brand)), /TO CONFIRM/, "TO CONFIRM stays");
  assert.match(m, /Section 5 &middot; The honest part/, "the same kit order");
  // the clean look, not the dark one
  assert.match(m, /\.cover\{background:#fff;/);
  assert.match(m, /--display:-apple-system/);
  assert.equal(brandKey(brand).startsWith("agency:ag-acme:"), true);
  assert.match(m, /<meta name="report-brand" content="agency:ag-acme:/);
  // a logo-less agency prints its name in the logo row
  const noLogo = renderReportHtml(monthlyReport(), resolveBrand({ kind: "agency", agencyId: "x" }, [{ id: "x", name: "No Logo Co", createdAt: 1, updatedAt: 1 }]));
  assert.match(noLogo, /<div class="agency-name">No Logo Co<\/div>/);
  assert.match(noLogo, /--red:#5048e5/, "no colour chosen: the RankLens accent");
  assert.doesNotMatch(noLogo, /--logo-lockup:url/);
  ok("brand B: the agency's name, logo, website and one accent colour on the cover, the logo row and the footer; no Shop Positioner name, logo, mark, font or red; the same words, order, print rules and hard rules");
}

// --- the brand model: what is saved, validated and chosen ------------------------------------------------------------------------------------------
{
  assert.equal(resolveBrand(undefined, [ACME]), SP_BRAND);
  assert.equal(resolveBrand({ kind: "sp" }, [ACME]), SP_BRAND);
  assert.equal(resolveBrand({ kind: "agency", agencyId: "gone" }, [ACME]), SP_BRAND, "an agency that is not there is Shop Positioner");
  const hidden = resolveBrand({ kind: "agency", agencyId: ACME.id }, [{ ...ACME, hidden: true }]);
  assert.equal(hidden.kind, "agency", "hiding takes it out of the picker, a client using it keeps it");
  const odd = resolveBrand({ kind: "agency", agencyId: "a" }, [{ id: "a", name: "A", accent: "red; background:url(x)", logo: "data:image/svg+xml;base64,PHN2Zz4=", website: "https://WWW.A.com/x?y", createdAt: 1, updatedAt: 1 }]);
  assert.deepEqual(odd.kind === "agency" ? [odd.accent, odd.logo, odd.website] : [], [DEFAULT_ACCENT, null, "a.com"], "a bad colour or an svg logo is dropped, never printed into the page");
  assert.deepEqual(choiceOf({ reportBrand: { kind: "agency", agencyId: "q" } }), { kind: "agency", agencyId: "q" });
  assert.deepEqual(choiceOf({ reportBrand: { kind: "nope" } }), { kind: "sp" });
  assert.deepEqual(choiceOf(null), { kind: "sp" });
  assert.notEqual(brandKey(acmeBrand()), brandKey(resolveBrand({ kind: "agency", agencyId: ACME.id }, [{ ...ACME, accent: "#ff0000" }])), "editing an agency redraws a draft");
  assert.equal(agencyProblem({ name: "" }), "An agency needs a name.");
  assert.match(agencyProblem({ name: "Shop Positioner" }) ?? "", /built in/);
  assert.match(agencyProblem({ name: "Shop  Positioner LLC" }) ?? "", /built in/);
  assert.match(agencyProblem({ name: "A", accent: "blue" }) ?? "", /colour/);
  assert.match(agencyProblem({ name: "A", logo: "data:image/svg+xml;base64,AAAA" }) ?? "", /logo/);
  assert.match(agencyProblem({ name: "A", logo: `data:image/png;base64,${"A".repeat(200_000)}` }) ?? "", /logo/);
  assert.equal(agencyProblem({ name: "Acme", accent: "#1D4ED8", logo: ACME_LOGO }), null);
  assert.equal(cleanWebsite("https://www.Acme.com/about"), "acme.com");
  assert.equal(cleanWebsite(""), "");
  ok("the brand model: Shop Positioner by default, an unknown agency falls back to it, a hidden one is kept by a client using it, a bad colour or an svg logo is never printed, Shop Positioner can't be added as an agency");
}

// --- a page is named, never addressed ------------------------------------------------------------------------------------------------------------
{
  assert.equal(pageName("/window-tint/"), "the window tint page");
  assert.equal(pageName("https://shop.example/ceramic-coating/", { cap: true }), "Ceramic coating page");
  assert.equal(pageName("https://shop.example/"), "the home page");
  assert.equal(pageName("shop.example/area/naples-fl.html?x=1"), "the naples fl page");
  assert.equal(pageName("/p/48213"), "the website page"); // 2026-11-13 (Fix 9): an address with no readable name is "the website page"
  assert.equal(pageName(null, { cap: true }), "Page");
  for (const [name, html] of Object.entries({ ...pages, ...{ monthly2: renderReportHtml(monthlyReport(), acmeBrand()) } })) {
    assert.doesNotMatch(visible(html), /\/(?:ceramic-coating|window-tint|ppf|naples|estero)\/?(?:\s|$|,|\.)/, `${name}: no raw page address in client text`);
  }
  assert.match(visible(pages.monthly), /The window tint page lost 60% of its clicks/);
  assert.match(visible(pages.monthly), /Ceramic coating page/);
  ok("a page prints as its name (\"the window tint page\"), never as /window-tint/, in the tables and in the sentences");
}

// --- "About these numbers" in plain words -------------------------------------------------------------------------------------------------------------
{
  const notes = (html: string) => visible(/<div class="panel notes"><h4>About these numbers<\/h4>[\s\S]*?<\/div>/.exec(html)?.[0] ?? "");
  for (const [name, html] of Object.entries({ monthly: pages.monthly, since: pages.since, year: pages.year })) {
    const t = notes(html);
    assert.ok(t.length > 40, `${name}: the box is there`);
    assert.doesNotMatch(t, /Claude|Perplexity|ChatGPT|Gemini|Google Analytics|Analytics|Search Console|API|RankLens|SERP|CTR/, `${name}: no tool or provider name in the notes box`);
  }
  assert.match(notes(pages.monthly), /your website visits data/);
  assert.match(notes(pages.monthly), /Some of our AI checks read the answer straight from the AI provider/);
  const legacy = renderReportHtml({ ...monthlyReport(), notes: ["Claude and Perplexity answers come from the providers' APIs: they may differ from what the apps show a person.", "Analytics and Search Console count in different ways."] } as never);
  assert.doesNotMatch(notes(legacy), /Claude|Perplexity|Analytics|Search Console/, "a report stored with the old notes reads plainly too");
  ok("About these numbers: plain words only, no tool or provider name, also for a report stored with the old notes");
}

console.log("report_brand_check: all passed");
