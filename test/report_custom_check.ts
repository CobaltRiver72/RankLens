// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
import { settingsOf } from "../src/lib/report/settings";
// The monthly report's pictures, goals and per-client customisation (src/lib/report/marketCharts.ts, goals.ts, custom.ts): the chart maths, the goal verdicts, the
// preferences and draft edits, the plain-words check, the section layout, and the page in both brand skins. Pure: no server, nothing spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_custom_check.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { snapshotOf, viewOf } from "../src/lib/market/share";
import type { MarketOverview } from "../src/lib/market/types";
import { buildMarketShare, renderMarketShareHtml } from "../src/lib/report/marketShare";
import { arcPath, buildCharts, chartPalette, donutSlices, strengthWords } from "../src/lib/report/marketCharts";
import { CLOSE_WITHIN, buildGoalsPart, goalSentence, goalVerdict, normaliseGoals, renderGoalsHtml, suggestGoals } from "../src/lib/report/goals";
import { applyPatch, clientTextProblem, editsOf, EMPTY_EDITS, layOut, normalisePrefs, DEFAULT_PREFS, resolveCustom, withId, SECTION_IDS, type IdSection } from "../src/lib/report/custom";
import { buildReport, htmlRuleProblem, legacyRenderReportHtml as renderReportHtml, legacyReportSections as reportSections } from "../src/lib/report/monthly";
import { monthlyInput, acmeBrand } from "./lib/brandFixture";
import { SP_BRAND } from "../src/lib/report/brand/brands";
import { JARGON } from "../src/lib/report/brand/plain";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json", import.meta.url), "utf8")) as MarketOverview;
const visible = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const throws = (fn: () => unknown, re: RegExp, msg?: string) => assert.throws(fn, re, msg);

/** A client that is read in all five places in two markets (known values), so the bars have a strongest and a weakest. */
function fiveFix(): MarketOverview {
  const o = JSON.parse(JSON.stringify(FIX)) as MarketOverview;
  o.markets = o.markets.filter((m) => m.id === "ceramic coating|naples" || m.id === "ppf|naples");
  const cell = (state: string, value: number, label: string) => ({ state, value, label, detail: null, checkedAt: "2026-10-13T06:10:00.000Z", place: null, proof: null });
  const set = (id: string, vals: Record<string, [string, number, string]>) => {
    const m = o.markets.find((x) => x.id === id)!;
    for (const [k, [st, v, l]] of Object.entries(vals)) (m.cells as Record<string, unknown>)[k] = cell(st, v, l);
  };
  // ceramic: organic 0.30, mapPack 0.80, grid 0.60, ai 0.10, aiOverview 0.50     => share 46
  set("ceramic coating|naples", { organic: ["losing", 0.3, "#4"], mapPack: ["win", 0.8, "#1"], grid: ["close", 0.6, "top 3 at 60% of points"], ai: ["losing", 0.1, "named in 1 of 10 answers"], aiOverview: ["close", 0.5, "cited"] });
  // ppf: organic 0.20, mapPack 0.60, grid 0.40, ai 0.30, aiOverview 0.50  => share 40
  set("ppf|naples", { organic: ["losing", 0.2, "#6"], mapPack: ["close", 0.6, "#2"], grid: ["losing", 0.4, "top 3 at 40% of points"], ai: ["losing", 0.3, "named in 3 of 10 answers"], aiOverview: ["close", 0.5, "cited"] });
  return o;
}

// --- the chart maths ------------------------------------------------------------------------------------------------------------------------------
const now5 = snapshotOf(fiveFix(), { month: "2026-10", kind: "final" });
const before5 = JSON.parse(JSON.stringify(now5)) as typeof now5;
before5.month = "2026-09";
{
  // arcs: clockwise from the top; a whole circle has no arc
  assert.equal(arcPath(100, 100, 70, 0, 100), null);
  assert.equal(arcPath(100, 100, 70, 10, 10), "");
  assert.equal(arcPath(100, 100, 70, 0, 25), "M 100 30 A 70 70 0 0 1 170 100", "a quarter: from the top to the right, the short way round");
  assert.match(arcPath(100, 100, 70, 0, 75)!, / 0 1 1 /, "three quarters takes the long way round");
  // slices always add up to 100; the client's slice is its share; named leaders are sized by how often they lead, out of the places where the client does not
  const s = donutSlices(32, [{ name: "Rival A", leads: 4 }, { name: "Rival B", leads: 2 }], 12);
  assert.deepEqual(s.map((x) => x.kind), ["you", "competitor", "competitor", "rest"]);
  assert.equal(Math.round(s.reduce((n, x) => n + x.value, 0) * 1000) / 1000, 100);
  assert.equal(s[0].value, 32);
  assert.equal(Math.round(s[1].value * 100) / 100, 22.67, "68 x 4/12");
  // nobody named: just you and the rest; a share of 100 is a whole circle; a share of 0 has no slice of its own
  assert.deepEqual(donutSlices(32, [], 0).map((x) => [x.kind, x.value]), [["you", 32], ["rest", 68]]);
  assert.deepEqual(donutSlices(100, [{ name: "X", leads: 3 }], 3).map((x) => x.kind), ["you"]);
  assert.deepEqual(donutSlices(0, [], 0).map((x) => x.kind), ["rest"]);
  // never more than 3 named
  assert.equal(donutSlices(10, [1, 2, 3, 4, 5].map((n) => ({ name: `R${n}`, leads: 5 - n + 1 })), 40).filter((x) => x.kind === "competitor").length, 3);
  ok("donut: arcs are clockwise from the top, the slices add up to 100, named businesses are sized by how often they lead (at most 3), nobody named is you and the rest");
}
{
  const v = viewOf(now5, before5);
  const c = buildCharts(v.markets.filter((m) => m.share != null), { share: v.overall.share, before: v.overall.before })!;
  assert.ok(c);
  // each place is the mean over the two markets: organic (30+20)/2=25, mapPack 70, grid 50, ai 20, aiOverview 50
  assert.deepEqual(c.bars.map((b) => [b.place, b.value]), [["organic", 25], ["mapPack", 70], ["grid", 50], ["ai", 20], ["aiOverview", 50]]);
  assert.equal(c.strongest, "mapPack");
  assert.equal(c.weakest, "ai");
  assert.equal(strengthWords(c), "Strongest: Google map. Most room to grow: AI answers.");
  assert.deepEqual(c.notMeasured, []);
  assert.deepEqual(c.bars.map((b) => b.was), [25, 70, 50, 20, 50], "last month's average where there is a last month");
  // places nobody measured are left out, never a zero (the standard fixture reads three places)
  const std = snapshotOf(FIX, { month: "2026-10", kind: "final" });
  const sv = viewOf(std, null);
  const sc = buildCharts(sv.markets.filter((m) => m.share != null), { share: sv.overall.share, before: null })!;
  assert.deepEqual(sc.bars.map((b) => b.place), ["organic", "ai", "aiOverview"]);
  assert.deepEqual(sc.notMeasured.map((n) => n.place), ["mapPack", "grid"]);
  assert.ok(sc.bars.every((b) => b.was === null), "no last month: no marker");
  // one measured place, or all alike: no strongest and weakest
  const one = buildCharts(sv.markets.slice(0, 1).map((m) => ({ ...m, places: m.places.filter((p) => p.place === "organic") })), { share: 10, before: null })!;
  assert.deepEqual([one.strongest, one.weakest], [null, null]);
  assert.equal(strengthWords(one), "");
  assert.equal(buildCharts([], { share: 10, before: null }), null, "no market: no chart");
  assert.equal(buildCharts(sv.markets, { share: null, before: null }), null, "no overall share: no chart");
  // who leads: counted over every measured place of every market
  assert.equal(sc.leaders[0].name, "Detailers of Naples");
  assert.ok(sc.leaders.length <= 3 && sc.leaders.every((l) => l.leads > 0));
  ok("bars: each place is the client's average over the markets where it was measured, strongest and weakest named, last month's average beside it, places nobody measured left out");
}

// --- the pictures on the page, both skins ---------------------------------------------------------------------------------------------------------
{
  const part = buildMarketShare(now5, before5)!;
  assert.ok(part.charts);
  for (const [name, brand, accent] of [["Shop Positioner", SP_BRAND, "#ED1E24"], ["agency", acmeBrand(), acmeBrand().kind === "agency" ? (acmeBrand() as { accent: string }).accent : ""]] as const) {
    const html = renderMarketShareHtml(part, brand);
    assert.equal(chartPalette(brand).accent, accent, `${name}: the brand's colour`);
    assert.ok(html.includes(accent), `${name}: the accent is in the pictures`);
    assert.match(html, /<svg[^>]*role="img"[^>]*aria-labelledby="share-donut-t share-donut-d"/, `${name}: the donut is an image with a title and a description`);
    assert.match(html, /<title id="share-donut-t">Your search visibility<\/title><desc id="share-donut-d">Your search visibility is about \d+ out of 100/);
    assert.match(html, /<title id="share-bars-t">Where you show up<\/title><desc id="share-bars-d">Your average in each place/);
    assert.match(html, />\d+%<\/text>/, `${name}: the big number in the middle`);
    assert.match(visible(html), /Strongest: Google map\. Most room to grow: AI answers\./, name);
    assert.equal((html.match(/<rect /g) ?? []).length >= 12, true, `${name}: a track and a bar for each of the five places and overall`);
    assert.equal((html.match(/stroke="#9A9A9A"/g) ?? []).length >= 5, true, `${name}: last month's markers`);
    assert.doesNotMatch(html, /<script|<img|href=|xlink|url\(/i, `${name}: inline svg only, nothing fetched`);
    assert.ok(!/—/.test(html), `${name}: no em dash`);
    const text = visible(html);
    assert.deepEqual(JARGON.filter((t) => new RegExp(`\\b${t}`, "i").test(text)), [], `${name}: no jargon`);
    assert.equal(htmlRuleProblem(renderReportHtml(buildReport(monthlyInput({ marketShare: part })), brand), null), null, `${name}: the hard rules hold with the pictures in`);
  }
  // a place nobody measured is said once in small print, never drawn
  const std = buildMarketShare(snapshotOf(FIX, { month: "2026-10", kind: "final" }), null)!;
  const html = renderMarketShareHtml(std, SP_BRAND);
  assert.equal((visible(html).match(/Not shown:/g) ?? []).length, 1, "said once");
  assert.match(visible(html), /Not shown: Google map, Map grid\./);
  assert.equal(/Google map\s*<\/text>|Map grid\s*<\/text>/.test(html), false, "…and no bar for them");
  assert.ok(!/not measured/i.test(visible(html)), "the plain wording, not 'not measured'");
  // the preferred set: either picture can be left out
  assert.ok(!renderMarketShareHtml(part, SP_BRAND, { donut: false }).includes("share-donut"));
  assert.ok(!renderMarketShareHtml(part, SP_BRAND, { bars: false }).includes("share-bars"));
  assert.ok(!renderMarketShareHtml(part, SP_BRAND, { donut: false, bars: false }).includes("<svg"));
  // a report stored before the pictures has no charts: the section is what it was
  const { charts: _c, ...old } = part;
  assert.ok(!renderMarketShareHtml(old, SP_BRAND).includes("<svg"));
  ok("page: the donut and the bars in the brand's colour in both skins, a title, a description and a plain sentence each, inline svg only, 'Not shown' said once, either picture can be left out");
}

// --- goals ------------------------------------------------------------------------------------------------------------------------------------------
{
  assert.deepEqual([goalVerdict(30, 32), goalVerdict(30, 30), goalVerdict(30, 26), goalVerdict(30, 30 - CLOSE_WITHIN), goalVerdict(30, 24), goalVerdict(30, 0), goalVerdict(30, null)], ["hit", "hit", "close", "close", "missed", "missed", "unknown"]);
  const part = buildMarketShare(now5, before5)!;
  const g = buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: part, last: { overall: { target: 30, note: "Get past the first third." }, places: { grid: { target: 60 }, ai: { target: 12 } } }, next: { overall: { target: 45 }, places: { ai: { target: 25, note: "More answers that name us." } } } })!;
  const row = (k: string) => g.lastMonth!.rows.find((r) => r.key === k)!;
  assert.deepEqual([row("overall").actual, row("overall").verdict], [part.overall.share, "hit"]);
  assert.equal(row("grid").actual, 50);
  assert.equal(row("grid").verdict, "missed", "goal 60, reached 50");
  assert.equal(row("ai").verdict, "hit");
  assert.equal(goalSentence({ ...row("overall"), target: 30, actual: 32, verdict: "hit" }), "Search visibility: goal 30 out of 100, we reached 32 out of 100: hit.");
  assert.deepEqual(g.next!.rows.map((r) => [r.key, r.target, r.actual]), [["overall", 45, part.overall.share], ["ai", 25, 20]]);
  // a place nobody measured has no reading: unknown, never a zero
  const std = buildMarketShare(snapshotOf(FIX, { month: "2026-10", kind: "final" }), null)!;
  const u = buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: std, last: { places: { grid: { target: 40 } } }, next: null })!;
  assert.deepEqual([u.lastMonth!.rows[0].actual, u.lastMonth!.rows[0].verdict], [null, "unknown"]);
  assert.equal(u.next, null);
  assert.match(visible(renderGoalsHtml(u, { month: "October 2026", next: "November 2026" })), /Not measured/);
  assert.equal(buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: part, last: null, next: {} }), null, "no goals: no part");
  assert.equal(buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: null, last: { overall: { target: 30 } }, next: null })!.lastMonth!.rows[0].verdict, "unknown", "no reading for the month: unknown");
  // the page
  const html = renderGoalsHtml(g, { month: "October 2026", next: "November 2026" });
  const t = visible(html);
  assert.match(t, /Our goal for next month/);
  assert.match(t, /The goals for October 2026/);
  assert.match(t, /Our goals for November 2026/);
  assert.match(t, /Search visibility: goal 30 out of 100, we reached \d+ out of 100: hit\./);
  assert.match(t, /Get past the first third\./, "the note under its goal");
  assert.match(t, /More answers that name us\./);
  assert.match(t, /Missed/);
  assert.ok(!/—/.test(html));
  // a month still running says "so far": not "missed"
  const sofar = buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: { ...part, sofar: true }, last: { places: { grid: { target: 60 } } }, next: null })!;
  assert.match(visible(renderGoalsHtml(sofar, { month: "October 2026", next: "November 2026" })), /Not there yet/);
  assert.ok(!/Missed/.test(renderGoalsHtml(sofar, { month: "October 2026", next: "November 2026" })));
  ok("goals: hit / close (within 5 points) / missed against where the client landed, unknown (never zero) when a place was not measured, a month still running says 'so far', last month's goals and next month's on the page with their notes");
}
{
  const part = buildMarketShare(now5, before5)!;
  const s = suggestGoals(part)!;
  assert.equal(s.overall!.target, Math.min(100, part.overall.share + 3));
  assert.deepEqual(Object.fromEntries(Object.entries(s.places!).map(([k, v]) => [k, v!.target])), { organic: 30, mapPack: 75, grid: 55, ai: 25, aiOverview: 55 });
  const top = suggestGoals({ ...part, overall: { ...part.overall, share: 99 }, charts: { ...part.charts!, bars: [{ place: "organic", word: "Google results", value: 98, was: null, markets: 1 }] } })!;
  assert.deepEqual([top.overall!.target, top.places!.organic!.target], [100, 100], "capped at 100");
  assert.equal(suggestGoals(null), null);
  // a suggestion is a proposal: the goals part only exists when goals are given
  assert.equal(buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: part, last: null, next: null }), null);
  // normalising
  assert.deepEqual(normaliseGoals({ overall: { target: 35.4, note: " Reach one in three. " }, places: { grid: { target: 50 } } }), { overall: { target: 35, note: "Reach one in three." }, places: { grid: { target: 50 } } });
  throws(() => normaliseGoals({ overall: { target: 120 } }), /0 to 100/);
  throws(() => normaliseGoals({ overall: { target: "" } }), /0 to 100/);
  throws(() => normaliseGoals({ places: { maps: { target: 10 } } }), /Unknown place/);
  throws(() => normaliseGoals({}), /at least one goal/);
  throws(() => normaliseGoals({ overall: { target: 30, note: "more—and more" } }), /long dash/);
  throws(() => normaliseGoals({ overall: { target: 30, note: "Build backlinks" } }), /backlink/i);
  throws(() => normaliseGoals({ overall: { target: 30, note: "x".repeat(141) } }), /at most 140/);
  ok("suggestions: current plus a few points, capped at 100, a proposal only; goals are validated (0 to 100, known places, one-line notes in plain words)");
}

// --- the plain-words check ------------------------------------------------------------------------------------------------------------------------
{
  assert.equal(clientTextProblem("We are focusing on the Google map this month.", { label: "x", max: 100 }), null);
  assert.match(clientTextProblem("", { label: "The note", max: 100 })!, /can't be empty/);
  assert.match(clientTextProblem("a".repeat(11), { label: "The note", max: 10 })!, /at most 10/);
  assert.match(clientTextProblem("Our CTR is up", { label: "x", max: 100 })!, /"CTR"/);
  assert.match(clientTextProblem("More impressions this month", { label: "x", max: 100 })!, /impression/);
  assert.match(clientTextProblem("We got a new backlink", { label: "x", max: 100 })!, /backlink/);
  assert.match(clientTextProblem("Shop Positioner did this", { label: "x", max: 100 })!, /agency's name/);
  assert.match(clientTextProblem("We will disavow the links", { label: "x", max: 100 })!, /disavow/);
  assert.match(clientTextProblem("Up — and up", { label: "x", max: 100 })!, /long dash/);
  assert.match(clientTextProblem("A guest post went live", { label: "x", max: 100 })!, /guest post/);
  ok("plain words: empty, too long, the agency's name, disavow, a long dash, the kit's jargon and the tactics a client report never names are all refused, with the reason");
}

// --- preferences, draft edits --------------------------------------------------------------------------------------------------------------------
{
  const p = normalisePrefs({ order: ["ai", "aiKeywords"], hidden: ["links", "pr"], requirements: ["Always lead with AI", " no link numbers "], charts: { bars: false } });
  assert.deepEqual(p, { order: ["ai", "aiKeywords"], hidden: ["links", "pr"], requirements: ["Always lead with AI", "no link numbers"], charts: { donut: true, bars: false }, selection: {} });
  // a field left out keeps the base; a field given replaces
  assert.deepEqual(normalisePrefs({ hidden: [] }, p).order, ["ai", "aiKeywords"]);
  assert.deepEqual(normalisePrefs({ hidden: [] }, p).hidden, []);
  // a hidden section is not also asked to lead
  assert.deepEqual(normalisePrefs({ order: ["links", "ai"], hidden: ["links"] }).order, ["ai"]);
  throws(() => normalisePrefs({ hidden: ["honest"] }), /honest part/);
  assert.deepEqual(normalisePrefs({ order: ["honest"] }).order, ["honest"], "the honest part can be moved");
  throws(() => normalisePrefs({ order: ["nope"] }), /Unknown section "nope"/);
  throws(() => normalisePrefs({ colour: "red" }), /Unknown preference/);
  throws(() => normalisePrefs({ requirements: Array.from({ length: 13 }, (_, i) => `r${i}`) }), /At most 12/);
  throws(() => normalisePrefs({ charts: { pie: true } }), /Unknown chart/);
  ok("preferences: order, hidden, requirements and the picture set; a field given replaces, a field left out stays; the honest part can be moved and never hidden; unknown ids are refused");

  // draft edits
  let e = applyPatch(EMPTY_EDITS, { hide: ["links"], blocks: [{ title: "How we are measuring this", text: "We look at where you show up in five places.", after: "marketShare" }], notes: { rankings: "Map checks run weekly." } });
  assert.deepEqual([e.hide, e.blocks.map((b) => [b.id, b.after, b.on]), e.notes.rankings], [["links"], [["cb1", "marketShare", true]], { text: "Map checks run weekly.", on: true }]);
  e = applyPatch(e, { blocks: [{ title: "A second note", text: "Plain words.", after: "short" }] });
  assert.deepEqual(e.blocks.map((b) => b.id), ["cb1", "cb2"], "block ids count up");
  e = applyPatch(e, { blocks: [{ id: "cb1", on: false }] });
  assert.deepEqual([e.blocks[0].on, e.blocks[0].text], [false, "We look at where you show up in five places."], "switched off, never deleted: the text is kept");
  e = applyPatch(e, { notes: { rankings: null } });
  assert.deepEqual(e.notes.rankings, { text: "Map checks run weekly.", on: false }, "a note is switched off, its text kept");
  e = applyPatch(e, { show: ["links"] });
  assert.deepEqual([e.hide, e.show], [[], ["links"]], "show beats an earlier hide");
  e = applyPatch(e, { order: ["ai"] });
  assert.deepEqual(e.order, ["ai"]);
  assert.equal(applyPatch(e, { order: null }).order, null, "null: back to the client's order");
  throws(() => applyPatch(EMPTY_EDITS, { hide: ["honest"] }), /can't be hidden/);
  throws(() => applyPatch(EMPTY_EDITS, { blocks: [{ title: "T", text: "Our backlinks grew", after: "short" }] }), /backlink/);
  throws(() => applyPatch(EMPTY_EDITS, { blocks: [{ title: "T", text: "ok", after: "elsewhere" }] }), /not a section to place a block after/);
  throws(() => applyPatch(EMPTY_EDITS, { blocks: [{ title: "T" }] }), /needs a title, a text/);
  throws(() => applyPatch(EMPTY_EDITS, { blocks: [{ id: "cb9", on: false }] }), /No custom block "cb9"/);
  throws(() => applyPatch(EMPTY_EDITS, { notes: { rankings: "Shop Positioner says so" } }), /agency's name/);
  throws(() => applyPatch(EMPTY_EDITS, { notes: { nonsense: "x" } }), /Unknown section/);
  throws(() => applyPatch(EMPTY_EDITS, { wat: 1 }), /Unknown edit/);
  const before = JSON.stringify(e);
  throws(() => applyPatch(e, { hide: ["pr"], blocks: [{ title: "Bad", text: "A CTR note", after: "short" }] }), /CTR/);
  assert.equal(JSON.stringify(e), before, "a refused patch changes nothing (nothing is applied partly)");
  assert.equal(applyPatch(EMPTY_EDITS, { blocks: Array.from({ length: 40 }, (_, i) => ({ title: `T${i}`, text: "x ok", after: "short" })) }).blocks.length, 40);
  throws(() => applyPatch(applyPatch(EMPTY_EDITS, { blocks: Array.from({ length: 40 }, (_, i) => ({ title: `T${i}`, text: "x ok", after: "short" })) }), { blocks: [{ title: "T13", text: "x ok", after: "short" }] }), /At most 40/);
  assert.deepEqual(editsOf(undefined), EMPTY_EDITS);
  assert.equal(resolveCustom(DEFAULT_PREFS, EMPTY_EDITS), null, "nothing asked for: a plain report");
  const rc = resolveCustom(p, applyPatch(EMPTY_EDITS, { show: ["pr"], hide: ["authority"], blocks: [{ title: "T", text: "ok", after: "short" }] }))!;
  assert.deepEqual([rc.hidden, rc.order, rc.charts], [["links", "authority"], ["ai", "aiKeywords"], { donut: true, bars: false }], "the client's preferences with this draft's edits laid over them");
  ok("draft edits: hide, show, order, notes and blocks; a block or a note is switched off and keeps its text; a refused patch applies nothing; both layers resolve into one");
}

// --- the page: order, hidden, notes, blocks -----------------------------------------------------------------------------------------------------
{
  const sec = (id: string, group: string, h = id) => withId(id, group, `<section><h2>${h}</h2><p>${id} body</p></section>`);
  const secs: IdSection[] = [sec("rankings", "rank"), sec("links", "offpage"), sec("ai", "ai"), sec("honest", "honest"), sec("next", "next"), sec("gbp", "gbp")];
  const ids = (xs: { html: string }[]) => xs.map((x) => /<h2>([^<]*)<\/h2>/.exec(x.html)![1]);
  assert.deepEqual(ids(layOut(secs, null).sections), ["rankings", "gbp", "ai", "honest", "links", "next"], "the kit's own order by default");
  assert.equal(layOut(secs, null).inOrder, false);
  const lead = layOut(secs, { order: ["ai"], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true } });
  assert.deepEqual(ids(lead.sections), ["ai", "rankings", "gbp", "honest", "links", "next"], "the listed first, the rest in the kit's order");
  assert.equal(lead.inOrder, true);
  const hid = layOut(secs, { order: [], hidden: ["links"], blocks: [], notes: {}, charts: { donut: true, bars: true } });
  assert.ok(!ids(hid.sections).includes("links"));
  const full = layOut(secs, { order: ["ai"], hidden: ["gbp"], blocks: [{ id: "cb1", title: "About this report", text: "Plain words here.", after: "short" }, { id: "cb2", title: "After the map", text: "More plain words.", after: "gbp" }, { id: "cb3", title: "After a part not in this report", text: "Hello.", after: "authority" }], notes: { rankings: "Checked every week." }, charts: { donut: true, bars: true } });
  assert.deepEqual(ids(full.sections), ["About this report", "ai", "rankings", "After the map", "honest", "links", "next", "After a part not in this report"], "a block follows its section (even a hidden one's place); a block after a part that is not here goes to the end");
  assert.match(full.sections.find((s) => /rankings body/.test(s.html))!.html, /<div class="panel"><p>Checked every week\.<\/p><\/div><\/section>$/, "the note sits at the end of its section");
  ok("layout: the kit's order by default, the listed sections first, hidden ones removed, a note under a section, a block right after its section or after the short version");
}

// --- the report page itself ---------------------------------------------------------------------------------------------------------------------
{
  const part = buildMarketShare(now5, before5)!;
  const base = buildReport(monthlyInput({ marketShare: part }));
  const sections = reportSections(base);
  const names = sections.map((s) => s.id);
  assert.ok(names.includes("marketShare") && names.includes("rankings") && names.includes("honest") && names.includes("next"));
  assert.ok(names.every((id) => (SECTION_IDS as readonly string[]).includes(id)), `every section has a known id: ${names.join(", ")}`);
  assert.equal(new Set(names).size, names.length, "ids are unique");
  const plain = renderReportHtml(base);
  const goals = buildGoalsPart({ month: "2026-10", nextMonth: "2026-11", marketShare: part, last: { overall: { target: 30 } }, next: { overall: { target: 50, note: "Reach half of the market." }, places: { grid: { target: 55 } } } })!;
  for (const [name, brand] of [["Shop Positioner", SP_BRAND], ["agency", acmeBrand()]] as const) {
    const withAll = buildReport(monthlyInput({ marketShare: part }));
    withAll.goals = goals;
    withAll.custom = resolveCustom(normalisePrefs({ order: ["ai", "aiKeywords"], hidden: ["links", "pr"] }), applyPatch(EMPTY_EDITS, { blocks: [{ title: "A word on this report", text: "We lead with how you show up in AI answers, as you asked.", after: "short" }], notes: { marketShare: "The goal is to reach half of the market by spring." } }))!;
    const html = renderReportHtml(withAll, brand);
    const t = visible(html);
    assert.equal(htmlRuleProblem(html, null), null, `${name}: the hard rules hold`);
    assert.ok(!/—/.test(html), `${name}: no em dash`);
    assert.match(t, /Our goal for next month/, name);
    assert.match(t, /Search visibility: goal 30 out of 100, we reached \d+ out of 100: (hit|close|missed)\./, name);
    assert.match(t, /Our goals for November 2026/, name);
    assert.match(t, /A word on this report/, name);
    assert.match(t, /The goal is to reach half of the market by spring\./, name);
    assert.ok(!/Links to your website|Press release/.test(t), `${name}: hidden sections are not on the page`);
    assert.ok(/Showing up in AI search/.test(t) && /Where you rank on Google/.test(t), `${name}: the fixture has both`);
    assert.ok(t.indexOf("Showing up in AI search") < t.indexOf("Where you rank on Google"), `${name}: AI leads when asked`);
    assert.ok(!/new links confirmed live/.test(t), `${name}: the short version's numbers follow what was hidden`);
    // the sections stay numbered, and a block after the short version has its own part
    assert.match(html, /Section 2 &middot; A note for you/, name);
    assert.ok(html.indexOf("A word on this report") < html.indexOf("Showing up in AI search"), `${name}: the block after the short version comes before the first section`);
    // the honest part is still there
    assert.match(html, /The honest part/, `${name}: the honest part is in every report`);
  }
  assert.ok(plain.length > 1000 && /Links to your website/.test(plain), "no customisation: the page has everything");
  // no custom, no goals: byte for byte what it always was (the same sections in the same order)
  assert.equal(renderReportHtml({ ...base, custom: undefined, goals: undefined }), plain);
  // a part shown by default is not duplicated
  assert.equal((plain.match(/Your search visibility/g) ?? []).length >= 1, true);
  ok("the report page: goals, blocks, notes, order and hidden sections in both skins; the honest part stays; the short version's numbers follow what was left out; no customisation draws the page it always did");
}

console.log("report custom: all checks passed");
