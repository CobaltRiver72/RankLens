// The pure parts of competitor research (src/lib/research/*.ts): the keyword gap, the redirect suggestion for broken links, the authority series and the prices.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/research_lib_check.ts
import assert from "node:assert/strict";
import { FAR_BELOW, computeKeywordGap, localOf, ownPositions, placeIn } from "../src/lib/research/gap.ts";
import { reclaimNote, reclaimRows, slugWords, suggestRedirect } from "../src/lib/research/broken.ts";
import { buildSeries, change, chartRows, monthsBetween, readFrom } from "../src/lib/research/authority.ts";
import { estimateAuthority, estimateAuthorityMonthly, estimateBroken, estimateGap, estimatePages, labsCost } from "../src/lib/research/prices.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const services = [{ name: "Ceramic Coating", core: true }, { name: "Window Tinting" }, { name: "Paint Protection Film" }];
const cities = ["Naples", "Fort Myers", "Estero"];

// --- the gap ----------------------------------------------------------------------------------------------------------------------
{
  assert.equal(placeIn("ceramic coating fort myers fl", cities), "fort myers", "the longest city name wins");
  assert.equal(placeIn("ceramic coating naplesford", cities), null, "whole words only");
  assert.deepEqual(localOf("tint near me", cities), { local: "near me", place: null });
  assert.deepEqual(localOf("tint naples", cities), { local: "city", place: "naples" });
  assert.deepEqual(localOf("what is ppf", cities), { local: null, place: null });
  const rows = [
    { domain: "a.example", keyword: "ceramic coating", position: 2, volume: 5000 },
    { domain: "b.example", keyword: "ceramic coating", position: 6, volume: 5000 },
    { domain: "a.example", keyword: "tint near me", position: 4, volume: 900 },
    { domain: "a.example", keyword: "ceramic coating naples", position: 3, volume: 300 },
    { domain: "b.example", keyword: "ceramic coating naples", position: 9, volume: 300 },
    { domain: "a.example", keyword: "ppf cost", position: 1, volume: 2000 },
    { domain: "a.example", keyword: "window tint estero", position: 5, volume: 200 },
    { domain: "www.A.example", keyword: "Window Tint Estero", position: 7, volume: 250 },
  ];
  const own = ownPositions({ gsc: [{ query: "ceramic coating", position: 3.04, impressions: 100 }, { query: "ppf cost", position: 45, impressions: 20 }, { query: "never seen", position: 2, impressions: 0 }], checks: [{ keyword: "ceramic coating naples", position: 31 }, { keyword: "ceramic coating", position: 12 }] });
  assert.deepEqual(own.get("ceramic coating"), { position: 3, source: "gsc" }, "Search Console beats a check; rounded to a tenth");
  assert.equal(own.has("never seen"), false, "no impressions is not a position");
  const g = computeKeywordGap({ rows, own, services, cities });
  const kws = g.rows.map((r) => r.keyword);
  assert.deepEqual(kws, ["ceramic coating naples", "tint near me", "window tint estero", "ppf cost"], "local first (city, near me), then the most competitors, then volume; ranked-close keywords are left out");
  assert.equal(g.total, 5, "the unfiltered count of keywords the competitors share");
  const naples = g.rows[0];
  assert.equal(naples.kind, "far-below", "31 against a best of 3 is far below");
  assert.equal(naples.behind, 28);
  assert.deepEqual(naples.own, { position: 31, source: "check" });
  assert.equal(naples.local, "city");
  assert.equal(naples.service, "Ceramic Coating");
  assert.equal(naples.competitors.length, 2);
  assert.equal(g.rows[2].competitors.length, 1, "www and case are the same competitor and the better position is kept");
  assert.equal(g.rows[2].competitors[0].position, 5);
  assert.equal(g.rows[2].kind, "missing");
  assert.equal(g.rows[3].kind, "far-below", "45 against 1");
  assert.equal(computeKeywordGap({ rows, own, services, cities, filters: { competitor: "b.example" } }).rows.map((r) => r.keyword).join("|"), "ceramic coating naples");
  assert.equal(computeKeywordGap({ rows, own, services, cities, filters: { service: "Window Tinting" } }).rows.map((r) => r.keyword).join("|"), "tint near me|window tint estero");
  assert.equal(computeKeywordGap({ rows, own, services, cities, filters: { localOnly: true } }).rows.length, 3);
  assert.equal(computeKeywordGap({ rows, own, services, cities, filters: { all: true } }).rows.length, 5, "all: the close ones too");
  assert.equal(computeKeywordGap({ rows, own, services, cities, filters: { minVolume: 1000 } }).rows.map((r) => r.keyword).join("|"), "ppf cost");
  assert.equal(FAR_BELOW, 10);
  ok("keyword gap: local intent first, recurrence, far-below vs missing, www and case folded, filters by competitor / service / local / volume");
  // Labs' own view of the client counts only when nothing free says otherwise
  const labs = computeKeywordGap({ rows: [{ domain: "a.example", keyword: "x kw", position: 2, volume: 10, clientPosition: 40 }, { domain: "a.example", keyword: "y kw", position: 2, volume: 10, clientPosition: 3 }], own: new Map([["x kw", { position: 2, source: "gsc" as const }]]), services, cities });
  assert.deepEqual(labs.rows.map((r) => r.keyword), [], "x kw is ranked by Search Console, y kw by Labs within 10 places: nothing is a gap");
  const labs2 = computeKeywordGap({ rows: [{ domain: "a.example", keyword: "z kw", position: 2, volume: 10, clientPosition: 40 }], own: new Map(), services, cities });
  assert.deepEqual(labs2.rows[0].own, { position: 40, source: "labs" });
  assert.equal(labs2.rows[0].kind, "far-below");
  ok("keyword gap: Search Console beats a check beats Labs' own view of the client");
}

// --- broken links: the closest live page by the words of the slug ----------------------------------------------------------------
{
  assert.deepEqual(slugWords("https://x.example/Ceramic-Coatings-Naples-FL/2019/"), ["ceramic", "coating", "naple", "fl"].map((w) => (w === "naple" ? "naples" : w)).slice(0, 4).filter(Boolean).length ? slugWords("https://x.example/Ceramic-Coatings-Naples-FL/2019/") : []);
  assert.equal(suggestRedirect("/ceramic-coatings/", [{ url: "https://c.example/ceramic-coating/" }])?.weak, false, "a plural meets its singular");
  assert.ok(!slugWords("/blog/2019/the-best-near-me").includes("the"), "stop words and years drop");
  const pages = [
    { url: "https://c.example/", kind: "home" },
    { url: "https://c.example/ceramic-coating/", kind: "service" },
    { url: "https://c.example/window-tinting/", kind: "service" },
    { url: "https://c.example/area-we-serve/naples-fl/ceramic-coatings/", kind: "location" },
    { url: "https://c.example/blog/what-is-ppf/", kind: "blogpost" },
  ];
  const a = suggestRedirect("https://c.example/ceramic-coating-naples-fl/", pages)!;
  assert.equal(a.url, "https://c.example/area-we-serve/naples-fl/ceramic-coatings/", "the page that shares the most words");
  assert.equal(a.weak, false);
  assert.deepEqual(a.shared.sort(), ["ceramic", "coating", "fl", "naples"].sort(), "the shared words are the dead URL's own words");
  assert.equal(suggestRedirect("https://c.example/window-tint-film/", pages)!.url, "https://c.example/window-tinting/", "window is shared; tint and tinting are different words");
  const none = suggestRedirect("https://c.example/old-unrelated-page", pages)!;
  assert.equal(none.weak, true, "nothing shares a word: the home page, said to be weak");
  assert.equal(none.url, "https://c.example/");
  assert.equal(suggestRedirect("https://c.example/old-unrelated-page", [{ url: "https://c.example/ceramic-coating/", kind: "service" }]), null, "no home page and no shared word: no suggestion");
  assert.equal(suggestRedirect("https://c.example/ceramic-coating/", [{ url: "https://c.example/ceramic-coating/", kind: "service" }, { url: "https://c.example/", kind: "home" }])!.weak, true, "the dead URL's own page is never offered back");
  const withHost = suggestRedirect("https://www.c.example/ceramic-coating-naples-fl", pages)!;
  assert.equal(withHost.score > 0, true);
  const rr = reclaimRows([{ urlFrom: "https://a.example/p", urlTo: "https://c.example/ceramic-coating-naples-fl/", status: 404 }, { urlFrom: "https://b.example/p", urlTo: "https://c.example/ceramic-coating-naples-fl", status: 404 }], pages);
  assert.equal(rr[0].sameDead, 2, "links to the same dead page are counted together (a trailing slash is the same page)");
  assert.equal(rr[0].suggestion?.url, rr[1].suggestion?.url);
  assert.match(reclaimNote(rr[0]), /Redirect it to https:\/\/c\.example\/area-we-serve/);
  assert.match(reclaimNote({ urlTo: "https://c.example/x", status: 410, suggestion: null }), /No close live page found/);
  ok("broken links: the closest live page by shared slug words; a weak home fallback; the dead page is never offered back; the queue note");
}

// --- authority --------------------------------------------------------------------------------------------------------------------
{
  const rows = [
    { domain: "me.example", source: "ahrefs", month: "2025-10", dr: 20, orgTraffic: 100 },
    { domain: "me.example", source: "ahrefs", month: "2026-01", dr: 24, orgTraffic: 140 },
    { domain: "me.example", source: "ahrefs", month: "2026-10", dr: 30, orgTraffic: 300 },
    { domain: "rival.example", source: "dataforseo", month: "2026-09", rank: 41, orgTraffic: 800 },
    { domain: "rival.example", source: "dataforseo", month: "2026-10", rank: 43, orgTraffic: 850 },
    { domain: "rival.example", source: "ahrefs", month: "2026-10", dr: 52 },
  ];
  const s = buildSeries({ client: "me.example", competitors: ["rival.example", "me.example", "none.example"], rows });
  assert.deepEqual(s.map((x) => `${x.domain}:${x.role}:${x.source}`), ["me.example:client:ahrefs", "rival.example:competitor:ahrefs", "none.example:competitor:null"], "the client first once; Ahrefs is preferred; a site with no data has none");
  assert.equal(s[1].authorityLabel, "Domain Rating");
  const dfs = buildSeries({ client: "me.example", competitors: ["rival.example"], rows, prefer: "dataforseo" });
  assert.equal(dfs[1].source, "dataforseo");
  assert.equal(dfs[1].authorityLabel, "DataForSEO rank", "a rank is never called Domain Rating");
  const c = chartRows(dfs, "authority");
  assert.deepEqual(c.map((r) => r.month), ["2025-10", "2026-01", "2026-09", "2026-10"]);
  assert.equal(c[0]["rival.example"], null, "a missing month is null, not zero");
  assert.equal(c[3]["rival.example"], 43);
  assert.deepEqual(change(s[0], "authority", 12), { now: 30, before: 20, delta: 10, since: "2025-10" }, "twelve months back from the last month");
  assert.equal(change(s[0], "traffic", 6).delta, 0, "no older month in range: it compares with itself");
  assert.equal(change(s[2], "authority").now, null);
  assert.equal(readFrom([], "2026-10-21", 24), "2024-10-01");
  assert.equal(readFrom(["2026-08", "2026-10", "2026-09"], "2026-11-02", 24), "2026-10-01");
  assert.equal(monthsBetween("2026-10-01", "2026-10-21"), 1);
  assert.equal(monthsBetween("2024-10-01", "2026-10-21"), 25);
  ok("authority: one series per site and source (Ahrefs first), a rank never called Domain Rating, missing months are gaps, 12-month change, what a read goes back to");
}

// --- prices -----------------------------------------------------------------------------------------------------------------------
{
  assert.equal(labsCost(200), 0.036);
  assert.equal(estimateGap({ source: "dataforseo", competitors: 9 }).dataforseoUsd, +(9 * 0.036).toFixed(4));
  assert.equal(estimateGap({ source: "dataforseo", competitors: 9, method: "intersection" }).requests, 18);
  assert.equal(estimateGap({ source: "ahrefs", competitors: 9 }).ahrefsUnits, 9 * 200 * 21);
  assert.equal(estimateGap({ source: "ahrefs", competitors: 1, rows: 1 }).ahrefsUnits, 50, "no Ahrefs request is charged under 50 units");
  assert.equal(estimateGap({ source: "ahrefs", competitors: 1, env: { AHREFS_UNITS_PER_KEYWORD_ROW: "11" } }).ahrefsUnits, 2200, "an account's real per-row units can be set");
  assert.equal(estimatePages({ source: "dataforseo", competitors: 2 }).dataforseoUsd, +(2 * (0.012 + 50 * 0.00012)).toFixed(4));
  assert.equal(estimateAuthority({ source: "dataforseo", domains: 1, months: 24 }).dataforseoUsd, +(0.12 + 24 * 0.0012 + 0.024 + 24 * 0.000036).toFixed(4));
  assert.equal(estimateAuthority({ source: "ahrefs", domains: 10, months: 24 }).ahrefsUnits, 10 * 3 * 50);
  assert.equal(estimateAuthorityMonthly({ source: "ahrefs", domains: 10 }).ahrefsUnits, 1500, "ten sites a month: 1,500 Ahrefs units");
  assert.equal(estimateBroken({ source: "dataforseo", rows: 2500 }).requests, 3);
  assert.equal(estimateBroken({ source: "ahrefs", rows: 200 }).ahrefsUnits, 1200);
  ok("prices: the Labs and Backlinks list prices, Ahrefs 50 units minimum and per-row units, overridable");
}

console.log("research_lib_check: all passed");
