// FIX 17 stage 4: the honest part and the wins logic. A Why names a cause or says plainly that the cause is not known yet; a count that held steady and a point or less are not
// dips; the parts never add up to more than the total; an average place is worse or better, never "down N places"; what we do promises no work Next priorities does not name;
// visits and clicks are not contradicted. Each is also a gate finding. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_honest_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { autoCards, heldSteady } from "../src/lib/report/cards.ts";
import { groupedHonest, promiseCovered, searchDecline, unknownCause, CHECK_ONLY } from "../src/lib/report/numericResults.ts";
import { clicksVisitsNote } from "../src/lib/report/layoutV2.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));
const base = () => buildReport(monthlyInput());
const withSearch = (clicks: number, prev: number, o: Record<string, unknown> = {}): ClientReport => { const r = base(); r.search = { ...r.search!, totals: { ...r.search!.totals, clicks }, previous: { ...r.search!.totals, clicks: prev }, vsPrevious: { ...r.search!.vsPrevious!, clicks: Math.round(((clicks - prev) / prev) * 1000) / 10 }, ...o } as never; return r; };
const q = (query: string, clicks: number, branded: boolean) => ({ query, clicks, impressions: clicks * 10, position: 3, branded, brandClass: branded ? "brand" : "non-brand" });

// --- held steady: under 5% and under 10 of the count ---
{
  assert.ok(heldSteady(137, 136) && heldSteady(100, 104) && heldSteady(250, 242), "a move of 1, of 4%, of 8 in 250 (3.2%) held steady");
  assert.ok(!heldSteady(100, 95) && !heldSteady(40, 30) && !heldSteady(300, 285) && !heldSteady(10, 4), "5% of the count, or 10 clicks, is a move");
  const dip = (clicks: number, prev: number) => autoCards(withSearch(clicks, prev)).drops.some((d) => /^Clicks from Google/.test(d.title));
  assert.equal(dip(136, 137), false, "Precision, 137 to 136: no dip");
  assert.equal(dip(95, 100), true, "100 to 95 is a dip");
  assert.equal(autoCards(withSearch(412, 405)).wins.some((w) => w.title === "Clicks from Google"), false, "and 405 to 412 (1.7%) is not a win either");
  const r = withSearch(136, 137, { queryRows: [], previousQueryRows: [] });
  assert.equal(searchDecline(r).why, "", "no 'most of the drop' for a drop that held steady");
  assert.equal(groupedHonest(r, [])?.title ?? null, null);
  ok("a count that moved under 5% and under 10 held steady: no dip, no win, no 'most of the drop'");
}

// --- a point or less is not a dip ---
{
  const r = base();
  const mk = (ctr: number, prev: number) => ({ ...r, search: { ...r.search!, totals: { ...r.search!.totals, ctr }, previous: { ...r.search!.totals, ctr: prev }, vsPrevious: { ...r.search!.vsPrevious!, ctr: ctr < prev ? -40 : 40 } } }) as ClientReport;
  const titles = (x: ClientReport) => autoCards(x).drops.map((d) => d.title).join("|");
  assert.doesNotMatch(titles(mk(0.703, 0.71)), /Shown and clicked/, "70% from 71%");
  assert.doesNotMatch(titles(mk(0.04, 0.05)), /Shown and clicked/, "exactly one point");
  assert.doesNotMatch(titles(mk(0.03, 0.05)), /Shown and clicked/, "two points are not a dip (FIX 18 R4: three or fewer)");
  assert.match(titles(mk(0.03, 0.09)), /Shown and clicked: 3%, from 9%/, "six points are a dip");
  ok("a move of one point or less in a percent is not listed as a dip");
}

// --- an average place is worse or better, never "down N places" ---
{
  const r = base();
  r.search = { ...r.search!, totals: { ...r.search!.totals, position: 14.2 }, previous: { ...r.search!.totals, position: 12.6 }, vsPrevious: { ...r.search!.vsPrevious!, position: 1.6 } } as never;
  const t = autoCards(r).drops.find((d) => /^Average place on Google/.test(d.title))!.title;
  assert.equal(t, "Average place on Google: 14.2, 1.6 places worse than before");
  assert.doesNotMatch(JSON.stringify(autoCards(r)), /down [\d.]+ places/);
  const lines = printedLines(renderReportHtml(r));
  assert.ok(lines.includes("1.6 places worse"), "the tile says worse: " + lines.filter((l) => /places/.test(l)).join("|"));
  assert.ok(!lines.some((l) => /\b(?:down|up) [\d.]+ places\b/.test(l)));
  r.search!.totals.position = 11; r.search!.vsPrevious!.position = -1.6;
  assert.ok(printedLines(renderReportHtml(r)).includes("1.6 places better"));
  ok("an average place is 'N places worse' or 'N places better', in the honest part and on the tile");
}

// --- the Why: a cause, or plainly that it is not known yet and what is checked ---
{
  const r = withSearch(70, 100, { queryRows: [], previousQueryRows: [] });
  const drop = [{ title: "Clicks from Google: 70, down 30%", why: "These readings do not tell us why this changed.", whatWeDo: "" }];
  const h = groupedHonest(r, drop)!;
  assert.match(h.why, /We checked which pages and searches lost clicks( and found no single change that explains it)?\. We will check the same again next month\.$/, h.why);
  assert.doesNotMatch(h.why, /fell from 100 to 70|do not know the cause/, "the card prints its figures; the Why neither repeats them nor says 'we do not know yet' (FIX 18 R4)");
  assert.doesNotMatch(h.why, /do not know the reason|reason needs checking/, "the report_check.py words are not used");
  const cause = groupedHonest(r, [{ ...drop[0], why: "Google changed how the page appears in results on October 12." }])!;
  assert.match(cause.why, /^Google changed how the page appears in results on October 12\./);
  assert.doesNotMatch(cause.why, /do not know the cause/, "a real cause is not followed by 'we do not know'");
  assert.equal(unknownCause(["map", "leads", "ai"]), "We checked the map results for these searches and whether every call and form was counted and found no single change that explains it. We will check the same again next month.");
  assert.equal(unknownCause(["other"]), "We checked the results behind this and found no single change that explains it. We will check the same again next month.");
  assert.equal(unknownCause(["clicks"], true), "We checked which pages and searches lost clicks. We will check the same again next month.", "where the drop was is said: only what is looked at next");
  ok("a Why names a real cause or where the drop was, or says what was checked and what comes next (never the figures alone, never 'we do not know yet')");
}

// --- parts never add up to more than the total ---
{
  // Fick's: the name searches lost 28, the service searches gained 14, the site lost 14
  const r = withSearch(186, 200, { previousQueryRows: [q("fick's detailing", 120, true), q("window tint auburn", 80, false)], queryRows: [q("fick's detailing", 92, true), q("window tint auburn", 94, false)], previousPageRows: [], pageRows: [] });
  assert.equal(searchDecline(r).why, "Searches for your shop's name fell from 120 to 92 clicks. Searches for your services rose from 80 to 94 clicks. These count each month's top searches (this month's are in the Top searches table); they are not all of your clicks. Together those two lost 14 clicks.");
  // no offsetting segment: the old sentence stays
  const plain = withSearch(80, 100, { previousQueryRows: [q("fick's detailing", 20, true), q("window tint auburn", 40, false)], queryRows: [q("fick's detailing", 12, true), q("window tint auburn", 40, false)], previousPageRows: [], pageRows: [] });
  assert.equal(searchDecline(plain).why, "Searches for your shop's name fell from 20 to 12 clicks. Searches for your services held steady. These count each month's top searches (this month's are in the Top searches table); they are not all of your clicks.");
  // a page that lost more than the whole site did
  const page = withSearch(186, 200, { queryRows: [], previousQueryRows: [], previousPageRows: [{ page: "https://x.invalid/", clicks: 60, impressions: 600, position: 2 }], pageRows: [{ page: "https://x.invalid/", clicks: 40, impressions: 400, position: 2 }, { page: "https://x.invalid/b/", clicks: 6, impressions: 60, position: 4 }] });
  assert.match(searchDecline(page).why, /lost 20 clicks, more than the 14 the whole site lost, because other pages gained\./);
  ok("the parts never add up to more than the total: a segment or page that lost more than the site is said with what made up for it");
}

// --- what we do promises no work that Next priorities does not name ---
{
  const r = withSearch(100, 101, { queryRows: [], previousQueryRows: [] });
  const ctr = { title: "Shown and clicked: 3%, from 5%", why: "", whatWeDo: "" };
  const no = [{ text: "Post about winter ceramic coating offers on your Google Business Profile." }];
  const yes = [{ text: "Rewrite the page titles and search descriptions on your ceramic coating page." }];
  assert.match(groupedHonest(r, [ctr])!.whatWeDo, /review how your most-shown pages appear in Google/, "no priorities passed: unchanged");
  assert.equal(groupedHonest(r, [ctr], no)!.whatWeDo, "", "the titles promise is not in the priorities and no priority is about it: no 'What we do' line (FIX 18)");
  assert.match(groupedHonest(r, [ctr], yes)!.whatWeDo, /review how your most-shown pages appear in Google/, "named in a priority: kept");
  const own = groupedHonest(r, [{ ...ctr, whatWeDo: "In November we will rebuild your home page." }], no)!;
  assert.equal(own.whatWeDo, "In November we will rebuild your home page.", "the owner's own words are never cut");
  assert.ok(promiseCovered("We will review the map results.", ["Post on your Google Business Profile."]) && !promiseCovered("We will review the page titles.", ["Post on your Google Business Profile."]));
  assert.ok(promiseCovered("We will check the windshield warranty copy.", ["Update the windshield page."]), "no known topic: a shared real word");
  ok("What we do keeps the work the priorities name, and only the check otherwise; an owner's words stay");
}

// --- clicks and visits moving apart ---
{
  const plain = "Visits come from Google Analytics and clicks from Google Search Console. They are counted in different ways, so visits are not the same number as clicks.";
  assert.equal(clicksVisitsNote(8, -63), `${plain} This month clicks rose 8% while visits fell 63%. The two tools count in different ways, so they do not always move together.`);
  assert.equal(clicksVisitsNote(8, 12), plain);
  assert.equal(clicksVisitsNote(8, -10), plain, "visits under 20% apart: no note");
  assert.equal(clicksVisitsNote(null, -63), plain);
  ok("clicks up while visits are down 20% or more is explained");
}

// --- a real page: the honest part of a drop, drawn and checked end to end ---
{
  const r = withSearch(70, 100, { queryRows: [q("shop name", 40, true), q("window tint", 30, false)], topQueries: [q("shop name", 40, true), q("window tint", 30, false)], previousQueryRows: [q("shop name", 50, true), q("window tint", 50, false)], previousPageRows: [], pageRows: [] });
  const html = renderReportHtml(r);
  const lines = printedLines(html);
  const why = lines.find((l) => /^Why /.test(l))!;
  assert.match(why, /Searches for your shop's name fell from 50 to 40 clicks\. Searches for your services fell from 50 to 30 clicks\. .*We checked which pages and searches lost clicks.*We will check the same again next month\./, why);
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /honest|Why|promises|dip/i.test(`${f.where} ${f.what}`)), [], "the drawn honest part passes the gate");
  ok("a real drawn honest part has a Why that says it plainly and passes the gate");
}

// --- the gate ---
const sec = (n: number, label: string, body = "") => `<section><div class="ey">${n} · ${label}</div><h2>${label}</h2>${body}</section>`;
const honest = (items: string[], row: string) => sec(6, "The honest part", `<div class="down"><h3>Some results dipped in October.</h3><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul><div class="row">${row}</div></div>`);
const next = (...ps: string[]) => sec(7, "Next", `<div class="steps">${ps.map((p, i) => `<div class="step"><div class="n">${i + 1}</div><p>${p}</p></div>`).join("")}</div>`);
const page = (...parts: string[]) => `<html><head><title>x</title></head><body>${parts.join("")}</body></html>`;
const gate = (html: string, over: Record<string, unknown> = {}) => consistencyFindings({ headline: [], client: { name: "x" }, month: "2026-10", ...over } as never, html);
const row = (why: string, doing: string) => `<b>Why</b><span>${why}</span><b>What we do</b><span>${doing}</span>`;
const GOOD_NEXT = next("Rewrite the page titles and search descriptions on your ceramic coating page.");
{
  const goodWhy = "Clicks from Google fell from 100 to 70. We checked which pages and searches lost clicks and found no single change that explains it. We will check the same again next month.";
  assert.deepEqual(gate(page(honest(["Clicks from Google: 70, down 30%"], row(goodWhy, "We will review how your most-shown pages appear in Google (titles and descriptions).")), GOOD_NEXT)), [], "a good honest part is quiet");
  assert.ok(has(gate(page(honest(["Clicks from Google: 70, down 30%"], "<b>What we do</b><span>We will check the next results.</span>"), GOOD_NEXT)), /A drop is listed with no Why/), "no Why");
  const restated = gate(page(honest(["Clicks from Google: 70, down 30%"], row("Clicks from Google fell from 100 to 70.", "We will check the next results.")), GOOD_NEXT));
  assert.ok(has(restated, /The Why only repeats the numbers/), JSON.stringify(restated));
  assert.ok(!has(gate(page(honest(["Clicks from Google: 70, down 30%"], row("Google changed how your page appears on October 12.", "We will check the next results.")), GOOD_NEXT)), /Why/), "a real cause is quiet");
  ok("gate: a Why with no cause, or only the figures, is a finding");

  const sum = gate(page(honest(["Clicks from Google: 96, down 4%"], row("Clicks from Google fell from 100 to 96. Searches for your shop's name fell from 20 to 7 clicks. We checked which pages and searches lost clicks.", "We will check the next results.")), GOOD_NEXT));
  assert.ok(has(sum, /The parts add up to more than the whole: the searches listed fell by 13 clicks, and clicks fell by 4 in all/), JSON.stringify(sum));
  assert.ok(!has(gate(page(honest(["x"], row("Clicks from Google fell from 100 to 96. Searches for your shop's name fell from 20 to 7 clicks. Searches for your services rose from 10 to 19 clicks. Together those two lost 4 clicks. We checked which pages and searches lost clicks.", "We will check the next results.")), GOOD_NEXT)), /add up to more/));
  ok("gate: parts that add up to more than the total are a finding, unless the net is said");

  const dips = gate(page(honest(["Shown and clicked: 70%, from 71%", "Clicks from Google: 136, down 0.7%"], row(goodWhy, "We will check the next results.")), GOOD_NEXT), { search: { totals: { clicks: 136 }, previous: { clicks: 137 } } });
  assert.ok(has(dips, /"Shown and clicked: 70%, from 71%" is listed as a dip, but three points or less is not one/), JSON.stringify(dips));
  assert.ok(has(dips, /Clicks from Google is listed as a dip, but 137 to 136 held steady/), JSON.stringify(dips));
  ok("gate: a 1-point dip and a held-steady count listed as a dip are findings");

  const places = gate(page(honest(["Average place on Google: 14.2, down 1.6 places"], row(goodWhy, "We will check the next results.")), GOOD_NEXT));
  assert.ok(has(places, /reads a worse average place as "down"/), JSON.stringify(places));
  ok("gate: 'down N places' for an average place is a finding");

  const promise = gate(page(honest(["Clicks from Google: 70, down 30%"], row(goodWhy, "We will review how your most-shown pages appear in Google (titles and descriptions).")), next("Post about winter offers on your Google Business Profile.")));
  assert.ok(has(promise, /What we do promises "We will review how your most-shown pages appear in Google \(titles and descriptions\)\." but Next priorities does not name that work/), JSON.stringify(promise));
  ok("gate: a promise in What we do that Next priorities does not name is a finding");

  const up = gate(page(honest(["Stayed and looked around: 58%, from 69%"], row("Fewer people came to your site this month. We do not know the cause yet.", "We will check the next results.")), GOOD_NEXT), { analytics: { visits: { now: 540, prev: 470, changePct: 14.9 } } });
  assert.ok(has(up, /says fewer people came, and Visits from Google is up 14.9%/), JSON.stringify(up));
  const heads = consistencyFindings({ headline: ["More visitors came to your site."], client: { name: "x" }, month: "2026-10", analytics: { visits: { now: 100, prev: 200, changePct: -50 } } } as never, page());
  assert.ok(has(heads, /says more people came, and Visits from Google is down 50%/), JSON.stringify(heads));
  ok("gate: 'fewer people came' while visits are up (and the reverse) is a finding");

  const analytics = (note: string) => sec(4, "Visits and leads", `<div class="tile"><div class="lab">Visits from Google</div><div class="num">100</div></div><p class="small">${note}</p>`);
  const apart = { search: { totals: { clicks: 120 }, vsPrevious: { clicks: 8 } }, analytics: { visits: { now: 100, prev: 270, changePct: -63 } } };
  assert.ok(has(gate(page(analytics("Visits come from Google Analytics.")), apart), /Clicks rose 8% while visits fell 63%, and the page does not say why they differ/));
  assert.ok(!has(gate(page(analytics(clicksVisitsNote(8, -63))), apart), /does not say why/));
  ok("gate: clicks up while visits are down 20%+ must carry the explanation");
}
console.log("report honest part: causes, held steady, one point, parts within the whole, worse/better, promises in priorities, visits vs clicks");
