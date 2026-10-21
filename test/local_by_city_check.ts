// Search Console keywords → By city (the old Local → Demand tab, moved on 2026-10-21): the same two lists and the same table, the code
// moved and not copied, and the new Local (Google Business Profile) words. Run:
//   TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_by_city_check.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LocalCell } from "../src/lib/local/grid";
import { flagsOf, pageOf, placeOf, plural, score, splitCities } from "../src/lib/local/byCity";
import { categoryLists, clock12, hoursLines } from "../src/lib/local/profileFacts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

const cell = (place: string, region: string | undefined, service: string, o: Partial<LocalCell> = {}): LocalCell =>
  ({
    place,
    region,
    service,
    isOutsideServiceArea: false,
    demand: { impressions: 120, prevImpressions: 90 },
    position: { weighted: 7.4, best: 3 },
    queries: { count: 4, sample: ["a"] },
    ourPage: { url: "/x/", matches: true },
    rankingPage: "/x/",
    flags: [],
    score: 12.34,
    ...o,
  }) as unknown as LocalCell;

const cells = [
  cell("Naples", "FL", "Ceramic coating", { flags: [{ kind: "close-to-page1" }, { kind: "cannibalised" }] as never }),
  cell("Implicit local", undefined, "PPF"),
  cell("Cape Coral", "FL", "Window tint", { isOutsideServiceArea: true, ourPage: undefined, rankingPage: "/y/" as never }),
  cell("Naples", "FL", "PPF"),
];

// --- the two lists, as the Demand tab drew them
{
  const { targets, possible, quiet } = splitCities(cells, [{ name: "Naples", region: "FL", from: "list" }, { name: "Estero", region: "FL", from: "site" }] as never);
  assert.deepEqual(targets.map((c) => `${placeOf(c)}|${c.service}`), ["Naples, FL|Ceramic coating", "Implicit local|PPF", "Naples, FL|PPF"], "your target cities (on top), in the order they came");
  assert.deepEqual(possible.map((c) => `${placeOf(c)}|${c.service}`), ["Cape Coral, FL|Window tint"], "possible new targets (below)");
  assert.deepEqual(quiet.map((t) => t.name), ["Estero"], "a target city with no searches is named, not dropped");
  assert.equal(plural(1, "place and service", "places and services"), "1 place and service");
  assert.equal(plural(3, "city", "cities"), "3 cities");
  assert.equal(score(12.34), "12.3");
  assert.equal(pageOf(cells[0]), "our page ranks");
  assert.equal(pageOf(cells[2]), "no page yet");
  assert.deepEqual(flagsOf(cells[0]), ["Close to page 1", "Cannibalised"]);
  ok("the two lists, the words and the score read as the Demand tab did");
}

// --- the table: the same columns and the same rows, in the table and as phone cards
{
  const { COLUMNS, DemandTable } = await import("../src/views/keywords/ByCity");
  assert.deepEqual(COLUMNS.map((c) => c.id), ["place", "service", "impressions", "position", "queries", "page", "flags", "score"], "the same eight columns");
  assert.deepEqual(COLUMNS.map((c) => c.header), ["Place", "Service", "Impressions", "Position", "Queries", "Page", "Flags", "Score"]);
  const html = renderToStaticMarkup(React.createElement(DemandTable, { cells: cells.slice(0, 2), exportName: "x", onOpen: () => {}, empty: "none" }));
  for (const s of ["Naples, FL", "Ceramic coating", "Implicit local", "PPF", "120", "Close to page 1", "Click a row to open it."]) assert.ok(html.includes(s), `phone cards show ${s}`);
  assert.match(renderToStaticMarkup(React.createElement(DemandTable, { cells: [], exportName: "x", onOpen: () => {}, empty: "No other cities." })), /No other cities\./);
  ok("the table has the same eight columns; its rows show the same place, service, impressions and flags");
}

// --- moved, not copied
{
  const loc = read("src/views/Locations.tsx");
  const byCity = read("src/views/keywords/ByCity.tsx");
  const kws = read("src/views/Keywords.tsx");
  assert.ok(!/useLocalGrid|LocalCellDrawer|LocalPlacesDialog|DemandTable|Possible new targets/.test(loc), "Local no longer holds any of the demand code");
  assert.equal((byCity.match(/useLocalGrid\(/g) ?? []).length, 1, "useLocalGrid is read once, in By city");
  assert.ok(kws.includes("<ByCity />") && /id: "bycity", label: "By city"/.test(kws), "Search Console keywords has the By city tab");
  for (const s of ["Your target cities", "Possible new targets", "Edit the list", "Add to your targets:"]) assert.ok(byCity.includes(s), `By city keeps "${s}"`);
  assert.ok(byCity.includes("LocalCellDrawer") && fs.existsSync(new URL("../src/views/keywords/LocalCellDrawer.tsx", import.meta.url)) && !fs.existsSync(new URL("../src/views/local/LocalCellDrawer.tsx", import.meta.url)), "the cell drawer moved with it");
  assert.ok(!/useScreenTab<Tab>\("demand"/.test(loc) && /label: "Profile"/.test(loc) && /label: "Map grid"/.test(loc), "Local's tabs are Profile and Map grid");
  assert.ok(/subtitle="Your Google Business Profile and Maps"/.test(loc), "Local keeps its name and gets the new subtitle");
  // every link that named Local's Demand now names the new tab
  for (const f of ["src/views/client/ServiceAreas.tsx", "src/views/keywords/ByCity.tsx", "src/components/CommandBar.tsx"]) assert.ok(!/view\("local",\s*\{\s*tab:\s*"demand"/.test(read(f)), `${f}: no link to Local's Demand`);
  assert.ok(/setView\("keywords", \{ tab: "bycity" \}\)/.test(read("src/views/client/ServiceAreas.tsx")), "Service areas → Possible new targets opens By city");
  assert.ok(/tab: "bycity"/.test(read("src/components/CommandBar.tsx")), "the command bar has By city");
  ok("moved, not copied: Local holds no demand code, By city holds it, useLocalGrid is the one read, the links open By city");
}

// --- Local → Profile's facts
{
  assert.equal(clock12("09:00"), "9:00 AM");
  assert.equal(clock12("17:30"), "5:30 PM");
  assert.equal(clock12("00:15"), "12:15 AM");
  const day = (d: string, o: Record<string, unknown> = { opens: "09:00", closes: "17:00" }) => ({ day: d, ...o }) as never;
  assert.deepEqual(hoursLines([day("Monday"), day("Tuesday"), day("Wednesday"), day("Thursday"), day("Friday"), day("Saturday", { opens: "10:00", closes: "14:00" }), day("Sunday", { closed: true })]), ["Mon–Fri 9:00 AM–5:00 PM", "Sat 10:00 AM–2:00 PM", "Sun Closed"]);
  assert.deepEqual(hoursLines(undefined), []);
  assert.deepEqual(hoursLines([day("Tuesday"), day("Thursday")]), ["Tue 9:00 AM–5:00 PM", "Thu 9:00 AM–5:00 PM"], "a day not saved breaks a run and is left out");
  assert.deepEqual(categoryLists({ primary: "Car detailing service", additional: ["Window tinting service"] }, { primary: "Car wash", additional: ["Window tinting service", "Auto glass shop"] }), { primary: "Car detailing service", additional: ["Window tinting service", "Auto glass shop"], from: "saved" });
  assert.deepEqual(categoryLists({}, { primary: "Car wash", additional: [] }), { primary: "Car wash", additional: [], from: "google" });
  assert.deepEqual(categoryLists({}, {}), { primary: null, additional: [], from: null });
  ok("Profile facts: saved hours in runs of days, the saved categories first and then what Google showed");
}
// --- Local → Profile: where the client ranks on Google Maps per tracked keyword (the stored map checks, read the way the Keyword page reads them)
{
  const { rankRows } = await import("../src/views/local/MapsRanks");
  const project = { id: "p1", name: "So Fresh", client: "https://sofresh.invalid/", domain: "sofresh.invalid", business: { gmbName: "So Fresh" }, homePoint: { cid: "42", confirmedAt: 1 } } as never;
  const kw = (query: string, status = "active") => ({ id: query, projectId: "p1", query, status, addedAt: 1, location: "Naples, FL" }) as never;
  const check = (keyword: string, at: number, items: object[], previous: object | null = null) => ({ id: keyword, keyword, location: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: at, source: "schedule", items, previous }) as never;
  const biz = (rank: number, title: string, cid: string) => ({ type: "maps", rankGroup: rank, title, cid, domain: `${cid}.invalid` });
  const rows = rankRows(
    project,
    [kw("ceramic coating naples"), kw("window tint naples"), kw("old keyword", "retired"), kw("boat detailing naples")],
    [
      check("ceramic coating naples", 2000, [biz(1, "Rival", "9"), biz(3, "So Fresh", "42")], { id: "x", keyword: "ceramic coating naples", location: "n", device: "desktop", depth: 100, checkedAt: 1000, source: "schedule", items: [biz(6, "So Fresh", "42")] }),
      check("window tint naples", 2000, [biz(1, "Rival", "9")]),
    ],
    null,
  );
  assert.deepEqual(rows.map((r) => r.keyword), ["ceramic coating naples", "window tint naples", "boat detailing naples"], "active keywords only, the best rank first, no check last");
  assert.equal(rows[0].maps[0].position, 3);
  assert.equal(rows[0].maps[0].moved, 3, "up three places since the check before");
  assert.equal(rows[0].maps[1].position, null, "no phone check yet");
  assert.equal(rows[1].maps[0].position, null);
  assert.match(rows[1].maps[0].text, /not in the top 100/, "a check that does not list the shop says so");
  assert.equal(rows[2].checkedAt, null, "a keyword with no map check says so");
  assert.equal(rows[0].finder, null, "no More businesses check: no column of it");
  ok("Profile: one row per active tracked keyword with its Google Maps rank, its move, and 'not in the top 100'");
}
console.log("local by city checks passed");
