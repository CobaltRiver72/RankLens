// The read API (docs/LINKMAP-API-CONTRACT.md §3, §7): every endpoint against a throwaway seeded server, with a token.
// Scopes and paging, spam left out by default, article and version text capped, set-aside checks flagged, nothing spends,
// and what-it-takes answering the same as the MCP tool (one computation).
// Run: node test/v1_read_check.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const now = Date.now();
const NAPLES = "Naples,Florida,United States";
const P = { id: "p-v1", name: "V1 Test Detailer", client: "https://client.invalid/", gscProperty: "sc-domain:client.invalid", createdAt: 1, updatedAt: 1, rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true },
  business: { streetAddress: "1 Main St", addressLocality: "Naples", addressRegion: "FL", postalCode: "34102", website: "https://client.invalid", telephone: "+15550100", gbpPrimaryCategory: "Car detailing service", gbpAdditionalCategories: ["Window tinting service", " "], hours: [{ day: "Monday", opens: "09:00", closes: "17:00" }] },
  owner: { firstName: "Private", lastName: "Owner" }, cities: ["Naples", "Bonita Springs"], localPlaces: [{ name: "Naples", region: "FL", source: "list" }],
  competitorDomains: ["https://www.rival.invalid/", "other.invalid"], competitorNames: ["Rival Detailing"] };
const P2 = { id: "p-v1-b", name: "Other Client", client: "https://other-client.invalid/", createdAt: 1, updatedAt: 1 };
const GONE = { id: "p-v1-gone", name: "Trashed", client: "https://trashed.invalid/", createdAt: 1, updatedAt: 1, trashedAt: 5 };
const org = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/ceramic/`, title: `Title ${d}` }));
const KW = "ceramic coating naples";
const BIG = "x".repeat(300 * 1024);

const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const base = { projectId: P.id, keyword: KW, locationName: NAPLES, device: "desktop", depth: 20 };
    store.addCheck({ ...base, id: "c1", checkedAt: now - 2 * DAY, items: org(["other.invalid", "rival.invalid", "yelp.com", "client.invalid"]), itemTypes: ["organic"] }, "schedule");
    store.addCheck({ ...base, id: "c2", checkedAt: now - 1 * DAY, items: org(["rival.invalid", "other.invalid", "yelp.com", "x.invalid", "y.invalid", "client.invalid"]), itemTypes: ["organic"] }, "schedule");
    store.addCheck({ ...base, id: "c3", checkedAt: now - 3_600_000, items: org(["junk.invalid"]), itemTypes: ["organic"] }, "schedule");
    store.markSuspect("c3", "only 1 organic results came back, 20 were asked for");
    store.addCheck({ ...base, id: "m1", kind: "maps", checkedAt: now - 1 * DAY, items: [{ type: "maps", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", cid: "1" }, { type: "maps", rankGroup: 2, title: "V1 Test Detailer", cid: "2" }, { type: "maps", rankGroup: 3, title: "Garage Guy", cid: "3" }], itemTypes: ["maps"] }, "schedule");
    // The competitor's links, pulled earlier (one referring domain, spam-free).
    store.beginImport({ id: "bl1", project: P.id, competitor: "rival.invalid", tool: "ahrefs", report: "backlinks", now: now - DAY });
    store.addLinkRows("bl1", Array.from({ length: 12 }, (_, i) => ({ sourceUrl: `https://news${i}.example/story`, sourceDomain: `news${i}.example`, targetUrl: "https://rival.invalid/ceramic/", anchor: i % 3 ? "Rival Detailing" : "ceramic coating naples", nofollow: false, domainRating: 40 + i, firstSeen: "2026-08-01" })));
    store.commitImport("bl1");
    store.close();
  },
});
try {
  const vault = await srv.putVault({
    project: [P, P2, GONE],
    trackedKeyword: [
      { id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", pageUrl: "https://client.invalid/ceramic-coating/", competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }, { domain: "other.invalid", chosenBy: "user", since: 1 }] },
      { id: `${P.id}|ppf`, projectId: P.id, query: "ppf naples", status: "active", addedAt: 1, location: "Naples, FL" },
      { id: `${P.id}|old`, projectId: P.id, query: "retired one", status: "retired", addedAt: 1 },
      { id: `${P2.id}|k`, projectId: P2.id, query: "other client keyword", status: "active", addedAt: 1 },
    ],
    sitePage: [
      { id: "sp1", projectId: P.id, url: "https://client.invalid/ceramic-coating/", urlKey: "client.invalid/ceramic-coating", kind: "service" },
      { id: "sp2", projectId: P.id, url: "https://client.invalid/blog/how-long/", urlKey: "client.invalid/blog/how-long", kind: "blogpost" },
      { id: "sp3", projectId: P2.id, url: "https://other-client.invalid/", urlKey: "other-client.invalid", kind: "home" },
    ],
    servicePage: [{ id: "sv1", projectId: P.id, name: "Ceramic coating", url: "https://client.invalid/ceramic-coating/", urlKey: "client.invalid/ceramic-coating", keywords: [KW], core: true, mainKeyword: KW }],
    linkPlanItem: [
      { id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://client.invalid/ceramic-coating/", anchorType: "partial", anchorText: "ceramic coating in Naples", vendorDomain: "gazette.example", price: 160, currency: "USD", fees: 10, status: "verified", liveUrl: "https://gazette.example/a-story", verifiedAt: now - DAY, lastCheck: { checkedAt: now - DAY, statusCode: 200, found: true, outcome: "verified", rel: "dofollow" }, createdAt: now - 5 * DAY, updatedAt: now - DAY },
      { id: "lp2", projectId: P.id, month: "2026-10", targetPage: "https://client.invalid/", anchorType: "branded", status: "planned", createdAt: now - 4 * DAY, updatedAt: now - 4 * DAY },
      { id: "lp3", projectId: P.id, month: "2026-09", targetPage: "https://client.invalid/", anchorType: "naked", status: "cancelled", createdAt: now - 40 * DAY, updatedAt: now - 40 * DAY },
      { id: "lp-other", projectId: P2.id, month: "2026-10", targetPage: "https://other-client.invalid/", anchorType: "branded", status: "planned", createdAt: 1, updatedAt: 1 },
    ],
    placementKit: [
      { id: "kit1", projectId: P.id, linkPlanItemId: "lp1", title: "Why ceramic coating matters in Naples", copyText: "Ceramic coating protects paint in the Naples sun. See ceramic coating in Naples for details.", copyHtml: "<p>x</p>", wordCount: 16, link: { anchorText: "ceramic coating in Naples", targetUrl: "https://client.invalid/ceramic-coating/", paragraph: 1, sentence: "See ceramic coating in Naples for details." }, images: [], authorProfileId: "au1", status: "sent", createdAt: 1, updatedAt: 1 },
      { id: "kit2", projectId: P.id, linkPlanItemId: "lp2", title: "A very long draft", copyText: BIG, copyHtml: "", wordCount: 1, link: { anchorText: "V1 Test Detailer", targetUrl: "https://client.invalid/" }, images: [], status: "draft", createdAt: 1, updatedAt: 1 },
    ],
    placementVersion: [
      { id: "pv-old", projectId: P.id, kitId: "kit1", linkPlanItemId: "lp1", kind: "live", capturedAt: now - 3 * DAY, url: "https://gazette.example/a-story", copyText: "old copy", links: [], createdAt: 1, updatedAt: 1 },
      { id: "pv-new", projectId: P.id, kitId: "kit1", linkPlanItemId: "lp1", kind: "live", capturedAt: now - DAY, url: "https://gazette.example/a-story", copyText: "Ceramic coating protects paint. The live copy.", links: [{ href: "https://client.invalid/ceramic-coating/", anchor: "ceramic coating in Naples", rel: "dofollow" }], linkContext: { anchor: "ceramic coating in Naples", sentence: "Local shops such as V1 Test Detailer offer ceramic coating in Naples.", rel: "dofollow", href: "https://client.invalid/ceramic-coating/" }, createdAt: 1, updatedAt: 1 },
      { id: "pv-sent", projectId: P.id, kitId: "kit1", linkPlanItemId: "lp1", kind: "sent", capturedAt: now - 5 * DAY, copyText: "sent copy", links: [], createdAt: 1, updatedAt: 1 },
    ],
    authorProfile: [{ id: "au1", projectId: P.id, name: "Real Person", bio: "bio", socials: [], createdAt: 1, updatedAt: 1 }],
    prRelease: [
      { id: "pr1", projectId: P.id, month: "2026-09", version: 1, status: "superseded", headline: "Old", body: "old body", links: [], images: [], createdAt: 1, updatedAt: 1 },
      { id: "pr2", projectId: P.id, month: "2026-09", version: 2, status: "approved", headline: "V1 Test Detailer opens", body: "Body text.", links: [{ url: "https://client.invalid/", anchor: "V1 Test Detailer" }], images: [], approvedAt: now - 2 * DAY, factCheck: { checkedAt: now - 3 * DAY, result: "pass", facts: [{ fact: "Open since 2019", pass: true, evidenceUrl: "https://client.invalid/about/" }] }, createdAt: 1, updatedAt: 1 },
    ],
    syndication: [{ id: "sy1", projectId: P.id, prReleaseId: "pr2", url: "https://wire.example/a/1", domain: "wire.example", statusCode: 200, linkPresent: true, rel: "dofollow", anchor: "V1 Test Detailer", target: "https://client.invalid/", verifiable: true, createdAt: 1, updatedAt: 1 }],
    // The client's own links: two to the ceramic page, one from a domain flagged spam, one to another page.
    backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 }],
    backlinkRow: [
      ["https://news-a.example/story", "client.invalid/ceramic-coating", "ceramic coating", 60],
      ["https://blog-b.example/post", "client.invalid/ceramic-coating", "V1 Test Detailer", 30],
      ["https://spam-c.example/p", "client.invalid/ceramic-coating", "cheap seo", 5],
      ["https://blog-b.example/tint", "client.invalid/window-tint", "window tint", 30],
    ].map(([src, target, anchor, dr], i) => {
      const srcKey = src.replace(/^https:\/\//, "");
      return { id: `br${i}`, importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: src, targetUrlRaw: `https://${target}/`, sourceUrlKey: srcKey, sourceUrlLenient: srcKey, sourceDomainKey: srcKey.split("/")[0], sourceRegDomain: srcKey.split("/")[0], targetUrlKey: target, linkKey: `${srcKey} ${target}`, anchor, domainRating: dr };
    }),
    domainFlag: [{ id: "spam-c.example", flag: "spam" }],
    workItem: [], annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal(vault.status, 200, JSON.stringify(vault.body));

  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const J = await mk("jobs only", ["jobs"]);
  const get = (p, t = R) => srv.v1(t, "GET", p);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;

  // --- auth -----------------------------------------------------------------------------------
  assert.equal((await srv.v1(null, "GET", "/api/v1/clients")).status, 401);
  assert.equal((await get("/api/v1/clients", J)).status, 403, "a token without the read scope");
  assert.equal((await get("/api/v1/clients", J)).body.scope, "read");
  assert.equal((await get(`/api/v1/clients/${P.id}/pages`, J)).status, 403);

  // --- clients ---------------------------------------------------------------------------------
  const clients = await get("/api/v1/clients");
  assert.equal(clients.status, 200);
  assert.equal(clients.body.schemaVersion, 1);
  assert.deepEqual(clients.body.items.map((c) => c.name), ["Other Client", "V1 Test Detailer"], "trashed clients are left out");
  const mine = clients.body.items.find((c) => c.id === P.id);
  assert.deepEqual(mine.schedules, { rank: "daily", maps: true, competitorPulls: "off", sendToLinkmap: false });
  assert.equal(mine.domain, "client.invalid");
  assert.equal(mine.gscProperty, "sc-domain:client.invalid");
  assert.equal(clients.body.nextCursor, null);
  const paged = await get("/api/v1/clients?limit=1");
  assert.equal(paged.body.items.length, 1);
  const page2 = await get(`/api/v1/clients?limit=1&cursor=${paged.body.nextCursor}`);
  assert.equal(page2.body.items[0].name, "V1 Test Detailer");
  assert.equal(page2.body.nextCursor, null);
  assert.equal((await get("/api/v1/clients?cursor=zzz")).status, 400, "a bad cursor");
  assert.equal((await get("/api/v1/clients/nope/pages")).status, 404);
  assert.equal((await get(`/api/v1/clients/${GONE.id}/pages`)).status, 404, "a trashed client");
  ok("clients: not trashed, schedules, paging with a cursor, bad cursor 400, unknown or trashed client 404, 401 and 403 by scope");

  // --- record (contract §19.1): the client's own facts for LinkMap ---------------------------------------------------
  const rec = await get(`/api/v1/clients/${P.id}/record`);
  assert.equal(rec.status, 200, JSON.stringify(rec.body));
  assert.deepEqual(rec.body.business, { streetAddress: "1 Main St", addressLocality: "Naples", addressRegion: "FL", postalCode: "34102", addressCountry: null, website: "https://client.invalid", gbpName: null, gbpPrimaryCategory: "Car detailing service", gbpDescription: null, gbpAdditionalCategories: ["Window tinting service"] });
  assert.deepEqual(rec.body.cities, ["Naples", "Bonita Springs"]);
  assert.deepEqual(rec.body.localPlaces, [{ name: "Naples", region: "FL", source: "list" }]);
  assert.deepEqual(rec.body.competitorDomains, ["rival.invalid", "other.invalid"]);
  assert.deepEqual(rec.body.competitorNames, ["Rival Detailing"]);
  assert.deepEqual(rec.body.competitors.map((c) => c.domain), ["rival.invalid", "other.invalid"]);
  assert.ok(rec.body.competitors.every((c) => c.chosen === true && (c.name === null || typeof c.name === "string")), "a name is RankLens's own or null, never invented");
  const raw = JSON.stringify(rec.body);
  assert.ok(!/telephone|\+15550100|Private|hours|Monday/.test(raw), "no phone, owner or hours");
  assert.equal(rec.body.client.id, P.id);
  assert.equal((await get("/api/v1/clients/nope/record")).status, 404);
  ok("record: address, website, the saved Business Profile categories, cities, Local places, the chosen competitors (domains as stored, names only from RankLens's own data); no phone, owner or hours");

  // --- pages and keywords ----------------------------------------------------------------------------
  const pages = await get(`/api/v1/clients/${P.id}/pages`);
  assert.equal(pages.body.client.domain, "client.invalid");
  assert.deepEqual(pages.body.items.map((x) => x.url), ["https://client.invalid/blog/how-long/", "https://client.invalid/ceramic-coating/"], "this client's pages only");
  const cc = pages.body.items.find((x) => x.kind === "service");
  assert.equal(cc.pageKey, "client.invalid/ceramic-coating");
  assert.deepEqual(cc.keywords, [{ query: KW, tier: "money", location: "Naples, FL" }], "the keywords that target the page");
  assert.equal(cc.service.name, "Ceramic coating");
  // Contract §16: each service says whether it is core and its main keyword.
  assert.deepEqual(pages.body.services.map((s) => [s.id, s.name, s.core, s.mainKeyword]), [["sv1", "Ceramic coating", true, KW]]);
  const one = await get(`/api/v1/clients/${P.id}/pages?url=${encodeURIComponent("https://www.client.invalid/ceramic-coating")}`);
  assert.equal(one.body.item.url, "https://client.invalid/ceramic-coating/", "a differently written address folds to the same page");
  assert.equal((await get(`/api/v1/clients/${P.id}/pages?url=${encodeURIComponent("https://client.invalid/nothing/")}`)).status, 404);
  const kws = await get(`/api/v1/clients/${P.id}/keywords`);
  assert.deepEqual(kws.body.items.map((k) => k.query), [KW, "ppf naples"], "active keywords only");
  const k1 = kws.body.items[0];
  assert.equal(k1.targetPage, "https://client.invalid/ceramic-coating/");
  assert.deepEqual(k1.competitors, ["rival.invalid", "other.invalid"]);
  assert.equal(k1.organic.position, 6, "the latest GOOD check (c2), not the set-aside c3");
  assert.equal(k1.maps.position, 2, "found in the map pack by its name");
  assert.equal(kws.body.items[1].organic, null, "no check yet");
  ok("pages (this client only, the keywords that target each, one page by a differently written address) and keywords (the latest good organic and map position)");

  // --- links -------------------------------------------------------------------------------------
  const links = await get(`/api/v1/clients/${P.id}/links?page=${encodeURIComponent("https://client.invalid/ceramic-coating/")}`);
  assert.equal(links.status, 200);
  assert.deepEqual(links.body.items.map((l) => l.sourceDomain), ["blog-b.example", "news-a.example"], "to that page, spam left out");
  assert.equal(links.body.items[1].rel, "dofollow");
  assert.equal(links.body.items[1].dr, 60);
  assert.equal(links.body.items[1].sourceUrl, "https://news-a.example/story");
  assert.deepEqual(links.body.items[1].spam, { quarantined: false });
  const withSpam = await get(`/api/v1/clients/${P.id}/links?page=client.invalid/ceramic-coating&includeSpam=1`);
  assert.deepEqual(withSpam.body.items.map((l) => l.sourceDomain), ["blog-b.example", "news-a.example", "spam-c.example"], "includeSpam=1 shows it, marked");
  assert.deepEqual(withSpam.body.items[2].spam, { quarantined: true, reason: "override" });
  const site = await get(`/api/v1/clients/${P.id}/links`);
  assert.equal(site.body.total, 3, "the whole site, spam left out");
  const lp = await get(`/api/v1/clients/${P.id}/links?limit=1`);
  assert.equal(lp.body.items.length, 1);
  assert.ok(lp.body.nextCursor);
  ok("links: to one page or the whole site, in the app's own reconciliation, spam left out unless includeSpam=1 (then marked), paged");

  // --- placements ---------------------------------------------------------------------------------
  const pl = await get(`/api/v1/clients/${P.id}/placements`);
  assert.deepEqual(pl.body.items.map((x) => x.itemId).sort(), ["lp1", "lp2", "lp3"], "this client only");
  const lp1 = pl.body.items.find((x) => x.itemId === "lp1");
  assert.equal(lp1.anchor, "ceramic coating in Naples");
  assert.equal(lp1.anchorType, "partial");
  assert.equal(lp1.priceUsd, 160);
  assert.equal(lp1.fees, 10);
  assert.equal(lp1.vendorDomain, "gazette.example");
  assert.equal(lp1.rel, "dofollow");
  assert.equal(lp1.liveUrl, "https://gazette.example/a-story");
  assert.match(lp1.articleText, /^Ceramic coating protects paint in the Naples sun/, "the kit's article, as stored");
  assert.equal(lp1.articleSha.length, 64);
  assert.equal(lp1.truncated, false);
  assert.deepEqual(lp1.liveVersion, {
    capturedAt: lp1.liveVersion.capturedAt,
    href: "https://client.invalid/ceramic-coating/",
    anchor: "ceramic coating in Naples",
    rel: "dofollow",
    block: "Local shops such as V1 Test Detailer offer ceramic coating in Naples.",
    placement: null,
    copyText: "Ceramic coating protects paint. The live copy.",
    truncated: false,
  }, "the NEWEST live version (not the older one, not the sent one)");
  assert.equal(lp1.kit.author.name, "Real Person");
  const draft = pl.body.items.find((x) => x.itemId === "lp2");
  assert.equal(draft.truncated, true, "a 300 KB article is cut at 200 KB and says so");
  assert.ok(Buffer.byteLength(draft.articleText) <= 200 * 1024);
  assert.equal(draft.liveVersion, null);
  assert.equal(draft.priceUsd, null);
  assert.equal(pl.body.items.find((x) => x.itemId === "lp3").articleText, null, "no kit: no article");
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/placements?status=planned`)).body.items.map((x) => x.itemId), ["lp2"]);
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/placements?itemId=lp1`)).body.items.map((x) => x.itemId), ["lp1"]);
  assert.equal((await get(`/api/v1/clients/${P.id}/placements?itemId=lp-other`)).status, 404, "another client's item is not reachable through this client");
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/placements?since=${new Date(now - 10 * DAY).toISOString().slice(0, 10)}`)).body.items.map((x) => x.itemId).sort(), ["lp1", "lp2"], "since");
  assert.equal((await get(`/api/v1/clients/${P.id}/placements?since=garbage`)).status, 400);
  ok("placements: the kit's article text and sha, the newest live version (block, rel, placement null), price and fees, filters, a 200 KB cap with a flag, never another client's");

  // --- prs ----------------------------------------------------------------------------------------
  const prs = await get(`/api/v1/clients/${P.id}/prs`);
  assert.deepEqual(prs.body.items.map((x) => [x.version, x.status, x.approved]), [[2, "approved", true], [1, "superseded", false]]);
  assert.equal(prs.body.items[0].syndication[0].domain, "wire.example");
  assert.equal(prs.body.items[0].facts.result, "pass");
  assert.equal(prs.body.items[0].facts.items[0].fact, "Open since 2019");
  ok("prs: versions with the approved one marked, facts, syndication");

  // --- serp and competitors -------------------------------------------------------------------------------
  const serp = await get(`/api/v1/clients/${P.id}/serp?keyword=${encodeURIComponent(KW)}&from=${new Date(now - 5 * DAY).toISOString().slice(0, 10)}`);
  assert.deepEqual(serp.body.items.map((c) => c.id), ["c3", "c2", "c1"], "newest first");
  assert.equal(serp.body.items[0].suspect, true, "a set-aside check is flagged, with its reason");
  assert.match(serp.body.items[0].suspectReason, /only 1 organic/);
  assert.equal(serp.body.items[1].items[0].domain, "rival.invalid");
  const goodOnly = await get(`/api/v1/clients/${P.id}/serp?from=${new Date(now - 5 * DAY).toISOString().slice(0, 10)}`);
  assert.deepEqual(goodOnly.body.items.map((c) => c.id), ["c2", "c1"], "without a keyword: good checks only");
  const maps = await get(`/api/v1/clients/${P.id}/serp?kind=maps`);
  assert.equal(maps.body.items.length, 1);
  assert.equal(maps.body.items[0].items[1].title, "V1 Test Detailer");
  const comp = await get(`/api/v1/clients/${P.id}/competitors`);
  assert.equal(comp.body.mapPackTracked, true);
  assert.deepEqual(comp.body.both.map((c) => c.domain), ["rival.invalid"], "organic AND map pack");
  assert.equal(comp.body.both[0].links.referringDomains, 12, "with its link summary");
  assert.ok(comp.body.organicOnly.some((c) => c.domain === "other.invalid" && c.links === null), "no link data: null, not zero");
  assert.deepEqual(comp.body.mapsOnly.map((c) => c.name), ["Garage Guy"]);
  assert.deepEqual(comp.body.you.find((k) => k.keyword === KW), { keyword: KW, organic: 6, maps: 2 }, "the client is #6 organic and #2 in the pack");
  ok("serp (set-aside checks flagged, good only without a keyword, maps), competitors (organic / maps / both with link summaries)");

  // --- what it takes ------------------------------------------------------------------------------------
  const wit = await get(`/api/v1/clients/${P.id}/what-it-takes?keyword=${encodeURIComponent(KW)}`);
  assert.equal(wit.status, 200, JSON.stringify(wit.body));
  assert.equal(wit.body.client.id, P.id, "the envelope is the same as everywhere else");
  const w = wit.body.result;
  assert.deepEqual(w.basis, ["rival.invalid"], "the chosen competitor with link data, above the client; other.invalid has none yet");
  assert.ok(w.notes.some((n) => /other\.invalid .* no link data/.test(n)));
  assert.equal(w.competitors.find((c) => c.domain === "rival.invalid").siteDomains, 12);
  assert.equal(w.client.mapsPosition, 2, "the client's own site, measured, is result.client");
  assert.ok(w.need && typeof w.need.pageDomains === "number", "links needed, computed here");
  assert.equal(w.project, undefined);
  assert.equal((await get(`/api/v1/clients/${P.id}/what-it-takes`)).status, 400);
  const notReady = await get(`/api/v1/clients/${P.id}/what-it-takes?keyword=ppf%20naples`);
  assert.equal(notReady.status, 404);
  assert.equal(notReady.body.code, "not-ready");
  assert.match(notReady.body.message, /No competitors chosen/);
  ok("what-it-takes: RankLens's own result (basis, links needed, map position), 400 without a keyword, 404 not-ready with the reason");

  // --- nothing spends, nothing is written ------------------------------------------------------------------
  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "the read API spent nothing");
  const after = await srv.app("GET", "/__vault/tables?names=linkPlanItem,trackedKeyword");
  assert.equal(after.body.tables.linkPlanItem.length, 4, "and wrote nothing");
  assert.ok(!srv.log().includes(R) && !srv.log().includes(J), "a token is never logged");
  assert.equal((await srv.v1(R, "POST", `/api/v1/clients/${P.id}/placements`, {})).status, 404, "there is no write route");
  ok("nothing spends, nothing is written, no write routes");
} finally {
  await srv.stop();
}
console.log("v1_read_check: all passed");
process.exit(0);
