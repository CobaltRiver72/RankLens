// Competitors' backlinks merged across tools (docs/BACKLINKS-PLAN.md §4.1–4.3, §4.5), end to end over a real throwaway server: the market
// store seeded with several tools for the same competitors, the client's own links and spam marks in the vault, a real MCP client. Checks the
// merge (one link, two tools, earliest first seen, lost only when every tool says lost), totals counted once, spam hidden / shown with its
// reason, the filters, sort and paging, the link gap (notToClient), all competitors vs one, the imports list, the plain call unchanged, the
// competitor-list helper and the MCP modes. Also times a 20,000-row fixture. Nothing real; nothing can spend.
// Run: node test/competitor_links_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { P, PAGE, RIVAL2_PAGE, RIVAL_PAGE, vaultBase } from "./lib/gapFixture.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { competitorsOf, competitorsToPull } from "../src/lib/market/pullSchedule.ts";
import { buildSpamContext, competitorSpamReason } from "../src/lib/market/spam.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const now = Date.now();
const RECENT = iso(now - 10 * DAY);
const RIVAL_HOME = "https://rival.invalid/";
const LISTED_ONLY = "listed-only.example";

// --- the fixture -------------------------------------------------------------------------------------------------------------------------
function seed(dir) {
  return openMarketStore(path.join(dir, "market", "market.sqlite")).then(({ store }) => {
    const imp = (id, competitor, tool, report, asOf, ageDays, source, rows) => {
      store.beginImport({ id, project: P.id, competitor, tool, report, fileName: source === "file" ? `${id}.csv` : null, asOf, source, now: now - ageDays * DAY });
      store.addLinkRows(id, rows);
      store.commitImport(id);
    };
    const l = (src, target, anchor, o = {}) => ({ sourceUrl: src, sourceDomain: new URL(src.startsWith("http") ? src : `https://${src}`).hostname.replace(/^www\./, ""), targetUrl: target, anchor, nofollow: false, ...o });
    imp("a1", "rival.invalid", "ahrefs", "backlinks", "2026-10-01", 5, "file", [
      l("https://news-a.example/story", RIVAL_PAGE, "Rival Detailing", { domainRating: 60, firstSeen: "2026-01-10" }),
      l("https://blog-b.example/p", RIVAL_PAGE, "ceramic coating naples", { nofollow: true, domainRating: 20, firstSeen: "2026-03-01", lost: true }),
      l("https://fresh.example/post", RIVAL_HOME, "https://rival.invalid", { domainRating: 45, firstSeen: RECENT }),
      l("https://spam-c.example/p", RIVAL_PAGE, "cheap seo", { domainRating: 3 }),
      // one page linking to the same target twice (a text link and a logo): two links
      l("https://news-a.example/story2", RIVAL_PAGE, "Rival", { domainRating: 60 }),
      l("https://news-a.example/story2", RIVAL_PAGE, "Rival Detailing logo", { domainRating: 60 }),
      l("https://seo-backlinks-pro.shop/x", RIVAL_HOME, "x", { domainRating: 8 }),
    ]);
    imp("d0", "rival.invalid", "dataforseo", "backlinks", "2026-09-01", 40, "api", [l("https://old-only.example/o", RIVAL_PAGE, "old", { domainRating: 10 })]);
    imp("d1", "rival.invalid", "dataforseo", "backlinks", "2026-10-10", 3, "api", [
      // the same link as a1's first, written another way (scheme, www., a tracking parameter), found earlier, no anchor
      l("http://www.news-a.example/story?utm_source=x", RIVAL_PAGE, "", { domainRating: 62, rank: 500, spamScore: 10, domainTraffic: 100, firstSeen: "2026-01-05", lastSeen: "2026-10-09", pageRank: 400, placement: "article" }),
      l("https://blog-b.example/p", RIVAL_PAGE, "ceramic coating naples", { nofollow: true, domainRating: 22, firstSeen: "2026-03-02", lost: true }),
      l("https://fresh.example/post", RIVAL_HOME, "https://rival.invalid", { domainRating: 45, firstSeen: RECENT, lost: true }),
      l("https://spam-c.example/p", RIVAL_PAGE, "cheap seo", { domainRating: 3, spamScore: 80 }),
      l("https://news-a.example/story2", RIVAL_PAGE, "Rival", { domainRating: 60 }),
      l("https://news-a.example/story2", RIVAL_PAGE, "Rival Detailing logo", { domainRating: 60 }),
      l("https://unique.example/x", RIVAL_PAGE, "Rival Detailing Naples", { domainRating: 30, firstSeen: iso(now - 200 * DAY) }),
      l("https://api-flag.example/y", RIVAL_PAGE, "naples", { domainRating: 12, spamScore: 80 }),
    ]);
    imp("s1", "rival.invalid", "semrush", "refdomains", "2026-10-12", 2, "file", [
      { sourceDomain: "news-a.example", linkCount: 3, domainRating: 61 },
      { sourceDomain: "refonly.example", linkCount: 2, domainRating: 33, firstSeen: "2026-04-01" },
    ]);
    imp("a2", "rival2.invalid", "ahrefs", "backlinks", "2026-10-02", 4, "file", [
      l("https://news-a.example/x", RIVAL2_PAGE, "Rival2", { domainRating: 60, firstSeen: "2026-01-05" }),
      l("https://shared.example/z", RIVAL2_PAGE, "ceramic coating naples", { domainRating: 41, firstSeen: "2026-03-05" }),
      l("https://spam-c.example/q", RIVAL2_PAGE, "cheap seo", { domainRating: 3 }),
      l("https://seo-backlinks-pro.shop/z", RIVAL2_PAGE, "z", { domainRating: 8 }),
    ]);
    store.close();
  });
}

const srv = await startThrowawayServer({ beforeStart: seed });
const tmpDirs = [];
try {
  const vault = vaultBase();
  vault.project = [{ ...P, competitorDomains: [`https://www.${LISTED_ONLY}/`, "rival.invalid"] }, vault.project[1]];
  assert.equal((await srv.putVault(vault)).status, 200);
  const get = (q) => srv.app("GET", `/api/market/backlinks/${q}`);
  const links = async (q = "") => {
    const r = await get(`links?client=${P.id}&merge=1&${q}`);
    assert.equal(r.status, 200, `${q}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const keyOf = (x) => `${x.competitor}|${x.sourceUrl}|${x.targetUrl}|${x.anchor}`;

  // --- the merge ---------------------------------------------------------------------------------------------------------------------------
  const rival = await links("competitor=rival.invalid&includeSpam=1&limit=1000");
  assert.equal(rival.mode, "merged");
  assert.equal(rival.competitor, "rival.invalid");
  // 9 page-level links (the story link once, story2 twice, blog-b, fresh, spam-c, seo-backlinks-pro, unique, api-flag) + refonly.example, a site only the referring-domains report knows
  assert.equal(rival.total, 10);
  assert.equal(rival.items.length, 10);
  assert.ok(!rival.items.some((x) => x.sourceDomain === "old-only.example"), "an older pull of the same tool is history, never counted");
  const story = rival.items.find((x) => /news-a\.example\/story(\?|$)/.test(x.sourceUrl));
  assert.deepEqual(story.tools, [{ tool: "ahrefs", asOf: "2026-10-01" }, { tool: "dataforseo", asOf: "2026-10-10" }], "the same link from Ahrefs and DataForSEO is ONE link with two tools (the URLs differ in scheme, www. and a tracking parameter)");
  assert.equal(rival.items.filter((x) => /news-a\.example\/story/.test(x.sourceUrl)).length, 3, "story once, story2 twice (two anchors on one page stay two links)");
  assert.equal(story.firstSeen, "2026-01-05", "the earliest first-seen of any tool");
  assert.equal(story.lastSeen, "2026-10-09", "the latest last-seen");
  assert.equal(story.anchor, "Rival Detailing", "an empty anchor is filled from the tool that has one");
  assert.deepEqual([story.dr, story.traffic, story.rank, story.spamScore, story.pageRank, story.placement], [62, 100, 500, 10, 400, "article"], "the best DR / traffic / rank / spam any tool gave");
  assert.equal(story.lost, false);
  assert.equal(story.nofollow, false);
  assert.equal(story.clientHasLink, true, "the client has its own link from news-a.example");
  assert.deepEqual(story.spam, { is: false, reason: null });
  const blogB = rival.items.find((x) => x.sourceDomain === "blog-b.example");
  assert.equal(blogB.lost, true, "lost when every tool says lost");
  assert.equal(blogB.nofollow, true);
  assert.equal(blogB.firstSeen, "2026-03-01");
  assert.equal(blogB.clientHasLink, false);
  assert.equal(rival.items.find((x) => x.sourceDomain === "fresh.example").lost, false, "one tool still sees it: not lost");
  const refonly = rival.items.find((x) => x.sourceDomain === "refonly.example");
  assert.deepEqual([refonly.sourceUrl, refonly.siteOnly, refonly.linksFromSite, refonly.dr, refonly.tools.map((t) => t.tool)], [null, true, 2, 33, ["semrush"]], "a referring-domains report adds the site, with no page");
  assert.ok(!rival.items.some((x) => x.sourceDomain === "news-a.example" && x.siteOnly), "…but not a second row for a site that already has page-level links");
  ok("merge: Ahrefs + DataForSEO = one link with two tools; earliest first seen, latest last seen, best DR / traffic / rank / spam, lost only when every tool says lost; two anchors on one page stay two links; a refdomains-only site added once; an older pull is history");

  // --- totals counted once -----------------------------------------------------------------------------------------------------------------
  const sums = (await get(`summary?client=${P.id}`)).body.competitors;
  const sRival = sums.find((c) => c.competitor === "rival.invalid");
  assert.equal(sRival.links, 9, "9 links, not the 15 rows the three links imports hold");
  assert.equal(sRival.referringDomains, 8, "linking sites, each once (old-only.example is history)");
  assert.equal(sRival.dofollowShare, 0.889, "8 of the 9 links are dofollow");
  assert.deepEqual(sRival.tools.map((t) => [t.tool, t.asOf, t.rows]), [["ahrefs", "2026-10-01", 7], ["dataforseo", "2026-10-10", 8], ["semrush", "2026-10-12", 2]], "which tools, when, and their rows");
  assert.equal(sRival.imports.length, 3, "the import list is as before (the current imports)");
  assert.deepEqual(Object.keys(sRival).sort(), ["competitor", "dofollowShare", "imports", "links", "referringDomains", "tools"], "same field names, plus tools");
  assert.equal(sums.find((c) => c.competitor === "rival2.invalid").links, 4);
  const domains = (await get(`domains?client=${P.id}&limit=20000`)).body.domains;
  const newsA = domains.find((d) => d.domain === "news-a.example");
  assert.equal(newsA.competitors.find((c) => c.domain === "rival.invalid").links, 3, "domains: news-a links to rival 3 times, not 5");
  assert.equal(newsA.competitors.find((c) => c.domain === "rival.invalid").dofollow, 3);
  assert.equal(newsA.dr, 62);
  ok("totals: a link two tools found counts once (9 links, 8 sites; DataForSEO + Ahrefs + Semrush rows 15 + 2); per-site link counts too; field names kept, tools added");

  // --- spam hidden and shown, with reasons -------------------------------------------------------------------------------------------------
  const clean = await links("competitor=rival.invalid&limit=1000");
  assert.equal(clean.includeSpam, false);
  assert.equal(clean.hiddenSpam, 3, "spam-c (marked spam), seo-backlinks-pro.shop (throwaway SEO name), api-flag (the API says 80)");
  assert.equal(clean.total, 7);
  assert.ok(clean.items.every((x) => !x.spam.is));
  assert.deepEqual((await links("competitor=rival.invalid&limit=1000&includeSpam=0")).total, 7, "includeSpam=0 says it outright");
  const reasons = Object.fromEntries(rival.items.filter((x) => x.spam.is).map((x) => [x.sourceDomain, [x.spam.reason, x.spam.label]]));
  assert.deepEqual(reasons, { "spam-c.example": ["override", "you marked it spam"], "seo-backlinks-pro.shop": ["seo-spam", "SEO-sales anchor, site-checker or throwaway domain"], "api-flag.example": ["source", "the export / API flagged it"] });
  assert.equal(rival.hiddenSpam, 0, "with spam shown, nothing is hidden");
  assert.equal(rival.spamInList, 3);
  const spamOnly = await links("competitor=rival.invalid&spamOnly=1");
  assert.deepEqual(spamOnly.items.map((x) => x.sourceDomain).sort(), ["api-flag.example", "seo-backlinks-pro.shop", "spam-c.example"]);
  ok("spam: hidden by default with the count, shown on request with its reason (the owner's mark, a throwaway SEO name, the API's score), or only the spam");

  // --- all competitors combined vs one -----------------------------------------------------------------------------------------------------
  const all = await links("includeSpam=1&limit=1000");
  assert.equal(all.competitor, "all");
  assert.equal(all.total, 14, "10 of rival + 4 of rival2");
  assert.deepEqual([...new Set(all.items.map((x) => x.competitor))].sort(), ["rival.invalid", "rival2.invalid"], "a Competitor on every link");
  assert.equal((await links("competitor=all&includeSpam=1&limit=1000")).total, 14, "competitor=all is the same as leaving it out");
  const rival2 = await links("competitor=rival2.invalid&includeSpam=1");
  assert.equal(rival2.total, 4);
  assert.ok(rival2.items.every((x) => x.competitor === "rival2.invalid"));
  assert.deepEqual(all.competitors.map((c) => [c.competitor, c.listed, c.hasData]), [[LISTED_ONLY, true, false], ["rival.invalid", true, true], ["rival2.invalid", true, true]], "the competitor list used: the owner's chosen ∪ the ones on keywords; listed-only has no links yet");
  assert.deepEqual(all.competitors.find((c) => c.competitor === "rival.invalid").tools.map((t) => t.tool), ["ahrefs", "dataforseo", "semrush"]);
  const none = await links(`competitor=${LISTED_ONLY}`);
  assert.deepEqual([none.total, none.items.length], [0, 0], "a competitor with no links is an empty list, not an error");
  const unknown = await links("competitor=nobody.example");
  assert.equal(unknown.total, 0);
  assert.deepEqual(unknown.competitors.find((c) => c.competitor === "nobody.example"), { competitor: "nobody.example", listed: false, hasData: false, tools: [] });
  assert.equal(all.hiddenSpam, 0);
  assert.equal((await links("limit=1000")).hiddenSpam, 5, "spam-c ×2, seo-backlinks-pro ×2, api-flag");
  ok("one combined list of every competitor (with whose link each is) vs one competitor; a competitor with no links answers empty; the list used is returned");

  // --- filters, sort and paging ------------------------------------------------------------------------------------------------------------
  const f = async (q) => (await links(`includeSpam=1&limit=1000&${q}`)).items;
  assert.deepEqual([...new Set((await f("tool=semrush")).map((x) => x.sourceDomain))], ["refonly.example"], "tool: only what that tool found");
  assert.ok((await f("tool=ahrefs")).every((x) => x.tools.some((t) => t.tool === "ahrefs")));
  assert.equal((await f("tool=ahrefs")).length, 7 + 4, "ahrefs: rival's 7 links (the story link once, story2 twice, …) and rival2's 4");
  assert.deepEqual((await f("followed=0")).map((x) => x.sourceDomain), ["blog-b.example"], "nofollow only (rows with no rel are left out either way)");
  assert.ok((await f("followed=1")).every((x) => x.nofollow === false));
  assert.deepEqual((await f("minDr=60")).map((x) => x.sourceDomain).sort(), ["news-a.example", "news-a.example", "news-a.example", "news-a.example"]);
  assert.deepEqual((await f("minDr=25&maxDr=45")).map((x) => x.sourceDomain).sort(), ["fresh.example", "refonly.example", "shared.example", "unique.example"]);
  assert.deepEqual((await f("target=ceramic-coating")).map((x) => x.competitor).filter((c, i, a) => a.indexOf(c) === i), ["rival.invalid"], "target: the competitor page contains the text");
  assert.equal((await f("target=" + encodeURIComponent("rival2.invalid"))).length, 4);
  assert.deepEqual((await f("newDays=30")).map((x) => x.sourceDomain), ["fresh.example"], "first seen in the last 30 days (links with no first seen are not new)");
  assert.deepEqual([...new Set((await f("newDays=36500")).map((x) => x.sourceDomain))].sort(), ["blog-b.example", "fresh.example", "news-a.example", "refonly.example", "shared.example", "unique.example"], "a wide window keeps every link that has a first-seen date");
  assert.deepEqual((await f("lost=1")).map((x) => x.sourceDomain), ["blog-b.example"]);
  assert.ok((await f("lost=0")).every((x) => !x.lost) && (await f("lost=0")).length === 13);
  ok("filters: tool, followed, DR range, target page, new in N days, lost");

  const gap = await f("notToClient=1");
  assert.ok(gap.every((x) => x.clientHasLink === false), "notToClient: links from sites the client has no link from");
  assert.ok(!gap.some((x) => x.sourceDomain === "news-a.example"));
  assert.equal(gap.length, 14 - 4, "the client's own news-a.example is out: 3 rival links + 1 rival2");
  assert.equal((await f("notToClient=1&competitor=rival2.invalid")).length, 3);
  ok("notToClient: the link gap (sites the client has no link from), also for one competitor");

  const sorted = async (q) => (await links(`includeSpam=1&limit=1000&${q}`)).items;
  const nonNull = (a, k) => a.map((x) => x[k]).filter((v) => v != null);
  const desc = nonNull(await sorted("sort=dr"), "dr");
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a), "dr, highest first by default");
  const asc = nonNull(await sorted("sort=dr&dir=asc"), "dr");
  assert.deepEqual(asc, [...asc].sort((a, b) => a - b));
  const firsts = nonNull(await sorted("sort=firstSeen&dir=asc"), "firstSeen");
  assert.deepEqual(firsts, [...firsts].sort());
  assert.equal(firsts[0], "2026-01-05");
  const anchors = (await sorted("sort=anchor")).map((x) => x.anchor.toLowerCase()).filter(Boolean);
  assert.deepEqual(anchors, [...anchors].sort(), "anchor, A to Z by default");
  const bySiteLinks = (await sorted("sort=links")).map((x) => x.siteLinks);
  assert.deepEqual(bySiteLinks, [...bySiteLinks].sort((a, b) => b - a), "links: the sites with the most links first");
  const whole = (await sorted("sort=dr")).map(keyOf);
  const paged = [];
  let cursor = null;
  let pages = 0;
  do {
    const pg = await links(`includeSpam=1&sort=dr&limit=4${cursor ? `&cursor=${cursor}` : ""}`);
    assert.equal(pg.total, 14);
    paged.push(...pg.items.map(keyOf));
    cursor = pg.nextCursor;
    pages++;
  } while (cursor);
  assert.equal(pages, 4, "14 links, 4 a page");
  assert.deepEqual(paged, whole, "pages in order, no link twice, none missing");
  assert.equal((await get(`links?client=${P.id}&limit=5000&includeSpam=1`)).body.items.length, 14);
  assert.equal((await get(`links?client=${P.id}&limit=0&includeSpam=1`)).body.items.length, 1, "a limit under 1 is 1; the most is 1000");
  const dflt = await links("includeSpam=1");
  assert.equal(dflt.items.length, 14, "limit defaults to 200");
  ok("sort (dr, first seen, anchor, links; either way) and paging by cursor: in order, nothing twice or missing");

  for (const bad of ["view=nope", "sort=nope", "dir=up", "cursor=garbage", "minDr=abc", "followed=maybe", "merge=0&view=links"]) {
    const r = await get(`links?client=${P.id}&competitor=rival.invalid&${bad}`);
    assert.equal(r.status, 400, bad);
    assert.equal(r.body.ok, false);
  }
  assert.equal((await get("links?competitor=rival.invalid&view=sites")).status, 400, "a client is needed");
  assert.equal((await srv.app("GET", `/api/market/backlinks/links?client=${P.id}`)).status, 200);
  const signedOut = await fetch(`${srv.base}/api/market/backlinks/links?client=${P.id}`);
  assert.equal(signedOut.status, 401, "signed-in only");
  ok("bad parameters are a 400, a client is required, signed out is a 401");

  // --- sites -------------------------------------------------------------------------------------------------------------------------------
  const sites = await links("view=sites&includeSpam=1&limit=1000");
  assert.equal(sites.view, "sites");
  const sNews = sites.items.find((s) => s.sourceDomain === "news-a.example");
  assert.equal(sNews.links, 4, "3 links to rival (story, story2 ×2) + 1 to rival2");
  assert.equal(sNews.followed, 4);
  assert.equal(sNews.bestDr, 62);
  assert.deepEqual(sNews.competitors, [{ competitor: "rival.invalid", links: 3 }, { competitor: "rival2.invalid", links: 1 }]);
  assert.equal(sNews.competitorsLinked, 2);
  assert.deepEqual(sNews.tools.map((t) => t.tool), ["ahrefs", "dataforseo", "semrush"], "semrush has the site as a referring domain: it shows on the site");
  assert.equal(sNews.firstSeen, "2026-01-05");
  assert.equal(sNews.clientHasLink, true);
  assert.deepEqual(sNews.targets.map((t) => t.url).sort(), [RIVAL2_PAGE, RIVAL_PAGE].sort());
  assert.ok(sNews.anchors.length >= 3 && sNews.anchors[0].links >= 1);
  assert.equal(sNews.targetCount, 2);
  if (process.env.SHOW_SAMPLES) console.log("SAMPLE LINK", JSON.stringify(story), "\nSAMPLE SITE", JSON.stringify(sNews));
  assert.equal(sites.total, sites.items.length);
  assert.equal(sites.total, 9, "news-a, blog-b, fresh, spam-c, seo-backlinks-pro, unique, api-flag, refonly, shared");
  assert.equal((await links("view=sites&limit=1000")).hiddenSpam, 3, "spam sites hidden by default: spam-c, seo-backlinks-pro, api-flag");
  assert.equal((await links("view=sites&limit=1000")).total, 6);
  const sSpam = await links("view=sites&spamOnly=1&sort=links");
  assert.deepEqual(sSpam.items.map((s) => [s.sourceDomain, s.spam.reason, s.competitorsLinked]).sort(), [["api-flag.example", "source", 1], ["seo-backlinks-pro.shop", "seo-spam", 2], ["spam-c.example", "override", 2]]);
  assert.deepEqual(sSpam.spamSitesByCompetitor, { "rival.invalid": 3, "rival2.invalid": 2 }, "spam sites per competitor");
  assert.deepEqual(sSpam.spamSitesByReason, { override: 1, "seo-spam": 1, source: 1 });
  assert.deepEqual((await links("view=sites&notToClient=1&includeSpam=1&limit=1000")).items.map((s) => s.clientHasLink), Array(8).fill(false));
  assert.deepEqual((await links("view=sites&competitor=rival2.invalid&includeSpam=1")).items.map((s) => s.sourceDomain).sort(), ["news-a.example", "seo-backlinks-pro.shop", "shared.example", "spam-c.example"]);
  ok("sites: one row per linking site with links, followed, best DR, anchors, targets, competitors linked, tools, whether the client has it, spam reason; spam sites per competitor and by reason");

  // --- imports -----------------------------------------------------------------------------------------------------------------------------
  const imps = (await get(`imports?client=${P.id}`)).body.imports;
  assert.deepEqual(imps.map((i) => i.id), ["s1", "d1", "a2", "a1", "d0"], "newest first");
  assert.deepEqual(imps.find((i) => i.id === "d1"), { id: "d1", competitor: "rival.invalid", tool: "dataforseo", report: "backlinks", rows: 8, asOf: "2026-10-10", at: imps.find((i) => i.id === "d1").at, source: "api", fileName: null, current: true });
  assert.equal(imps.find((i) => i.id === "d0").current, false, "the older DataForSEO pull is history, still listed");
  assert.equal(imps.find((i) => i.id === "a1").fileName, "a1.csv");
  assert.deepEqual((await get(`imports?client=${P.id}&competitor=rival2.invalid`)).body.imports.map((i) => i.id), ["a2"]);
  assert.equal((await get("imports")).status, 400);
  assert.equal((await srv.app("POST", `/api/market/backlinks/imports?client=${P.id}`)).status, 404, "read-only");
  ok("imports: every competitor import, newest first, tool / report / rows / date / file or API, which are current; read-only");

  // --- the plain call, as before -----------------------------------------------------------------------------------------------------------
  const plain = (await get(`links?client=${P.id}&competitor=rival.invalid`)).body;
  assert.deepEqual(Object.keys(plain).sort(), ["links", "ok"], "no new keys on the plain call");
  assert.equal(plain.links.length, 15, "one row per import, as before: a link two tools found is two rows");
  assert.deepEqual(new Set(plain.links.map((x) => x.tool)), new Set(["ahrefs", "dataforseo"]), "each row now says its tool (additive)");
  assert.deepEqual(plain.links.find((x) => x.sourceDomain === "unique.example"), { sourceDomain: "unique.example", sourceUrl: "https://unique.example/x", targetUrl: RIVAL_PAGE, anchor: "Rival Detailing Naples", nofollow: false, linkType: null, dr: 30, traffic: null, rank: null, spamScore: null, tool: "dataforseo", firstSeen: iso(now - 200 * DAY), lastSeen: null, lost: false, pageRank: null, placement: null });
  assert.equal((await get(`links?client=${P.id}&competitor=${encodeURIComponent("https://www.Rival.invalid/")}`)).body.links.length, 15);
  assert.equal((await get(`links?client=${P.id}&competitor=rival.invalid&limit=3`)).body.links.length, 3);
  ok("the plain call (competitor only) answers as before: one row per import, same keys; each row now also carries its tool, traffic, rank, spam score");

  // --- the competitor list helper ----------------------------------------------------------------------------------------------------------
  const kws = [
    { projectId: "p", status: "active", competitors: [{ domain: "https://www.B.com/" }, { domain: "a.com" }] },
    { projectId: "p", status: "archived", competitors: [{ domain: "archived.com" }] },
    { projectId: "other", competitors: [{ domain: "other.com" }] },
    { projectId: "p", competitors: [{ domain: "a.com" }] },
  ];
  assert.deepEqual(competitorsToPull("p", kws), ["a.com", "b.com"]);
  assert.deepEqual(competitorsOf({ id: "p", competitorDomains: ["C.com", "https://www.b.com/path", "", "  "] }, kws), ["a.com", "b.com", "c.com"], "chosen ∪ keyword competitors, bare domains, once each, sorted");
  assert.deepEqual(competitorsOf({ id: "p" }, []), []);
  assert.deepEqual(competitorsOf({ id: "p", competitorDomains: null }, kws), ["a.com", "b.com"]);
  ok("competitor list helper: project.competitorDomains ∪ the active keywords' competitors, bare domains, deduped; the scheduler, the pull cost and the app read it");

  // --- the MCP -----------------------------------------------------------------------------------------------------------------------------
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "throwaway check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "competitor-links-check", version: "1" });
  await client.connect(b);
  const call = async (name, args) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };
  const toolNames = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(toolNames.includes("competitor_spam") && toolNames.includes("competitor_backlinks"));
  const summary = await call("competitor_backlinks", { project: P.id });
  assert.equal(summary.competitors.find((c) => c.competitor === "rival.invalid").links, 8, "the summary mode counts each link once, without spam: news-a 3 + blog-b + fresh + unique, and refonly's 2 from its referring-domains report");
  assert.ok(summary.competitors.find((c) => c.competitor === "rival.invalid").tools.length === 3);
  const mLinks = await call("competitor_backlinks", { project: P.id, mode: "links" });
  assert.equal(mLinks.mode, "links");
  assert.equal(mLinks.competitor, "all", "competitor left out = every competitor combined");
  assert.deepEqual([mLinks.total, mLinks.spam.hidden], [9, 5]);
  assert.ok(mLinks.items.every((x) => x.tools.length && x.spam.is === false && "clientHasLink" in x));
  const mOne = await call("competitor_backlinks", { project: P.id, mode: "links", competitor: "rival.invalid", includeSpam: true, limit: 3, sort: "dr" });
  assert.deepEqual([mOne.total, mOne.shown, mOne.spam.included, mOne.spam.inList], [10, 3, true, 3]);
  assert.ok(mOne.nextCursor);
  const mNext = await call("competitor_backlinks", { project: P.id, mode: "links", competitor: "rival.invalid", includeSpam: true, limit: 3, sort: "dr", cursor: mOne.nextCursor });
  assert.equal(mNext.items.length, 3);
  assert.ok(!mNext.items.some((x) => mOne.items.some((y) => keyOf(x) === keyOf(y))));
  const mGap = await call("competitor_backlinks", { project: P.id, mode: "links", notToClient: true, tool: "ahrefs", followed: true, minDr: 30, lost: false });
  assert.ok(mGap.items.every((x) => !x.clientHasLink && !x.lost && x.dr >= 30 && x.nofollow === false && x.tools.some((t) => t.tool === "ahrefs")));
  assert.deepEqual(mGap.items.map((x) => x.sourceDomain), ["fresh.example", "shared.example"], "fresh (DR 45) and shared (DR 41), not the client's news-a");
  const mSites = await call("competitor_backlinks", { project: P.id, mode: "sites", includeSpam: true });
  assert.equal(mSites.total, 9);
  const spamTool = await call("competitor_spam", { project: P.id });
  assert.equal(spamTool.total, 3);
  assert.deepEqual(spamTool.spamSitesByCompetitor, { "rival.invalid": 3, "rival2.invalid": 2 });
  assert.deepEqual(spamTool.sites.map((s) => [s.domain, s.reason]).sort(), [["api-flag.example", "source"], ["seo-backlinks-pro.shop", "seo-spam"], ["spam-c.example", "override"]]);
  assert.equal(spamTool.sites.find((s) => s.domain === "spam-c.example").why, "you marked it spam");
  assert.deepEqual(spamTool.byReason, { "you marked it spam": 1, "SEO-sales anchor, site-checker or throwaway domain": 1, "the export / API flagged it": 1 });
  assert.equal((await call("competitor_spam", { project: P.id, competitor: "rival2.invalid" })).total, 2);
  const { SERVER_INSTRUCTIONS: INSTRUCTIONS } = await import("../mcp/instructions.mjs");
  assert.match(INSTRUCTIONS, /competitor_spam/);
  assert.match(INSTRUCTIONS, /mode "links"/);
  ok("MCP: competitor_backlinks mode links / sites (all competitors or one, filters, paging, includeSpam), the summary counted once, competitor_spam, the instructions line");

  // --- 20,000 rows -------------------------------------------------------------------------------------------------------------------------
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-links-perf-"));
  tmpDirs.push(dir);
  const { store } = await openMarketStore(path.join(dir, "perf.sqlite"));
  const row = (i, o = {}) => ({ sourceUrl: `https://site${i % 6000}.example/page/${i}`, sourceDomain: `site${i % 6000}.example`, targetUrl: `https://big.invalid/${i % 40}/`, anchor: `anchor ${i % 97}`, nofollow: i % 5 === 0, domainRating: i % 90, firstSeen: iso(now - (i % 700) * DAY), lastSeen: iso(now - (i % 30) * DAY), lost: i % 11 === 0, spamScore: i % 50 === 0 ? 90 : 0, ...o });
  const range = (from, to) => Array.from({ length: to - from }, (_, k) => row(from + k));
  const big = (id, tool, from, to, ageDays) => {
    store.beginImport({ id, project: "perf", competitor: "big.invalid", tool, report: "backlinks", now: now - ageDays * DAY, source: "api" });
    for (let i = from; i < to; i += 4000) store.addLinkRows(id, range(i, Math.min(to, i + 4000)));
    store.commitImport(id);
  };
  // 20,000 rows; ids overlap between tools so about half the links are found by two or more: 11,000 distinct
  big("p1", "ahrefs", 0, 6000, 4);
  big("p2", "dataforseo", 3000, 9000, 3);
  big("p3", "semrush", 6000, 10000, 2);
  big("p4", "mangools", 0, 4000, 1);
  const t0 = performance.now();
  const parts = store.mergedFor("perf");
  const tMerge = performance.now() - t0;
  const merged = parts[0].merged;
  assert.equal(merged.recs.length, 10000, "20,000 rows from four tools = 10,000 distinct links");
  const t1 = performance.now();
  const doms = store.competitorDomains("perf", { limit: 20000 });
  const ctx = buildSpamContext(doms);
  const perfReasons = new Map();
  for (const d of doms) {
    const r = competitorSpamReason(d, ctx);
    if (r) perfReasons.set(d.domain, r);
  }
  const tSpam = performance.now() - t1;
  const { linkView, parseLinkQuery } = await import("../server/competitorLinks.mjs");
  const query = (o) => parseLinkQuery((k) => o[k] ?? null);
  const t2 = performance.now();
  const pageLinks = linkView([merged], { ours: new Set(["site1.example"]), reasons: perfReasons, today: now }, query({ includeSpam: "1", sort: "dr", limit: "200" }));
  const tLinks = performance.now() - t2;
  const t3 = performance.now();
  const pageSites = linkView([merged], { ours: new Set(), reasons: perfReasons, today: now }, query({ view: "sites", sort: "links", limit: "200" }));
  const tSites = performance.now() - t3;
  const t4 = performance.now();
  store.mergedFor("perf");
  const tWarm = performance.now() - t4;
  const t5 = performance.now();
  const summ = store.competitorSummaries("perf");
  const tSum = performance.now() - t5;
  assert.equal(summ[0].links, 10000);
  assert.equal(pageLinks.total, 10000);
  assert.equal(pageLinks.items.length, 200);
  assert.ok(pageSites.total > 0 && pageSites.total <= 6000);
  const ms = (n) => `${Math.round(n)} ms`;
  console.log(`    20,000 rows (4 tools → 10,000 links, ${doms.length} sites): merge cold ${ms(tMerge)}, warm ${ms(tWarm)}; domains + spam rule ${ms(tSpam)}; a links page ${ms(tLinks)}; a sites page ${ms(tSites)}; summaries ${ms(tSum)}`);
  assert.ok(tMerge < 3000 && tSpam < 3000 && tLinks < 1500 && tSites < 1500 && tWarm < 50, "fast enough for 20,000 rows");
  store.close();
  ok("performance: 20,000 rows from four tools merge in one pass, cached after, and a page of links / sites is cheap");
} finally {
  await srv.stop();
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
}
console.log("competitor links: all checks passed");
process.exit(0);
