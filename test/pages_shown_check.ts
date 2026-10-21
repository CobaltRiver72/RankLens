// SERP Tracker → a keyword's sheet → "Which page Google shows" (2026-10-16: "It says wrong page and 11 URL swaps, how I can see that?"):
// every page with its impressions, clicks and position, the target marked, and each swap (date, from → to), newest first. Read from the
// same summary as the table's chips, so the counts match.
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { summarizeTracked } from "../src/lib/rank/trackedPositions";
import { PagesShown } from "../src/views/rank/PagesShown";

const H = "https://precisiontintga.com";
const day = (date: string, top: string, other: string) => ({ date, pages: [{ page: `${H}${top}`, clicks: 1, impressions: 20, position: 9 }, { page: `${H}${other}`, clicks: 0, impressions: 5, position: 30 }] });
const days = [day("2026-10-01", "/ceramic-coating/", "/"), day("2026-10-02", "/", "/ceramic-coating/"), day("2026-10-03", "/ceramic-coating/", "/")];
const series = days.map((d) => ({ date: d.date, position: 12, clicks: 1, impressions: 25 }));
const s = summarizeTracked(series, days, `${H}/ceramic-coating/`);
assert.equal(s.urlSwaps.length, 2);
const html = renderToStaticMarkup(React.createElement(PagesShown, { s, target: `${H}/ceramic-coating/`, range: { start: "2026-09-16", end: "2026-10-13" } }));
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
assert.match(text, /on 1 of the 3 days/, "the wrong-page days, as the chip counts them");
assert.match(text, /\/ceramic-coating\/ target 45 2/, "the target page with its impressions and clicks");
assert.match(text, /2 URL swaps/, "the swap count, as the chip");
assert.ok(text.indexOf("3 Oct") < text.indexOf("2 Oct"), "newest swap first");
assert.match(text, /\/ → \/ceramic-coating\/ target/, "a swap back to the target is marked");
console.log("  ✓ pages with impressions, clicks and position; the target marked; each swap, newest first");
const none = renderToStaticMarkup(React.createElement(PagesShown, { s: null, range: { start: "2026-09-16", end: "2026-10-13" } }));
assert.match(none, /No Search Console data/);
console.log("  ✓ no data: says so, with the range");
const noPages = summarizeTracked(series, [], `${H}/ceramic-coating/`);
const noPagesText = renderToStaticMarkup(React.createElement(PagesShown, { s: noPages, target: `${H}/ceramic-coating/`, range: { start: "2026-09-16", end: "2026-10-13" } })).replace(/<[^>]+>/g, " ");
assert.ok(noPages.days > 0 && !noPages.byUrl.length);
assert.doesNotMatch(noPagesText, /top page every day|No URL swaps/, "no page rows is not 'the target led every day'");
assert.match(noPagesText, /no page-by-page detail/);
console.log("  ✓ days with numbers but no page rows: says it can't tell, never 'the target led every day'");
const slash = summarizeTracked(series, days, `${H}/ceramic-coating`);
const slashText = renderToStaticMarkup(React.createElement(PagesShown, { s: slash, target: `${H}/ceramic-coating`, range: { start: "2026-09-16", end: "2026-10-13" } })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
assert.match(slashText, /\/ → \/ceramic-coating\/ target/, "a target without the trailing slash still marks the swap back to it");
console.log("  ✓ the swap's target mark ignores a trailing slash, as the table does");
console.log("pages shown checks passed");
