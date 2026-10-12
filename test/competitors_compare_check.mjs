// The backlink comparison read and the internal-link summary post (docs/LINKMAP-API-CONTRACT.md §14.1, §14.2) over a real throwaway
// server with tokens: scopes, the numbers against hand-computed ones, spam / lost left out, internal summaries kept dated and never
// overwritten, the sync switch, the hard-rule guard, and that nothing spends.
// Run: node test/competitors_compare_check.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { KW, P, P2, PAGE, RIVAL_PAGE, seedStore, vaultBase } from "./lib/gapFixture.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m}: ${a} vs ${b}`);

const srv = await startThrowawayServer({ beforeStart: (dir) => seedStore(dir) });
try {
  assert.equal((await srv.putVault(vaultBase())).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const J = await mk("jobs only", ["jobs"]);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;
  const cmp = (q = `keyword=${encodeURIComponent(KW)}`, t = R, id = P.id) => srv.v1(t, "GET", `/api/v1/clients/${id}/competitors/compare?${q}`);

  // --- auth and the plain refusals ------------------------------------------------------------------------------------------------------
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/competitors/compare?keyword=x`)).status, 401);
  assert.equal((await cmp(undefined, J)).status, 403, "no read scope");
  assert.equal((await cmp(undefined, R, "nope")).status, 404);
  assert.equal((await cmp("")).status, 400, "keyword is required");
  assert.equal((await cmp("keyword=not%20tracked")).status, 404, "an untracked keyword is a plain 404");
  ok("compare: 401 without a token, 403 without read, 404 for an unknown client or keyword, 400 without a keyword");

  // --- §14.1 the comparison -------------------------------------------------------------------------------------------------------------
  const c = await cmp();
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.schemaVersion, 1);
  assert.deepEqual(c.body.client, { id: P.id, name: P.name, domain: "client.invalid" }, "the envelope's client stays {id, name, domain}");
  const r = c.body.result;
  assert.equal(r.weightVersion, "ea-v0");
  assert.equal(c.body.pageRankScale, "dataforseo-0-1000");
  assert.deepEqual([r.client.page, r.client.position, r.client.linkLevel, r.client.source], [PAGE, 5, "links", "vault"]);
  assert.equal(r.client.pageLinkingDomains, 1, "news-a.example");
  assert.deepEqual(r.competitors.map((x) => [x.domain, x.position, x.page]), [["rival.invalid", 1, RIVAL_PAGE], ["rival2.invalid", 2, "https://rival2.invalid/ceramic/"]], "each chosen competitor's ranking page from the newest check");
  const rival = r.competitors[0];
  // rival: news-a (2 links: page + home), blog-b (page, nofollow), fresh (home); spam-c is marked spam (left out).
  assert.deepEqual([rival.linkingDomains, rival.pageLinkingDomains, rival.excluded.spam], [3, 2, 1]);
  assert.equal(rival.source, "dataforseo");
  assert.ok(rival.asOf);
  assert.deepEqual(rival.pagesWithBacklinks, { count: 2, home: 1, service: 1, city: 0, blog: 0, other: 0 });
  near(rival.weight.page, 0.805, "rival page weight: news-a 0.7 + blog-b 0.7 × 0.15");
  assert.equal(rival.weight.weightVersion, "ea-v0");
  assert.deepEqual(rival.alongside.page, { links: 2, withPageRank: 1, withPlacement: 1, placements: { article: 1 } }, "page rank and placement beside the weight; unknown is not judged");
  assert.deepEqual(rival.mix, { branded: 0.5, partial: 0, generic: 0, exact: 0.5 });
  assert.equal(r.client.internal, null, "LinkMap hasn't sent an internal-link summary yet");
  assert.equal(r.median.pageLinkingDomains, 2.5);
  assert.equal(r.behind.pageLinkingDomains, 1.5);
  assert.deepEqual(r.gapSites.items.map((g) => g.domain), ["blog-b.example", "shared.example"], "ranked by weight; the client's own news-a and the spam domain are never suggested");
  near(r.gapSites.items[0].weight, 0.805, "blog-b links to both competitors' pages");
  assert.equal(r.gapSites.scope, "page");
  assert.equal((await cmp(`keyword=${encodeURIComponent(KW)}&maxGapSites=1`)).body.result.gapSites.items.length, 1);
  ok("compare: client and each competitor's ranking page, linking domains, spam out, anchor mix, page spread, ea-v0 weight with page rank / placement beside it, the median, how far behind, gap sites by weight");

  // --- §14.2 the internal-link summary (LinkMap → RankLens) ---------------------------------------------------------------------------------
  const row = (domain, url, o = {}) => ({ domain, url, isClient: domain === "client.invalid", crawledAt: "2026-10-12T09:00:00Z", pagesCrawled: domain === "client.invalid" ? 120 : 300, inContent: 7, inMenuFooter: 2, linkingPages: 5, anchorMix: { exact: 0.4, partial: 0.1, branded: 0.2, generic: 0.1 }, clickDepth: 1, ...o });
  const body = (crawledAt, rivalUrl = RIVAL_PAGE) => ({
    schemaVersion: 1,
    crawledAt,
    keywords: [{ keyword: KW, pages: [row("client.invalid", PAGE), row("rival.invalid", rivalUrl, { inContent: 25, inMenuFooter: 3, clickDepth: 2 })], topPages: { "client.invalid": [{ url: "https://client.invalid/", inContent: 30 }] } }],
  });
  const post = (b, t = W, id = P.id) => srv.v1(t, "POST", `/api/v1/clients/${id}/competitors/internal`, b);
  assert.equal((await post(body("2026-10-10T10:00:00Z"), R)).status, 403, "a read-only token can't post");
  assert.equal((await post(body("2026-10-10T10:00:00Z"), null)).status, 401);
  const off = await post(body("2026-10-10T10:00:00Z"), W, P2.id);
  assert.deepEqual([off.status, off.body.code], [403, "sync-off"], "only while Send to LinkMap is on");
  assert.equal((await post({ ...body("2026-10-10T10:00:00Z"), schemaVersion: 2 })).status, 400);
  assert.equal((await post({ ...body("2026-10-10T10:00:00Z"), crawledAt: "soon" })).status, 400);
  const withText = body("2026-10-10T10:00:00Z");
  withText.keywords[0].pages[0].anchorMix = { "cheap ceramic coating": 2 };
  assert.equal((await post(withText)).status, 400, "class shares only: anchor text is refused");
  // Over 1 MB: the server answers 413 and stops reading, so the client may see the 413 or a reset connection. Either is a refusal.
  const big = await srv.v1(W, "POST", `/api/v1/clients/${P.id}/competitors/internal`, "x".repeat(1_100_000)).then((r) => r.status, (e) => (e?.cause?.code === "ECONNRESET" || e?.cause?.code === "EPIPE" ? "reset" : Promise.reject(e)));
  assert.ok(big === "reset" || big >= 400, "over 1 MB is refused");
  const p1 = await post(body("2026-10-10T10:00:00Z"));
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  assert.deepEqual([p1.body.keywords, p1.body.pages, p1.body.duplicate], [1, 2, false]);
  const retry = await post(body("2026-10-10T10:00:00Z"));
  assert.deepEqual([retry.body.id, retry.body.duplicate], [p1.body.id, true], "a retry sends the same bytes: kept once");
  const p2 = await post(body("2026-10-12T10:00:00Z"));
  assert.equal(p2.status, 200);
  assert.notEqual(p2.body.id, p1.body.id, "a new post is a new row");
  const db = new DatabaseSync(path.join(srv.stateDir, "market", "market.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM comp_internal WHERE project = ?").get(P.id).n, 2, "every post is kept, dated: never overwritten");
  db.close();
  const c2 = (await cmp()).body.result;
  assert.equal(c2.internalCrawledAt, "2026-10-12T10:00:00.000Z", "the newest crawl is the current summary");
  assert.deepEqual([c2.client.internal.pagesCrawled, c2.client.internal.rankingPage.inContent, c2.client.internal.topPages[0].inContent], [120, 7, 30]);
  const ri = c2.competitors[0].internal;
  assert.deepEqual([ri.pagesCrawled, ri.rankingPage.inMenuFooter, ri.rankingPage.clickDepth, ri.rankingPage.linkingPages], [300, 3, 2, 5]);
  assert.equal(c2.competitors[1].internal, null, "nothing for the second competitor: null, not an empty one");
  ok("internal: scope results, 401 / 403, sync-off 403, bad bodies 400 (anchor text refused), a retry kept once, every post kept dated (two rows), compare shows the newest as `internal` on each side with the ranking page's row");

  // --- the hard rules apply to text LinkMap supplied ----------------------------------------------------------------------------------------
  assert.equal((await post(body("2026-10-13T10:00:00Z", "https://rival.invalid/ShopPositioner/"))).status, 200, "kept as posted (an audit trail)");
  const shown = JSON.stringify((await cmp()).body);
  assert.ok(!/ShopPositioner/i.test(shown), "never shown: the guard replaces it");
  ok("lmGuard: a LinkMap-supplied text that breaks a hard rule is stored as received and not shown");

  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing spent");
  ok("nothing spent");
  console.log("competitors compare: all checks passed");
} finally {
  await srv.stop();
}
process.exit(0);
