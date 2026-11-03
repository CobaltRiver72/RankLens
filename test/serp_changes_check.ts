// The SERP change log's rules (handoff items C and D): page types, the dominant type, daily diffs, day groups, the
// Competitors view (organic / maps / both) and "who moved when". Pure; no network, no vault.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/serp_changes_check.ts
import assert from "node:assert/strict";
import { classifyResult, typeMix, describeMix, pageTypeOfKind } from "../src/lib/serp/pageType";
import { diffMaps, diffOrganic, groupByDay, type DiffCheck } from "../src/lib/serp/changes";
import { brandMatch, buildCompetitorView } from "../src/lib/market/competitorsView";
import { buildTimeline } from "../src/lib/serp/timeline";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const org = (rows: [string, string?, string?][]) => rows.map(([domain, path = "/", title = domain], i) => ({ type: "organic", rankGroup: i + 1, domain, url: `https://${domain}${path}`, title }));
const check = (id: string, at: string, items: object[], itemTypes: string[] = ["organic"]): DiffCheck => ({ id, checkedAt: Date.parse(at), items: items as never, itemTypes, depth: 20 });

// --- page types -----------------------------------------------------------------------------
{
  const t = (domain: string, path = "/", title = "") => classifyResult({ domain, url: `https://${domain}${path}`, title });
  assert.equal(t("yelp.com", "/search?find_desc=detailing", "Top 10 Best Auto Detailing in Naples"), "directory");
  assert.equal(t("thumbtack.com", "/fl/naples/car-detailing/"), "directory");
  assert.equal(t("reddit.com", "/r/AutoDetailing/comments/abc/best_ceramic/"), "forum");
  assert.equal(t("bimmerpost.com", "/forums/showthread.php"), "forum");
  assert.equal(t("youtube.com", "/watch?v=1"), "forum");
  assert.equal(t("example-detail.com", "/blog/how-long-does-ceramic-coating-last/", "How long does ceramic coating last?"), "article");
  assert.equal(t("example-detail.com", "/2025/08/ceramic-coating-cost/"), "article");
  assert.equal(t("naplesdailynews.com", "/local/detailing"), "article", "a news site");
  assert.equal(t("wikipedia.org", "/wiki/Ceramic_coating"), "article");
  assert.equal(t("ceramicpro.com", "/"), "national");
  assert.equal(t("xpel.com", "/paint-protection-film"), "national");
  assert.equal(t("amazon.com", "/dp/B000"), "marketplace");
  assert.equal(t("sofreshsocleandetailers.com", "/ceramic-coating/", "Ceramic Coating Naples FL | So Fresh So Clean"), "service");
  assert.equal(t("rival.example", "/", "Rival Detailing"), "service", "a small business site is the default");
  assert.equal(t("rival.example", "/services/", "How to book"), "article", "a how-to title reads as an article");

  const dirs = org([["yelp.com", "/a"], ["angi.com", "/b"], ["thumbtack.com", "/c"], ["bbb.org", "/d"], ["mapquest.com", "/e"], ["rival.example"], ["b.example"], ["c.example", "/blog/x/"], ["d.example"], ["e.example"]]);
  const m = typeMix(dirs as never);
  assert.equal(m.dominant, "directory");
  assert.equal(m.counts.directory, 5);
  assert.equal(describeMix(m), "5 directories, 4 local business pages, 1 blog / news article");
  assert.equal(typeMix(org([["yelp.com"], ["angi.com"], ["a.example"], ["b.example"], ["c.example"], ["d.example"], ["e.example"], ["f.example"], ["g.example"], ["h.example"]]) as never).dominant, "service");
  assert.equal(typeMix(org([["yelp.com"], ["angi.com"], ["thumbtack.com"], ["a.example"], ["b.example"], ["c.example"], ["d.example", "/blog/z/"], ["e.example", "/blog/y/"], ["f.example", "/blog/x/"], ["ceramicpro.com"]]) as never).dominant, "mixed", "no type has 4 and more than any other: a tie is mixed, not a flip-flop");
  assert.equal(typeMix(org([["a.example"], ["b.example"]]) as never).dominant, "mixed", "fewer than 5 results: nothing to say");
  assert.equal(pageTypeOfKind("blogpost"), "article");
  assert.equal(pageTypeOfKind("location"), "service");
  assert.equal(pageTypeOfKind("weird"), null);
  ok("page types: directory, forum, article, national, marketplace, local business pages; the dominant type needs 4 and a clear lead");
}

// --- the daily diff: the user's own example -------------------------------------------------------
{
  const ctx = { project: "p", keyword: "boat detailing near me", location: "Naples,Florida,United States", device: "desktop", ownDomain: "client.example", targetType: "service" as const, targetUrl: "/marine-detailing/" };
  // Day 1: directories everywhere. Day 2: blogs and news.
  const day1 = check("c1", "2026-10-05T06:00:00Z", org([["yelp.com", "/a"], ["angi.com", "/b"], ["thumbtack.com", "/c"], ["bbb.org", "/d"], ["mapquest.com", "/e"], ["rival1.example"], ["client.example", "/marine-detailing/"], ["rival2.example"], ["c.example", "/blog/x/"], ["d.example"], ["z.example"]]), ["organic", "local_pack", "people_also_ask"]);
  const base = diffOrganic(null, day1, ctx);
  assert.deepEqual(base.map((e) => e.kind).sort(), ["baseline", "page-type-mismatch"], "the first look: a baseline, and the target page is a service page on a directory SERP");
  assert.match(base.find((e) => e.kind === "baseline")!.summary, /Top 10: 5 directories/);
  assert.match(base.find((e) => e.kind === "page-type-mismatch")!.summary, /mostly directories here \(5 of 10\), but the target page \(\/marine-detailing\/\) is built as a local business service page/);

  const day2 = check(
    "c2",
    "2026-10-06T06:00:00Z",
    org([["blog1.example", "/blog/a/"], ["blog2.example", "/blog/b/"], ["news1.example", "/news/c/"], ["blog3.example", "/guides/d/"], ["blog4.example", "/articles/e/"], ["rival1.example"], ["yelp.com", "/a"], ["rival2.example"], ["c.example", "/blog/x/"], ["d.example"], ["client.example", "/marine-detailing/"]]),
    ["organic", "people_also_ask", "video", "ai_overview"],
  );
  const d2 = diffOrganic(day1, day2, ctx);
  const kinds = d2.map((e) => e.kind);
  assert.ok(kinds.includes("page-type-change"), "directories → blog / news articles");
  const pt = d2.find((e) => e.kind === "page-type-change")!;
  assert.equal(pt.severity, "high");
  assert.equal(pt.day, "2026-10-06");
  assert.match(pt.summary, /changed from mostly directories \(5\) to mostly blog \/ news articles \(6\)/);
  assert.ok(!kinds.includes("page-type-mismatch"), "it was already a mismatch and was noted on day 1; the switch to articles doesn't match a service page either, but is the change above");
  assert.ok(d2.some((e) => e.kind === "organic-enter" && e.who === "blog1.example"));
  assert.ok(d2.some((e) => e.kind === "organic-leave" && e.who === "angi.com"), "angi.com left the top 10");
  assert.ok(d2.some((e) => e.kind === "organic-move" && e.who === "yelp.com" && /fell from #1 to #7/.test(e.summary)), "a move of 3 or more");
  const own = d2.find((e) => e.kind === "own-move")!;
  assert.match(own.summary, /You fell from #7 to #11/);
  assert.equal(own.severity, "high");
  assert.ok(d2.some((e) => e.kind === "feature-appear" && e.who === "ai_overview"));
  assert.ok(d2.some((e) => e.kind === "feature-appear" && e.who === "video"));
  assert.ok(d2.some((e) => e.kind === "feature-gone" && e.who === "local_pack"));
  assert.ok(!d2.some((e) => e.kind === "organic-move" && e.who === "rival1.example"), "a 0-place move is not a change");
  // The same pair twice makes the same changes (stable ids).
  assert.deepEqual(diffOrganic(day1, day2, ctx).map((e) => e.id), d2.map((e) => e.id));
  // A target page that matches the new consensus: a blog post on a blog SERP says nothing about a mismatch.
  const blogTarget = diffOrganic(day1, day2, { ...ctx, targetType: "article" });
  assert.ok(!blogTarget.some((e) => e.kind === "page-type-mismatch"));
  // A mismatch that STARTS: service SERP → article SERP with a service target.
  const svc = check("c0", "2026-10-04T06:00:00Z", org([["a.example"], ["b.example"], ["c.example"], ["d.example"], ["e.example"], ["f.example"], ["g.example"], ["client.example"], ["h.example"], ["i.example"]]));
  const flip = diffOrganic(svc, day2, ctx);
  assert.ok(flip.some((e) => e.kind === "page-type-mismatch"), "the SERP turned to articles and the target is a service page: the 'change the page layout' note");
  ok("the diff: entered, left, moved 3+, our own move, SERP features, directories → blogs, the target page no longer matching; stable ids");
}

// --- the map pack ---------------------------------------------------------------------------
{
  const maps = (rows: [string, string | undefined, string?][]) => rows.map(([title, domain, cid], i) => ({ type: "maps", rankGroup: i + 1, title, ...(domain ? { domain, url: `https://${domain}/` } : {}), ...(cid ? { cid } : {}) }));
  const ctx = { project: "p", keyword: "k", ownDomain: "client.example", ownNames: ["So Fresh So Clean Detailers"] };
  const a = check("m1", "2026-10-05T06:00:00Z", maps([["Rival One", "rival1.example"], ["So Fresh So Clean Detailers", undefined, "9"], ["Garage Guy", undefined, "c1"], ["Rival Two", "rival2.example"], ["B", "b.example"], ["C", "c.example"], ["D", "d.example"], ["E", "e.example"], ["F", "f.example"], ["G", "g.example"], ["Late", "late.example"]]));
  const b = check("m2", "2026-10-06T06:00:00Z", maps([["Rival Two", "rival2.example"], ["Newcomer", undefined, "c9"], ["Rival One", "rival1.example"], ["B", "b.example"], ["C", "c.example"], ["D", "d.example"], ["Garage Guy", undefined, "c1"], ["So Fresh So Clean Detailers", undefined, "9"], ["F", "f.example"], ["G", "g.example"], ["E", "e.example"]]));
  const ev = diffMaps(a, b, ctx);
  assert.ok(ev.some((e) => e.kind === "maps-enter" && e.who === "Newcomer"), "a business with no website entering the top 10");
  assert.ok(ev.some((e) => e.kind === "maps-move" && e.who === "Garage Guy" && /fell on Google Maps from #3 to #7/.test(e.summary)));
  assert.ok(ev.some((e) => e.kind === "maps-move" && e.who === "Rival Two" && /rose/.test(e.summary)), "#4 → #1");
  const mine = ev.find((e) => e.kind === "own-maps-move")!;
  assert.match(mine.summary, /You fell on Google Maps from #2 to #8/, "our own listing, found by its name (no website)");
  assert.ok(diffMaps(null, b, ctx).length === 0);
  ok("the map pack: entered, left, moved 3+, and our own listing found by name when it has no website");
}

// --- day groups: one event for a Google update -----------------------------------------------
{
  const e = (day: string, keyword: string, kind: "organic-move" | "feature-appear", n = 1) => ({ id: `${day}${keyword}${kind}${n}`, project: "p", keyword, kind, severity: "normal" as const, at: Date.parse(`${day}T06:00:00Z`), day, checkId: "c", summary: "x" });
  const events = [e("2026-10-06", "a", "organic-move"), e("2026-10-06", "b", "organic-move"), e("2026-10-06", "c", "organic-move"), e("2026-10-07", "a", "organic-move"), e("2026-10-07", "b", "feature-appear")];
  const g = groupByDay(events, new Map([["2026-10-06", 5], ["2026-10-07", 5]]));
  assert.deepEqual(g.map((x) => x.day), ["2026-10-07", "2026-10-06"], "newest first");
  assert.equal(g[1].probableUpdate, true, "3 of 5 keywords moved on the same day: it looks like a Google update");
  assert.equal(g[0].probableUpdate, false, "one keyword moving is just a move; a SERP feature alone is not an update");
  assert.equal(g[1].id, "day|p|2026-10-06");
  assert.equal(groupByDay(events.slice(0, 3), new Map([["2026-10-06", 16]]))[0].probableUpdate, false, "3 of 16 is not an update");
  ok("a day is one event: probable Google update when at least 3 keywords and half of those checked moved");
}

// --- the Competitors view and who moved when -----------------------------------------------
{
  assert.equal(brandMatch("So Fresh So Clean Detailers", "sofreshsocleandetailers.com"), true);
  assert.equal(brandMatch("Ceramic Pro Naples", "ceramicpronaples.com"), true);
  assert.equal(brandMatch("Naples Auto Detailing", "naplesautodetailing.com"), false, "mostly generic words: not confident");
  assert.equal(brandMatch("Garage Guy", "garagelife.com"), false);
  const organic = [
    { keyword: "k1", checkedAt: 2, items: org([["rival1.example"], ["yelp.com"], ["client.example"], ["solo-organic.example"], ["detailersofnaples.com"]]) },
    { keyword: "k2", checkedAt: 2, items: org([["rival1.example"], ["client.example"], ["detailersofnaples.com"]]) },
    { keyword: "k1", checkedAt: 1, items: org([["old-only.example"]]) },
  ];
  const maps = [
    { keyword: "k1", checkedAt: 2, items: [{ type: "maps", rankGroup: 1, title: "Rival One", domain: "rival1.example", cid: "1" }, { type: "maps", rankGroup: 2, title: "Detailers of Naples", cid: "2" }, { type: "maps", rankGroup: 3, title: "Garage Guy", cid: "3" }, { type: "maps", rankGroup: 4, title: "So Fresh So Clean Detailers", cid: "4" }] },
    { keyword: "k2", checkedAt: 2, items: [{ type: "maps", rankGroup: 2, title: "Rival One", domain: "rival1.example", cid: "1" }] },
  ];
  const v = buildCompetitorView({ organic: organic as never, maps: maps as never, ownDomain: "https://www.client.example/", ownNames: ["So Fresh So Clean Detailers"] });
  assert.deepEqual(v.keywords, ["k1", "k2"]);
  assert.deepEqual(v.own, [{ keyword: "k1", organic: 3, maps: 4 }, { keyword: "k2", organic: 2, maps: null }], "our own organic and map positions, our listing found by its name");
  assert.deepEqual(v.both.map((r) => r.domain), ["rival1.example", "detailersofnaples.com"], "in both: main competitors, most keywords first");
  const rival = v.both[0];
  assert.deepEqual(rival.keywords, [{ keyword: "k1", organic: 1, maps: 1 }, { keyword: "k2", organic: 1, maps: 2 }]);
  assert.equal(rival.matchedBy, "website");
  const dn = v.both[1];
  assert.equal(dn.matchedBy, "name", "a listing with no website matched to the domain by its name");
  assert.deepEqual(dn.keywords.find((k) => k.keyword === "k1"), { keyword: "k1", organic: 5, maps: 2 });
  assert.deepEqual(v.organicOnly.map((r) => r.domain), ["solo-organic.example", "yelp.com"], "organic only: real businesses before directories");
  assert.deepEqual(v.mapsOnly.map((r) => [r.name, r.key]), [["Garage Guy", "cid:3"]], "no website, no match: maps-only, kept by its cid");
  assert.ok(!v.organicOnly.some((r) => r.domain === "old-only.example"), "only the newest check per keyword");

  const tl = buildTimeline(
    [
      { keyword: "k1", checkedAt: Date.parse("2026-10-05T06:00:00Z"), items: org([["rival1.example"], ["client.example"], ["a.example"]]) as never },
      { keyword: "k1", checkedAt: Date.parse("2026-10-06T06:00:00Z"), items: org([["a.example"], ["rival1.example"], ["client.example"]]) as never },
      { keyword: "k1", checkedAt: Date.parse("2026-10-06T18:00:00Z"), items: org([["a.example"], ["client.example"], ["rival1.example"]]) as never },
      { keyword: "k2", checkedAt: Date.parse("2026-10-06T06:00:00Z"), items: org([["z.example"]]) as never },
    ],
    { kind: "organic", ownDomain: "client.example", keyword: "k1", chosen: ["a.example"] },
  );
  assert.deepEqual(tl.dates, ["2026-10-05", "2026-10-06"]);
  assert.equal(tl.rows[0].own, true, "the client's row is on top");
  assert.deepEqual(tl.rows[0].cells, [2, 2], "the day's latest check");
  assert.deepEqual(tl.rows[1].key, "a.example", "a chosen competitor next");
  assert.deepEqual(tl.rows.find((r) => r.key === "rival1.example")!.cells, [1, 3]);
  assert.equal(tl.rows.find((r) => r.key === "rival1.example")!.moves, 1);
  assert.ok(!tl.rows.some((r) => r.key === "z.example"), "another keyword's results stay out when one keyword is chosen");
  const all = buildTimeline([{ keyword: "k1", checkedAt: 5, items: org([["x.example"]]) as never }, { keyword: "k2", checkedAt: 5, items: org([["a.example"], ["x.example"]]) as never }], { kind: "organic", keyword: null });
  assert.equal(all.rows.find((r) => r.key === "x.example")!.cells[0], 1, "all keywords: each one's best position");
  ok("Competitors view: organic / maps / both, matched by website or by name, our own positions; who moved when by date");
}

// --- a change of read depth is not a ranking move (2026-11-03: Check deeper / adaptive depth wrote "You entered the results at #34") ----------------
{
  const ctx = { project: "p", keyword: "k", location: "Naples,Florida,United States", device: "desktop", ownDomain: "client.example", targetType: null };
  const rows = (n: number, ownAt?: number) => org(Array.from({ length: n }, (_, i) => [i + 1 === ownAt ? "client.example" : `r${i}.example`] as [string]));
  const shallow = { ...check("s", "2026-10-05T06:00:00Z", rows(20)), depth: 20 }; // not in the top 20
  const deep = { ...check("d", "2026-10-06T06:00:00Z", rows(100, 34)), depth: 100 }; // #34 in the top 100
  assert.ok(!diffOrganic(shallow, deep, ctx).some((e) => e.kind === "own-move"), "found at #34 by a deeper read of the same page: nothing moved");
  assert.ok(!diffOrganic(deep, { ...shallow, id: "s2", checkedAt: deep.checkedAt + 86_400_000 }, ctx).some((e) => e.kind === "own-move"), "and a shallower read after it does not 'drop out'");
  const real = { ...check("r", "2026-10-06T06:00:00Z", rows(100, 12)), depth: 100 };
  assert.equal(diffOrganic(shallow, real, ctx).filter((e) => e.kind === "own-move").length, 1, "found at #12, inside what both read: a real entry");
  ok("a deeper or shallower read is not a ranking move; a position inside both reads still is");
}

console.log("serp_changes_check: all passed");
