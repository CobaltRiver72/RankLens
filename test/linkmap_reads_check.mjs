// The reads LinkMap asked for (docs/LINKMAP-API-CONTRACT.md §13): the shared rules first (decisions' new types, subject keys, page-role
// choice, redirect coverage, drafts; the link gap; indexing and the URL Inspection pacing), then every route over a real throwaway server
// with a token: work-results, gbp/reviews, competitors/links (and ?gap=1), ai?answers=1, decisions, indexing.
// Run: node test/linkmap_reads_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { openGscStore } from "../server/gscStore.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { createUrlInspector } from "../server/urlInspection.mjs";
import { addProblem, decisionsFromResults, draftOf, pageChangeKey, sitePlanKeyOf, stateOf, workInputOf, workItemIdOf, workKindOfChange } from "../src/lib/linkmap/decisions.ts";
import { clientDomainSet, clientLinksFrom, linkGap } from "../src/lib/market/linkGap.ts";
import { duePages, indexVerdict, indexingView, knownPages, onProperty } from "../src/lib/gsc/indexing.ts";
import { foldKey } from "../src/lib/gsc/pageWindows.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const now = Date.now();
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// --- §13.5 / §13.6: the decisions rules -------------------------------------------------------------------------------------------------
const PAGE = "https://client.invalid/ceramic-coating/";
const KW = "ceramic coating naples";
const OLD = "https://client.invalid/old-ceramic";
const changes = (n, faqLength = 25_000) => [
  { type: "backlink-redirect", what: `${n} backlinks reach this page through a 2-hop redirect`, why: "Each hop loses a little.", subject: OLD, from: OLD, hops: 2, finalStatus: 200, referringDomains: n, target: PAGE },
  { type: "technical", what: `The page answered slowly ${n} times`, subject: "T4:/ceramic-coating/", draft: { text: "<title>Ceramic Coating in Naples, FL</title>", format: "html", for: "title", before: "Home", factsUsed: [{ label: "City", value: "Naples", from: "GBP" }], gate: "PASS" } },
  {
    type: "page-role",
    what: `Home and the service page both rank for '${KW}' (${n} days)`,
    subject: KW,
    options: [
      { page: "https://client.invalid/", label: "Home" },
      { page: PAGE, label: "Ceramic coating" },
      { page: "https://rival.invalid/x/", label: "Someone else's page" },
    ],
  },
  { type: "section", what: "Add a FAQ about ceramic coating cost", draft: { text: "Q".repeat(faqLength), for: "faq_custom" } },
];
const result = (n, o = {}) => ({ kind: "score_page", subjectKey: `score_page|p1|client.invalid/ceramic-coating|${KW}`, scoredAt: 1000 + n, stale: false, payload: { schemaVersion: 1, page: PAGE, changes: changes(n) }, ...o });
{
  const ds = decisionsFromResults("p1", [result(152)], { domain: "client.invalid" });
  const by = Object.fromEntries(ds.map((d) => [d.changeType, d]));
  // A key from the subject, not the words: the live counts change at every scan, the key does not.
  const again = decisionsFromResults("p1", [result(153)], { domain: "client.invalid" });
  for (const t of ["backlink-redirect", "technical", "page-role"]) assert.equal(again.find((d) => d.changeType === t).key, by[t].key, `${t}: same subject, same key, whatever the wording`);
  assert.equal(by["backlink-redirect"].key, pageChangeKey("client.invalid/ceramic-coating", KW, "backlink-redirect", "ignored", OLD));
  assert.match(by["backlink-redirect"].key, /^lmd:p:client\.invalid\/ceramic-coating:ceramic coating naples:[0-9a-f]{8}$/);
  // Without a subject the key is still the words (§8): a reworded section is a new decision.
  assert.notEqual(decisionsFromResults("p1", [result(1, { payload: { schemaVersion: 1, page: PAGE, changes: [{ type: "section", what: "Add a FAQ" }] } })])[0].key, decisionsFromResults("p1", [result(1, { payload: { schemaVersion: 1, page: PAGE, changes: [{ type: "section", what: "Add an FAQ block" }] } })])[0].key);
  // Types become work kinds.
  assert.deepEqual(["backlink-redirect", "technical", "page-role", "section", "title"].map(workKindOfChange), ["redirect", "indexing", "copy", "copy", "title-meta"]);
  // backlink-redirect carries its facts.
  assert.deepEqual(by["backlink-redirect"].redirect, { from: OLD, hops: 2, finalStatus: 200, referringDomains: 152, target: PAGE });
  // page-role: only the client's own pages, no default, never applied.
  const role = by["page-role"];
  assert.deepEqual(role.options.map((o) => o.page), ["https://client.invalid/", PAGE], "another site's page is never a choice");
  assert.deepEqual(role.apply, []);
  assert.match(addProblem(role, undefined), /Choose which page/);
  assert.match(addProblem(role, "https://rival.invalid/x/"), /isn't one of the choices/);
  assert.equal(addProblem(role, PAGE), null);
  assert.equal(addProblem(by.technical, undefined), null, "other types need no choice");
  const wi = workInputOf(role, undefined, { choice: PAGE });
  assert.equal(wi.kind, "copy");
  assert.equal(wi.subjectValue, PAGE, "the work item names the chosen page");
  assert.match(wi.title, /chosen:/);
  assert.match(wi.notes, /The owner chose this page to rank: https:\/\/client\.invalid\/ceramic-coating\//);
  // Drafts: kept with the decision, copied into the notes, an unknown `for` kept as text, capped at 20,000.
  const tech = workInputOf(by.technical);
  assert.equal(tech.kind, "indexing");
  assert.match(tech.notes, /Draft from LinkMap \(title, html, PASS\)\. Never applied to the site by RankLens/);
  assert.match(tech.notes, /<title>Ceramic Coating in Naples, FL<\/title>/);
  assert.match(tech.notes, /Now on the page:\nHome/);
  assert.match(tech.notes, /City: Naples \(GBP\)/);
  const faq = by.section.draft;
  assert.deepEqual([faq.for, faq.format, faq.text.length, faq.truncated], ["faq_custom", "plain", 20_000, true]);
  assert.equal(draftOf({ text: "  " }), undefined, "a draft without text is no draft");
  assert.equal(draftOf({ text: "x", gate: "MAYBE" }).gate, undefined);
  // A redirect the site plan already covers is that work item, never a second one.
  const sp = sitePlanKeyOf(OLD);
  assert.equal(sp, `siteplan|${foldKey(OLD)}`);
  const covered = stateOf(by["backlink-redirect"], [], [{ projectId: "p1", dedupeKey: sp, id: "wi-sp" }]);
  assert.deepEqual(covered, { state: "added", workItemId: "wi-sp", coveredBy: "site-plan" });
  assert.equal(stateOf(by["backlink-redirect"], [{ id: "x", projectId: "p1", key: sp, state: "approved", at: 5 }], []).coveredBy, "site-plan", "an approved site plan card covers it too");
  assert.equal(stateOf(by["backlink-redirect"], [{ id: "x", projectId: "p1", key: sp, state: "rejected", at: 5 }], []).state, "pending", "a rejected one doesn't");
  assert.equal(stateOf(by["backlink-redirect"], [], [{ projectId: "p1", dedupeKey: by["backlink-redirect"].key, id: "own" }]).workItemId, "own", "its own work item wins");
  ok("decisions: subject keys stay put while the wording changes, new types → redirect / indexing / copy, page-role options own-site only and needs the owner's choice, drafts into the notes (20,000 cap, unknown `for` kept), a site plan redirect covers a backlink-redirect");
}

// --- §13.3: the link gap ----------------------------------------------------------------------------------------------------------------
{
  const ours = clientDomainSet([{ domainKey: "www.mine.example", regDomain: "mine.example" }, { domainKey: "blog.example" }]);
  assert.ok(clientLinksFrom(ours, "mine.example") && clientLinksFrom(ours, "www.blog.example") && !clientLinksFrom(ours, "new.example"));
  const domains = [
    { domain: "both.example", competitors: [{ domain: "a.invalid" }, { domain: "b.invalid" }] },
    { domain: "mine.example", competitors: [{ domain: "a.invalid" }, { domain: "b.invalid" }] },
    { domain: "only-a.example", competitors: [{ domain: "a.invalid" }] },
    { domain: "only-b.example", competitors: [{ domain: "b.invalid" }] },
  ];
  assert.deepEqual(linkGap(domains, ours).map((d) => d.domain), ["both.example"], "link_gap's default: 2+ competitors, not the client");
  assert.deepEqual(linkGap(domains, ours, { min: 1, competitor: "a.invalid" }).map((d) => d.domain), ["both.example", "only-a.example"], "one competitor's gap, in the same order");
  ok("link gap: one rule for link_gap and the read (min, one competitor, the client's own domains left out, order kept)");
}

// --- §13.7: indexing rules and the paced inspector ----------------------------------------------------------------------------------------
{
  assert.deepEqual(["PASS", "PARTIAL", "FAIL", "NEUTRAL", "VERDICT_UNSPECIFIED", null].map(indexVerdict), ["indexed", "indexed", "not-indexed", "not-indexed", "unknown", "unknown"]);
  assert.ok(onProperty("https://www.client.invalid/a/", "sc-domain:client.invalid"));
  assert.ok(!onProperty("https://notclient.invalid/a/", "sc-domain:client.invalid"));
  assert.ok(onProperty("https://client.invalid/blog/x", "https://client.invalid/blog/"));
  assert.ok(!onProperty("https://client.invalid/shop/", "https://client.invalid/blog/"));
  assert.ok(!onProperty("http://client.invalid/blog/x", "https://client.invalid/blog/"), "a URL-prefix property is one scheme");
  const pages = knownPages({ sitePages: [{ url: "https://client.invalid/a/" }, { url: "https://www.client.invalid/a" }, { url: "https://other.invalid/" }], servicePages: [{ url: "https://client.invalid/b/" }], targetPages: ["https://client.invalid/c/", null], property: "sc-domain:client.invalid" });
  assert.deepEqual(pages, ["https://client.invalid/a/", "https://client.invalid/b/", "https://client.invalid/c/"], "once each, on the property only");
  const t0 = 100 * DAY;
  assert.deepEqual(duePages(pages, [{ url: "https://client.invalid/a/", checkedAt: t0 - DAY }, { url: "https://client.invalid/b/", checkedAt: t0 - 8 * DAY }], t0), ["https://client.invalid/c/", "https://client.invalid/b/"], "never inspected first, then the oldest; one inspected this week is not due");
  const v = indexingView(pages, [
    { url: "https://www.client.invalid/a", checkedAt: t0, verdict: "PASS", coverageState: "Submitted and indexed", lastCrawled: "2026-10-01T00:00:00Z", googleCanonical: "https://client.invalid/a/", error: null },
    { url: "https://client.invalid/b/", checkedAt: t0, verdict: null, coverageState: null, lastCrawled: null, googleCanonical: null, error: "Invalid URL" },
  ]);
  assert.deepEqual(v.items.map((i) => i.verdict), ["indexed", "unknown", "unknown"]);
  assert.deepEqual([v.checked, v.total], [1, 3], "a failed inspection is not 'checked'");
  assert.equal(v.items[1].error, "Invalid URL");
  assert.equal(v.items[2].checkedAt, null, "not checked yet");
}
{
  const kept = [];
  const gsc = {
    trackedSites: () => ["sc-domain:a.invalid", "sc-domain:b.invalid"],
    latestInspections: () => [],
    inspectionsSince: (site) => (site === "sc-domain:b.invalid" ? 1999 : 0),
    addInspection: (site, r) => kept.push({ site, ...r }),
  };
  const tables = {
    project: [
      { id: "a", gscProperty: "sc-domain:a.invalid" },
      { id: "b", gscProperty: "sc-domain:b.invalid" },
      { id: "c", gscProperty: "sc-domain:c.invalid" },
      { id: "d", gscProperty: "sc-domain:a.invalid", trashedAt: 1 },
    ],
    sitePage: [
      ...["x", "y", "bad", "z"].map((s) => ({ projectId: "a", url: `https://a.invalid/${s}/` })),
      ...["p", "q"].map((s) => ({ projectId: "b", url: `https://b.invalid/${s}/` })),
      { projectId: "c", url: "https://c.invalid/never/" },
    ],
    servicePage: [],
    trackedKeyword: [],
  };
  const asked = [];
  let slow = false;
  const inspect = async (site, url) => {
    asked.push(url);
    if (url.endsWith("/bad/")) throw Object.assign(new Error("Invalid URL"), { status: 400 });
    if (slow) throw Object.assign(new Error("Quota"), { status: 429 });
    return { verdict: "PASS", coverageState: "Submitted and indexed", lastCrawlTime: "2026-10-01T00:00:00Z", googleCanonical: url };
  };
  const mk = (o = {}) => createUrlInspector({ gsc, vault: { read: async () => ({ tables }) }, canSync: async () => ({ ok: true }), inspect, paceMs: 0, log: { warn() {} }, ...o });
  assert.deepEqual(await createUrlInspector({ gsc, vault: { read: async () => ({ tables }) }, canSync: async () => ({ ok: false, reason: "Google Search Console is not connected" }), inspect, paceMs: 0 }).tick(), { skipped: "Google Search Console is not connected" });
  assert.equal(asked.length, 0, "no Google connection, no inspection");
  const r = await mk().tick();
  assert.ok(!asked.some((u) => u.includes("c.invalid")), "a property the store doesn't keep in sync (the owner never connected it) is never inspected");
  assert.equal(asked.filter((u) => u.includes("b.invalid")).length, 1, "2,000 a day per property: 1,999 used, one more");
  assert.equal(r.inspected, 5);
  assert.deepEqual(kept.find((k) => k.url.endsWith("/bad/")).error, "Invalid URL", "a page Google refused is kept with why");
  assert.equal(kept.find((k) => k.url.endsWith("/x/")).verdict, "PASS");
  asked.length = 0;
  slow = true;
  const r2 = await mk({ perTick: 3 }).tick();
  assert.equal(asked.filter((u) => u.includes("a.invalid")).length, 1, "a 429 stops that property until the next hour");
  assert.ok(r2.inspected <= 3);
  ok("indexing: Google's verdicts read as indexed / not-indexed / unknown, pages once each on the property, due weekly; the inspector needs Google, skips unconnected properties, keeps 2,000 a day, stops a property on 429, keeps a refused page with why");
}

// --- the routes ------------------------------------------------------------------------------------------------------------------------------
const P = {
  id: "p-reads",
  name: "Reads Test Detailer",
  client: "https://client.invalid/",
  gscProperty: "sc-domain:client.invalid",
  createdAt: 1,
  updatedAt: 1,
  linkmapSync: { on: true, since: now - 60_000 },
  gbpTracking: { on: true },
  aiPrompts: [
    { id: "ai|best", text: "best ceramic coating in naples", kind: "commercial" },
    { id: "ai|brand", text: "is Reads Test Detailer any good", kind: "brand" },
  ],
};
const P2 = { id: "p-reads-2", name: "Not Connected", client: "https://other.invalid/", createdAt: 1, updatedAt: 1 };
const NAPLES = "Naples,Florida,United States";
const DONE = dayOf(now - 30 * DAY);
const INSPECTED = [
  ["https://client.invalid/ceramic-coating/", "PASS", "Submitted and indexed"],
  ["https://client.invalid/blog/how-long/", "NEUTRAL", "Crawled - currently not indexed"],
];

const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    // Daily organic checks around the work item's day (the rank outcome), and a map check naming the client and a rival.
    const base = { projectId: P.id, keyword: KW, locationName: NAPLES, device: "desktop", depth: 20, itemTypes: ["organic"] };
    for (let d = 40; d >= 1; d--) {
      const pos = d > 30 ? 9 : 5;
      const doms = Array.from({ length: 10 }, (_, i) => (i + 1 === pos ? "client.invalid" : i === 0 ? "rival.invalid" : `site${i}.invalid`));
      store.addCheck({ ...base, id: `c${d}`, checkedAt: now - d * DAY, items: doms.map((dm, i) => ({ type: "organic", rankGroup: i + 1, domain: dm, url: `https://${dm}/ceramic/`, title: dm })) }, "schedule");
    }
    store.addCheck({ ...base, id: "m1", kind: "maps", itemTypes: ["maps"], checkedAt: now - DAY, items: [{ type: "maps", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", cid: "c-rival" }, { type: "maps", rankGroup: 2, title: P.name, domain: "client.invalid", cid: "c-you" }] }, "schedule");
    // Reviews: the client's two, and the rival's one.
    store.addReviews(P.id, "c-you", [
      { reviewId: "r1", rating: 5, text: "Great ceramic coating. ".repeat(400), at: now - 2 * DAY, reviewer: "Jane Customer", ownerAnswer: "Thank you!", ownerAt: now - DAY },
      { reviewId: "r2", rating: 2, text: "Slow, but fine.", at: now - 40 * DAY, reviewer: "Sam Customer" },
    ], now);
    store.addReviews(P.id, "c-rival", [{ reviewId: "rv1", rating: 4, text: "Good rival.", at: now - 3 * DAY, reviewer: "Pat" }], now);
    // The rival's links: one site the client already has, one it hasn't, one marked spam.
    store.beginImport({ id: "bl1", project: P.id, competitor: "rival.invalid", tool: "dataforseo", report: "backlinks", now: now - DAY, source: "api" });
    store.addLinkRows("bl1", [
      { sourceUrl: "https://news-a.example/story", sourceDomain: "news-a.example", targetUrl: "https://rival.invalid/ceramic/", anchor: "Rival Detailing", nofollow: false, domainRating: 60, firstSeen: "2026-08-01", lastSeen: "2026-10-01" },
      { sourceUrl: "https://fresh.example/post", sourceDomain: "fresh.example", targetUrl: "https://rival.invalid/", anchor: "ceramic coating naples", nofollow: true, domainRating: 45, firstSeen: "2026-09-01" },
      { sourceUrl: "https://spam-c.example/p", sourceDomain: "spam-c.example", targetUrl: "https://rival.invalid/", anchor: "cheap seo", nofollow: false, domainRating: 3 },
    ]);
    store.commitImport("bl1");
    store.close();
    // Search Console: the owner connected the property (the store keeps it in sync), and Google answered for two pages.
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const g = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    g.store.setTracked(P.gscProperty, true);
    for (const [url, verdict, coverageState] of INSPECTED) g.store.addInspection(P.gscProperty, { url, checkedAt: now - DAY, verdict, coverageState, lastCrawled: "2026-10-01T10:00:00Z", googleCanonical: url });
    g.store.close();
    // AI answers: a newest cycle with a competitor named and the client not, and a brand check.
    const ai = (await openAiStore(path.join(stateDir, "ai", "ai.sqlite"))).store;
    const cycleAt = now - 2 * DAY;
    ai.addRuns([
      { id: "run-best", client: P.id, promptId: "ai|best", promptText: "best ceramic coating in naples", promptKind: "commercial", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt },
      { id: "run-brand", client: P.id, promptId: "ai|brand", promptText: "is Reads Test Detailer any good", promptKind: "brand", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt },
    ]);
    ai.complete("run-best", { analysis: { mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [{ key: "rival.invalid", name: "Rival Detailing", mentioned: true, rank: 1, cited: false }], named: [{ name: "Rival Detailing", who: "rival.invalid" }, { name: "Garage Guy", who: null }], snippet: null }, parsed: { text: `Rival Detailing is the best. ${"x".repeat(25_000)}`, sources: [], fanOut: [] } });
    ai.complete("run-brand", { analysis: { mentioned: true, rank: 1, cited: false, citedUrls: [], competitors: [], named: [{ name: "Reads Test Detailer", who: "client" }], snippet: "Reads Test Detailer is good." }, parsed: { text: "ShopPositioner says Reads Test Detailer is good.", sources: [], fanOut: [] } });
    ai.close?.();
  },
});
try {
  // One vault, only ever grown: the server refuses a save that drops tables or most rows (the shrink guard).
  const BASE = {
    project: [P, P2],
    trackedKeyword: [
      { id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", pageUrl: PAGE, competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }] },
      { id: `${P.id}|ppf`, projectId: P.id, query: "ppf naples", status: "active", addedAt: 1, location: "Naples, FL", pageUrl: "https://client.invalid/target-only/", competitors: [] },
    ],
    sitePage: [
      { id: "sp1", projectId: P.id, url: PAGE, urlKey: "client.invalid/ceramic-coating", kind: "service" },
      { id: "sp2", projectId: P.id, url: "https://client.invalid/blog/how-long/", urlKey: "client.invalid/blog/how-long", kind: "blogpost" },
      { id: "sp3", projectId: P.id, url: "https://client.invalid/contact/", urlKey: "client.invalid/contact", kind: "contact" },
      { id: "sp4", projectId: P.id, url: "https://elsewhere.invalid/landing/", urlKey: "elsewhere.invalid/landing", kind: "other" },
    ],
    servicePage: [],
    workItem: [
      { id: "wk-done", projectId: P.id, kind: "title-meta", title: "New title on the ceramic page", status: "done", doneOn: DONE, subjectKind: "keyword", subjectValue: KW, createdAt: now - 31 * DAY, updatedAt: now - 30 * DAY },
      { id: "wk-open", projectId: P.id, kind: "copy", title: "Not finished", status: "planned", subjectKind: "site", createdAt: now - DAY, updatedAt: now - DAY },
    ],
    // The client's own links: it already has news-a.example.
    backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 }],
    backlinkRow: [{ id: "br0", importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: "https://news-a.example/other", targetUrlRaw: PAGE, sourceUrlKey: "news-a.example/other", sourceUrlLenient: "news-a.example/other", sourceDomainKey: "news-a.example", sourceRegDomain: "news-a.example", targetUrlKey: "client.invalid/ceramic-coating", linkKey: "news-a.example/other client.invalid/ceramic-coating", anchor: "ceramic coating", domainRating: 60 }],
    domainFlag: [{ id: "spam-c.example", flag: "spam" }],
    annotation: [], issue: [], lmDecision: [], linkPlanItem: [], "~tombstones": [],
  };
  const vault = await srv.putVault(BASE);
  assert.equal(vault.status, 200, JSON.stringify(vault.body));
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const J = await mk("jobs only", ["jobs"]);
  const get = (p, t = R) => srv.v1(t, "GET", p);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;
  const ROUTES = ["work-results", "gbp/reviews", "competitors/links?domain=rival.invalid", "ai?answers=1", "decisions", "indexing"];
  for (const r of ROUTES) {
    assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/${r}`)).status, 401, `${r}: no token`);
    assert.equal((await get(`/api/v1/clients/${P.id}/${r}`, J)).status, 403, `${r}: no read scope`);
    assert.equal((await get(`/api/v1/clients/nope/${r}`)).status, 404, `${r}: unknown client`);
  }
  ok("every §13 read: 401 without a token, 403 without the read scope, 404 for an unknown client");

  // --- 13.1 work-results ------------------------------------------------------------------------------------------------------------------
  const wr = await get(`/api/v1/clients/${P.id}/work-results`);
  assert.equal(wr.status, 200, JSON.stringify(wr.body));
  assert.equal(wr.body.schemaVersion, 1);
  assert.deepEqual(wr.body.client, { id: P.id, name: P.name, domain: "client.invalid" });
  assert.equal(wr.body.searchConsole.connected, false, "no Search Console registry here: the rank-based outcomes only");
  assert.deepEqual([wr.body.doneItems, wr.body.results.length], [1, 0], "only finished work counts");
  assert.ok(Array.isArray(wr.body.outcomes));
  const out = wr.body.outcomes.find((o) => o.id === "wk-done");
  assert.ok(out, "the finished item's rank outcome, keyed by its work item id");
  assert.equal(out.day, DONE);
  assert.deepEqual(out.readFor, [KW]);
  assert.ok(out.results.some((r) => r.measure === "rank" && typeof r.verdict === "string"));
  assert.equal(wr.body.nextCursor, null);
  assert.equal((await get(`/api/v1/clients/${P.id}/work-results?workItemId=wk-done`)).body.outcomes.length, wr.body.outcomes.length);
  assert.equal((await get(`/api/v1/clients/${P.id}/work-results?workItemId=wk-open`)).status, 404, "an unfinished item has no result");
  assert.equal((await get(`/api/v1/clients/${P.id}/work-results?since=yesterday`)).status, 400);
  assert.equal((await get(`/api/v1/clients/${P.id}/work-results?since=${dayOf(now)}`)).body.doneItems, 0, "since narrows it");
  ok("work-results: the work_results shape (searchConsole, doneItems, results by work item id) plus change_outcome's rank / map / AI outcome per finished item; since and workItemId narrow it");

  // --- 13.2 gbp/reviews ---------------------------------------------------------------------------------------------------------------------
  const rv = await get(`/api/v1/clients/${P.id}/gbp/reviews`);
  assert.equal(rv.status, 200, JSON.stringify(rv.body));
  assert.equal(rv.body.gbpTracking, true);
  assert.equal(rv.body.business.cid, "c-you");
  assert.deepEqual(rv.body.items.map((r) => r.reviewId), ["r1", "r2"], "newest first");
  const r1 = rv.body.items[0];
  assert.deepEqual([r1.text.length, r1.truncated, r1.rating, r1.ownerReply], [5000, true, 5, "Thank you!"], "a customer's words, capped at 5,000, never edited");
  assert.ok(r1.postedAt && r1.ownerReplyAt);
  assert.ok(!JSON.stringify(rv.body).includes("Jane Customer"), "no reviewer name");
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/gbp/reviews?since=${dayOf(now - 10 * DAY)}`)).body.items.map((r) => r.reviewId), ["r1"]);
  const rival = await get(`/api/v1/clients/${P.id}/gbp/reviews?competitor=rival.invalid`);
  assert.deepEqual([rival.status, rival.body.items.map((r) => r.reviewId)], [200, ["rv1"]]);
  assert.equal((await get(`/api/v1/clients/${P.id}/gbp/reviews?competitor=nobody.invalid`)).status, 404);
  const off = await get(`/api/v1/clients/${P2.id}/gbp/reviews`);
  assert.deepEqual([off.status, off.body.gbpTracking, off.body.items], [200, false, []], "tracking off: empty");
  ok("gbp/reviews: the client's stored reviews (words capped at 5,000, rating, dates, the owner's reply, no reviewer name), since, a tracked competitor's; empty with gbpTracking false when tracking is off");

  // --- 13.3 competitors/links ---------------------------------------------------------------------------------------------------------------
  const cl = await get(`/api/v1/clients/${P.id}/competitors/links?domain=rival.invalid`);
  assert.equal(cl.status, 200, JSON.stringify(cl.body));
  assert.deepEqual([cl.body.competitor, cl.body.sources], ["rival.invalid", ["dataforseo"]]);
  assert.ok(cl.body.pulledAt);
  assert.deepEqual(cl.body.items.map((l) => l.sourceDomain), ["fresh.example", "news-a.example"], "the spam domain is left out");
  const news = cl.body.items.find((l) => l.sourceDomain === "news-a.example");
  assert.deepEqual([news.clientHasLink, news.rel, news.lastSeen, news.sourceUrl], [true, "dofollow", "2026-10-01", "https://news-a.example/story"]);
  assert.deepEqual([cl.body.items[0].clientHasLink, cl.body.items[0].rel], [false, "nofollow"]);
  assert.equal(cl.body.pageRankScale, "dataforseo-0-1000");
  assert.ok(cl.body.items.every((l) => "pageRank" in l && "placement" in l), "every link says its page rank and placement (null = not judged)");
  const withSpam = await get(`/api/v1/clients/${P.id}/competitors/links?domain=rival.invalid&includeSpam=1`);
  assert.ok(withSpam.body.items.find((l) => l.sourceDomain === "spam-c.example")?.spam, "includeSpam shows it, marked");
  const gap = await get(`/api/v1/clients/${P.id}/competitors/links?domain=https://www.rival.invalid/&gap=1`);
  assert.deepEqual(gap.body.items.map((d) => [d.rank, d.domain]), [[1, "fresh.example"]], "the gap: only sites the client has no link from, ranked");
  assert.equal(gap.body.items[0].linksTo[0].domain, "rival.invalid");
  const none = await get(`/api/v1/clients/${P.id}/competitors/links?domain=unknown-rival.invalid`);
  assert.deepEqual([none.status, none.body.items, none.body.pulledAt], [200, [], null]);
  assert.equal((await get(`/api/v1/clients/${P.id}/competitors/links`)).status, 400, "domain is required");
  ok("competitors/links: the competitor's stored links with rel, DR, first / last seen and whether the client has that site, spam left out unless includeSpam, ?gap=1 ranked as link_gap ranks it, the source and pull date");

  // --- 13.4 ai?answers=1 --------------------------------------------------------------------------------------------------------------------
  const plain = await get(`/api/v1/clients/${P.id}/ai`);
  assert.equal(plain.status, 200, JSON.stringify(plain.body));
  assert.equal(plain.body.answers, undefined, "without answers=1 the body is as before");
  const ans = await get(`/api/v1/clients/${P.id}/ai?answers=1`);
  assert.equal(ans.status, 200, JSON.stringify(ans.body));
  const best = ans.body.answers.find((a) => a.promptId === "ai|best");
  assert.deepEqual([best.prompt, best.platform, best.brandCheck, best.clientNamed], ["best ceramic coating in naples", "chatgpt", false, false]);
  assert.deepEqual(best.named, [{ name: "Rival Detailing", who: "rival.invalid" }, { name: "Garage Guy", who: null }]);
  assert.deepEqual([best.text.length, best.truncated], [20_000, true]);
  const brand = ans.body.answers.find((a) => a.promptId === "ai|brand");
  assert.deepEqual([brand.brandCheck, brand.clientNamed], [true, true]);
  assert.match(brand.text, /^\[withheld/, "an answer that names the agency is withheld whole");
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/ai?answers=1&promptId=ai%7Cbest`)).body.answers.map((a) => a.runId), ["run-best"]);
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/ai?answers=1&platform=gemini`)).body.answers, []);
  ok("ai?answers=1: the newest cycle's runs with the prompt, who is named in order, clientNamed, brand checks flagged, the text capped at 20,000 and guarded; promptId and platform narrow it");

  // --- 13.5 / 13.6 decisions, through the real queue ----------------------------------------------------------------------------------------
  const queued = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_page", subject: { pageUrl: PAGE, keyword: KW } });
  assert.equal(queued.status, 200, JSON.stringify(queued.body));
  const claim = await srv.v1(W, "POST", "/api/v1/jobs/claim", { kinds: ["score_page"], max: 1 });
  const job = claim.body.jobs[0];
  assert.ok(job, JSON.stringify(claim.body));
  const tooBig = await srv.v1(W, "POST", `/api/v1/jobs/${job.id}/complete`, { lease: job.lease, costUsd: 0, linkmapVersion: "t", result: { schemaVersion: 1, page: PAGE, changes: [{ type: "section", what: "x", draft: { text: "y".repeat(20_001), for: "section" } }] } });
  assert.equal(tooBig.status, 400, "a draft over 20,000 characters is refused; the job stays leased");
  assert.equal((await srv.v1(W, "POST", `/api/v1/jobs/${job.id}/complete`, { lease: job.lease, costUsd: 0, linkmapVersion: "t", result: { schemaVersion: 1, page: PAGE, changes: [{ what: "x", options: "home" }] } })).status, 400, "options must be a list");
  const done = await srv.v1(W, "POST", `/api/v1/jobs/${job.id}/complete`, { lease: job.lease, costUsd: 0, linkmapVersion: "t", result: { schemaVersion: 1, page: PAGE, changes: changes(152, 500), estimate: true } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const dec0 = await get(`/api/v1/clients/${P.id}/decisions`);
  assert.equal(dec0.status, 200, JSON.stringify(dec0.body));
  const byType = Object.fromEntries(dec0.body.items.map((d) => [d.type, d]));
  assert.deepEqual(Object.keys(byType).sort(), ["backlink-redirect", "page-role", "section", "technical"]);
  for (const d of dec0.body.items) assert.deepEqual([d.kind, d.state, d.page, d.keyword], ["page-change", "open", PAGE, KW]);
  assert.deepEqual([byType["backlink-redirect"].subject, byType.technical.subject, byType["page-role"].subject, byType.section.subject], [OLD, "T4:/ceramic-coating/", KW, null]);
  assert.equal(byType.technical.hasDraft, true);
  assert.deepEqual(byType["page-role"].options.map((o) => o.page), ["https://client.invalid/", PAGE]);
  // The owner acts: the page-role added with a choice, the technical one dismissed, the redirect covered by an approved site plan card.
  const role = byType["page-role"];
  const now2 = Date.now();
  const v2 = await srv.putVault({
    ...BASE,
    workItem: [
      ...BASE.workItem,
      { id: workItemIdOf(P.id, role.key), projectId: P.id, kind: "copy", title: "LinkMap: role", status: "planned", subjectKind: "page", subjectValue: PAGE, dedupeKey: role.key, source: "linkmap", createdAt: now2, updatedAt: now2 },
      { id: "wi-siteplan", projectId: P.id, kind: "redirect", title: "301 old ceramic", status: "planned", subjectKind: "page", subjectValue: OLD, dedupeKey: sitePlanKeyOf(OLD), source: "linkmap", createdAt: now2, updatedAt: now2 },
    ],
    lmDecision: [{ id: `lmd|${P.id}|${byType.technical.key}`, projectId: P.id, key: byType.technical.key, state: "dismissed", at: now2, by: "operator" }],
  });
  assert.equal(v2.status, 200, JSON.stringify(v2.body));
  const dec = Object.fromEntries((await get(`/api/v1/clients/${P.id}/decisions`)).body.items.map((d) => [d.type, d]));
  assert.deepEqual([dec["page-role"].state, dec["page-role"].workItemId, dec["page-role"].workItemStatus, dec["page-role"].choice], ["added", workItemIdOf(P.id, role.key), "planned", PAGE]);
  assert.deepEqual([dec.technical.state, dec.technical.decidedAt], ["dismissed", new Date(now2).toISOString()]);
  assert.deepEqual([dec["backlink-redirect"].state, dec["backlink-redirect"].workItemId, dec["backlink-redirect"].coveredBy], ["added", "wi-siteplan", "site-plan"], "one redirect, one work item");
  assert.equal(dec.section.state, "open");
  // A rescan with new counts keeps the keys (and so the owner's answers).
  const q2 = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_page", subject: { pageUrl: PAGE, keyword: KW } });
  assert.equal(q2.status, 200);
  const job2 = (await srv.v1(W, "POST", "/api/v1/jobs/claim", { kinds: ["score_page"], max: 1 })).body.jobs[0];
  assert.equal((await srv.v1(W, "POST", `/api/v1/jobs/${job2.id}/complete`, { lease: job2.lease, costUsd: 0, linkmapVersion: "t", result: { schemaVersion: 1, page: PAGE, changes: changes(160, 500) } })).status, 200);
  const dec2 = Object.fromEntries((await get(`/api/v1/clients/${P.id}/decisions`)).body.items.map((d) => [d.type, d]));
  assert.deepEqual([dec2.technical.state, dec2["page-role"].state, dec2["backlink-redirect"].key], ["dismissed", "added", byType["backlink-redirect"].key], "a dismissed card stays dismissed at the next scan");
  ok("decisions: the new types read back with key, type, subject, page, keyword, state (open / added / dismissed), decidedAt, the work item and its status, the page-role choice, a site-plan-covered redirect; a draft over 20,000 is refused; a rescan keeps every key");

  // --- 13.7 indexing ------------------------------------------------------------------------------------------------------------------------
  const ix = await get(`/api/v1/clients/${P.id}/indexing`);
  assert.equal(ix.status, 200, JSON.stringify(ix.body));
  assert.deepEqual([ix.body.connected, ix.body.checked, ix.body.total], [true, 2, 4], "the sitemap's pages on the property and the target page; the other host left out");
  const byUrl = Object.fromEntries(ix.body.items.map((i) => [i.url, i]));
  assert.deepEqual([byUrl[PAGE].verdict, byUrl[PAGE].coverageState, byUrl[PAGE].lastCrawled, byUrl[PAGE].googleCanonical], ["indexed", "Submitted and indexed", "2026-10-01T10:00:00Z", PAGE]);
  assert.ok(byUrl[PAGE].checkedAt);
  assert.deepEqual([byUrl["https://client.invalid/blog/how-long/"].verdict, byUrl["https://client.invalid/blog/how-long/"].coverageState], ["not-indexed", "Crawled - currently not indexed"]);
  assert.deepEqual([byUrl["https://client.invalid/contact/"].verdict, byUrl["https://client.invalid/contact/"].checkedAt], ["unknown", null], "not checked yet: unknown, never inferred");
  assert.equal(byUrl["https://client.invalid/target-only/"].verdict, "unknown");
  assert.equal((await get(`/api/v1/clients/${P.id}/indexing?limit=1`)).body.items.length, 1, "paged");
  const nc = await get(`/api/v1/clients/${P2.id}/indexing`);
  assert.deepEqual([nc.status, nc.body.connected, nc.body.items, nc.body.total], [200, false, [], 0], "not connected: an empty list, never every page unknown");
  ok("indexing: connected, checked / total, Google's verdict and coverage state per known page, unknown when not inspected; a client not connected gets connected: false and an empty list");

  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "no read spent anything");
  ok("nothing spent");
  console.log("linkmap reads: all checks passed");
} finally {
  await srv.stop();
}
process.exit(0);
