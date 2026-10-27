// Tracked-keyword positions, SERP locations, and placement-check helpers.
// Run: node test/rank_serp_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { pageKey, summarizeTracked } from "../src/lib/rank/trackedPositions.ts";
import { compactSerpItems, normalizeSerpDepth, serpCheckCost } from "../src/lib/serp/depth.ts";
import { serpDepth } from "../companion/providers/dataforseo.mjs";
import { estimateCost } from "../server/companionMount.mjs";
import { anchorMatch, checkPlacement, decodeEntities, extractLinks } from "../mcp/tools/marketplace.mjs";

// --- locations ---
assert.deepEqual(toSerpLocation("Naples, FL"), { scope: "local", locationName: "Naples,Florida,United States" });
assert.deepEqual(toSerpLocation("naples fl"), { scope: "local", locationName: "Naples,Florida,United States" });
assert.deepEqual(toSerpLocation("Fort Myers, Florida"), { scope: "local", locationName: "Fort Myers,Florida,United States" });
assert.equal(toSerpLocation("Florida").scope, "state");
assert.equal(toSerpLocation("Florida").locationCode, 21142);
assert.equal(toSerpLocation("Naples,Florida,United States").locationName, "Naples,Florida,United States");
assert.equal(toSerpLocation("Estero"), null, "no state: refuse rather than guess");
assert.equal(toSerpLocation(""), null);
console.log("serp locations ok");

// --- depth: cost and what is kept ---
assert.equal(normalizeSerpDepth(25), 30, "a part page is billed as a whole one");
assert.equal(normalizeSerpDepth(500), 100);
assert.equal(normalizeSerpDepth(undefined), 100, "default: the top 100");
assert.equal(serpDepth(undefined), 10, "the companion reads one page unless told otherwise");
assert.equal(serpCheckCost(100), 0.006);
assert.equal(serpCheckCost(10), 0.0006);
assert.equal(serpCheckCost(100, "live"), 0.02);
assert.equal(+estimateCost({ kind: "serp-check", provider: { name: "dataforseo" }, items: [{ depth: 100 }, { depth: 10 }] }).dataforseoUsd.toFixed(6), 0.0066, "the daily ceiling counts every page");
{
  const raw = [
    { type: "local_pack", rankGroup: 1, title: "Shop", phone: "+1 239 555 0100" },
    ...Array.from({ length: 30 }, (_, i) => ({ type: "organic", rankGroup: i + 1, title: `T${i + 1}`, description: "d".repeat(150), url: `https://site${i + 1}.example/page`, domain: `site${i + 1}.example` })),
    { type: "people_also_ask", rankAbsolute: 40 },
  ];
  raw[23] = { ...raw[23], url: "https://www.client.example/service/", domain: "www.client.example" }; // organic #23
  const kept = compactSerpItems(raw, "client.example");
  assert.equal(kept.filter((it) => it.type === "organic").length, 30, "every organic result stays, so 'Not in top N' is still right");
  assert.equal(kept.find((it) => it.rankGroup === 5 && it.type === "organic").description.length, 150, "page one kept in full");
  assert.deepEqual(kept.find((it) => it.rankGroup === 12), { type: "organic", rankGroup: 12, domain: "site12.example", url: "https://site12.example/page" }, "deeper: rank + domain + the full address, no title or snippet");
  assert.equal(kept.find((it) => it.rankGroup === 23).url, "https://www.client.example/service/", "the client's own deep URL is kept");
  assert.ok(!kept.some((it) => it.type === "people_also_ask"), "deeper-page modules dropped");
  assert.ok(JSON.stringify(kept).length < JSON.stringify(raw).length * 0.6);
}
console.log("serp depth ok");

// --- tracked summary ---
assert.equal(pageKey("https://www.Acme.com/a/?utm=1#x"), "acme.com/a");
const series = [
  { date: "2026-09-01", position: 5, clicks: 1, impressions: 100 },
  { date: "2026-09-02", position: 6, clicks: 0, impressions: 100 },
  { date: "2026-09-03", position: 20, clicks: 0, impressions: 100 },
];
const days = [
  { date: "2026-09-01", pages: [{ page: "https://acme.com/target/", clicks: 1, impressions: 100, position: 5 }] },
  { date: "2026-09-02", pages: [{ page: "https://acme.com/blog/x", clicks: 0, impressions: 80, position: 6 }, { page: "https://acme.com/target", clicks: 0, impressions: 20, position: 9 }] },
  { date: "2026-09-03", pages: [{ page: "https://acme.com/blog/x", clicks: 0, impressions: 100, position: 20 }] },
];
const s = summarizeTracked(series, days, "https://www.acme.com/target");
assert.equal(s.days, 3);
assert.equal(s.urlSwaps.length, 1, "one swap: target → blog");
assert.equal(s.urlSwaps[0].date, "2026-09-02");
assert.equal(s.daysOffTarget, 2);
assert.equal(s.rankingUrl, "https://acme.com/blog/x", "most impressions over the range");
assert.equal(s.cannibalization, true);
assert.equal(s.daysWithPages, 3);
assert.equal(s.recentRankingUrl, "https://acme.com/blog/x");
assert.equal(s.targetRanksNow, false);
// A target that won back the last days: still flagged as history, but "ranks now".
const back = summarizeTracked(series, [...days, ...["2026-09-04", "2026-09-05", "2026-09-06", "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10"].map((date) => ({ date, pages: [{ page: "https://acme.com/target", clicks: 0, impressions: 100, position: 4 }] }))], "https://acme.com/target");
assert.equal(back.targetRanksNow, true);
assert.equal(back.daysOffTarget, 2);
assert.equal(back.daysWithPages, 10);
assert.ok(Math.abs(s.targetPosition - (5 * 100 + 9 * 20) / 120) < 1e-9, "target position is impression-weighted");
assert.equal(summarizeTracked(series, days, null).cannibalization, false, "no target, no cannibalization");
assert.equal(summarizeTracked([], [], "x").latestPosition, null);
console.log("tracked summary ok");

// --- placement helpers ---
assert.equal(decodeEntities("/?a=1&amp;b=2&#39;&#x41;"), "/?a=1&b=2'A");
assert.deepEqual(extractLinks(`<a href="https://c.com/?a=1&amp;b=2" rel="nofollow">Click &amp; go</a>`), [{ href: "https://c.com/?a=1&b=2", rel: "nofollow", text: "Click & go" }]);
assert.equal(anchorMatch("Paint Protection Film in Naples", "paint protection film in naples"), "exact");
assert.equal(anchorMatch("best paint protection film in naples fl", "paint protection film in naples"), "partial");
assert.equal(anchorMatch("Visit website", "paint protection film in naples"), "different");
assert.equal(anchorMatch("x", undefined), "not-planned");

// A link that redirects to the target counts; a homepage link does not.
const site = http.createServer((req, res) => {
  if (req.url === "/go") return res.writeHead(301, { location: `http://127.0.0.1:${site.address().port}/target/` }).end();
  if (req.url === "/page-redirect") return res.end(`<a href="http://127.0.0.1:${site.address().port}/go">Film</a>`);
  if (req.url === "/page-home") return res.end(`<a href="http://127.0.0.1:${site.address().port}/?utm_source=GBP&amp;x=1">Visit website</a>`);
  res.end("ok");
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const host = "127.0.0.1";
const base = `http://${host}:${site.address().port}`;
// The local fixture's host (127.0.0.1) stands in for the client's domain.
const viaRedirect = await checkPlacement(`${base}/page-redirect`, host, { targetPage: `${base}/target/`, anchorText: "film", fetchImpl: fetch });
const toHome = await checkPlacement(`${base}/page-home`, host, { targetPage: `${base}/target/`, anchorText: "film", fetchImpl: fetch });
site.close();
assert.equal(viaRedirect.outcome, "verified", "a link that redirects to the target page is the placement");
assert.equal(toHome.outcome, "wrong-target");
assert.equal(toHome.anchorMatch, "different");
assert.ok(!toHome.linkUrl.includes("&amp;"));
console.log("placement check (redirects, wrong target) ok");
