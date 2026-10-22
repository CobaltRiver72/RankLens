// One Analytics number per real page: Search Console lists `/?utm_source=GBP&utm_medium=Organic` and `/` as two rows, Analytics counts the
// page once, so the numbers sit on ONE row and the other says "same page as /" (src/lib/ga4/pageOwner.ts, src/views/ga4/pageNumbers.tsx).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ga4_same_page_check.ts
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { pageNumberOwners, sameAsOf, samePageText } from "../src/lib/ga4/pageOwner.ts";
import { ga4PageColumns, ga4PageStats, pageNumbersOf, withPageOwners } from "../src/views/ga4/pageNumbers.tsx";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const row = (page: string, sessions: number, leads: number) => ({ page, host: page.split("/")[0], path: `/${page.split("/").slice(1).join("/")}`, sessions, engaged: sessions, engSeconds: 0, keyEvents: leads, leads, stayed: 0.5, leadRate: sessions ? leads / sessions : 0, avgSeconds: 30 });

const HOME = "https://precisiontintga.com/";
const HOME_UTM = "https://precisiontintga.com/?utm_source=GBP&utm_medium=Organic";
const PPF = "https://precisiontintga.com/ppf/";
const rows = [
  { url: HOME_UTM, impressions: 900 },
  { url: HOME, impressions: 400 },
  { url: PPF, impressions: 300 },
];

// --- who carries the numbers -------------------------------------------------------------------------------------------------------------
{
  const o = pageNumberOwners(rows);
  assert.equal(o.get("precisiontintga.com/"), HOME, "the row with no query string, though the other has more impressions");
  assert.equal(o.has("precisiontintga.com/ppf"), false, "a page on one row needs no owner");
  assert.equal(sameAsOf(o, HOME), null);
  assert.equal(sameAsOf(o, HOME_UTM), HOME);
  assert.equal(sameAsOf(o, PPF), null);
  assert.equal(samePageText(HOME), "same page as /");
  assert.equal(samePageText("https://x.com/ppf/?a=1"), "same page as /ppf");
  ok("of the rows that are one page, the one without a query string carries the numbers");
}
{
  // No row is clean: the most impressions wins. Several clean ones (http / https, with and without www): the most impressions again.
  const o = pageNumberOwners([{ url: "https://x.com/?a=1", impressions: 10 }, { url: "https://x.com/?b=2", impressions: 70 }, { url: "https://x.com/?c=3", impressions: 20 }]);
  assert.equal(o.get("x.com/"), "https://x.com/?b=2");
  const o2 = pageNumberOwners([{ url: "http://x.com/ppf", impressions: 5 }, { url: "https://www.x.com/ppf/", impressions: 50 }, { url: "https://x.com/ppf/?a=1", impressions: 999 }]);
  assert.equal(o2.get("x.com/ppf"), "https://www.x.com/ppf/", "among the rows with no query, the most impressions");
  // The answer never depends on the order the rows come in, and a tie is settled by the URL.
  assert.equal(pageNumberOwners([{ url: "https://x.com/b" }, { url: "https://x.com/B/" }]).get("x.com/b"), pageNumberOwners([{ url: "https://x.com/B/" }, { url: "https://x.com/b" }]).get("x.com/b"));
  assert.equal(sameAsOf(undefined, HOME), null);
  assert.equal(sameAsOf(new Map(), HOME), null);
  ok("no clean row: the most impressions; among clean rows the most impressions; the order of the rows never matters");
}

// --- the columns -----------------------------------------------------------------------------------------------------------------------------
{
  const read = { ready: true, byKey: new Map([[ "precisiontintga.com/", row("precisiontintga.com/", 17, 2)], ["precisiontintga.com/ppf", row("precisiontintga.com/ppf", 40, 3)]]), range: null, approx: [], error: null };
  const bad = pageNumbersOf(read, HOME_UTM);
  assert.equal(bad.sessions, 17, "without owners both rows repeat the 17 (the bug)");
  const n = withPageOwners(read, rows);
  assert.deepEqual([pageNumbersOf(n, HOME).sessions, pageNumbersOf(n, HOME).sameAs], [17, null]);
  assert.deepEqual([pageNumbersOf(n, HOME_UTM).sessions, pageNumbersOf(n, HOME_UTM).sameAs], [0, HOME]);
  assert.equal(pageNumbersOf(n, PPF).sessions, 40);
  const cols = ga4PageColumns((r: { url: string }) => r.url, n);
  const col = (id: string) => cols.find((c) => c.id === id) as any;
  // Sorting and the export count the page once.
  const all = rows.map((r) => ({ url: r.url }));
  const sum = (id: string) => all.reduce((t, r) => t + (Number(col(id).accessorFn(r)) || 0), 0);
  assert.equal(sum("ga4Visits"), 17 + 40, "a total over the rows counts the home page once");
  assert.equal(sum("ga4Leads"), 2 + 3);
  assert.equal(col("ga4Visits").accessorFn({ url: HOME_UTM }), undefined, "the duplicate has no number to sort by: it sorts last");
  const exported = all.map((r) => col("ga4Visits").meta.exportValue(r));
  assert.deepEqual(exported, ["", 17, 40], "the duplicate is blank in the export, not a second 17");
  // What the cell shows.
  const cell = (id: string, r: { url: string }) => html(col(id).cell({ getValue: () => col(id).accessorFn(r), row: { original: r } }));
  assert.match(cell("ga4Visits", { url: HOME_UTM }), /same page as \//);
  assert.match(cell("ga4Visits", { url: HOME_UTM }), /counts a page once/, "the hover says why");
  assert.doesNotMatch(cell("ga4Visits", { url: HOME_UTM }), /17/);
  assert.match(cell("ga4Leads", { url: HOME_UTM }), />—</, "only the first column says it in words; the others show a dash (the hover is the same)");
  assert.match(cell("ga4Visits", { url: HOME }), /17/);
  // Phone cards: one line instead of four repeated numbers.
  const stats = ga4PageStats(n, HOME_UTM);
  assert.deepEqual(stats.map((s) => s.label), ["Analytics"]);
  assert.match(html(React.createElement("div", null, stats[0].value)), /same page as \//);
  assert.deepEqual(ga4PageStats(n, HOME).map((s) => s.label), ["Visits", "Leads", "Stayed", "Lead rate"]);
  // A client without Analytics stays as it was.
  const idle = { ready: false, byKey: new Map(), range: null, approx: [], error: null };
  assert.equal(withPageOwners(idle, rows), idle);
  ok("Pages: the numbers sit on one row, the duplicate says \"same page as /\", sorting, export and totals count the page once, phone cards carry one line");
}
