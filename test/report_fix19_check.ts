// FIX 19 (after the FIX 18 re-check): nine engine rules, each with a gate check. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix19_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";
import { cleanPriorities, plainStep } from "../src/lib/report/clientCopy.ts";
import { searchDecline, visitsUp } from "../src/lib/report/numericResults.ts";
import { sameShop, mergeRivals } from "../src/lib/report/rivalNames.ts";
import { marketRank } from "../src/lib/report/serviceRanks.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const base = () => buildReport(monthlyInput());
const custom = (r: ClientReport, extra: Record<string, unknown>) => ({ ...r, custom: { ...(r.custom ?? { order: [], notes: {}, charts: { donut: true, bars: true } }), ...extra } }) as ClientReport;
const q = (query: string, clicks: number, branded: boolean, brandClass?: string) => ({ query, clicks, impressions: clicks * 10, position: 3, branded, brandClass: brandClass ?? (branded ? "brand" : "non-brand") });
const withSearch = (clicks: number, prev: number, o: Record<string, unknown> = {}): ClientReport => { const r = base(); r.search = { ...r.search!, totals: { ...r.search!.totals, clicks }, previous: { ...r.search!.totals, clicks: prev }, vsPrevious: { ...r.search!.vsPrevious!, clicks: Math.round(((clicks - prev) / prev) * 1000) / 10 }, ...o } as never; return r; };

// --- item 2: the brand / service split is read off the rows the Top searches table prints ---
{
  const rows = [q("shop name", 40, true), q("window tint", 30, false)], prev = [q("shop name", 50, true), q("window tint", 50, false)];
  const r = withSearch(70, 100, { queryRows: rows, topQueries: rows, previousQueryRows: prev, previousPageRows: [], pageRows: [] });
  assert.match(searchDecline(r).why, /Searches for your shop's name fell from 50 to 40 clicks\. Searches for your services fell from 50 to 30 clicks\./);
  const html = renderReportHtml(r);
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /Searches for your|Top searches/.test(f.what)), [], "the split adds up from the table: no finding");
  // a row of the table the report cannot class (Rochester: "dealer car care") means no split is printed
  const mixed = [...rows, q("dealer car care", 14, false, "unclassified")], mixedPrev = [...prev, q("dealer car care", 3, false, "unclassified")];
  const rochester = withSearch(84, 100, { queryRows: mixed, topQueries: mixed, previousQueryRows: mixedPrev, previousPageRows: [], pageRows: [] });
  assert.doesNotMatch(searchDecline(rochester).why, /Searches for your/, "an unclassed row in the table: the split is not said");
  // the gate: a split whose number is not the sum of the printed services rows is blocked
  const wrong = html.replace("fell from 50 to 30 clicks", "fell from 50 to 7 clicks");
  const f = consistencyFindings(r, wrong).filter((x) => /Searches for your services/.test(x.what));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0].what, /says 7 clicks this month; the Top searches table adds up to 30/);
  // and one that is printed while the table has a row of neither class
  const unclassedData = { ...r, search: { ...r.search!, topQueries: [rows[0], q("window tint", 30, false, "unclassified")] } } as ClientReport;
  assert.ok(consistencyFindings(unclassedData, html).some((x) => /belong to neither/.test(x.what)), "a printed split beside an unclassed table row is blocked");
  ok("item 2: the click split comes from the printed Top searches rows, or is not said; the gate checks the sum and the classes");
}

// --- item 3: November-start clients ---
{
  const r = base();
  r.startedOn = "2026-10-05";
  (r as { ai?: unknown }).ai = undefined;
  const at = Date.parse("2026-11-03T12:00:00Z");
  r.firstLook = { firstAt: at, searches: 1, ranks: [{ keyword: "window tint naples", google: { rank: 4, depth: 20, at }, map: { rank: 1, depth: 100, at } }], ai: [{ label: "ChatGPT", hits: 3, of: 12, at }] } as never;
  r.workGroups = [{ key: "other", label: "Other", side: "other", items: [
    { id: "ai-review", kind: "audit", line: "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop.", doneOn: "2026-10", reportMonth: "2026-10", proven: false },
    { id: "roadmap", kind: "audit", line: "Built a three-month link roadmap for your website.", doneOn: "2026-10", reportMonth: "2026-10", proven: false },
  ] }] as never;
  const html = renderReportHtml(r), lines = printedLines(html);
  const next = (name: string) => { const i = lines.indexOf(name); return i < 0 ? "" : lines[i + 1] === "Google Maps" || lines[i + 1] === "Google map box" ? lines[i + 2] : lines[i + 1]; };
  assert.equal(next("Map grids"), "Map grids start in the November report", "no grid is in a first look");
  assert.equal(next("Google search"), "First results are shown above", "the first look has the ranks");
  assert.equal(next("AI answers"), "First results are shown above", "the first look has the AI answers");
  assert.ok(!lines.some((l) => /is your starting month/.test(l)), "no starting-month note for a client tracked from the next month");
  assert.ok(lines.some((l) => l === "Tracked how often ChatGPT, Gemini and Google's AI recommend your shop. November 2026"), "an AI work line is dated when the AI checks began: " + lines.filter((l) => /ChatGPT, Gemini/.test(l)).join(" | "));
  assert.ok(lines.some((l) => l === "Built a three-month link roadmap for your website. October 2026"), "other work keeps its own date");
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /First results|starting month|AI work line|AI answers were checked/.test(`${f.what}`)), [], "a clean first-look page passes");
  // the gate: each old shape is a finding
  const gridAbove = html.replace("Map grids start in the November report", "First results are shown above");
  assert.ok(consistencyFindings(r, gridAbove).some((f) => /"Map grids" card says "First results are shown above"/.test(f.what)), "Map grids said 'shown above'");
  const aiOct = html.replace("recommend your shop.<span class=\"work-date\">November 2026", "recommend your shop.<span class=\"work-date\">October 2026");
  assert.ok(aiOct !== html && consistencyFindings(r, aiOct).some((f) => /first AI answers were checked in November 2026/.test(f.what)), "an AI work line dated October");
  const starting = html.replace("</main>", `<section><div class="ey">5 · The honest part</div><p>October 2026 is your starting month. The Google search results shown were measured after work began.</p></section></main>`);
  assert.ok(consistencyFindings(r, starting).some((f) => /starting-month note out/.test(f.what)), "a starting-month note beside a first look");
  // a client with grids and no first look is unchanged: the card line is the plain "not measured"
  const plain = printedLines(renderReportHtml({ ...base(), local: undefined } as ClientReport));
  assert.ok(!plain.some((l) => /start in the .* report/.test(l)));
  ok("item 3: 'shown above' only where that kind of result is above; grids start next report; no starting-month note; AI work lines are dated by the AI checks; the gate checks each");
}

// --- item 4: the Google search card names its base ---
{
  const r = base(), html = renderReportHtml(r), lines = printedLines(html);
  const line = lines.find((l) => /searches on page 1$/.test(l) && /^of /.test(l));
  assert.ok(line && /^of your \d+ tracked searches on page 1$|^of the \d+ searches with a Google reading, on page 1$/.test(line), String(line));
  const bare = html.replace(/of (?:your \d+ tracked|the \d+) searches(?: with a Google reading,)? on page 1/, "of your searches on page 1");
  assert.ok(consistencyFindings(r, bare).some((f) => /without saying how many searches/.test(f.what)), "a bare base is blocked");
  const n = /^of your (\d+) tracked/.exec(line!);
  if (n) {
    const off = html.replace(`of your ${n[1]} tracked searches`, `of your ${Number(n[1]) + 30} tracked searches`);
    // only a finding when the Google results table also names a tracked total
    const total = lines.find((l) => /This table lists \d+ of the \d+ searches we track/.test(l));
    if (total) assert.ok(consistencyFindings(r, off).some((f) => /One base, one number/.test(f.what)));
  }
  ok("item 4: the Google search card says how many searches its percent is over; a bare line or a different total is blocked");
}

// --- item 5: the plain "service city" search is the row's search when it is tracked ---
{
  const r = base();
  const kws = r.rankings!.keywords;
  const exact = { ...kws.find((k) => k.keyword === "ppf naples")!, keyword: "ceramic coating naples fl" };
  exact.google = { ...exact.google, end: 14 }; exact.map = { ...exact.map, end: 5 }; (exact as { measurements?: unknown }).measurements = undefined;
  const rk = { ...r, rankings: { ...r.rankings!, keywords: [...kws.filter((k) => k.keyword !== "ceramic coating naples"), exact, kws.find((k) => k.keyword === "ceramic coating naples")!] } } as ClientReport;
  const block = { id: "ceramic coating|naples", title: "Ceramic coating in Naples", rows: [
    { place: "organic", supportingQuery: "ceramic coating naples", now: "#3", checkedAt: "2026-10-28" },
    { place: "mapPack", supportingQuery: "ceramic coating naples", now: "#2", checkedAt: "2026-10-28" },
  ] } as never;
  // the better search is the market's own, yet the exact "ceramic coating naples fl" is tracked: its numbers are the row's
  const one = marketRank(rk, block);
  assert.equal(one.keyword, "ceramic coating naples fl");
  assert.equal(one.google.rank, 14);
  // not tracked: the market's own search is used (and the Based on column names it)
  const without = marketRank({ ...rk, rankings: { ...rk.rankings!, keywords: rk.rankings!.keywords.filter((k) => k.keyword !== "ceramic coating naples fl" && k.keyword !== "ceramic coating naples") } } as ClientReport, block);
  assert.notEqual(without.keyword, "ceramic coating naples fl");
  // the gate: a "Based on" search that is not the tracked exact one is blocked (808: "Auto detailing in Hilo" from "car detailing prices hilo")
  const hilo = { ...base(), rankings: { ...base().rankings!, keywords: [{ ...kws[0], keyword: "auto detailing hilo", google: { ...kws[0].google, end: null }, map: { ...kws[0].map, end: null }, measurements: undefined, computerRead: true, mapRead: true }] } } as unknown as ClientReport;
  const page = (based: string) => `<html><head><title>x</title></head><body><section><div class="ey">9 · Search results</div><h2>Results by service and city</h2><table><thead><tr><th>Service</th><th>Google</th><th>Google map</th><th>Based on</th></tr></thead><tbody><tr><td>Auto detailing in Hilo</td><td>#3</td><td>#1</td><td>${based}, checked 30 Oct</td></tr></tbody></table></section></body></html>`;
  const bad = consistencyFindings(hilo, page("“car detailing prices hilo”")).filter((f) => /plain search/.test(f.what));
  assert.equal(bad.length, 1, JSON.stringify(consistencyFindings(hilo, page("“car detailing prices hilo”")).map((f) => f.what)));
  assert.match(bad[0].what, /Read the row from "auto detailing hilo"/);
  assert.deepEqual(consistencyFindings(hilo, page("“auto detailing hilo”")).filter((f) => /plain search/.test(f.what)), [], "the exact search is used: no finding");
  ok("item 5: a row reads the exact 'service city' search when it is tracked (state tag allowed), another search only when it is not");
}

// --- item 6: "The two tools count differently" only when the two numbers come from two tools ---
{
  const b = base();
  const withS = (clicks: number, prev: number, up: number) => ({ ...b, analytics: { ...b.analytics!, visits: { now: 200, prev: 100, changePct: up } }, search: { ...b.search!, totals: { ...b.search!.totals, clicks }, previous: { ...b.search!.totals, clicks: prev }, vsPrevious: { ...b.search!.vsPrevious!, clicks: Math.round(((clicks - prev) / prev) * 1000) / 10 } } }) as ClientReport;
  const dip = visitsUp(withS(100, 100, 10.4), ["impressions"], ["Times shown in Google: 4,126, down 16.4%"]);
  assert.equal(dip, "Clicks from Google search held steady, and visits from Google rose 10.4% in Google Analytics. The times your site was shown dipped (clicks did not).");
  assert.doesNotMatch(dip, /two tools/);
  const none = visitsUp(withS(100, 100, 10.4), ["clicks"], []);
  assert.match(none, /Analytics\. The two tools count differently\.$/, "clicks against visits really are two tools");
  const html = renderReportHtml(base()).replace("</main>", `<section><div class="ey">5 · The honest part</div><p>Why Clicks held steady. The times your site was shown dipped (clicks did not). The two tools count differently. We checked.</p></section></main>`);
  assert.ok(consistencyFindings(base(), html).some((f) => /Those are all Search Console/.test(f.what)), "the gate blocks the sentence after a Search Console dip");
  ok("item 6: 'The two tools count differently' is gone after a Search Console dip and kept for clicks against visits; the gate blocks it");
}

// --- item 7: Next names a NEW step after a listing review that is already done ---
{
  const done = ["Developed a new services structure for your Google listing.", "Benchmarked your Google listing against the leading shops near you."];
  const out = cleanPriorities([{ text: "Google listing and posts. Review your Google listing for car audio, custom subwoofer boxes and window tinting. Share real car audio work in weekly Google posts." }], { done }).cards[0].text;
  assert.match(out, /Add the services you offer that are still missing from your Google listing\./);
  assert.doesNotMatch(out, /Review your Google listing for car audio/);
  // a different listing task is left alone ("Check the hours and details" is not the services review)
  assert.match(cleanPriorities([{ text: "Check the hours and details on your Google listing." }], { done }).cards[0].text, /Check the hours and details/);
  // the gate: the same planning step beside the finished work is blocked (an owner's line is named, never rewritten)
  const owner = custom(base(), { priorities: [{ text: "Review your Google listing for car audio and window tinting.", date: "November" }], extraWork: [{ text: "Developed a new services structure for your Google listing.", date: "October 2026" }] });
  const f7 = consistencyFindings(owner, renderReportHtml(owner)).filter((x) => /same planning step/.test(x.what));
  assert.equal(f7.length, 1, JSON.stringify(consistencyFindings(owner, renderReportHtml(owner)).map((x) => x.what)));
  assert.match(f7[0].what, /Add the services you offer that are still missing from your Google listing/);
  ok("item 7: 'Review your Google listing for …' after the done services/benchmark work becomes the next step; other listing steps stay");
}

// --- item 8: plain owner words for website access ---
{
  assert.equal(plainStep("Improve website access and missing-page responses."), "Fix pages that no longer open.");
  assert.equal(plainStep("Improve website access."), "Make sure visitors and Google can reach your website.");
  assert.match(cleanPriorities([{ text: "Website technical work. Fix the old tint page link so it leads to the current page. Improve website access and missing-page responses." }], { done: [] }).cards[0].text, /Fix pages that no longer open\.$/);
  // an owner's own line is never rewritten, and the gate names it
  const owner = custom(base(), { priorities: [{ text: "Improve website access and pages that no longer exist.", date: "November" }] });
  const f = consistencyFindings(owner, renderReportHtml(owner)).filter((x) => /plain owner words/.test(x.what));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0].what, /Fix pages that no longer open\./);
  ok("item 8: 'Improve website access and …' is said in owner words; an owner's line is flagged, not rewritten");
}

// --- item 9: one AI row per shop (Teddy's T.C. Detailing) ---
{
  assert.ok(sameShop("T.C. Detailing - Ceramic Coatings & Paint Protection Film", "T.C. Detailing & Coatings"));
  assert.ok(!sameShop("Prestige Auto Spa York", "Elite Finish Auto Spa - Ceramic Coating, PPF & Window Tinting"));
  assert.ok(!sameShop("Elite Auto Spa", "Elite Detailing"), "short shared words are not the same shop");
  const merged = mergeRivals([{ name: "T.C. Detailing - Ceramic Coatings & Paint Protection Film", named: { hits: 15, of: 112 } }, { name: "T.C. Detailing & Coatings", named: { hits: 9, of: 112 } }, { name: "G’s Mobile Detailing", named: { hits: 6, of: 112 } }]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].named.hits, 15);
  ok("item 9: the same shop under two listing names is one AI row");
}

// --- FIX 19b: one page-1 count, or a labelled base (SpeedEFX 25 and 14) ---
{
  const r = base();
  const s = r.rankings!.summary;
  const mk = (now: number, comparableNow: number, comparable: number) => ({ ...r, rankings: { ...r.rankings!, summary: { ...s, googlePage1Now: now, googlePage1ComparableNow: comparableNow, comparable, googlePage1Start: 16 } } }) as ClientReport;
  const { autoCards } = await import("../src/lib/report/cards.ts");
  const titles = (x: ClientReport) => autoCards(x).drops.map((d) => d.title).filter((t) => /^Page 1 on Google/.test(t));
  const speed = titles(mk(25, 14, 39));
  // FIX 20 item 4: the fixture's start readings are in the report month, so the base reads "at both times" (the month-aware "both months" is in report_fix20_check.ts)
  assert.deepEqual(speed, ["Page 1 on Google (of the 39 searches read at both times): 14, from 16"]);
  assert.deepEqual(titles(mk(14, 14, 39)), ["Page 1 on Google: 14, from 16"], "the same cohort: the plain label, the same number as the card");
  // the gate: an unlabelled count that is not the card's
  const html = renderReportHtml(r).replace("</main>", `<section><div class="ey">5 · The honest part</div><div class="down"><ul><li>Page 1 on Google: ${s.googlePage1Now + 11}, from 16</li></ul></div></section></main>`);
  assert.ok(consistencyFindings(r, html).some((f) => /counts page 1 as .* and the Google search card counts/.test(f.what)));
  const labelled = renderReportHtml(r).replace("</main>", `<section><div class="ey">5 · The honest part</div><div class="down"><ul><li>Page 1 on Google (of the 39 searches checked both months): 14, from 16</li></ul></div></section></main>`);
  assert.deepEqual(consistencyFindings(r, labelled).filter((f) => /counts page 1 as/.test(f.what)), []);
  ok("FIX 19b: a page-1 count over the searches read both months says so; an unlabelled count other than the card's is blocked");
}
