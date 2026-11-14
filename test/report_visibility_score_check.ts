// FIX 17 stage 7: the search visibility score is the average of the cards beside it (it read 1/100 beside 40% to 80% cards: Alta Mere, DecoTinting, Orlando; Buffalo 11,
// Auto Protection Studio 14). Why it did, what it is now, the one plain line, and the gate. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_visibility_score_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { visibilityScore, moveOf } from "../src/lib/report/visibilityScore.ts";
import { overallShare, marketShareOf } from "../src/lib/market/share.ts";
import { cardScored, platformCardValues, presentedReport } from "../src/lib/report/layoutV2.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));

// --- why it read 1/100: the markets were weighted by their monthly searches ---
{
  // three local markets the shop shows up in (a third of the value each), and three broad ones it does not show for ("window tinting in Texas", "paint protection film")
  const local = [30, 40, 35].map((share) => ({ share, demand: 1_500 }));
  const broad = [0, 0, 0].map((share) => ({ share, demand: 40_000 }));
  assert.equal(overallShare([...local, ...broad]).share, 1, "demand-weighted: 1 out of 100 (Alta Mere)");
  assert.equal(overallShare([...local]).share, 35, "the markets the shop shows up in alone: 35");
  // and a Google place counts as its share of a #1's clicks, so page 1 at #5 is a tenth, beside a card that says "on page 1"
  const cell = (value: number) => ({ measured: true, value });
  assert.ok((marketShareOf({ organic: cell(0.08), mapPack: cell(0.54), ai: cell(0.69) }).share ?? 0) < 50, "a #5 on Google weighs about a tenth in the old market share");
  ok("the old score: markets weighted by search volume (broad searches the shop does not show for outweighed every local market) and #5 on Google counted as a tenth");
}

// --- the score now ---
{
  const s = visibilityScore([{ key: "google", now: 36, before: null }, { key: "map", now: 61, before: null }, { key: "area", now: 48, before: null }, { key: "ai", now: 50, before: null }])!;
  assert.equal(s.share, 49, "the average of 36, 61, 48 and 50");
  assert.equal(s.was, null, "no earlier score unless every card has an earlier number");
  assert.equal(s.line, "The average of Google page 1 (36%), map top 3 (61%), map grids (48%) and AI answers (50%).");
  assert.equal(visibilityScore([{ key: "google", now: 10, before: 5 }, { key: "map", now: 12, before: null }, { key: "area", now: null, before: null }])!.line, "The average of Google page 1 (10%) and map top 3 (12%).", "a card with no number is left out of the line");
  const w = visibilityScore([{ key: "google", now: 50, before: 40 }, { key: "map", now: 70, before: 60 }])!;
  assert.deepEqual([w.share, w.was], [60, 50], "last month's score is the average of last month's cards, when each has one");
  assert.equal(visibilityScore([{ key: "google", now: null, before: null }]), null);
  assert.deepEqual([moveOf(60, 50), moveOf(51, 50), moveOf(49, 50), moveOf(50, null)], ["up", "same", "same", "first"]);
  ok("the score is the average of the cards that have a number; last month's only when every card has one; the line says what it is made of");
}

// --- on the page: the tile, the headline, the stored report ---
{
  const r = buildReport(monthlyInput());
  // a stored market-weighted score of 1 beside the cards (what the live drafts had)
  r.marketShare = { month: r.month, against: null, sofar: false, overall: { share: 1, was: null, move: "first", markets: 12 }, line: "Across your 12 markets your search visibility is about 1 out of 100. This is the first month we have measured it, so there is nothing to compare with yet.", markets: [], more: 0 } as never;
  r.headline = [...r.headline, r.marketShare!.line];
  const cards = platformCardValues(r).filter((c) => c.value != null);
  const want = Math.round(cards.reduce((n, c) => n + (c.value as number), 0) / cards.length);
  assert.ok(want > 1, "fixture: the cards are well above 1");
  const lines = printedLines(renderReportHtml(r));
  const at = lines.indexOf("Search visibility");
  assert.equal(lines[at + 1], `${want} /100`, "the tile is the cards' average, not the stored 1: " + lines.slice(at, at + 4).join("|"));
  assert.match(lines[at + 2], /^Starting point\. The average of Google page 1 \(\d+%\)/, "and it says what it is made of: " + lines[at + 2]);
  const pres = presentedReport(r);
  assert.equal(pres.marketShare!.overall.share, want);
  assert.ok(pres.headline.some((h) => h.startsWith(`Your search visibility is about ${want} out of 100.`)) && !pres.headline.some((h) => /1 out of 100/.test(h)), "the built headline line says the same number");
  // an owner's own headline line keeps its words and takes the number
  const owner = { ...r, headline: ["Your search visibility is about 1 out of 100, and we are working on it."] };
  assert.equal(presentedReport(owner).headline[0], `Your search visibility is about ${want} out of 100, and we are working on it.`);
  // the stored report (what the owner's editor and the goals read) carries it too
  const stored = cardScored(r);
  assert.equal(stored.marketShare!.overall.share, want);
  assert.ok(stored.marketShare!.scoreLine?.startsWith("The average of "));
  assert.deepEqual(cardScored(stored), stored, "applying it again changes nothing");
  assert.deepEqual(consistencyFindings(stored, renderReportHtml(stored)).filter((f) => /visibility/i.test(f.what)), [], "the gate finds nothing");
  ok("the tile, the headline line, the owner's editor and the goals read the cards' average, and the tile says what it is made of");

  // a package without AI: no AI card in the score
  const noAi = { ...r, aiOff: true, ai: null } as ClientReport;
  assert.ok(!/AI answers/.test(printedLines(renderReportHtml(noAi)).find((l) => /^Starting point\. The average of/.test(l)) ?? ""), "no AI card in a no-AI score");
  // no card has a number: the score is not shown, never a made-up one
  const none = { ...r, rankings: null, local: undefined, ai: null } as unknown as ClientReport;
  assert.equal(presentedReport(none).marketShare!.scorePending, true);
  ok("a no-AI package's score has no AI card; with no card number there is no score");
}

// --- the gate: a score near 0 beside high cards ---
{
  const sec = (n: number, label: string, body = "") => `<section><div class="ey">${n} · ${label}</div><h2>${label}</h2>${body}</section>`;
  const tile = (v: string) => `<div class="tile"><div class="lab">Search visibility</div><div class="num">${v}<small> /100</small></div><div class="small">x</div></div>`;
  const card = (name: string, v: number) => `<div class="platform"><div class="pn">${name}</div><div class="pv">${v}%</div><div class="pl">x</div></div>`;
  const page = (v: string, cs: [string, number][]) => `<html><head><title>x</title></head><body>${sec(1, "At a glance", tile(v))}<section id="platformCards"><h2>Where you show up</h2>${cs.map(([n, p]) => card(n, p)).join("")}</section></body></html>`;
  const g = (v: string, cs: [string, number][]) => consistencyFindings({ headline: [], client: { name: "x" }, month: "2026-10" } as never, page(v, cs));
  const cards: [string, number][] = [["Google search", 36], ["SERP top 3 map", 61], ["Map grids", 48]];
  assert.deepEqual(g("48", cards), [], "48 is the average of 36, 61 and 48");
  const near0 = g("1", cards);
  assert.ok(has(near0, /Search visibility reads 1 out of 100 while a card beside it reads 61%\. The score is the average of those cards \(48\)/), JSON.stringify(near0));
  assert.ok(has(g("70", cards), /Search visibility reads 70 out of 100, but the average of the cards it sums up is 48 \(36%, 61%, 48%\)/));
  assert.deepEqual(g("12", [["Google search", 10], ["SERP top 3 map", 12], ["Map grids", 17]]), [], "a low score beside low cards is fine");
  assert.ok(has(g("11", [["Google search", 50], ["SERP top 3 map", 72], ["Map grids", 74]]), /reads 11 out of 100/), "Buffalo: 11 beside 50, 72, 74");
  ok("gate: a score near 0 beside high cards, or far from their average, is a finding; low beside low is not");
}
console.log("report visibility score: cause of 1/100, the cards' average, one plain line, owner lines, no-AI, the gate");
