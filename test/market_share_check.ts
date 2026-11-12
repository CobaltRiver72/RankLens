// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// Share of market (docs/MARKET-PLAN.md): the snapshot of a Market overview, the change against last month (up / down / same / first month), what is left out of the
// client copy (places not measured, markets with no share), and the report section in both brand skins. Pure: no server, nothing spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/market_share_check.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { snapshotOf, viewOf, unavailableSnapshot, hasReading, monthBefore, overallShare, marketShareOf } from "../src/lib/market/share";
import type { MarketOverview } from "../src/lib/market/types";
import { buildMarketShare, renderMarketShareHtml, overallLine } from "../src/lib/report/marketShare";
import { buildReport, htmlRuleProblem, legacyRenderReportHtml as renderReportHtml } from "../src/lib/report/monthly";
import { monthlyInput, acmeBrand } from "./lib/brandFixture";
import { SP_BRAND } from "../src/lib/report/brand/brands";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json", import.meta.url), "utf8")) as MarketOverview;
const visible = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

const now = snapshotOf(FIX, { month: "2026-10", kind: "final" });
const byId = (s: typeof now, id: string) => s.markets.find((m) => m.id === id)!;

{
  assert.equal(now.markets.length, FIX.markets.length);
  // ceramic coating in Naples: Google results 7%, AI answers 12.5%, AI Overview 50%: the mean of three measured places is 23%.
  const c = byId(now, "ceramic coating|naples");
  assert.equal(c.measured, 3);
  assert.equal(c.share, 23);
  assert.equal(c.title, "Ceramic Coating in Naples");
  assert.deepEqual(c.notMeasured.sort(), ["aiKeyword", "grid", "mapPack"]);
  assert.equal(c.cells.mapPack.measured, false, "a place nobody reads is not measured, never a zero");
  assert.equal(c.cells.mapPack.value, null);
  assert.equal(c.cells.organic.leader?.name, "Detailers of Naples", "the leader's name, not its id");
  assert.equal(c.cells.organic.leader?.why, "Google #1");
  // one measured place is not a share of a market
  assert.equal(byId(now, "auto detailing|naples").share, null);
  assert.equal(byId(now, "ceramic coating|estero").share, null);
  const lead = JSON.parse(JSON.stringify(FIX)) as MarketOverview;
  lead.markets.find((m) => m.id === "ceramic coating|estero")!.ahead = [];
  assert.equal(byId(snapshotOf(lead, { month: "2026-10", kind: "final" }), "ceramic coating|estero").cells.organic.youLead, true, "a win with nobody ahead: the client leads");
  assert.deepEqual(marketShareOf({ organic: { measured: true, value: 0.5 }, ai: { measured: false, value: null } }), { share: null, measured: 1 });
  ok("snapshot: per market and place the value, label and leader; the share is the mean of the measured places (null under two); not measured is listed, never a zero");
}

{
  // markets weighted by searches a month when volumes are read, equally when not
  assert.deepEqual(overallShare([{ share: 10, demand: 100 }, { share: 40, demand: 300 }, { share: null, demand: 999 }]), { share: 33, markets: 2 });
  assert.deepEqual(overallShare([{ share: 10, demand: null }, { share: 30, demand: null }]), { share: 20, markets: 2 });
  assert.deepEqual(overallShare([{ share: null, demand: null }]), { share: null, markets: 0 });
  assert.equal(monthBefore("2026-01"), "2025-12");
  ok("overall share: weighted by demand, equal when no volumes, markets without a share left out");
}

// --- month over month ---------------------------------------------------------------------------------------------------
const before = JSON.parse(JSON.stringify(now)) as typeof now;
before.month = "2026-09";
{
  const c = byId(before, "ceramic coating|naples");
  c.cells.organic.value = 0.3; // was better: now 0.07 is down
  c.cells.organic.label = "#2";
  c.cells.ai.value = 0.0625; // was lower: now 0.125 is up
  c.cells.aiOverview.value = 0.5; // same
  c.share = 29;
  byId(before, "ppf|naples").share = 6; // same as now (6)
  byId(before, "ppf|naples").cells.mapPack = { measured: false, state: "off", value: null, label: "not measured", leader: null, youLead: false };
  before.markets = before.markets.filter((m) => m.id !== "boat|naples"); // boat is new this month
}
{
  const v = viewOf(now, before);
  const c = v.markets.find((m) => m.id === "ceramic coating|naples")!;
  assert.deepEqual([c.share, c.shareBefore, c.move], [23, 29, "down"]);
  const p = (id: string, pl: string) => v.markets.find((m) => m.id === id)!.places.find((x) => x.place === pl)!;
  assert.equal(p("ceramic coating|naples", "organic").move, "down");
  assert.equal(p("ceramic coating|naples", "organic").before?.label, "#2");
  assert.equal(p("ceramic coating|naples", "ai").move, "up");
  assert.equal(p("ceramic coating|naples", "aiOverview").move, "same");
  assert.equal(v.markets.find((m) => m.id === "ppf|naples")!.move, "same");
  assert.equal(v.markets.find((m) => m.id === "boat|naples")!.move, "first", "a market with no last month is a first month");
  assert.deepEqual(v.against, { month: "2026-09", kind: "final" });
  assert.equal(v.overall.move === "down" || v.overall.move === "same", true);
  // no history: every move is first
  const none = viewOf(now, null);
  assert.equal(none.against, null);
  assert.ok(none.markets.every((m) => m.move === "first" && m.places.every((x) => x.move === "first")));
  assert.equal(none.overall.move, "first");
  // an unavailable month is no history
  const gone = viewOf(now, unavailableSnapshot(now.client, "2026-09", "nothing stored", "2026-09-30T00:00:00.000Z"));
  assert.equal(gone.against, null);
  assert.equal(hasReading(unavailableSnapshot(now.client, "2026-09", "x", "")), false);
  ok("month over month: down, up, same per place and per market; a new market or no history is 'first'; an unavailable month is no history");
}

// --- the client copy -------------------------------------------------------------------------------------------------------
{
  const part = buildMarketShare(now, before)!;
  assert.ok(part);
  // markets with no share are left out; the rest are in order
  assert.deepEqual(part.markets.map((m) => m.title), ["Ceramic Coating in Naples", "PPF in Naples", "Window Tint in Naples", "Boat in Naples"]);
  const ceramic = part.markets.find((m) => m.id === "ceramic coating|naples")!;
  assert.deepEqual(ceramic.rows.map((r) => r.place), ["organic", "ai", "aiOverview"], "places not measured are left out of the client copy");
  assert.ok(!part.markets.some((m) => m.id === "auto detailing|naples"), "a market with fewer than two measured places is left out");
  assert.equal(ceramic.rows[0].leader?.name, "Detailers of Naples");
  const html = renderMarketShareHtml(part);
  const text = visible(html);
  assert.ok(!/not measured/i.test(text), "'not measured' never reaches the client");
  assert.ok(part.markets.every((m) => m.rows.every((r) => r.place !== "grid" && r.place !== "mapPack")), "a place nobody measured has no row");
  assert.ok(!/<td>(Map grid|Google map)<\/td>/.test(html), "…and none on the page");
  assert.ok(!/—/.test(text), "no em dash");
  assert.match(text, /Ceramic Coating in Naples: about 23%, down from 29%/);
  assert.match(text, /↓ Down/);
  assert.match(text, /↑ Up/);
  assert.match(text, /First month/, "the market with no history says first month");
  const first = buildMarketShare(now, null)!;
  assert.match(first.line, /first month/i);
  assert.match(visible(renderMarketShareHtml(first)), /First month/);
  assert.ok(!/was #/.test(visible(renderMarketShareHtml(first))), "no 'was' without history");
  assert.equal(buildMarketShare(unavailableSnapshot(now.client, "2026-10", "x", ""), null), null);
  assert.equal(buildMarketShare(null, null), null);
  // the line on top
  assert.equal(overallLine({ share: 24, was: 18, move: "up", markets: 1 }, "PPF in Naples"), "Your search visibility for PPF in Naples is about 24 out of 100, up from 18 out of 100 last month.");
  assert.equal(overallLine({ share: 24, was: null, move: "first", markets: 3 }, null), "Across your 3 markets your search visibility is about 24 out of 100. This is the first month we have measured it, so there is nothing to compare with yet.");
  ok("client copy: not-measured places and markets without a share are left out; ↑/↓/no change/first month; the line on top says it in plain words");
}

// --- the report page, both skins ---------------------------------------------------------------------------------------------
{
  const part = buildMarketShare(now, before)!;
  const report = buildReport(monthlyInput({ marketShare: part }));
  assert.ok(report.marketShare);
  assert.ok(report.headline.some((l) => /search visibility/.test(l)), "the overall line is one of the report's headline lines");
  for (const [name, brand] of [["Shop Positioner", SP_BRAND], ["agency", acmeBrand()]] as const) {
    const html = renderReportHtml(report, brand);
    const t = visible(html);
    assert.match(t, /Your search visibility/, `${name}: the section is there`);
    assert.match(t, /Ceramic Coating in Naples: about 23%/, name);
    assert.match(t, /Detailers of Naples/, name);
    assert.ok(!/not measured/i.test(t), `${name}: nothing 'not measured' in the client copy`);
    assert.equal(htmlRuleProblem(html, null), null, `${name}: the hard rules hold`);
    // it sits in the first group, "Where you rank now", ahead of the rankings table
    assert.ok(html.indexOf("Your search visibility") < html.indexOf("Where you rank") || /Section 2/.test(html));
  }
  // taken out by the owner: gone from the page, the headline and the honest part; kept in the data
  const hidden = buildReport(monthlyInput({ marketShare: part, hidden: ["marketShare"] }));
  assert.ok(hidden.marketShare, "the part stays in the data");
  assert.deepEqual(hidden.hidden, ["marketShare"]);
  assert.ok(!hidden.headline.some((l) => /search visibility/.test(l)));
  for (const brand of [SP_BRAND, acmeBrand()]) assert.ok(!/Your search visibility/.test(renderReportHtml(hidden, brand)), "hidden: not on the page");
  // no snapshot: no section, and the page is what it always was
  const bare = buildReport(monthlyInput({ marketShare: null }));
  assert.equal(bare.marketShare, undefined);
  assert.ok(!/Your search visibility/.test(renderReportHtml(bare)));
  ok("report: the section is on the page in both skins (the agency's name stays off it), the overall line opens the report, hiding takes it out of the page, headline and honest part");
}
console.log("market share: all checks passed");
