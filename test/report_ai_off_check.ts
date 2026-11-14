// Fix 11 (AI only where the package says so) on the report itself, with no server: the score without AI, every AI trace taken out of a report whose package
// shows no AI, hand edits kept, the other package rules waiting for their start date, and the Fix 10 lines made only from finished work.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_ai_off_check.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { buildMarketShare } from "../src/lib/report/marketShare.ts";
import { marketShareOf, overallShare, snapshotOf, withoutPlaces, type ShareSnapshot } from "../src/lib/market/share.ts";
import { aiInReportFor, aiInReportOf, resolvePackage, type ClientPackage } from "../src/lib/packages/model.ts";
import { hasAiTrace } from "../src/lib/report/aiOff.ts";
import { buildWorkGroups } from "../src/lib/report/workGroups.ts";
import { progressLine } from "../src/lib/report/progressLines.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// --- the setting: names, explicit values, no package ---
assert.deepEqual([aiInReportFor("Clarity", null).on, aiInReportFor("Foundation", null).on, aiInReportFor("Growth", undefined).on], [true, true, true]);
assert.deepEqual(["Level 1", "Level 2", "Level 3", "Level 4", "Starter"].map((n) => aiInReportFor(n, null).on), [false, false, false, false, false]);
assert.equal(aiInReportFor("Level 2", true).on, true);
assert.equal(aiInReportFor("Clarity", false).on, false);
assert.equal(aiInReportOf(undefined), true, "a report with no package information is left as it is");
const state = {
  packages: [
    { id: "cl", name: "Clarity", scope: "full", allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null },
    { id: "l2", name: "Level 2", scope: "maps-website", allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null },
    { id: "l1", name: "Level 1", scope: "maps-only", allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null },
  ],
  assignments: {
    a: [{ at: 1, by: "t", before: {}, after: { packageId: "l2", startDate: "2026-11-11", overrides: {}, notes: "" } }],
    b: [{ at: 1, by: "t", before: {}, after: { packageId: "cl", startDate: "2026-11-11", overrides: {}, notes: "" } }],
    c: [{ at: 1, by: "t", before: {}, after: { packageId: "l1", startDate: "2026-11-11", overrides: {}, notes: "" } }],
    d: [{ at: 1, by: "t", before: {}, after: { packageId: null, startDate: "2026-11-11", overrides: {}, notes: "" } }],
  },
};
const pk = (c: string, month: string) => resolvePackage(state, c, c, month, "2026-11-13");
assert.deepEqual([pk("a", "2026-10").state, pk("a", "2026-10").aiInReport], ["not-started", false], "a package that starts later still answers the AI question");
assert.deepEqual([pk("b", "2026-10").state, pk("b", "2026-10").aiInReport], ["not-started", true]);
assert.deepEqual([pk("a", "2026-11").state, pk("a", "2026-11").aiInReport], ["set", false]);
assert.equal(pk("d", "2026-11").aiInReport, false, "Package not set is off");
assert.equal(pk("nobody", "2026-11").aiInReport, false);
ok("AI in report: Foundation, Clarity, Growth on; Level 1 to 4 and Package not set off; an explicit setting wins; works before the start date");

// --- the score without AI ---
const cell = (value: number | null, measured = value != null) => ({ measured, state: (measured ? "losing" : "off") as never, value, label: measured ? "x" : "not measured", leader: null, youLead: false });
const market = (id: string, o: number, m: number, ai: number | null, demand: number | null = null) => ({
  id, title: id, service: id, area: "Naples", tier: "money" as const, demand, definition: JSON.stringify({ version: 1, places: ["organic", "mapPack", ...(ai != null ? ["ai"] : [])], supporting: [{}, {}, {}, {}, {}] }),
  cells: { organic: cell(o), mapPack: cell(m), grid: cell(null), ai: cell(ai), aiKeyword: cell(null), aiOverview: cell(null) } as never,
  ...marketShareOf({ organic: cell(o), mapPack: cell(m), ai: cell(ai) }), notMeasured: [] as never[],
});
const mk = (month: string, a: [number, number, number | null], b: [number, number, number | null]): ShareSnapshot => {
  const markets = [market("a", ...a), market("b", ...b)];
  return { v: 1, client: { id: "c", name: "C" }, month, kind: "final", asOf: "x", overall: overallShare(markets), markets, notMeasured: [] };
};
const now = mk("2026-10", [0.4, 0.2, 1], [0.6, 0.6, 0]);
const before = mk("2026-09", [0.3, 0.3, 0.9], [0.5, 0.5, 0.1]);
assert.equal(now.markets[0].share, 53, "with AI: mean of .4 .2 1.0");
const no = withoutPlaces(now, ["ai", "aiOverview"])!;
assert.deepEqual(no.markets.map((m) => m.share), [30, 60], "without AI: mean of .4 .2 = 30 and .6 .6 = 60");
assert.equal(no.overall.share, 45, "overall without AI is the average of the two markets (30 and 60), not the old 53 and 40");
assert.equal(now.markets[0].share, 53, "the stored snapshot is not changed");
const lone = withoutPlaces({ ...now, markets: [market("z", 0.5, 0.5, 0.5)].map((m) => ({ ...m, cells: { ...m.cells, mapPack: cell(null) } })) as never }, ["ai"])!;
assert.equal(lone.markets[0].share, null, "a market left with one place has no share, as everywhere else");
const part = buildMarketShare(no, withoutPlaces(before, ["ai", "aiOverview"]), { aiFree: true })!;
assert.equal(part.overall.share, 45);
assert.equal(part.overall.was, 40, "last month without AI: (30+50)/2 = 40");
assert.equal(part.overall.move, "up");
assert.equal(part.aiFree, true);
assert.ok(part.markets.every((m) => m.rows.every((r) => r.place !== "ai")), "no AI row in any market");
assert.ok(part.charts && part.charts.bars.every((b) => b.place !== "ai") && !part.charts.notMeasured.some((n) => /AI/.test(n.word)), "no AI bar and no 'AI not measured' small print");
const withAi = buildMarketShare(now, before)!;
assert.equal(withAi.overall.share, 47, "with AI the score is the old one: (53+40)/2 rounded");
assert.ok(withAi.charts!.bars.some((b) => b.place === "ai"));
// the real market fixture still works end to end
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json", import.meta.url), "utf8"));
const snap = snapshotOf(FIX, { month: "2026-10", kind: "final" });
const stripped = withoutPlaces(snap, ["ai", "aiOverview"])!;
assert.ok(stripped.markets.every((m) => m.cells.ai.value == null && m.cells.aiOverview.value == null));
ok("score without AI: each market and the overall are worked out from Google, map and grid only; last month the same way; no AI row, bar or small print");

// --- the report page ---
const AI_WORDS = [/ChatGPT/, /Gemini/, /Perplexity/, /AI answers/, /AI tools/, /AI box/, /AI Mode/, /AI search/, /Google's AI/, /\bAI\b/];
const noteOf = (html: string) => /<section id="note"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
const text = (html: string) => html.replace(noteOf(html), " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ").replace(/<[^>]+>/g, " ").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const hits = (html: string) => AI_WORDS.filter((re) => re.test(text(html))).map(String);
const strip = (s: ShareSnapshot) => withoutPlaces(s, ["ai", "aiOverview"]);
const input = (o: Record<string, unknown> = {}) => monthlyInput({ marketShare: buildMarketShare(now, null) as never, ...o });
// A report for a client whose package shows no AI is built from the snapshots without the AI places (server/reportService.mjs).
const inputFree = (o: Record<string, unknown> = {}) => monthlyInput({ marketShare: buildMarketShare(strip(now), null, { aiFree: true }) as never, ...o });
const base = buildReport(input());
const baseFree = buildReport(inputFree());
const pkgOf = (c: string, month = "2026-10"): ClientPackage => pk(c, month);
const withPkg = (r: ReturnType<typeof buildReport>, c: string, o: Record<string, unknown> = {}) => ({ ...r, clientPackage: pkgOf(c), nextClientPackage: pkgOf(c, "2026-11"), ...o });

const full = renderReportHtml(base);
assert.ok(hits(full).length > 3, "the fixture report has AI in it (sanity)");
const clarity = renderReportHtml(withPkg(base, "b"));
assert.match(text(clarity), /Do AI tools name your shop\?/);
assert.match(text(clarity), /AI answers/);
assert.match(text(clarity), /The average of .*AI answers \(\d+%\)/, "a Clarity score says it includes the AI answers (FIX 17 stage 7)");
ok("a Clarity client keeps every AI part (October, before its start date)");

// Level 2 in October: before the start date, AI rule only.
const l2 = withPkg(baseFree, "a", { headline: [...base.headline, "When we asked the AI tools, they named you in 4 of 9 answers."] });
const l2Html = renderReportHtml(l2);
assert.deepEqual(hits(l2Html), [], `Level 2 report has no AI word: ${hits(l2Html)}`);
for (const re of [/Do AI tools name your shop/, /AI answers for your main searches/, /named you in 4 of 9/, /Sample AI answers/, /AI search/, /Google's AI box/]) assert.doesNotMatch(text(l2Html), re);
assert.match(noteOf(l2Html), /ChatGPT or Google(?:'|&#39;)s Gemini/, "the opening note may still say people use ChatGPT");
assert.match(text(l2Html), /Search visibility/);
assert.match(text(l2Html), /The average of Google page 1 \(\d+%\)(?:,| and) map top 3/, "FIX 17 stage 7: the score is the average of the cards beside it");
assert.doesNotMatch(/Search visibility \d+ \/100 [^.]*\./.exec(text(l2Html))?.[0] ?? "", /AI answers/, "and no AI card is in a Level 2 score");
// A report built before the AI rule has a market-weighted score with AI in it. The score is now the average of the cards beside it, so it does not need the stored one: the
// page shows it, worked out without the AI card (FIX 17 stage 7), instead of waiting for a rebuild.
const stale = renderReportHtml(withPkg(base, "a"));
assert.match(text(stale), /Search visibility \d+ \/100/, "the score is shown");
assert.doesNotMatch(/Search visibility \d+ \/100 [^.]*\./.exec(text(stale))?.[0] ?? "", /AI answers/, "and it has no AI card in it");
assert.deepEqual(hits(stale), []);
assert.doesNotMatch(text(l2Html), /map and AI/);
assert.ok(!/<th[^>]*>AI answers/.test(l2Html), "no 'AI answers' column");
assert.ok(!/id="ai"/.test(l2Html) && !/id="aiKeywords"/.test(l2Html));
assert.doesNotMatch(l2Html, /Part 2[\s\S]{0,200}Google listing · AI/, "the contents line does not name AI");
assert.doesNotMatch(l2Html, /<p><strong>(?:AI search|Google's AI box):/, "no AI words in the glossary");
assert.match(l2Html, /A score out of 100 for how well your shop shows up\. It is the average of the share of your searches on page 1 of Google, in the top 3 of the Google map and the map spots in the top 3\./, "the Search visibility glossary entry has no AI in it");
assert.equal(base.ai !== null, true, "the stored report is not changed");
ok("a Level 2 report: no ChatGPT, Gemini, AI answers, AI tools, AI box, AI Mode anywhere but the opening note; score line says 'Google and map'");

// the other package rules wait: Level 2's October draft keeps its sections; Level 1 (Maps only) starts only in November
const l1Oct = renderReportHtml(withPkg(buildReport(inputFree({ work: [...monthlyInput().work, { id: "ws", kind: "schema", title: "Add schema", status: "done", doneOn: "2026-10-20" } as never] })), "c"));
assert.match(text(l1Oct), /Updated your website's business details so Google reads your services and locations correctly\./, "October is before Level 1's start date: website lines stay");
const l1Nov = renderReportHtml(withPkg(buildReport(inputFree({ month: "2026-11", work: [{ id: "ws", kind: "schema", title: "Add schema", status: "done", doneOn: "2026-11-02" } as never, { id: "wp", kind: "gmb-photos", title: "Photos", status: "done", doneOn: "2026-11-03" } as never] })), "c", { clientPackage: pkgOf("c", "2026-11"), nextClientPackage: pkgOf("c", "2026-12") }));
assert.doesNotMatch(text(l1Nov), /business details so Google/, "from the start date, Google Maps only takes website lines out of Progress We Made For You");
assert.match(text(l1Nov), /Added new photos of your work to your Google listing\./);
ok("October gets the AI rule only; Maps only takes website lines out of Progress We Made For You from November");

// hand edits are kept, only the AI goes
const edited = withPkg(baseFree, "a", {
  headline: ["Your Google clicks are up.", "AI tools named you in 4 of 9 answers. We are pleased with the map results too."],
  custom: { order: [], hidden: [], blocks: [{ id: "blk1", title: "A note from us", text: "We added 19 photos. AI answers improved a lot. The map looks stronger.", after: "wins" }], notes: { next: "Keep going. Track ChatGPT mentions." }, charts: { donut: true, bars: true }, wins: [{ number: "12 of 42", title: "AI tools mention your shop", sentence: "x" }, { number: "5", title: "Page 1 searches", sentence: "More searches reach page 1." }] },
});
const editedHtml = renderReportHtml(edited as never);
if (hits(editedHtml).length) console.log("LEFT:", text(editedHtml).split(/(?<=\.)\s/).filter((x) => /\bAI\b/.test(x)).join("\n  >> "));
assert.deepEqual(hits(editedHtml), [], `hand edits: no AI left: ${hits(editedHtml)}`);
assert.match(text(editedHtml), /We added 19 photos\./);
assert.match(text(editedHtml), /The map looks stronger\./);
assert.match(text(editedHtml), /Keep going\./);
assert.match(text(editedHtml), /Page 1 searches/);
assert.doesNotMatch(text(editedHtml), /12 of 42/);
ok("hand-edited copy keeps its other sentences; only the AI sentences and AI cards go");

// --- Fix 10: lines only from finished work ---
const W = (kind: string, extra: Record<string, unknown> = {}) => ({ id: kind, kind, title: kind, doneOn: "2026-11-05", ...extra });
const line = (kind: string, extra: Record<string, unknown> = {}, all: unknown[] = []) => buildWorkGroups([W(kind, extra), ...all] as never).flatMap((g) => g.items.map((i) => i.line))[0];
assert.equal(line("blog", { title: "Window tint laws in New York" }), "Published a new blog post: Window tint laws in New York.");
assert.equal(line("blog", { title: "Blog: ceramic coating aftercare" }), "Published a new blog post: Ceramic coating aftercare.", "the Work Plan's own label is dropped, the title is the item's");
assert.equal(line("blog", { title: "Write a blog post about wrap prices" }), "Published a new blog post: Wrap prices.");
assert.equal(line("blog", { title: "Prepare 1 SEO blog." }), "Published a new blog post.", "no title is invented");
assert.equal(line("location-page", { title: "Location page for Estero" }), "Launched a new location page for Estero.");
assert.equal(line("location-page", { title: "Location page" }), "Launched a new location page.");
assert.equal(line("service-page", { targetService: "Window Tinting" }), "Optimized your window tinting page: headings, content and internal links.");
assert.equal(line("headings", { subjectKind: "page", subjectValue: "https://x.example/ceramic-coating/" }), "Improved the headings on your ceramic coating page.", "only what was done");
assert.equal(line("copy", { subjectKind: "page", subjectValue: "https://x.example/ceramic-coating/" }), "Improved the content on your ceramic coating page.");
assert.equal(line("title-meta", { subjectKind: "page", subjectValue: "https://x.example/ceramic-coating/" }), "Page titles and search descriptions on your ceramic coating page.", "titles and descriptions are not called headings, content and links");
assert.equal(line("schema"), "Updated your website's business details so Google reads your services and locations correctly.");
assert.equal(line("internal-links"), "Connected your service and location pages with stronger internal links.");
assert.equal(line("redirect"), "Fixed broken pages and redirects so visitors and Google reach the right page.");
assert.equal(line("ai-sources"), "Identified the websites AI tools cite when they recommend shops near you.");
assert.equal(line("ai-compare"), "Compared how often AI tools name you versus nearby competitors.");
assert.equal(line("faq"), "Prepared answer-style content (FAQs) for your service pages.");
assert.equal(line("gmb-categories"), "Updated your Google listing categories and services.");
assert.equal(line("gmb-services"), "Updated your Google listing categories and services.");
assert.equal(line("gmb-photos"), "Added new photos of your work to your Google listing.");
assert.equal(line("gmb-post"), "Published an update on your Google listing.", "one post is not 'weekly updates'");
assert.equal(line("gmb-post", {}, [W("gmb-post", { id: "p2", doneOn: "2026-11-12" })]), "Published weekly updates on your Google listing.");
assert.equal(line("map-report"), "Delivered your visual local area map report.");
assert.equal(line("blog", { clientLine: "Wrote about wrap prices." }), "Wrote about wrap prices.", "the owner's own line is kept");
assert.equal(line("blog", { title: "Window tint laws", clientLine: "Prepare 2 SEO blogs." }), "Published a new blog post: Window tint laws.", "a plan phrase is not a record of finished work");
assert.equal(progressLine({ kind: "disavow" }), null);
assert.equal(buildWorkGroups([{ id: "x", kind: "blog", title: "Plan a post" }] as never).length, 0, "an item with no done date prints nothing (never a promise)");
ok("Fix 10: each line is made only from finished work, with the real title, city and service, and never invented");

// AI work lines go when AI is off; the FAQ line is worded plainly
const aiWork = [W("ai-sources", { id: "ws" }), W("faq", { id: "wf" }), W("schema", { id: "wc" }), W("audit", { id: "wa", clientLine: "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop." })];
const rNov = buildReport(inputFree({ month: "2026-11", work: aiWork.map((w) => ({ ...w, status: "done", title: w.kind })) as never }));
const off = text(renderReportHtml(withPkg(rNov, "a", { clientPackage: pkgOf("a", "2026-11"), nextClientPackage: pkgOf("a", "2026-12") })));
assert.doesNotMatch(off, /Identified the websites AI tools|Tracked how often|answer-style/);
assert.match(off, /Added questions and answers to your service pages\./);
const on = text(renderReportHtml(withPkg(rNov, "b", { clientPackage: pkgOf("b", "2026-11"), nextClientPackage: pkgOf("b", "2026-12") })));
assert.match(on, /Identified the websites AI tools cite/);
assert.match(on, /Prepared answer-style content \(FAQs\)/);
assert.match(on, /Tracked how often ChatGPT, Gemini and Google's AI recommend your shop\./);
ok("AI work lines (and the ChatGPT review line) print only where AI is on");

assert.equal(hasAiTrace("Windows and detailing"), false);
assert.equal(hasAiTrace("We maintain this"), false);
assert.equal(hasAiTrace("Saw it in AI Mode"), true);
console.log("report_ai_off_check: passed");

// PM, 2026-11-13: AI text beside tags inside a bigger block (Eclipse Auto Pros' tracking work line) is cleaned too; the rest stays.
{
  const { stripAiHtml } = await import("../src/lib/report/content.ts");
  const out = stripAiHtml(`<section id="work"><div class="group"><b>Tracking</b> Set up tracking for your shop on Google, the Google map and AI tools. Added 5 citations.</div></section>`, hasAiTrace);
  assert.ok(!/AI tools/.test(out), "the AI sentence beside a bold label is removed");
  assert.match(out, /<b>Tracking<\/b> Added 5 citations\./, "the rest of the line stays");
}
