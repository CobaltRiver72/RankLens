// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// The report's ONE selection model (src/lib/report/selection.ts): per-section choices and per-item dates, applied to the rankings, the map grid and the lists a page shows;
// text overrides; chart / KPI blocks (kpi.ts). Pure: no server, nothing spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_selection_check.ts
import assert from "node:assert/strict";
import { buildRankings as buildRankingsForDevice, type RankCheck } from "../src/lib/report/rankings";
import { datesWords, renderRankingsHtml } from "../src/lib/report/rankingsHtml";
import { gridMismatch, mergeSelection, normaliseSection, normaliseSelection, patchSelection, selectionProblems, defaultsProblem, type Available, type GridOption } from "../src/lib/report/selection";
import { pickGridPairs, readLocalInput, type ReportGridScan } from "../src/lib/report/local";
import { renderGridPictures } from "../src/lib/report/gridPicture";
import { applySelection } from "../src/lib/report/selectionApply";
import { buildReport, htmlRuleProblem, legacyRenderReportHtml as renderReportHtml } from "../src/lib/report/monthly";
import { applyPatch, EMPTY_EDITS, resolveCustom, normalisePrefs, DEFAULT_PREFS } from "../src/lib/report/custom";
import { buildKpi, kpiCaption, kpiMonths, normaliseKpi, renderKpiHtml, METRIC_IDS } from "../src/lib/report/kpi";
import { emptyForm, formOf, patchFromForm, selectionOf } from "../src/lib/report/selectionForm";
import { monthlyInput, acmeBrand } from "./lib/brandFixture";
import { SP_BRAND } from "../src/lib/report/brand/brands";

// These fixtures compare Computer and Phone explicitly; default Phone is covered in report_fixes_device_check.
const buildRankings = (...args: Parameters<typeof buildRankingsForDevice>) => buildRankingsForDevice(args[0], args[1], args[2], args[3], { ...args[4], selection: { devices: ["desktop", "mobile"], ...args[4]?.selection } });

const ok = (m: string) => console.log(`  ✓ ${m}`);
const visible = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const throws = (fn: () => unknown, re: RegExp) => assert.throws(fn, re);

const DOMAIN = "client.invalid";
const at = (d: string) => Date.parse(`${d}T10:00:00Z`);
const org = (kw: string, d: string, pos: number | null, device = "desktop"): RankCheck => ({ keyword: kw, location: "Naples, FL", device, checkedAt: at(d), items: [...(pos ? Array.from({ length: pos - 1 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.example` })) : []), ...(pos ? [{ type: "organic", rankGroup: pos, domain: DOMAIN, url: `https://${DOMAIN}/x/` }] : [{ type: "organic", rankGroup: 1, domain: "other.example" }])] });
const ID = { domain: DOMAIN, cids: [], names: ["Client Shop"] };

// --- the model: validation, merge, clearing ----------------------------------------------------------------------------------------------------------
{
  assert.deepEqual(normaliseSection("rankings", { include: ["a", " a ", "b"], limit: 5, devices: ["mobile"], compare: { before: "2026-08-03", after: "2026-10-28" }, items: { "Ceramic  Coating": { before: "2026-08-03", after: "2026-10-28" } } }), { include: ["a", "b"], limit: 5, devices: ["mobile"], compare: { before: "2026-08-03", after: "2026-10-28" }, items: { "ceramic coating": { before: "2026-08-03", after: "2026-10-28" } } });
  throws(() => normaliseSection("rankings", { size: "large" }), /rankings has no "size" choice/);
  throws(() => normaliseSection("honest", { limit: 3 }), /nothing/);
  throws(() => normaliseSection("nope", {}), /Unknown section/);
  throws(() => normaliseSection("rankings", { compare: { before: "2026-10-28", after: "2026-08-03" } }), /earlier than/);
  throws(() => normaliseSection("rankings", { compare: { before: "28 Oct" } }), /yyyy-mm-dd/);
  throws(() => normaliseSection("rankings", { compare: { vs: "last-week" } }), /previous-month/);
  throws(() => normaliseSection("rankings", { items: { a: { before: "2026-10-28", after: "2026-08-03" } } }), /earlier than/);
  throws(() => normaliseSection("rankings", { limit: 0 }), /1 to 60/);
  throws(() => normaliseSection("rankings", { devices: ["tablet"] }), /desktop and\/or mobile/);
  throws(() => normaliseSection("mapGrid", { size: "huge" }), /small, medium or large/);
  // text overrides pass the plain-words check
  assert.deepEqual(normaliseSection("rankings", { text: { intro: "Here is where each search stood on the two days shown." } }), { text: { intro: "Here is where each search stood on the two days shown." } });
  throws(() => normaliseSection("rankings", { text: { intro: "Our CTR is up" } }), /CTR/);
  throws(() => normaliseSection("rankings", { text: { intro: "Shop Positioner did it" } }), /agency's name/);
  throws(() => normaliseSection("rankings", { text: { caption: "x" } }), /intro only/);
  // merge: a field replaces, null clears, items and text merge by key, a section set to null is cleared
  const client = patchSelection({}, normaliseSelection({ rankings: { limit: 10, devices: ["desktop"], text: { intro: "Client intro." } }, mapGrid: { limit: 2 } }) as never);
  const draft = normaliseSelection({ rankings: { limit: 5, items: { "a b": { before: "2026-08-03" } }, text: { intro: null } }, mapGrid: null });
  const merged = mergeSelection(client, draft as never);
  assert.deepEqual(merged, { rankings: { limit: 5, devices: ["desktop"], items: { "a b": { before: "2026-08-03" } } } });
  assert.deepEqual(client.rankings?.text, { intro: "Client intro." }, "the client's defaults are untouched");
  assert.deepEqual(mergeSelection(client, {}), client);
  // a client's defaults hold no dates of one month
  assert.match(defaultsProblem(normaliseSelection({ rankings: { items: { a: { before: "2026-08-03" } } } }))!, /belong to one report/);
  assert.match(defaultsProblem(normaliseSelection({ rankings: { compare: { before: "2026-08-03" } } }))!, /belongs to one report/);
  assert.equal(defaultsProblem(normaliseSelection({ rankings: { compare: { vs: "start" }, limit: 8 } })), null);
  throws(() => normalisePrefs({ selection: { rankings: { items: { a: { before: "2026-08-03" } } } } }), /belong to one report/);
  assert.equal(normalisePrefs({ selection: { rankings: { limit: 8 } } }).selection.rankings?.limit, 8);
  // in the draft edits and in the resolved report choices
  const e = applyPatch(EMPTY_EDITS, { selection: { rankings: { limit: 4 } } });
  assert.deepEqual(resolveCustom(normalisePrefs({ selection: { rankings: { devices: ["mobile"] } } }), e)!.selection, { rankings: { limit: 4, devices: ["mobile"] } });
  assert.equal(resolveCustom(DEFAULT_PREFS, EMPTY_EDITS), null, "no choices: a plain report");
  throws(() => applyPatch(EMPTY_EDITS, { selection: { rankings: { size: "small" } } }), /no "size" choice/);
  ok("model: choices are checked against what each section can hold, a field replaces, null clears, items and text merge by key, the client's defaults hold no one-month dates, text overrides pass the plain-words check");
}

// --- rankings: picks, devices, per-ROW before and after dates ---------------------------------------------------------------------------------------
const checks: RankCheck[] = [
  // keyword A: checks on 3 Aug, 15 Sep, 28 Oct (and a phone check 28 Oct)
  org("keyword a", "2026-08-03", 31), org("keyword a", "2026-09-15", 18), org("keyword a", "2026-10-02", 14), org("keyword a", "2026-10-28", 6), org("keyword a", "2026-10-28", 9, "mobile"),
  // keyword B: checks on 15 Sep, 30 Oct (and 2 Oct, 20 Oct)
  org("keyword b", "2026-09-15", 40), org("keyword b", "2026-10-02", 33), org("keyword b", "2026-10-20", 25), org("keyword b", "2026-10-30", 12),
  org("keyword c", "2026-10-02", 20), org("keyword c", "2026-10-28", 22),
];
const row = (part: ReturnType<typeof buildRankings>, kw: string) => part!.keywords.find((k) => k.keyword === kw)!;
{
  const plain = buildRankings(checks, [], ID, "2026-10");
  assert.equal(plain!.datesShown, undefined, "no choices: the page is what it was");
  assert.deepEqual([row(plain, "keyword a").google, row(plain, "keyword a").dates], [{ start: 14, end: 6 }, { before: "2026-10-02", after: "2026-10-28" }], "the dates are kept on every row, printed only when the report's choices ask for it");
  // two keywords, each with its own before and after
  const sel = { items: { "keyword a": { before: "2026-08-03", after: "2026-10-28" }, "keyword b": { before: "2026-09-15", after: "2026-10-30" } } };
  const part = buildRankings(checks, [], ID, "2026-10", { selection: sel });
  assert.equal(part!.datesShown, true);
  assert.deepEqual([row(part, "keyword a").google, row(part, "keyword a").dates], [{ start: 31, end: 6 }, { before: "2026-08-03", after: "2026-10-28" }]);
  assert.deepEqual([row(part, "keyword b").google, row(part, "keyword b").dates], [{ start: 40, end: 12 }, { before: "2026-09-15", after: "2026-10-30" }], "keyword B: its own days");
  assert.deepEqual([row(part, "keyword c").google, row(part, "keyword c").dates], [{ start: 20, end: 22 }, { before: "2026-10-02", after: "2026-10-28" }], "a row with no choice of its own keeps the built pair");
  // the page says each row's own dates in plain words
  const html = renderRankingsHtml(part!, "October 2026");
  assert.equal(datesWords({ before: "2026-08-03", after: "2026-10-28" }), "3 Aug → 28 Oct");
  assert.equal(datesWords({ before: "2025-12-30", after: "2026-01-05" }), "30 Dec 2025 → 5 Jan 2026");
  assert.equal(datesWords({ before: null, after: "2026-10-28" }), "28 Oct (no earlier check)");
  const t = visible(html);
  assert.match(t, /keyword a[^]*?3 Aug → 28 Oct/);
  assert.match(t, /keyword b[^]*?15 Sep → 30 Oct/);
  assert.match(t, /keyword c[^]*?2 Oct → 28 Oct/);
  assert.match(t, /Where each search stood on the two days shown under its name/, "the intro no longer reads as one shared period");
  assert.ok(!/a month ago and now/.test(t));
  // a section default for rows without their own
  const dflt = buildRankings(checks, [], ID, "2026-10", { selection: { compare: { before: "2026-09-15", after: "2026-10-30" }, items: { "keyword a": { before: "2026-08-03" } } } });
  assert.deepEqual([row(dflt, "keyword a").dates, row(dflt, "keyword b").dates], [{ before: "2026-08-03", after: "2026-10-28" }, { before: "2026-09-15", after: "2026-10-30" }], "A: its own before, the default's after is not a day A was checked so A keeps its own last; B: the default pair");
  assert.deepEqual(row(dflt, "keyword c").dates, { before: "2026-10-02", after: "2026-10-28" }, "a default day with no check for that search falls back to the built pair");
  // vs start / year-ago
  const start = buildRankings(checks, [], ID, "2026-10", { startedOn: "2026-08-01", selection: { compare: { vs: "start" } } });
  assert.deepEqual(row(start, "keyword a").dates, { before: "2026-08-03", after: "2026-10-28" }, "against where the work began");
  // picks
  const pick = buildRankings(checks, [], ID, "2026-10", { selection: { devices: ["desktop"], include: ["Keyword B", "keyword c"], exclude: ["keyword c"] } });
  assert.deepEqual(pick!.keywords.map((k) => k.keyword), ["keyword b"]);
  const pinned = buildRankings(checks, [], ID, "2026-10", { selection: { pin: ["keyword c", "keyword b"], limit: 2 } });
  assert.deepEqual(pinned!.keywords.map((k) => k.keyword), ["keyword c", "keyword b"], "pinned first, in the order given, then the limit");
  // devices: the phone as the main column, or no phone column
  const phoneOnly = buildRankings(checks, [], ID, "2026-10", { selection: { devices: ["mobile"] } });
  // Since 2026-11-13: phone first; a search with no phone check falls back to its computer check (shown as plain "Google"), so none vanishes.
  assert.deepEqual([...phoneOnly!.keywords.map((k) => k.keyword)].sort(), ["keyword a", "keyword b", "keyword c"], "every search shows: phone where checked, else the computer check");
  assert.equal(phoneOnly!.keywords.find((k) => k.keyword === "keyword a")!.google.end, 9, "keyword a, which has a phone check, shows the phone position");
  assert.equal(buildRankings(checks, [], ID, "2026-10", { selection: { devices: ["desktop"] } })!.keywords.some((k) => k.phone), false);
  ok("rankings: two keywords with different before and after days in one report, a default for rows without their own, vs the start, include / exclude / pin / limit, the phone as main column, each row's own dates printed in plain words");
}

// --- map grid: before and after scans per keyword ----------------------------------------------------------------------------------------------------
const scan = (id: string, keyword: string, day: string, size = 5, spacing = 1, source: string = "schedule", top3 = 30): ReportGridScan => ({ id, keyword, size, spacingMiles: spacing, startedAt: at(day), finishedAt: at(day), status: "done", source, metrics: { points: size * size, avgRank: 6, avgTotalRank: 6, shareTop3: top3, foundAt: 60 } });
const SCANS = [
  scan("a1", "keyword a", "2026-08-03"), scan("a2", "keyword a", "2026-09-10"), scan("a3", "keyword a", "2026-10-28"), scan("a9", "keyword a", "2026-09-20", 7, 1),
  scan("b1", "keyword b", "2026-09-15", 3, 0.5), scan("b2", "keyword b", "2026-10-30", 3, 0.5), scan("b3", "keyword b", "2026-10-01", 5, 1, "brightlocal"),
  scan("c1", "keyword c", "2026-10-20"),
];
const opt = (s: ReportGridScan): GridOption => ({ id: s.id, keyword: s.keyword, day: new Date(s.finishedAt!).toISOString().slice(0, 10), size: s.size, spacingMiles: s.spacingMiles, source: s.source ?? "manual", status: s.status, shareTop3: s.metrics!.shareTop3, points: s.metrics!.points });
const AVAIL: Available = { rankings: [{ keyword: "keyword a", location: null, days: [{ day: "2026-10-28", google: 6, phone: null, map: null }, { day: "2026-08-03", google: 31, phone: null, map: null }] }], grid: SCANS.map(opt) };
{
  // refused: different sizes, different spacing, an import against our own scan, wrong keyword, older rule, unknown scan, not a check day
  const sel = (items: unknown) => normaliseSelection({ mapGrid: { items } });
  assert.equal(selectionProblems(sel({ "keyword a": { before: "a1", after: "a3" } }), AVAIL), null, "two scans of the same grid");
  assert.match(selectionProblems(sel({ "keyword a": { before: "a9", after: "a3" } }), AVAIL)!, /not the same grid: one is 7 × 7 spots, 1 mile apart, the other 5 × 5 spots, 1 mile apart/);
  assert.match(selectionProblems(sel({ "keyword b": { before: "b1", after: "b2" } }), AVAIL) ?? "ok", /ok/);
  assert.match(selectionProblems(sel({ "keyword b": { before: "b3", after: "b2" } }), AVAIL)!, /not the same grid[^]*imported from brightlocal/i, "a BrightLocal import is allowed and labelled, but never mixed with our own grid");
  assert.match(selectionProblems(sel({ "keyword a": { before: "a3", after: "a1" } }), AVAIL)!, /must be older/);
  assert.match(selectionProblems(sel({ "keyword a": { before: "c1", after: "a3" } }), AVAIL)!, /scan c1 is for "keyword c", not "keyword a"/);
  assert.match(selectionProblems(sel({ "keyword a": { before: "zzz" } }), AVAIL)!, /no scan "zzz"/);
  assert.equal(gridMismatch({ size: 5, spacingMiles: 1, source: "claude" }, { size: 5, spacingMiles: 1, source: "schedule" }), null, "our own scans, however they were started, are the same source");
  assert.match(selectionProblems(normaliseSelection({ rankings: { items: { "keyword a": { before: "2026-09-01" } } } }), AVAIL)!, /"keyword a" has no check on 2026-09-01\. Days with a check: 2026-10-28, 2026-08-03/);
  assert.match(selectionProblems(normaliseSelection({ rankings: { items: { nope: { before: "2026-09-01" } } } }), AVAIL)!, /no stored check for "nope"/);
  assert.equal(selectionProblems(normaliseSelection({ rankings: { items: { "keyword a": { before: "2026-08-03", after: "2026-10-28" } } } }), AVAIL), null);

  // picking: include / exclude / pin / limit, a keyword's own after
  const names = (s?: unknown) => pickGridPairs(SCANS, "2026-10", ["keyword c"], s as never).map((p) => `${p.after.id}${p.beforeId ? `<${p.beforeId}` : ""}`);
  assert.deepEqual(names(), ["c1", "a3", "b3", "b2"].filter((x) => x !== "b3"), "the default: each keyword's newest scan, the main search first, at most 4");
  assert.deepEqual(names({ include: ["keyword a", "keyword b"], pin: ["keyword b"] }), ["b2", "a3"]);
  assert.deepEqual(names({ exclude: ["keyword c"], limit: 1 }), ["a3"]);
  assert.deepEqual(names({ include: ["keyword a"], items: { "keyword a": { before: "a1", after: "a2" } } }), ["a2<a1"], "its own after and before");
  assert.deepEqual(names({ include: ["keyword a"], items: { "keyword a": { after: "c1" } } }), ["a3"], "an after that is another keyword's scan is ignored");

  // reading: the before scan is read only when it is the same grid; otherwise not drawn and the reviewer is told
  const detail = async (id: string) => {
    const s = SCANS.find((x) => x.id === id)!;
    return { scan: { keyword: s.keyword, size: s.size, spacingMiles: s.spacingMiles, startedAt: s.startedAt, finishedAt: s.finishedAt, source: s.source }, metrics: { points: s.metrics!.points, shareTop3: s.metrics!.shareTop3, foundAt: 60 }, points: Array.from({ length: s.size * s.size }, (_, i) => ({ row: Math.floor(i / s.size), col: i % s.size, rank: (i % 7) + 1 })), previous: null };
  };
  const read = (items: unknown, include = ["keyword a"]) => readLocalInput({ grid: async () => ({ scans: SCANS }), gridScan: detail }, { month: "2026-10", selection: { include, items } as never });
  const good = await read({ "keyword a": { before: "a1", after: "a3" } });
  const pic = good.gridPictures![0];
  assert.deepEqual([pic.before?.day, pic.now.day, pic.before?.size, pic.now.size], ["2026-08-03", "2026-10-28", 5, 5]);
  assert.equal(good.notes, undefined);
  const bad = await read({ "keyword a": { before: "a9", after: "a3" } });
  assert.equal(bad.gridPictures![0].before, null, "different grid sizes: not drawn as a before and an after");
  assert.match(bad.notes![0], /Map grid "keyword a": the chosen before scan was not drawn\. They are not the same grid/);
  // two keywords, each its own before and after, in one section; the dates are on each picture; the size is the section's
  const two = await read({ "keyword a": { before: "a1", after: "a3" }, "keyword b": { before: "b1", after: "b2" } }, ["keyword a", "keyword b"]);
  const html = renderGridPictures(two.gridPictures!, "large");
  const t = visible(html);
  assert.match(t, /keyword a[^]*Scan before, Aug 3, 2026[^]*Newest scan, Oct 28, 2026/);
  assert.match(t, /keyword b[^]*Scan before, Sep 15, 2026[^]*Newest scan, Oct 30, 2026/);
  assert.match(html, /\.gpics \.mini td\{width:8\.4mm!important/, "the picture size");
  assert.ok(!/<style>/.test(renderGridPictures(two.gridPictures!, "medium")), "medium is the built size");
  ok("map grid: a before and after per keyword by scan id, different grid sizes (or an import against our own scan) refused with the reason and not drawn, picks and pins, the picture size, each picture prints its own dates");
}

// --- the lists a page shows, text overrides, the page ----------------------------------------------------------------------------------------------------
{
  const base = buildReport(monthlyInput());
  const withSel = (selection: unknown) => ({ ...base, custom: { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, selection } as never });
  assert.equal(applySelection(base), base, "no choices: the same report");
  const links = base.links!.items.length;
  assert.ok(links >= 2);
  const first = base.links!.items[0];
  const cut = applySelection(withSel({ links: { exclude: [`${first.vendor} -> ${first.target}`] } }));
  assert.equal(cut.links!.items.length, links - 1);
  assert.equal(base.links!.items.length, links, "the report's own data is never changed");
  assert.equal(applySelection(withSel({ links: { limit: 1 } })).links!.items.length, 1);
  const ai = applySelection(withSel({ ai: { include: [base.ai!.platforms[0].label] } }));
  assert.equal(ai.ai!.platforms.length, 1);
  const html = renderReportHtml(withSel({ links: { limit: 1 }, rankings: { text: { intro: "These are the searches that matter most to your shop." } } }) as never);
  assert.match(visible(html), /DataForSEO rank tracker/, "the tracker statement survives a custom intro");
  assert.match(visible(html), /These are the searches that matter most to your shop\./, "the intro is Claude's own");
  assert.ok(!/Where the searches we track stood a month ago/.test(visible(html)), "…and the built one is gone");
  assert.match(visible(renderReportHtml(base)), /Where the searches we track stood a month ago/, "the built intro comes back when the override is cleared");
  assert.equal(htmlRuleProblem(html, null), null);
  ok("lists and text: include / exclude / limit on links, AI platforms and the rest apply to a copy (the data is never changed), an intro can be replaced and put back");
}

// --- chart / KPI blocks ------------------------------------------------------------------------------------------------------------------------------
{
  const k = normaliseKpi({ metric: "gsc.clicks", after: "marketShare" }, null, []);
  assert.deepEqual(k, { id: "k1", metric: "gsc.clicks", after: "marketShare", on: true });
  assert.equal(normaliseKpi({ metric: "ga4.leads", after: "short" }, null, ["k1", "k4"]).id, "k5");
  throws(() => normaliseKpi({ metric: "revenue", after: "short" }, null, []), /Unknown metric/);
  throws(() => normaliseKpi({ metric: "gsc.clicks" }, null, []), /needs the section/);
  throws(() => normaliseKpi({ metric: "gsc.clicks", after: "nope" }, null, []), /not a section/);
  throws(() => normaliseKpi({ metric: "gsc.clicks", after: "short", title: "More backlinks" }, null, []), /backlink/);
  throws(() => normaliseKpi({ metric: "gsc.clicks", after: "short", period: "2026-10", compare: { month: "2026-11" } }, null, []), /earlier/);
  assert.ok(METRIC_IDS.includes("share.overall") && METRIC_IDS.includes("grid.top3"));
  assert.deepEqual(kpiMonths(k, "2026-10"), { period: "2026-10", against: "2026-09" });
  assert.deepEqual(kpiMonths({ ...k, compare: { vs: "year-ago" } }, "2026-10"), { period: "2026-10", against: "2025-10" });
  assert.deepEqual(kpiMonths({ ...k, period: "2026-09", compare: { month: "2026-03" } }, "2026-10"), { period: "2026-09", against: "2026-03" });
  const values: Record<string, number | null> = { "gsc.clicks|2026-10": 412, "gsc.clicks|2026-09": 380, "grid.avgRank|2026-10": 5.2, "grid.avgRank|2026-09": 6.1, "share.overall|2026-10": 32, "ai.mention|2026-10": 0 };
  const read = async (m: string, mo: string) => values[`${m}|${mo}`] ?? null;
  const res = await buildKpi(k, "2026-10", read);
  assert.deepEqual([res.value, res.was], [412, 380]);
  assert.equal(kpiCaption(k, res), "Clicks from Google: 412 in October 2026, up 8% from 380 in September 2026.");
  const rank = await buildKpi({ ...k, id: "k2", metric: "grid.avgRank" }, "2026-10", read);
  assert.match(kpiCaption({ ...k, metric: "grid.avgRank" }, rank), /5\.2 in October 2026, better by 0\.9 places from 6\.1 in September 2026/);
  const noWas = await buildKpi({ ...k, metric: "share.overall" }, "2026-10", read);
  assert.match(kpiCaption({ ...k, metric: "share.overall" }, noWas), /32% in October 2026\. We have no reading for September 2026, so there is nothing to compare with\./);
  const none = await buildKpi({ ...k, metric: "ga4.leads" }, "2026-10", read);
  assert.deepEqual([none.value, none.was], [null, null]);
  assert.match(kpiCaption({ ...k, metric: "ga4.leads" }, none), /we have no reading for October 2026/);
  const broke = await buildKpi(k, "2026-10", async () => { throw new Error("store down"); });
  assert.deepEqual([broke.value, broke.was], [null, null], "a reader that fails is a missing reading, never zero");
  const zero = await buildKpi({ ...k, metric: "ai.mention" }, "2026-10", read);
  assert.equal(zero.value, 0, "a real zero is a zero");
  // the block
  for (const brand of [SP_BRAND, acmeBrand()]) {
    const html = renderKpiHtml({ ...k, title: "Visits from Google" }, res, brand);
    assert.match(html, /<svg[^>]*role="img"[^>]*aria-labelledby="kpi-k1-t kpi-k1-d"/);
    assert.match(html, /<title id="kpi-k1-t">Visits from Google<\/title>/);
    assert.match(visible(html), /Clicks from Google: 412 in October 2026, up 8% from 380 in September 2026\. From Google(?:'|&#39;)s search data\./);
    assert.doesNotMatch(html, /<script|<img|href=/);
    assert.ok(!/—/.test(html));
    assert.ok(visible(renderKpiHtml(k, none, brand)).includes("No reading"), "no number: it says so");
    assert.ok(!/>0</.test(renderKpiHtml(k, none, brand).replace(/viewBox="[^"]*"/, "")), "never drawn as zero");
  }
  // in the report page, after the section it follows, both skins
  const spec = { ...k, after: "marketShare", title: "Clicks from Google" };
  const report = buildReport(monthlyInput());
  report.kpis = [res];
  report.custom = { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, kpis: [spec] };
  for (const brand of [SP_BRAND, acmeBrand()]) {
    const t = visible(renderReportHtml(report, brand));
    assert.match(t, /Clicks from Google: 412 in October 2026, up 8% from 380/, "the block is on the page");
    assert.ok(!/—/.test(renderReportHtml(report, brand)));
    assert.equal(htmlRuleProblem(renderReportHtml(report, brand), null), null);
  }
  const kp = applyPatch(EMPTY_EDITS, { kpis: [{ metric: "gsc.clicks", after: "short" }] });
  assert.equal(kp.kpis.length, 1);
  assert.equal(applyPatch(kp, { kpis: [{ id: "k1", on: false }] }).kpis[0].on, false, "switched off, never deleted");
  throws(() => applyPatch(kp, { kpis: [{ id: "k9", on: false }] }), /No chart block "k9"/);
  ok("chart blocks: a metric, a month and a comparison from stored data; a plain-words caption (up / down / better / about the same / nothing to compare with); no reading is never a zero; an SVG with a title and description in both skins; placed after its section; switched off, never deleted");
}

// --- the editor's form → the patch it saves ---------------------------------------------------------------------------------------------------------
{
  assert.equal(patchFromForm(null, emptyForm()), null, "nothing changed: nothing is sent");
  const f = { ...emptyForm(), items: { "Keyword A": { before: "2026-08-03", after: "2026-10-28" }, "keyword b": { before: "", after: "" } }, exclude: ["keyword c"], limit: "5", compareVs: "start" as const, devices: ["mobile" as const], intro: " Where each search stood. " };
  assert.deepEqual(selectionOf(f), { items: { "keyword a": { before: "2026-08-03", after: "2026-10-28" } }, exclude: ["keyword c"], limit: 5, compare: { vs: "start" }, devices: ["mobile"], text: { intro: "Where each search stood." } }, "empty pickers are not choices");
  const patch = patchFromForm(null, f)!;
  assert.deepEqual(patch, selectionOf(f), "from nothing: everything is sent");
  // the form re-read from what was saved is the same form, and saving it again sends nothing
  const saved = normaliseSection("rankings", patch)!;
  assert.equal(patchFromForm(saved, formOf(saved)), null);
  // change one row's day, clear another row, empty the intro: only those are sent, the rest is untouched
  const f2 = formOf(saved);
  f2.items["keyword a"].after = "2026-10-20";
  f2.items["keyword z"] = { before: "2026-09-01", after: "" };
  f2.intro = "";
  f2.limit = "";
  const p2 = patchFromForm(saved, f2)!;
  assert.deepEqual(p2, { limit: null, items: { "keyword a": { before: "2026-08-03", after: "2026-10-20" }, "keyword z": { before: "2026-09-01" } }, text: { intro: null } });
  const f3 = formOf(saved);
  f3.items["keyword a"] = { before: "", after: "" };
  assert.deepEqual(patchFromForm(saved, f3), { items: { "keyword a": null } }, "a row whose dates were emptied is cleared");
  // what the form sends passes the same checks the tools' choices do, and applying it gives the form back
  const after = patchSelection({ rankings: saved }, { rankings: normaliseSection("rankings", p2) } as never);
  assert.deepEqual(after.rankings?.items, { "keyword a": { before: "2026-08-03", after: "2026-10-20" }, "keyword z": { before: "2026-09-01" } });
  assert.equal(after.rankings?.limit, undefined);
  assert.equal(after.rankings?.text, undefined, "the intro is back to the built one");
  // two days of a comparison set by the tools are left alone by the form
  const tools = normaliseSection("rankings", { compare: { before: "2026-08-03", after: "2026-10-28" } })!;
  assert.equal(patchFromForm(tools, formOf(tools)), null);
  ok("the editor's save path: the form becomes the same patch the tools send (only what changed, null for what was emptied, a row's emptied dates clear it), re-reading what was saved gives the same form and sends nothing, a comparison of two days set by the tools is left alone");
}

console.log("report selection: all checks passed");
