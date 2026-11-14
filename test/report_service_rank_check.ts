// FIX 17 stage 2: one rank per service per city per report. Your core services, Results by service and city and the wins read ONE resolver (serviceRanks.ts): one named
// search, its Google and map rank from that search's own check, with the day. Search Console's "average place" is labelled as a different measure; page rows never add
// up to more than the total. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_service_rank_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { basedOn, coreRank, marketRank } from "../src/lib/report/serviceRanks.ts";
import { fitToTotals } from "../src/lib/report/leadPages.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";
import type { MarketShareBlock } from "../src/lib/report/marketShare.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const row = (place: "organic" | "mapPack", now: string, q: string, at = "2026-10-28T10:00:00.000Z") => ({ place, word: place, now, was: null, move: "same" as const, leader: null, supportingQuery: q, checkedAt: at });
const block = (service: string, city: string, org: [string, string], map: [string, string]): MarketShareBlock => ({ id: `${service.toLowerCase()}|${city.toLowerCase()}`, title: `${service} in ${city}`, share: 40, was: 40, move: "same", rows: [row("organic", org[0], org[1]), row("mapPack", map[0], map[1])] });
const part = (...markets: MarketShareBlock[]) => ({ month: "2026-10", against: "2026-09", sofar: false, overall: { share: 40, was: 40, move: "same" as const, markets: markets.length }, line: "Your search visibility is about 40 out of 100.", markets, more: 0 });
const SETUP = { asOf: "x", baselineOn: null, keywords: 3, scheduledGrids: 0, completedScans: 0, prompts: 0, answers: 0, version: "v", cohort: "c", services: [{ name: "Window Tinting", state: "Measured", query: "window tint naples", queries: ["window tint naples", "window tinting", "window tint estero"] }] };
/** A report whose rankings hold the plain search "window tinting" at #1 on Google and the map (the number the old core table printed) beside the city searches. */
function fixture(o: { cities?: string[]; markets?: MarketShareBlock[] } = {}): ClientReport {
  const r = buildReport(monthlyInput());
  r.client.cities = o.cities ?? ["Naples"];
  const base = r.rankings!.keywords.find((k) => k.keyword === "window tint naples")!;
  const plain = { ...base, keyword: "window tinting", google: { start: 5, end: 1 }, map: { start: 5, end: 1 }, measurements: { google: { state: "measured", value: 1, at: base.endAt }, map: { state: "measured", value: 1, at: base.endAt } }, phone: undefined, phoneMeasurement: undefined, mapRead: true } as never;
  r.rankings!.keywords = [...r.rankings!.keywords, plain];
  r.setup = SETUP as never;
  if (o.markets) r.marketShare = part(...o.markets) as never;
  return r;
}
/** The lines of a table section by its numbered heading. */
const section = (L: string[], label: string) => { const i = L.findIndex((l) => new RegExp(`^\\d+ · ${label}$`).test(l)); const j = L.findIndex((l, k) => k > i && /^\d+ · /.test(l)); return L.slice(i, j < 0 ? L.length : j); };
const rowOf = (S: string[], name: RegExp) => { const k = S.findIndex((l) => name.test(l)); return S.slice(k, k + 5); };

// --- the old pathology: core says #1 (the plain search), the city row says something else ---
{
  const r = fixture({ markets: [block("Window Tinting", "Naples", ["#3", "window tint naples"], ["#1", "window tint naples"])] });
  const html = renderReportHtml(r);
  const L = printedLines(html);
  const core = rowOf(section(L, "Your services"), /^Window Tinting$/), res = rowOf(section(L, "Search results"), /^Window Tinting in Naples$/);
  const table = rowOf(section(L, "Google results"), /^window tint naples$/);
  assert.equal(core[1], res[1], "core and results say the same Google rank");
  assert.equal(core[2], res[2], "core and results say the same map rank");
  assert.equal(core[1], table[1], "and it is the number the Google results table gives that search");
  assert.notEqual(core[1], "#1", "the plain search 'window tinting' (#1) is not the number: the city search is");
  assert.match(core[3], /^“window tint naples”, checked 27 Oct$/, "core names its search and the day of its check: " + core[3]);
  assert.equal(res[3], core[3], "results by service names the same search and day");
  // wins read the same resolver; with no click or AI win to show, the service's own win is the card
  const noCards = { ...r, search: null, ai: null, analytics: null } as ClientReport;
  const win = printedLines(renderReportHtml(noCards)).find((l) => /Top shop on the Google map/.test(l))!;
  assert.match(win, /window tinting in Naples \(search “window tint naples”, checked 27 Oct\): #1 on the Google map\.$/, "a win names the service, the city and the search");
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /core services|Wins|Results by service/.test(f.where)), [], "the gate finds nothing between the tables and the wins");
  assert.deepEqual(consistencyFindings(noCards, renderReportHtml(noCards)).filter((f) => /core services|Wins|Results by service/.test(f.where)), [], "nor with the service win on the page");
  ok("core services, results by service, the Google results table and the win give one rank, name one search and one day");
}

// --- the table row decides the number when the market's own cell disagrees (one check date) ---
{
  const r = fixture({ markets: [block("Window Tinting", "Naples", ["#2", "window tint naples"], ["#1", "window tint naples"])] });
  const one = marketRank(r, r.marketShare!.markets[0]);
  const rowPart = r.rankings!.keywords.find((k) => k.keyword === "window tint naples")!;
  assert.equal(one.source, "rankings");
  assert.equal(one.google.rank, rowPart.google.end ?? one.google.rank);
  assert.notEqual(one.google.text, "#2", "the market's #2 does not override the search's own check");
  ok("when the report holds the search, its own check decides (the Google results table and the services agree)");
}

// --- home city first; any other city keeps its own row ---
{
  const naples = block("Window Tinting", "Naples", ["#9", "window tint naples"], ["#2", "window tint naples"]);
  const estero = block("Window Tinting", "Estero", ["#4", "window tint estero"], ["#6", "window tint estero"]);
  for (const [cities, want] of [[["Estero", "Naples"], "Estero"], [["Naples", "Estero"], "Naples"]] as const) {
    const r = fixture({ cities: [...cities], markets: [naples, estero] });
    const c = coreRank(r, SETUP.services[0] as never);
    assert.equal(c.city, want, `home city ${want}`);
  }
  const r = fixture({ cities: ["Fort Myers"], markets: [naples, estero] });
  assert.equal(coreRank(r, SETUP.services[0] as never).city, "Naples", "no listed city matches: the first market of the service");
  const L = printedLines(renderReportHtml(fixture({ cities: ["Estero", "Naples"], markets: [naples, estero] })));
  const res = section(L, "Search results");
  assert.ok(res.includes("Window Tinting in Naples") && res.includes("Window Tinting in Estero"), "both cities keep a row");
  assert.ok(res.indexOf("Window Tinting in Estero") < res.indexOf("Window Tinting in Naples"), "the home city (Estero) is the first row of the service, so the first row is the one core services shows");
  assert.deepEqual(consistencyFindings(fixture({ cities: ["Estero", "Naples"], markets: [naples, estero] }), renderReportHtml(fixture({ cities: ["Estero", "Naples"], markets: [naples, estero] }))).filter((f) => /core services/.test(f.where)), []);
  ok("core services is the home city's row (the first listed city); every city keeps its own row below");
}

// --- no market: one search for both numbers, never the best of each ---
{
  const r = fixture({});
  const c = coreRank(r, SETUP.services[0] as never);
  assert.equal(c.keyword, "window tint naples", "the search that names the home city, not the plain search that is #1");
  assert.ok(c.google.checked && c.map.checked);
  assert.equal(c.source, "rankings");
  ok("with no market the service's one best-read search gives both numbers");
}

// --- basedOn words ---
assert.equal(basedOn({ keyword: "window tint naples", city: "Naples", date: "2026-10-28" }), "“window tint naples”, checked 28 Oct");
assert.equal(basedOn({ keyword: "window tinting", city: "Naples", date: "2026-10-05" }), "“window tinting” in Naples, checked 5 Oct");
assert.equal(basedOn({ keyword: null, city: null, date: null }), "");
ok("the 'based on' words name the search, the city when the search does not, and the day");

// --- Search Console's average place is labelled; page rows never exceed the total ---
{
  const r = fixture({});
  const html = renderReportHtml(r);
  const L = printedLines(html);
  assert.ok(L.includes("Average place") && !L.some((l) => l === "Place"), "the search table's column is Average place, not Place");
  assert.ok(L.some((l) => /different measure from the tracked ranks under Google results/.test(l)), "what Search Console's average place is");
  assert.ok(L.some((l) => /Each rank here is one search checked on one day\. It is not the average place/.test(l)), "and the tracked ranks say what they are");
  assert.ok(L.some((l) => /Visits come from Google Analytics and clicks from Google Search Console/.test(l)), "visits and clicks are not the same count");
  assert.ok(L.some((l) => /only the visits that came through the link on your Google listing/.test(l)), "listing visits and leads are a part, counted another way");
  ok("average place, tracked ranks, visits and clicks, and the listing's visits and leads each say what they are");

  const rows = [{ page: "a.example/x", visits: 700, leads: 12 }, { page: "a.example/y", visits: 639, leads: 9 }];
  const fit = fitToTotals(rows, { leads: 20, visits: 1176 });
  assert.deepEqual(fit.rows.map((x) => x.leads), [12, 8], "the pages add up to the total, not past it");
  assert.equal(fit.showVisits, false, "page visits that exceed the visits from Google are left out");
  assert.match(fit.note, /total above is the one that counts/);
  assert.match(fit.note, /Visits per page are left out/);
  const drop = fitToTotals([{ page: "a", visits: 1, leads: 5 }, { page: "b", visits: 1, leads: 5 }, { page: "c", visits: 1, leads: 5 }], { leads: 6, visits: 100 });
  assert.deepEqual(drop.rows.map((x) => x.leads), [5, 1], "rows after the total is reached go");
  const fine = fitToTotals(rows, { leads: 21, visits: 2000 });
  assert.deepEqual(fine, { rows, showVisits: true, note: "" }, "rows that fit are left exactly alone");
  r.analytics = { ...r.analytics!, leads: { now: 20, prev: 15, changePct: 33 }, visits: { now: 1176, prev: 1000, changePct: 17 }, topPages: rows };
  const L2 = printedLines(renderReportHtml(r));
  const at = L2.indexOf("Pages that brought the leads");
  assert.deepEqual(L2.slice(at + 4, at + 10), ["X page", "–", "12", "Y page", "–", "8"], "the page prints the fitted rows: " + L2.slice(at, at + 12).join("|"));
  assert.ok(L2.some((l) => /Visits per page are left out/.test(l)));
  assert.deepEqual(consistencyFindings(r, renderReportHtml(r)).filter((f) => /Pages that brought|visits listed by page/.test(f.what)), []);
  // the gate catches a page that still prints more than the total
  const bad = renderReportHtml(r).replace(/(Y page<\/td><td class="n" data-label="Visits">[^<]*<\/td><td class="n" data-label="Leads">)8</, "$19<");
  assert.ok(consistencyFindings(r, bad).some((f) => /Pages that brought the leads add up to 21; the total is 20\./.test(f.what)), JSON.stringify(consistencyFindings(r, bad)));
  ok("page rows never add up to more than the total: the page prints them fitted, and the gate catches an overshoot");
}
console.log("report service ranks: one rank per service per city, labelled measures, page rows within the total");
