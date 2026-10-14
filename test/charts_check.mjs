// The pure part of every interactive chart (docs/PROMPT-INTERACTIVE-CHARTS.md): the tooltip's words, the point nearest the pointer, the
// arrow keys, the range buttons and their filter, the segment and column under the pointer, the legend toggles, and where a map grid
// point is from the shop.
// Run: node test/charts_check.mjs
import assert from "node:assert/strict";
import {
  columnAt,
  dateWords,
  filterByRange,
  monthWords,
  nearestIndex,
  numText,
  pctText,
  plural,
  posText,
  rangeOptions,
  rangeStart,
  segmentAt,
  shareText,
  spanDays,
  stepIndex,
  toViewX,
  toggleSeries,
} from "../src/lib/charts/chartMath.ts";
import { offsetMiles, whereFromShop } from "../src/lib/grid/where.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;

// --- the tooltip's words ----------------------------------------------------------------------------------------------------------
{
  assert.equal(dateWords("2026-10-14"), "Wed 14 Oct 2026", "a day is that calendar day");
  assert.equal(dateWords("2026-01-01"), "Thu 1 Jan 2026");
  assert.equal(dateWords(Date.parse("2026-10-14T06:05:00Z"), { utc: true }), "Wed 14 Oct 2026");
  assert.equal(dateWords(Date.parse("2026-10-14T06:05:00Z"), { utc: true, time: true }), "Wed 14 Oct 2026, 06:05");
  assert.equal(dateWords("2026-10-14", { time: true }), "Wed 14 Oct 2026", "a day has no time");
  assert.equal(dateWords("not a date"), "not a date");
  assert.equal(monthWords("2026-10"), "Oct 2026");
  assert.equal(posText(3.24), "#3.2", "an average keeps a decimal");
  assert.equal(posText(7), "#7", "one search is a whole number");
  assert.equal(posText(7.04, 0), "#7");
  assert.equal(posText(null), "not ranking");
  assert.equal(numText(12345.4), "12,345");
  assert.equal(numText(null), "—");
  assert.equal(pctText(38, 120), "32%");
  assert.equal(pctText(1, 400), "<1%", "a sliver is never 0%");
  assert.equal(pctText(0, 400), "0%");
  assert.equal(pctText(5, 0), "0%", "nothing to divide by");
  assert.equal(shareText(38, 120, "link"), "38 of 120 links · 32%");
  assert.equal(shareText(1, 1, "link"), "1 of 1 link · 100%");
  assert.equal(shareText(2, 10), "2 of 10 · 20%");
  assert.equal(plural(1, "review"), "1 review");
  assert.equal(plural(3, "review"), "3 reviews");
  ok("tooltip words: the date in words, positions, counts, shares (\"38 of 120 links · 32%\")");
}

// --- the nearest point, and the keys -----------------------------------------------------------------------------------------------
{
  assert.equal(nearestIndex([0, 10, 20, 30], 14), 1);
  assert.equal(nearestIndex([0, 10, 20, 30], 16), 2);
  assert.equal(nearestIndex([0, 10, 20, 30], 15), 1, "a tie goes to the earlier point");
  assert.equal(nearestIndex([30, 0, 20], 2), 1, "unsorted values too");
  assert.equal(nearestIndex([], 5), -1);
  assert.equal(nearestIndex([0, 100], -50), 0, "left of the chart: the first point");
  assert.equal(nearestIndex([0, 100], 500), 1, "right of it: the last");
  assert.equal(toViewX(150, 100, 200, 640), 160, "a quarter across a 640-wide view drawn 200 px wide");
  assert.equal(toViewX(5, 0, 0, 640), 0, "a box with no width");
  assert.equal(stepIndex(null, "ArrowLeft", 5), 4, "nothing active: the newest");
  assert.equal(stepIndex(2, "ArrowLeft", 5), 1);
  assert.equal(stepIndex(0, "ArrowLeft", 5), 0, "never past the start");
  assert.equal(stepIndex(4, "ArrowRight", 5), 4, "never past the end");
  assert.equal(stepIndex(2, "Home", 5), 0);
  assert.equal(stepIndex(2, "End", 5), 4);
  assert.equal(stepIndex(2, "ArrowDown", 5), 1);
  assert.equal(stepIndex(2, "a", 5), 2, "another key changes nothing");
  assert.equal(stepIndex(null, "ArrowLeft", 0), null, "no points");
  ok("nearest point by x (ties to the earlier, unsorted, outside the chart); pointer to view coordinates; the arrow keys, Home and End");
}

// --- ranges on long time charts -----------------------------------------------------------------------------------------------------
{
  const t0 = Date.parse("2026-01-01T12:00:00Z");
  const days = (n) => Array.from({ length: n }, (_, i) => ({ at: t0 + i * DAY }));
  assert.equal(spanDays([t0, t0 + 59 * DAY]), 59);
  assert.equal(spanDays([t0]), 0);
  assert.deepEqual(rangeOptions(59), [], "60 days or less: no range buttons");
  assert.deepEqual(rangeOptions(60), []);
  assert.deepEqual(rangeOptions(89), ["30d", "all"]);
  assert.deepEqual(rangeOptions(120), ["30d", "90d", "all"]);
  assert.deepEqual(rangeOptions(500), ["30d", "90d", "6m", "1y", "all"]);
  assert.equal(rangeStart("all", t0), null);
  assert.equal(rangeStart("30d", t0 + 100 * DAY), t0 + 70 * DAY);
  const d = days(100);
  assert.equal(filterByRange(d, "30d", (x) => x.at).length, 31, "30 days back from the newest point, both ends kept");
  assert.equal(filterByRange(d, "30d", (x) => x.at)[0].at, t0 + 69 * DAY);
  assert.equal(filterByRange(d, "all", (x) => x.at).length, 100);
  assert.equal(filterByRange(d, "1y", (x) => x.at).length, 100, "a range longer than the data keeps everything");
  // Measured from the newest point, not from today: an old history never shows empty.
  const old = [{ at: Date.parse("2020-01-01") }, { at: Date.parse("2020-03-01") }];
  assert.equal(filterByRange(old, "30d", (x) => x.at).length, 1);
  assert.deepEqual(filterByRange([], "30d", (x) => x.at), []);
  ok("ranges: offered only past 60 days and only shorter than the data; filtered back from the newest point, never to nothing");
}

// --- bars, columns, legends ------------------------------------------------------------------------------------------------------
{
  assert.equal(segmentAt([30, 50, 20], 0.1), 0);
  assert.equal(segmentAt([30, 50, 20], 0.3), 1, "the boundary belongs to the next segment");
  assert.equal(segmentAt([30, 50, 20], 0.79), 1);
  assert.equal(segmentAt([30, 50, 20], 0.95), 2);
  assert.equal(segmentAt([30, 50, 20], 1), 2, "the far end is the last segment");
  assert.equal(segmentAt([30, 0, 20], 0.7), 2, "an empty segment is never under the pointer");
  assert.equal(segmentAt([0, 0], 0.5), -1);
  assert.equal(segmentAt([10], -1), 0, "before the bar: the first");
  assert.equal(columnAt(12, 0), 0);
  assert.equal(columnAt(12, 0.5), 6);
  assert.equal(columnAt(12, 1), 11, "the right edge is the last column");
  assert.equal(columnAt(12, 1.4), 11);
  assert.equal(columnAt(0, 0.5), -1);
  assert.deepEqual(toggleSeries([], "sc", ["sc", "google"]), ["sc"], "hide one");
  assert.deepEqual(toggleSeries(["sc"], "sc", ["sc", "google"]), [], "show it again");
  assert.deepEqual(toggleSeries(["sc"], "google", ["sc", "google"]), ["sc"], "the last one shown can't be hidden");
  assert.deepEqual(toggleSeries([], "only", ["only"]), [], "nor a chart's only line");
  ok("the segment of a stacked bar and the column under the pointer; legend toggles never hide every line");
}

// --- where a map grid point is ---------------------------------------------------------------------------------------------------
{
  assert.deepEqual(offsetMiles(3, 3, 7, 1), { north: 0, east: 0 });
  assert.deepEqual(offsetMiles(1, 5, 7, 1), { north: 2, east: 2 });
  assert.equal(whereFromShop(3, 3, 7, 1), "at the shop");
  assert.equal(whereFromShop(1, 3, 7, 1), "2 mi north of the shop");
  assert.equal(whereFromShop(3, 6, 7, 0.5), "1.5 mi east of the shop");
  assert.equal(whereFromShop(1, 5, 7, 1), "2.8 mi north-east of the shop (2 mi north, 2 mi east)");
  assert.equal(whereFromShop(6, 0, 7, 1), "4.2 mi south-west of the shop (3 mi south, 3 mi west)");
  assert.equal(whereFromShop(1, 4, 7, 1), "2.2 mi north-east of the shop (2 mi north, 1 mi east)", "the nearest of eight directions (26.6°: north-east)");
  ok("map grid points: the distance and direction from the shop, with the north/south and east/west miles");
}

console.log("charts_check: all passed");
