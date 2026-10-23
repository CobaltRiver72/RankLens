// One spam engine, end to end (docs/BACKLINKS-PLAN.md §3.1, §4.4; step 5): a REAL server on a throwaway state directory and a real MCP client.
//  - YOUR links: the stricter rules (template network, SEO-sales anchor, throwaway / site-checker name) only SUGGEST ("Looks like spam"): the
//    link stays in list_backlinks, with the reason; the API's flag and your marks still hide. A dismissed site is never suggested again; a
//    confirmed one (your mark) hides like any spam.
//  - COMPETITORS: unchanged. Totals, the hidden count, the reasons and the link gap are pinned on the gap fixture (the same numbers the
//    engine's predecessor gave: these literals were first run on the tree before the engine moved).
// Nothing real; nothing can spend.
// Run: node test/spam_engine_server_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import path from "node:path";
import { P, PAGE, RIVAL_PAGE, seedStore, vaultBase } from "./lib/gapFixture.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const TARGET = "client.invalid/ceramic-coating";
const T_ANCHOR = "Before finding SEOExpress.org, running client.invalid felt like shooting arrows in the dark without guidance";
const SALES = "Buy cheap backlinks and guest posts from our high-DR link building agency today";
const row = (n, src, anchor, extra = {}) => {
  const key = src.replace(/^https:\/\//, "");
  const host = key.split("/")[0];
  return { id: `own-${n}`, importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: src, targetUrlRaw: PAGE, sourceUrlKey: key, sourceUrlLenient: key, sourceDomainKey: host, sourceRegDomain: host, targetUrlKey: TARGET, linkKey: `${key} ${TARGET}`, anchor, domainRating: 30, ...extra };
};
const ownRows = [
  row(1, "https://good-news.example/story", "ceramic coating"),
  row(2, "https://net-1.example/a", T_ANCHOR),
  row(3, "https://net-2.example/a", T_ANCHOR),
  row(4, "https://net-3.example/a", T_ANCHOR),
  row(5, "https://seo-backlinks-pro.shop/x", "x"),
  row(6, "https://pachecker.shop/y", "y"),
  row(7, "https://sales-anchor.example/z", SALES),
  row(8, "https://api-flagged.example/q", "q", { isSpam: true }),
  row(9, "https://seo-farm.shop/dismissed", "d"),
  row(10, "https://seo-cleared.shop/cleared", "c"),
  row(11, "https://marked-spam.example/m", "m"),
  row(12, "https://seo-confirm.shop/c", "c2"),
];
const SUGGESTED = { "net-1.example": "network", "net-2.example": "network", "net-3.example": "network", "seo-backlinks-pro.shop": "seo-spam", "pachecker.shop": "seo-spam", "sales-anchor.example": "seo-spam", "seo-confirm.shop": "seo-spam" };

// The gap fixture plus one more rival import carrying every kind of competitor spam (the stricter rules AND the data's own flag) and real sites.
const RT = (site) => `Before finding SEOExpress.org, running ${site} felt like shooting arrows in the dark without guidance`;
async function seed(dir) {
  await seedStore(dir);
  const store = (await openMarketStore(path.join(dir, "market", "market.sqlite"))).store;
  const l = (host, anchor, o = {}) => ({ sourceUrl: `https://${host}/p`, sourceDomain: host, targetUrl: RIVAL_PAGE, anchor, nofollow: false, domainRating: 20, ...o });
  store.beginImport({ id: "bl-extra", project: P.id, competitor: "rival.invalid", tool: "ahrefs", report: "backlinks", now: Date.now() - 86_400_000, source: "file" });
  store.addLinkRows("bl-extra", [
    l("net-a.example", RT("rival.invalid")),
    l("net-b.example", RT("www.rival.invalid")),
    l("net-c.example", RT("rival.invalid")),
    l("seo-backlinks-pro.shop", "x"),
    l("pachecker.shop", "y"),
    l("sales.example", SALES),
    l("flagged.example", "naples", { spamScore: 80 }),
    l("real-a.example", "Rival Detailing", { domainRating: 55 }),
    l("real-b.example", "ceramic coating naples", { domainRating: 35 }),
  ]);
  store.commitImport("bl-extra");
  store.close();
}
const srv = await startThrowawayServer({ beforeStart: seed });
try {
  const vault = () => {
    const v = vaultBase();
    v.backlinkRow = [...v.backlinkRow, ...ownRows];
    v.domainFlag = [{ id: "spam-c.example", flag: "spam" }, { id: "seo-cleared.shop", flag: "clean" }, { id: "marked-spam.example", flag: "spam" }];
    v.spamReview = [{ id: "seo-farm.shop", status: "dismissed", reason: "seo-spam", setAt: 1 }];
    return v;
  };
  assert.equal((await srv.putVault(vault())).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "throwaway check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "spam-engine-check", version: "1" });
  await client.connect(b);
  const call = async (name, args) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };

  // --- your links: suggested, never hidden ---------------------------------------------------------------------------------------------------
  const list = await call("list_backlinks", { project: P.id, limit: 100 });
  const rows = list.links ?? list.rows ?? list.items;
  const dom = (l) => l.domain;
  const by = Object.fromEntries(rows.map((l) => [dom(l), l]));
  const suggested = Object.fromEntries(rows.filter((l) => l.looksLikeSpam).map((l) => [dom(l), l.looksLikeSpamReason]));
  assert.deepEqual(suggested, SUGGESTED, "the stricter rules suggest: a template network (3 sites), a throwaway name, a site-checker name, an SEO-sales anchor");
  for (const d of Object.keys(SUGGESTED)) assert.ok(by[d] && !by[d].quarantined, `${d} is NOT hidden or marked spam`);
  assert.equal(by["net-1.example"].looksLikeSpamWhy, "same template anchor on many sites", "the engine's words");
  assert.equal(by["pachecker.shop"].looksLikeSpamWhy, "SEO-sales anchor, site-checker or throwaway domain");
  assert.ok(!by["good-news.example"].looksLikeSpam && !by["news-a.example"].looksLikeSpam, "ordinary sites are not suggested");
  assert.ok(!by["api-flagged.example"] && !by["marked-spam.example"], "the API's flag and your mark still hide, as before");
  assert.ok(!by["seo-farm.shop"].looksLikeSpam, "a site you answered Not spam is never suggested again");
  assert.ok(!by["seo-cleared.shop"].looksLikeSpam, "a site you marked not spam (global) is not suggested");
  ok("your links: the stricter rules only SUGGEST (reason + the engine's words), nothing is hidden for them; marks and the API flag still hide; Not spam and your own clean mark stop the suggestion");

  const ov = await call("backlink_overview", { project: P.id });
  assert.deepEqual([ov.looksLikeSpam.domains, ov.looksLikeSpam.links], [7, 7]);
  assert.deepEqual(ov.looksLikeSpam.byReason, { "same template anchor on many sites": 3, "SEO-sales anchor, site-checker or throwaway domain": 4 });
  assert.equal(ov.quarantined.domains, 2, "the API's flag and your mark: unchanged");
  assert.equal(ov.totals.links, 11, "all 11 links not hidden by a mark are counted, the suggested ones too");
  const rd = await call("refdomain_summary", { project: P.id, limit: 100 });
  const rdBy = Object.fromEntries(rd.domains.map((d) => [d.domainKey, d]));
  assert.equal(rdBy["net-2.example"].looksLikeSpam, true);
  assert.equal(rdBy["net-2.example"].looksLikeSpamReason, "network");
  ok("backlink_overview counts the suggestions apart from the quarantine; refdomain_summary carries the reason per site");

  // --- Confirm spam: it becomes your mark (hidden); the suggestion is gone ---------------------------------------------------------------------
  const v2 = vault();
  v2.domainFlag.push({ id: "seo-confirm.shop", flag: "spam", note: "confirmed from Looks like spam (seo-spam)", setAt: 2 });
  assert.equal((await srv.putVault(v2)).status, 200);
  const after = await call("list_backlinks", { project: P.id, limit: 100 });
  const afterBy = Object.fromEntries((after.links ?? after.rows ?? after.items).map((l) => [dom(l), l]));
  assert.ok(!afterBy["seo-confirm.shop"], "confirmed: your mark hides it like any spam");
  assert.ok(afterBy["pachecker.shop"].looksLikeSpam, "the others are still only suggested");
  const withSpam = await call("list_backlinks", { project: P.id, limit: 100, excludeQuarantined: false });
  const wsBy = Object.fromEntries((withSpam.links ?? withSpam.rows ?? withSpam.items).map((l) => [dom(l), l]));
  assert.equal(wsBy["seo-confirm.shop"].quarantineReason, "override");
  assert.ok(!wsBy["seo-confirm.shop"].looksLikeSpam, "a marked site is not also suggested");
  ok("confirm sticks: the suggestion becomes your mark (override) and hides; the rest stay suggested");

  // --- Not spam: dismissed, stays out of the suggestions after the next sync ----------------------------------------------------------------------
  const v3 = vault();
  v3.domainFlag.push({ id: "seo-confirm.shop", flag: "spam", setAt: 2 });
  v3.spamReview.push({ id: "pachecker.shop", status: "dismissed", reason: "seo-spam", setAt: 3 });
  assert.equal((await srv.putVault(v3)).status, 200);
  const dismissed = await call("list_backlinks", { project: P.id, limit: 100 });
  const dBy = Object.fromEntries((dismissed.links ?? dismissed.rows ?? dismissed.items).map((l) => [dom(l), l]));
  assert.ok(dBy["pachecker.shop"] && !dBy["pachecker.shop"].looksLikeSpam && !dBy["pachecker.shop"].quarantined, "dismissed: still listed, no longer suggested, not spam");
  assert.deepEqual((await call("backlink_overview", { project: P.id })).looksLikeSpam.domains, 5);
  const v4 = vault();
  v4.spamReview.push({ id: "pachecker.shop", status: "open", setAt: 4 });
  assert.equal((await srv.putVault(v4)).status, 200);
  assert.ok((await call("list_backlinks", { project: P.id, limit: 100 })).links.find((l) => dom(l) === "pachecker.shop").looksLikeSpam, "taking Not spam back (open) lets it be suggested again");
  ok("Not spam sticks (dismissed: never suggested again); taking it back suggests it again; nothing is deleted");

  // --- competitors: unchanged -----------------------------------------------------------------------------------------------------------------
  assert.equal((await srv.putVault(vault())).status, 200);
  const get = async (q) => (await srv.app("GET", `/api/market/backlinks/${q}`)).body;
  const spamLinks = await get(`links?client=${P.id}&merge=1`);
  assert.deepEqual([spamLinks.total, spamLinks.hiddenSpam], [9, 9], "the stricter rules still HIDE competitors' links: 9 shown, 9 hidden");
  assert.deepEqual(spamLinks.spamSitesByReason, { override: 1, source: 1, network: 3, "seo-spam": 3 }, "the same reasons");
  assert.deepEqual(spamLinks.spamSitesByCompetitor, { "rival.invalid": 8, "rival2.invalid": 1 });
  const withSpamC = await get(`links?client=${P.id}&merge=1&includeSpam=1`);
  assert.deepEqual([withSpamC.total, withSpamC.spamInList], [18, 9]);
  const gap = await get(`links?client=${P.id}&merge=1&notToClient=1`);
  assert.deepEqual(gap.items.map((x) => x.sourceDomain).sort(), ["blog-b.example", "blog-b.example", "fresh.example", "real-a.example", "real-b.example", "shared.example"], "the link gap: the sites the client has no link from, spam left out");
  assert.equal(gap.total, 6);
  const sums = (await get(`summary?client=${P.id}`)).competitors;
  assert.deepEqual(sums.map((c) => [c.competitor, c.links, c.referringDomains]), [["rival.invalid", 14, 13], ["rival2.invalid", 4, 4]], "totals (spam is counted here; it is hidden in the lists)");
  const sp = await call("competitor_spam", { project: P.id });
  assert.equal(sp.total, 8);
  assert.deepEqual(Object.keys(sp).sort(), ["byReason", "competitor", "competitors", "nextCursor", "project", "shown", "sites", "spamSitesByCompetitor", "total"], "competitor_spam keeps its shape");
  assert.deepEqual(sp.byReason, { "you marked it spam": 1, "the export / API flagged it": 1, "same template anchor on many sites": 3, "SEO-sales anchor, site-checker or throwaway domain": 3 });
  assert.deepEqual(Object.keys(sp.sites[0]).sort(), ["clientHasLink", "competitors", "competitorsLinked", "dr", "domain", "firstSeen", "links", "reason", "tools", "why"].sort());
  const cb = await call("competitor_backlinks", { project: P.id, mode: "links" });
  assert.deepEqual([cb.total, cb.spam.hidden], [9, 9]);
  ok("competitors unchanged: the stricter rules still hide (9 of 18 links, same reasons), totals, the link gap and competitor_spam's shape are pinned");

} finally {
  await srv.stop();
}
