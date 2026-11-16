// FIX 17 stage 3: the map. One definition of "top 3 on the Google map" (N of M) in the headline, the honest part, the card and the line under the table; the headline's grid %
// is the Map grids card's; strongest and weakest are the real highest and lowest (a 0% grid counts); a top shop that is the weakest grid says why; "before and after" only with
// an after; a card's change is never measured on other searches than its number; grid squares are not text.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_map_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { mapReadRows, mapTop3Reading } from "../src/lib/report/mapDefinition.ts";
import { localHeadline } from "../src/lib/report/local.ts";
import { syncHeadlineNumbers } from "../src/lib/report/headlineNumbers.ts";
import { top3Spots, type ReportGridPicture } from "../src/lib/report/gridPicture.ts";
import { consistencyFindings, printedLines, storyFindings } from "../src/lib/report/consistency.ts";
import { displayedRankRows, gridNoteSearches } from "../src/lib/report/numericResults.ts";
import { platformCardValues } from "../src/lib/report/layoutV2.ts";
import { autoCards } from "../src/lib/report/cards.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const cells = (top: number, total: number, size = 3) => { const flat = Array.from({ length: size * size }, (_, i) => (i < top ? 2 : i < total ? 8 : null)); return Array.from({ length: size }, (_, r) => flat.slice(r * size, r * size + size)); };
const pic = (keyword: string, top: number, total = 9, day = "2026-10-28", before: ReportGridPicture["before"] = null): ReportGridPicture => ({ keyword, before, now: { day, size: 3, spacingMiles: 1, spots: total, shareTop3: Math.round((100 * top) / total), foundAt: 80, cells: cells(top, total) } });
const withPics = (pics: ReportGridPicture[]): ClientReport => { const r = buildReport(monthlyInput()); r.local!.grid!.pictures = pics; r.local!.grid!.month = "2026-10"; return r; };
const L = (r: ClientReport) => printedLines(renderReportHtml(r));
const mapLines = (lines: string[]) => { const i = lines.findIndex((l) => /^\d+ · The map$/.test(l)); const j = lines.findIndex((l, k) => k > i && /^\d+ · /.test(l)); return lines.slice(i, j < 0 ? undefined : j); };
const tags = (lines: string[]) => mapLines(lines).filter((l) => /^(?:Main search|Strongest|Weakest)(?: |$)/.test(l));

// --- one definition of "top 3 on the Google map" ---
{
  const r = buildReport(monthlyInput());
  const m = mapTop3Reading(r.rankings)!;
  assert.ok(m.of > 0 && m.now <= m.of);
  assert.equal(mapReadRows(r.rankings).length, m.of);
  const line = r.headline.find((h) => /top 3 on the Google map/.test(h))!;
  assert.match(line, new RegExp(`^${m.now} of the ${m.of} searches with a Google map reading ${m.now === 1 ? "is" : "are"} in the top 3 on the Google map, 1 of them new this month: ceramic coating naples\\.$`), line);
  const html = renderReportHtml(r);
  const lines = printedLines(html);
  assert.ok(lines.some((l) => /of the \d+ searches with a Google map reading (?:is|are) in the top 3 on the Google map/.test(l)), "the line under the Google results table says the same count");
  const card = platformCardValues(r).find((c) => c.key === "map")!;
  assert.equal(card.value === null ? null : card.value, Math.round((100 * m.now) / m.of), "the card is that count as a percent");
  assert.deepEqual(consistencyFindings(r, html), [], "and the gate finds nothing");
  // a stale number typed into the headline is repaired to the live N of M
  assert.match(syncHeadlineNumbers(["9 of your 99 searches are in the top 3 on the Google map, 1 of them new this month: x."], r)[0], new RegExp(`^${m.now} of your ${m.of} `));
  ok("headline, line under the table and card are one N of M; a stale headline number is repaired");
}

// --- the honest part says N of the same cohort, or says how many it compares ---
{
  const r = buildReport(monthlyInput());
  const read = mapReadRows(r.rankings).length;
  const same = { ...r, rankings: { ...r.rankings!, summary: { ...r.rankings!.summary, mapComparable: read, mapTop3Start: 5, mapTop3ComparableNow: 3, mapTop3Now: 3 } } } as ClientReport;
  assert.ok(autoCards(same).drops.some((d) => d.title === "Top 3 on the Google map: 3, from 5"), "every searched read at both times: the plain title, N is the card's and the headline's");
  const part = { ...r, rankings: { ...r.rankings!, summary: { ...r.rankings!.summary, mapComparable: read - 1, mapTop3Start: 5, mapTop3ComparableNow: 3, mapTop3Now: 3 } } } as ClientReport;
  assert.ok(autoCards(part).drops.some((d) => d.title === `Top 3 on the Google map (of the ${read - 1} searches read at both times): 3, from 5`), "only some read at both times: the title says over how many");
  ok("the honest part's N is the same cohort's, or its title says how many searches it compares");
}

// --- the grid % in the headline is the card's (808 Shine: 82% vs 55%) ---
{
  const r = withPics([pic("a", 9, 9), pic("b", 0, 9), pic("c", 5, 9)]);
  // the stored rows are the five best-share scans, the pictures the grids the page draws
  r.local!.grid!.rows = [{ keyword: "a", scannedOn: "2026-10-28", spots: 9, gridText: "x", shareTop3: 100, shareTop3Before: null, beforeOn: null, avgRank: 1, foundAt: 90 }, { keyword: "z", scannedOn: "2026-10-28", spots: 9, gridText: "x", shareTop3: 64, shareTop3Before: null, beforeOn: null, avgRank: 1, foundAt: 90 }];
  const line = localHeadline(r.local!)[0];
  const avg = Math.round((100 + 0 + 56) / 3);
  assert.equal(line, `On the map, the shop is in the top 3 at ${avg}% of the spots scanned around it (the average of 3 map grids).`);
  assert.equal(platformCardValues(r).find((c) => c.key === "area")!.value, avg, "the Map grids card says the same");
  ok("the headline's map grid % is over the grids drawn, the Map grids card's");
}

// --- strongest and weakest ---
{
  const t = (pics: ReportGridPicture[]) => tags(L(withPics(pics))).join(" | ");
  // 100 / 50 / 0: the 0% grid is the weakest, the 100% the strongest
  const three = L(withPics([pic("alpha", 9), pic("beta", 4), pic("gamma", 0)]));
  const idx = (k: string) => mapLines(three).indexOf(k);
  assert.match(mapLines(three)[idx("alpha") - 1], /Strongest/);
  assert.match(mapLines(three)[idx("gamma") - 1], /Weakest/);
  assert.ok(!/Strongest|Weakest/.test(mapLines(three)[idx("beta") - 1] ?? ""), "the middle grid has neither");
  assert.equal(t([pic("one", 4), pic("two", 4)]), "", "two equal grids: neither label");
  assert.equal(t([pic("solo", 9)]), "", "one grid: neither label");
  assert.equal(t([pic("zero a", 0), pic("zero b", 0)]), "", "all 0%: neither label (Tint Pros Fresno)");
  const ties = L(withPics([pic("p", 9), pic("q", 9), pic("r", 3)]));
  assert.equal(mapLines(ties).filter((l) => /Strongest/.test(l)).length, 0, "FIX 19: a tie at the top has NO Strongest label");
  assert.equal(mapLines(ties).filter((l) => /Weakest/.test(l)).length, 1, "the lone lowest grid is the Weakest");
  const twoLow = L(withPics([pic("p", 0), pic("q", 0), pic("r", 5)]));
  assert.equal(mapLines(twoLow).filter((l) => /Weakest/.test(l)).length, 0, "FIX 19: a tie at the bottom has NO Weakest label");
  assert.equal(mapLines(twoLow).filter((l) => /Strongest/.test(l)).length, 1, "the lone highest grid (a real level) is the Strongest");
  const weakOnly = L(withPics([pic("p", 0), pic("q", 2)]));
  assert.equal(mapLines(weakOnly).filter((l) => /Strongest/.test(l)).length, 0, "R11: 22% is not a Strongest grid");
  assert.equal(mapLines(weakOnly).filter((l) => /Weakest/.test(l)).length, 1);
  // the gate: a label on a tied grid is a finding (a hand-edited or old page)
  const tied = renderReportHtml(withPics([pic("p", 9), pic("q", 9), pic("r", 3)]));
  const labelled = tied.replace(/(<div class="gcard">)(<h3>p<\/h3>)/, '$1<span class="gtag best">Strongest</span>$2');
  assert.ok(consistencyFindings(withPics([pic("p", 9), pic("q", 9), pic("r", 3)]), labelled).some((f) => /A tie has no Strongest/.test(f.what)), "FIX 19: Strongest on a tied grid is blocked");
  for (const pics of [[pic("p", 9), pic("q", 9), pic("r", 3)], [pic("p", 0), pic("q", 0), pic("r", 5)], [pic("p", 0), pic("q", 2)]]) assert.deepEqual(consistencyFindings(withPics(pics), renderReportHtml(withPics(pics))).filter((f) => /Strongest|Weakest|map section/i.test(f.what)), [], "the gate agrees");
  assert.deepEqual(consistencyFindings(withPics([pic("alpha", 9), pic("beta", 4), pic("gamma", 0)]), renderReportHtml(withPics([pic("alpha", 9), pic("beta", 4), pic("gamma", 0)]))).filter((f) => /Strongest|Weakest|map section/i.test(f.what)), []);
  ok("strongest and weakest are the highest and lowest grids, 0% counts, a tie at the top or bottom gets NO label, no Strongest under 25%, equal grids have none");
}

// --- one spot against the whole grid ---
{
  const r = withPics([pic("window tint naples", 1, 9), pic("ceramic coating naples", 9, 9)]);
  const top = r.rankings!.keywords.find((k) => k.keyword === "window tint naples")!;
  assert.equal(top.map.end, 1, "fixture: the Google results table calls this search the top shop on the map");
  const lines = L(r);
  assert.ok(mapLines(lines).some((l) => /In the Google results table this search is the top shop on the map\. That is the map as seen from your shop's own spot\. This grid checks spots all around it, and here you are in the top 3 at 11% of them\./.test(l)), "the weak grid of a top shop says why");
  const other = L(withPics([pic("window tint naples", 9, 9), pic("ceramic coating naples", 1, 9)]));
  const noted = mapLines(other).filter((l) => /the map as seen from your shop's own spot/.test(l));
  assert.ok(noted.every((l) => !/window tint naples|top 3 at 100%/.test(l)) && noted.length <= 1, "no note on the grid of a search whose grid is strong: " + JSON.stringify(noted));
  const ceramic = r.rankings!.keywords.find((k) => k.keyword === "ceramic coating naples")!;
  assert.ok(ceramic.map.end != null && ceramic.map.end <= 3, "fixture: a search that is #2 or #3 on the map from the shop's own spot");
  assert.ok(mapLines(L(withPics([pic("window tint naples", 9, 9), pic("ceramic coating naples", 1, 9)]))).some((l) => new RegExp(`In the Google results table this search is #${ceramic.map.end} on the map \\(top 3\\)\\. That is the map as seen from your shop's own spot`).test(l)), "R3: a #2/#3 search beside a weak grid gets the note too");
  // the gate asks for it
  const stripped = renderReportHtml(r).replace(/<p class="sub">In the Google results table this search is the top shop[^<]*<\/p>/, "");
  assert.ok(consistencyFindings(r, stripped).some((f) => /the top shop on the map in the Google results table and its grid is 11%/.test(f.what)), JSON.stringify(consistencyFindings(r, stripped)));
  assert.deepEqual(consistencyFindings(r, renderReportHtml(r)).filter((f) => /map section|weakest/i.test(f.what)), []);
  ok("a search that is the top shop in the table and the weakest grid says why (one spot, the whole area); the gate asks for it");
}

// --- FIX 18 R2 (batch 7): a map note only cites a reading the page shows ---
{
  const r = withPics([pic("window tint naples", 1, 9), pic("ceramic coating naples", 9, 9)]);
  // the grid's search has a shop-spot reading but the selection would not list it: the table lists it, so the note can cite the table
  const sparse = { ...r, rankings: { ...r.rankings!, keywords: [...r.rankings!.keywords, ...["a one", "b two", "c three", "d four"].map((k, i) => ({ ...r.rankings!.keywords[0], keyword: k, google: { ...r.rankings!.keywords[0].google, end: 30 + i }, map: { ...r.rankings!.keywords[0].map, end: 20 + i } }))] } } as typeof r;
  assert.ok(gridNoteSearches(sparse).includes("window tint naples"), "fixture: the grid search has a shop-spot top 3 reading and a grid under 70%");
  assert.ok(displayedRankRows(sparse).some((k) => k.keyword === "window tint naples"), "the table lists the search the map note cites");
  const lines = L(sparse);
  assert.ok(mapLines(lines).some((l) => /In the Google results table this search is the top shop on the map\./.test(l)));
  assert.deepEqual(consistencyFindings(sparse, renderReportHtml(sparse)).filter((f) => /not a row of the Google results table/.test(f.what)), []);
  // the owner hid that row: no table row, no note (never "checked from your shop's own spot")
  const hidden = { ...r, custom: { ...(r.custom ?? { order: [], notes: {}, charts: { donut: true, bars: true } }), content: { "rankings/table/tbody/row.window-tint-naples-x": { hidden: true } } } } as typeof r;
  assert.ok(!displayedRankRows(hidden).some((k) => k.keyword === "window tint naples"), "fixture: the table does not show this search");
  const gone = L(hidden);
  assert.ok(!mapLines(gone).some((l) => /this search is the top shop|own spot/.test(l)), "no note for a search that is not a row");
  assert.deepEqual(consistencyFindings(hidden, renderReportHtml(hidden)).filter((f) => /not a row of the Google results table/.test(f.what)), []);
  // the gate catches a note that cites a missing row
  const faked = renderReportHtml(hidden).replace(/(<h3>window tint naples<\/h3>[\s\S]*?<\/div><\/div>)(<\/div>)/, `$1<p class="sub">In the Google results table this search is the top shop on the map. That is the map as seen from your shop's own spot.</p>$2`);
  assert.ok(faked !== renderReportHtml(hidden), "fixture: note inserted");
  assert.ok(consistencyFindings(hidden, faked).some((f) => /not a row of the Google results table/.test(f.what)), JSON.stringify(consistencyFindings(hidden, faked)));
  ok("R2: the table lists a search whose grid note cites it; no row, no note; the gate catches a note with no row");
}

// --- before and after only when there is an after ---
{
  const only = L(withPics([pic("a", 4), pic("b", 2)]));
  assert.ok(!only.some((l) => /Before and after use matching grids/.test(l)), "only starting points: no before and after");
  assert.ok(mapLines(only).some((l) => /^Each square is one map check\.$/.test(l)));
  const pair = withPics([pic("a", 4, 9, "2026-10-28", pic("a", 2, 9, "2026-09-28").now), pic("b", 2)]);
  const both = L(pair);
  assert.ok(both.some((l) => /Each square is one map check\. Before and after use matching grids\./.test(l)));
  assert.ok(both.some((l) => /^After · /.test(l)) && both.some((l) => /^Before · /.test(l)));
  assert.deepEqual(consistencyFindings(pair, renderReportHtml(pair)).filter((f) => /Before and after/.test(f.what)), []);
  const lie = renderReportHtml(withPics([pic("a", 4), pic("b", 2)])).replace("Each square is one map check.", "Each square is one map check. Before and after use matching grids.");
  assert.ok(consistencyFindings(withPics([pic("a", 4), pic("b", 2)]), lie).some((f) => /no grid is an "After"/.test(f.what)));
  ok("'before and after' is printed only when an After grid is, and the gate refuses it otherwise");
}

// --- grid squares are not text; a grid's % is its spots ---
{
  const lines = L(withPics([pic("a", 4, 9), pic("b", 0, 6)]));
  const m = mapLines(lines);
  assert.ok(m.every((l) => !/^(?:[1-9]|1\d|2\d|·)$/.test(l)), "no stray rank numbers in the map's text: " + m.filter((l) => /^(?:[1-9]|1\d|2\d|·)$/.test(l)).join(","));
  assert.ok(m.some((l) => /^Map grid for a on October 2026$/.test(l)), "each grid is one line: " + m.slice(0, 14).join("|"));
  assert.ok(m.includes("Top 3: 44% (4 of 9 spots)") && m.includes("Top 3: 0% (0 of 6 spots)"), "the percent is the count of its spots: " + m.filter((l) => /^Top 3/.test(l)).join("|"));
  assert.ok(m.some((l) => l === "Only 6 of the 9 spots were read in this scan. The grey dots are spots that were not read, and they are not counted."), "a partial scan says so");
  assert.ok(!m.some((l) => /^Only 9 of the 9/.test(l)), "a whole scan does not");
  assert.equal(top3Spots(pic("a", 4, 9).now), 4);
  const r = withPics([pic("a", 4, 9)]);
  r.local!.grid!.pictures[0].now.shareTop3 = 80;
  assert.ok(consistencyFindings(r, renderReportHtml(r)).some((f) => /grid for "a" says 80% in the top 3, but its squares show 4 of 9 spots \(44%\)/.test(f.what)));
  ok("grid squares are not text (one label per grid); each percent is its count of spots, and the gate checks it");
}

// --- a card's change is measured on its own searches (Precision: "24%, up 50 points") ---
{
  const r = buildReport(monthlyInput());
  const g = r.rankings!.keywords;
  // keep only two searches that have both a start and an end, and make the roster larger than that
  const pairs = g.filter((k) => k.google.start != null && k.google.end != null);
  assert.ok(pairs.length < g.length, "fixture: some searches have no start reading");
  for (const c of platformCardValues(r)) assert.ok(!c.change || /^(?:up|down) \d+ points?$|^no change$/.test(c.change));
  const impossible = platformCardValues(r).filter((c) => c.value != null && /^(up|down) (\d+) point/.test(c.change)).filter((c) => { const m = /^(up|down) (\d+)/.exec(c.change)!; const prev = m[1] === "up" ? c.value! - Number(m[2]) : c.value! + Number(m[2]); return prev < 0 || prev > 100; });
  assert.deepEqual(impossible, [], "no card change puts last month's value outside 0 to 100");
  const google = platformCardValues(r).find((c) => c.key === "google")!;
  assert.equal(google.change, "", "the Google search card has a number over all checked searches and a change over only some: no change is printed");
  ok("a card prints a change only when it is measured on the searches its number is over");
}
console.log("report map: one top-3 definition, headline = card, real strongest/weakest, top shop vs grid explained, before/after only with an after, grid text, card changes");
