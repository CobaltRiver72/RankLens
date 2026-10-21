// Competitor research (server/research*.mjs, docs/COMPETITOR-RESEARCH.md): the four paid reads against FAKE provider responses.
// Nothing real is called and nothing is spent: every request goes to a mocked fetch.
// What is proven: the exact request each source gets (URL, auth, body / query), the field mapping, the cost and units recorded, the dry run
// that writes and calls nothing, the daily-ceiling stop, the once-a-month authority rule, and the monthly switch (off until switched on).
// Run: node test/research_check.mjs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createResearchStore } from "../server/researchStore.mjs";
import { createResearch } from "../server/research.mjs";
import { createResearchScheduler } from "../server/researchScheduler.mjs";
import { createResearchApi } from "../server/researchApi.mjs";
import { setSpendHooks } from "../server/dfsClient.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const env = { DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "pw", AHREFS_API_KEY: "ahk" };
const project = { id: "p1", name: "Rival Test", domain: "client.example", competitorDomains: ["rival-a.example", "www.rival-b.example", "client.example"], cities: ["Naples"] };
let clock = Date.parse("2026-10-21T12:00:00Z");
const now = () => clock;

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const task = (result, cost) => json({ status_code: 20000, tasks: [{ status_code: 20000, cost, result: [result] }] });

function setup({ ceiling = Infinity } = {}) {
  const db = new DatabaseSync(":memory:");
  const store = createResearchStore(db, { now });
  const calls = [];
  const booked = { dataforseoUsd: 0, ahrefsUnits: 0 };
  const spend = {
    async reserve(c) {
      const total = (c.dataforseoUsd ?? 0) + (c.ahrefsUnits ?? 0);
      if (booked.dataforseoUsd + booked.ahrefsUnits + total > ceiling) return { ok: false, reason: "daily ceiling reached" };
      booked.dataforseoUsd += c.dataforseoUsd ?? 0;
      booked.ahrefsUnits += c.ahrefsUnits ?? 0;
      return { ok: true };
    },
    async record(c) {
      booked.dataforseoUsd += c.dataforseoUsd ?? 0;
      booked.ahrefsUnits += c.ahrefsUnits ?? 0;
    },
  };
  let usage = 1000;
  /** @type {(url: string, init: any) => any} */
  let handler = () => json({}, 500);
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("limits-and-usage")) {
      calls.push({ url: u, usage: true });
      const j = json({ limits_and_usage: { units_usage_api_key: usage } });
      return j;
    }
    calls.push({ url: u, init, body: init.body ? JSON.parse(init.body) : null });
    return handler(u, init, { bump: (n) => (usage += n) });
  };
  const sitePages = [{ projectId: "p1", url: "https://client.example/", kind: "home" }, { projectId: "p1", url: "https://client.example/ceramic-coating/", kind: "service" }];
  const research = createResearch({ store, spend, readProject: async (id) => (id === "p1" ? project : null), readTables: async () => ({ sitePage: sitePages }), fetchImpl, env, now });
  return { db, store, calls, booked, spend, research, setHandler: (h) => (handler = h), usageNow: () => usage };
}
const stats = (store) => JSON.stringify(store.stats());
const dataCalls = (calls) => calls.filter((c) => !c.usage);

// --- the dry run writes nothing and calls nothing --------------------------------------------------------------------------------
{
  const t = setup();
  for (const [feature, source] of [["gap", "dataforseo"], ["gap", "ahrefs"], ["pages", "dataforseo"], ["pages", "ahrefs"], ["authority", "dataforseo"], ["authority", "ahrefs"], ["broken", "dataforseo"], ["broken", "ahrefs"]]) {
    const before = stats(t.store);
    const r = await t.research.pull({ client: "p1", feature, source });
    assert.equal(r.dryRun, true, `${feature}/${source}`);
    assert.equal(r.wrote, false);
    assert.ok(r.estimate.label, "a price is shown");
    assert.ok(r.estimate.dataforseoUsd > 0 || r.estimate.ahrefsUnits > 0, `${feature}/${source} has a price`);
    assert.equal(stats(t.store), before, "the store is unchanged");
  }
  assert.equal(t.calls.length, 0, "no request of any kind");
  assert.deepEqual(t.booked, { dataforseoUsd: 0, ahrefsUnits: 0 }, "nothing reserved");
  ok("the dry run of all eight reads shows a price and writes, reserves and calls nothing");
  const plan = await t.research.plan({ client: "p1", feature: "gap", source: "dataforseo" });
  assert.deepEqual(plan.targets.map((x) => x.domain), ["rival-a.example", "rival-b.example"], "the client's own domain is not a competitor; www is stripped");
  assert.equal(plan.estimate.dataforseoUsd, +(2 * (0.012 + 200 * 0.00012)).toFixed(4), "$0.012 + $0.00012 a row, two competitors, 200 rows each");
  const ah = await t.research.plan({ client: "p1", feature: "gap", source: "ahrefs" });
  assert.equal(ah.estimate.ahrefsUnits, 2 * 200 * 21);
  ok("the price is the Labs list price per competitor / Ahrefs units per row");
}

// --- keyword gap: DataForSEO ranked_keywords ------------------------------------------------------------------------------------
{
  const t = setup();
  t.setHandler((u) => {
    assert.match(u, /dataforseo_labs\/google\/ranked_keywords\/live$/);
    return task({ total_count: 2, items: [
      { keyword_data: { keyword: "Ceramic Coating Naples", keyword_info: { search_volume: 880, cpc: 4.2 } }, ranked_serp_element: { serp_item: { rank_group: 3, url: "https://rival-a.example/ceramic-coating-naples/", etv: 60.5 } } },
      { keyword_data: { keyword: "ppf near me", keyword_info: { search_volume: 320, cpc: 6 } }, ranked_serp_element: { serp_item: { rank_group: 8, relative_url: "/ppf/", etv: 12 } } },
    ] }, 0.0124);
  });
  const r = await t.research.pull({ client: "p1", feature: "gap", source: "dataforseo", confirm: true });
  assert.equal(r.ok, true);
  const first = t.calls[0];
  assert.equal(first.url, "https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live");
  assert.equal(first.init.method, "POST");
  assert.equal(first.init.headers.authorization, "Basic " + Buffer.from("login:pw").toString("base64"));
  assert.equal(first.body.length, 1, "one task");
  assert.deepEqual(first.body[0], { target: "rival-a.example", location_code: 2840, language_code: "en", item_types: ["organic"], ignore_synonyms: true, limit: 200, offset: 0, filters: ["ranked_serp_element.serp_item.rank_group", "<=", 20], order_by: ["keyword_data.keyword_info.search_volume,desc"] });
  assert.equal(dataCalls(t.calls).length, 2, "one request per competitor");
  const view = await t.research.gapView("p1");
  assert.equal(view.rows.length, 4);
  const k = view.rows.find((x) => x.domain === "rival-a.example" && x.keyword === "ceramic coating naples");
  assert.deepEqual({ position: k.position, url: k.url, volume: k.volume, traffic: k.traffic, cpc: k.cpc, source: k.source }, { position: 3, url: "https://rival-a.example/ceramic-coating-naples/", volume: 880, traffic: 60.5, cpc: 4.2, source: "dataforseo" });
  assert.equal(view.rows.find((x) => x.keyword === "ppf near me").url, "https://rival-a.example/ppf/", "a relative url is made absolute");
  assert.deepEqual(view.cities, ["Naples"]);
  // The cost recorded is the answer's own `cost`.
  assert.equal(+r.spent.dataforseoUsd.toFixed(4), 0.0248);
  assert.equal(t.store.reads({ feature: "gap" })[0].usd, 0.0124);
  assert.equal(t.booked.dataforseoUsd, 2 * +(0.012 + 200 * 0.00012).toFixed(4), "the estimate was reserved through the ceiling per request");
  ok("gap, DataForSEO ranked_keywords: request shape, auth, mapping, the answer's own cost recorded, the estimate reserved");
}

// --- keyword gap: DataForSEO domain_intersection ------------------------------------------------------------------------------
{
  const t = setup();
  let n = 0;
  t.setHandler((u) => {
    assert.match(u, /domain_intersection\/live$/);
    n++;
    return n % 2 ? task({ items: [{ keyword_data: { keyword: "tint naples", keyword_info: { search_volume: 500 } }, first_domain_serp_element: { rank_group: 2, url: "https://rival-a.example/tint/", etv: 40 }, second_domain_serp_element: null }] }, 0.0121) : task({ items: [{ keyword_data: { keyword: "ceramic naples", keyword_info: { search_volume: 700 } }, first_domain_serp_element: { rank_group: 1, url: "https://rival-a.example/c/" }, second_domain_serp_element: { rank_group: 17 } }] }, 0.0121);
  });
  const r = await t.research.pull({ client: "p1", feature: "gap", source: "dataforseo", method: "intersection", competitors: ["rival-a.example"], confirm: true });
  assert.equal(r.ok, true);
  const [c1, c2] = dataCalls(t.calls);
  assert.equal(c1.body[0].target1, "rival-a.example");
  assert.equal(c1.body[0].target2, "client.example");
  assert.equal(c1.body[0].intersections, false, "they rank, the client does not");
  assert.equal(c2.body[0].intersections, true, "both rank");
  assert.deepEqual(c2.body[0].filters, [["first_domain_serp_element.rank_group", "<=", 20], "and", ["second_domain_serp_element.rank_group", ">", 10]]);
  const rows = (await t.research.gapView("p1")).rows;
  assert.equal(rows.find((x) => x.keyword === "tint naples").clientPosition, null);
  assert.equal(rows.find((x) => x.keyword === "ceramic naples").clientPosition, 17);
  ok("gap, DataForSEO domain_intersection: two requests (they rank and you don't; both rank), the client's own Labs position kept");
  const estimate = (await t.research.plan({ client: "p1", feature: "gap", source: "dataforseo", method: "intersection", competitors: ["rival-a.example"] })).estimate;
  assert.equal(estimate.requests, 2);
}

// --- keyword gap: Ahrefs organic-keywords + units read back --------------------------------------------------------------------
{
  const t = setup();
  t.setHandler((u, init, h) => {
    const url = new URL(u);
    assert.equal(url.origin + url.pathname, "https://api.ahrefs.com/v3/site-explorer/organic-keywords");
    assert.equal(init.headers.authorization, "Bearer ahk");
    h.bump(4210); // what Ahrefs charged for this request
    return json({ keywords: [{ keyword: "boat detailing naples", best_position: 4, best_position_url: "https://rival-a.example/boat/", volume: 260, sum_traffic: 31, cpc: 350 }] });
  });
  const r = await t.research.pull({ client: "p1", feature: "gap", source: "ahrefs", competitors: ["rival-a.example"], confirm: true });
  const call = dataCalls(t.calls)[0];
  const q = new URL(call.url).searchParams;
  assert.equal(q.get("target"), "rival-a.example");
  assert.equal(q.get("mode"), "subdomains");
  assert.equal(q.get("country"), "us");
  assert.match(q.get("date"), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(q.get("select"), "keyword,best_position,best_position_url,volume,sum_traffic,cpc");
  assert.deepEqual(JSON.parse(q.get("where")), { field: "best_position", is: ["lte", 20] });
  assert.equal(q.get("order_by"), "volume:desc");
  assert.equal(q.get("limit"), "200");
  const row = (await t.research.gapView("p1")).rows[0];
  assert.deepEqual({ keyword: row.keyword, position: row.position, url: row.url, volume: row.volume, traffic: row.traffic, cpc: row.cpc, source: row.source }, { keyword: "boat detailing naples", position: 4, url: "https://rival-a.example/boat/", volume: 260, traffic: 31, cpc: 3.5, source: "ahrefs" });
  assert.equal(r.reads[0].units, 4210, "units are read back from limits-and-usage around the read");
  assert.equal(t.store.reads({ feature: "gap" })[0].units, 4210);
  assert.equal(t.calls.filter((c) => c.usage).length, 2, "the free usage read, before and after");
  assert.equal(t.booked.ahrefsUnits, 4210 + 0, "the estimate (200 rows x 21 = 4,200) plus what Ahrefs charged beyond it");
  ok("gap, Ahrefs organic-keywords: request shape, bearer key, cents to dollars, units read back, the excess booked to the ceiling");
}

// --- top pages ------------------------------------------------------------------------------------------------------------------
{
  const t = setup();
  t.setHandler((u) => {
    assert.match(u, /relevant_pages\/live$/);
    return task({ items: [{ page_address: "https://rival-a.example/ceramic-coating-naples/", metrics: { organic: { etv: 300.4, count: 41, estimated_paid_traffic_cost: 900 } } }, { page_address: "https://rival-a.example/", metrics: { organic: { etv: 120, count: 20 } } }] }, 0.0124);
  });
  // a gap read first, so the page's top keyword and keywords are known
  const gapRead = t.store.addRead({ feature: "gap", client: "p1", domain: "rival-a.example", source: "ahrefs" });
  t.store.addKeywords({ ...gapRead, client: "p1", domain: "rival-a.example", source: "ahrefs" }, [{ keyword: "ceramic coating naples", position: 3, url: "https://rival-a.example/ceramic-coating-naples/", volume: 880, traffic: 60 }, { keyword: "naples ceramic", position: 5, url: "https://rival-a.example/ceramic-coating-naples", volume: 90, traffic: 5 }]);
  await t.research.pull({ client: "p1", feature: "pages", source: "dataforseo", competitors: ["rival-a.example"], confirm: true });
  const c = dataCalls(t.calls)[0];
  assert.deepEqual(c.body[0], { target: "rival-a.example", location_code: 2840, language_code: "en", item_types: ["organic"], ignore_synonyms: true, limit: 50, order_by: ["metrics.organic.etv,desc"] });
  const v = await t.research.pagesView("p1");
  const page = v.pages.find((p) => p.url.endsWith("naples/"));
  assert.deepEqual({ traffic: page.traffic, keywords: page.keywords, topKeyword: page.topKeyword, topPosition: page.topPosition }, { traffic: 300.4, keywords: 41, topKeyword: "ceramic coating naples", topPosition: 3 }, "Labs names no top keyword: it is the stored keyword with the most traffic on that page");
  assert.deepEqual(page.keywordsInGap, ["ceramic coating naples", "naples ceramic"], "a page links into the keyword gap");
  ok("top pages, DataForSEO relevant_pages: request shape, mapping, top keyword and gap keywords linked from stored rows");
}
{
  const t = setup();
  t.setHandler((u, init, h) => {
    const url = new URL(u);
    assert.equal(url.pathname, "/v3/site-explorer/top-pages");
    h.bump(1090);
    return json({ pages: [{ url: "https://rival-a.example/ppf/", sum_traffic: 210, keywords: 33, top_keyword: "Paint Protection Film Naples", top_keyword_best_position: 2, top_keyword_volume: 400, value: 15000 }] });
  });
  const r = await t.research.pull({ client: "p1", feature: "pages", source: "ahrefs", competitors: ["rival-a.example"], confirm: true });
  const q = new URL(dataCalls(t.calls)[0].url).searchParams;
  assert.equal(q.get("select"), "url,sum_traffic,keywords,top_keyword,top_keyword_best_position,top_keyword_volume,value");
  assert.equal(q.get("order_by"), "sum_traffic:desc");
  assert.equal(q.get("limit"), "50");
  const p = (await t.research.pagesView("p1")).pages[0];
  assert.deepEqual({ traffic: p.traffic, keywords: p.keywords, topKeyword: p.topKeyword, topPosition: p.topPosition, topVolume: p.topVolume, value: p.value }, { traffic: 210, keywords: 33, topKeyword: "paint protection film naples", topPosition: 2, topVolume: 400, value: 150 });
  assert.equal(r.reads[0].units, 1090);
  ok("top pages, Ahrefs top-pages: request shape, mapping (top keyword native), units read back");
}

// --- authority: Ahrefs (3 requests) and DataForSEO (2), once a month ------------------------------------------------------------
{
  const t = setup();
  t.setHandler((u, init, h) => {
    const url = new URL(u);
    h.bump(50);
    if (url.pathname.endsWith("domain-rating-history")) return json({ domain_ratings: [{ date: "2025-10-01", domain_rating: 21 }, { date: "2026-09-01", domain_rating: 30.5 }, { date: "2026-10-01", domain_rating: 31 }] });
    if (url.pathname.endsWith("metrics-history")) return json({ metrics: [{ date: "2026-09-01", org_cost: 100, org_traffic: 410, paid_cost: 0, paid_traffic: 0 }, { date: "2026-10-01", org_cost: 110, org_traffic: 450, paid_cost: 0, paid_traffic: 0 }] });
    if (url.pathname.endsWith("refdomains-history")) return json({ refdomains: [{ date: "2026-09-01", refdomains: 60 }, { date: "2026-10-01", refdomains: 64 }] });
    return json({}, 404);
  });
  const plan = await t.research.plan({ client: "p1", feature: "authority", source: "ahrefs" });
  assert.deepEqual(plan.targets.map((x) => `${x.domain}:${x.action}:${x.months}`), ["client.example:read:25", "rival-a.example:read:25", "rival-b.example:read:25"], "the client and its competitors, 24 months back on a first read (25 months counting this one)");
  assert.equal(plan.estimate.ahrefsUnits, 3 * 3 * 50, "three requests a site at one unit a month row, at least 50 each");
  const r = await t.research.pull({ client: "p1", feature: "authority", source: "ahrefs", confirm: true });
  assert.equal(r.ok, true);
  assert.equal(dataCalls(t.calls).length, 9, "3 requests x 3 sites");
  const first = new URL(dataCalls(t.calls)[0].url);
  assert.equal(first.pathname, "/v3/site-explorer/domain-rating-history");
  assert.equal(first.searchParams.get("target"), "client.example");
  assert.equal(first.searchParams.get("date_from"), "2024-10-01");
  assert.equal(first.searchParams.get("history_grouping"), "monthly");
  const m = new URL(dataCalls(t.calls)[1].url);
  assert.equal(m.pathname, "/v3/site-explorer/metrics-history");
  assert.equal(m.searchParams.get("mode"), "subdomains");
  const series = t.store.authoritySeries(["client.example"]);
  assert.deepEqual(series.map((s) => `${s.month}:${s.dr}:${s.orgTraffic}:${s.refdomains}`), ["2025-10:21:null:null", "2026-09:30.5:410:60", "2026-10:31:450:64"]);
  assert.equal(r.reads[0].units, 150, "3 requests of 50 units, read back");
  // The same month again: refused before a single request.
  const callsBefore = t.calls.length;
  const again = await t.research.pull({ client: "p1", feature: "authority", source: "ahrefs", confirm: true });
  assert.equal(again.wrote, false);
  assert.equal(t.calls.length, callsBefore, "a month already stored is never bought again");
  const p2 = await t.research.plan({ client: "p1", feature: "authority", source: "ahrefs" });
  assert.ok(p2.targets.every((x) => x.action === "skip" && /already read in 2026-10/.test(x.reason)));
  assert.match(p2.note, /nothing to buy until next month/);
  // Another client sharing a competitor: the site's month is still not bought again.
  const other = await t.research.plan({ client: "p1", feature: "authority", source: "dataforseo" });
  assert.ok(other.targets.every((x) => x.action === "read"), "the other source is a separate series and a separate price");
  // Next month: only from the last stored month.
  clock = Date.parse("2026-11-03T08:00:00Z");
  const p3 = await t.research.plan({ client: "p1", feature: "authority", source: "ahrefs" });
  assert.deepEqual(p3.targets.map((x) => `${x.action}:${x.from}:${x.months}`), ["read:2026-10-01:2", "read:2026-10-01:2", "read:2026-10-01:2"]);
  assert.equal(p3.estimate.ahrefsUnits, 3 * 3 * 50, "later months cost the minimum a request");
  clock = Date.parse("2026-10-21T12:00:00Z");
  ok("authority, Ahrefs: three requests a site, monthly points merged, units read back, a site's month bought once, later months only the new ones");
}
{
  const t = setup();
  t.setHandler((u) => {
    if (u.includes("historical_rank_overview")) return task({ items: [{ year: 2026, month: 9, metrics: { organic: { etv: 800, count: 120 } } }, { year: 2026, month: 10, metrics: { organic: { etv: 850, count: 131 } } }] }, 0.1224);
    if (u.endsWith("/v3/backlinks/history/live")) return task({ items: [{ date: "2026-09-30", rank: 41, backlinks: 900, referring_domains: 70 }, { date: "2026-10-31", rank: 43, backlinks: 950, referring_domains: 72 }] }, 0.0241);
    return json({}, 404);
  });
  const r = await t.research.pull({ client: "p1", feature: "authority", source: "dataforseo", confirm: true });
  assert.equal(r.ok, true);
  const hist = dataCalls(t.calls)[0];
  assert.equal(hist.url, "https://api.dataforseo.com/v3/dataforseo_labs/google/historical_rank_overview/live");
  assert.deepEqual(hist.body[0], { target: "client.example", location_code: 2840, language_code: "en", date_from: "2024-10-01" });
  const back = dataCalls(t.calls)[1];
  assert.equal(back.url, "https://api.dataforseo.com/v3/backlinks/history/live");
  assert.deepEqual(back.body[0], { target: "client.example", date_from: "2024-10-01", date_to: "2026-10-21", rank_scale: "one_hundred" });
  const rows = t.store.authoritySeries(["client.example"]);
  assert.deepEqual(rows.map((s) => `${s.month}:${s.rank}:${s.orgTraffic}:${s.orgKeywords}:${s.refdomains}:${s.dr}`), ["2026-09:41:800:120:70:null", "2026-10:43:850:131:72:null"], "DataForSEO's rank (0-100) is kept apart from Domain Rating");
  assert.equal(+r.spent.dataforseoUsd.toFixed(4), +(3 * (0.1224 + 0.0241)).toFixed(4), "each answer's own cost");
  ok("authority, DataForSEO: historical_rank_overview + backlinks history request shapes, rank kept apart from Domain Rating, costs from the answers");
}

// --- broken backlinks -----------------------------------------------------------------------------------------------------------
{
  const t = setup();
  t.setHandler((u, init, h) => {
    const url = new URL(u);
    assert.equal(url.pathname, "/v3/site-explorer/broken-backlinks");
    h.bump(300);
    return json({ backlinks: [
      { url_from: "https://blog.example/post", url_to: "https://client.example/ceramic-coating-naples-fl/", anchor: "ceramic coating", http_code_target: 404, domain_rating_source: 55, first_seen_link: "2026-01-02T00:00:00Z", last_visited: "2026-10-02T00:00:00Z" },
      { url_from: "https://dir.example/x", url_to: "https://client.example/old-page", anchor: "Rival", http_code_target: 410, domain_rating_source: 20, first_seen_link: "2025-05-02T00:00:00Z", last_visited: "2026-09-02T00:00:00Z" },
      { url_from: "https://skip.example/", url_to: "https://client.example/err", anchor: "x", http_code_target: 500, domain_rating_source: 70 },
    ] });
  });
  const r = await t.research.pull({ client: "p1", feature: "broken", source: "ahrefs", confirm: true });
  const q = new URL(dataCalls(t.calls)[0].url).searchParams;
  assert.equal(q.get("target"), "client.example");
  assert.equal(q.get("select"), "url_from,url_to,anchor,http_code_target,domain_rating_source,first_seen_link,last_visited");
  assert.deepEqual(JSON.parse(q.get("where")), { or: [{ field: "http_code_target", is: ["eq", 404] }, { field: "http_code_target", is: ["eq", 410] }] });
  assert.equal(r.reads[0].rows, 2, "only 404 and 410 are kept");
  const v = await t.research.brokenView("p1");
  assert.equal(v.pages, 2, "the live inventory is read for suggestions");
  const dead = v.rows.find((x) => x.status === 404);
  assert.equal(dead.suggestion.url, "https://client.example/ceramic-coating/", "the closest live page by the slug's words");
  assert.deepEqual(dead.suggestion.shared, ["ceramic", "coating"]);
  assert.deepEqual({ anchor: dead.anchor, dr: dead.dr, firstSeen: dead.firstSeen, domainFrom: dead.domainFrom }, { anchor: "ceramic coating", dr: 55, firstSeen: "2026-01-02", domainFrom: "blog.example" });
  const old = v.rows.find((x) => x.status === 410);
  assert.equal(old.suggestion.weak, true, "no shared word: the home page, said to be weak");
  assert.equal(old.suggestion.url, "https://client.example/");
  ok("broken backlinks, Ahrefs: request shape, 404/410 only, suggestion from the live site inventory (weak home fallback flagged)");
}
{
  const t = setup();
  t.setHandler((u) => task({ items: [
    { url_from: "https://a.example/p", domain_from: "a.example", url_to: "https://client.example/gone", url_to_status_code: 404, anchor: "x", first_seen: "2026-02-01 00:00:00 +00:00", last_seen: "2026-10-01 00:00:00 +00:00" },
    { url_from: "https://b.example/p", domain_from: "b.example", url_to: "https://client.example/err", url_to_status_code: 503, anchor: "y" },
  ] }, 0.0241));
  const r = await t.research.pull({ client: "p1", feature: "broken", source: "dataforseo", confirm: true });
  const c = dataCalls(t.calls)[0];
  assert.equal(c.url, "https://api.dataforseo.com/v3/backlinks/backlinks/live");
  assert.deepEqual(c.body[0], { target: "client.example", mode: "as_is", filters: ["is_broken", "=", true], order_by: ["rank,desc"], limit: 200, offset: 0, include_subdomains: true, backlinks_status_type: "live" });
  assert.equal(r.reads[0].rows, 1, "a 5xx is not a dead page");
  assert.equal(t.store.reads({ feature: "broken" })[0].usd, 0.0241);
  ok("broken backlinks, DataForSEO: request shape (is_broken), 404/410 kept, the answer's cost recorded");
}

// --- the daily ceiling stops a read, keeps what it has, says so ------------------------------------------------------------------
{
  // room for exactly one competitor's request (about $0.036), not the second
  const t = setup({ ceiling: 0.04 });
  t.setHandler(() => task({ items: [{ keyword_data: { keyword: "kw one", keyword_info: { search_volume: 10 } }, ranked_serp_element: { serp_item: { rank_group: 1, url: "https://x.example/" } } }] }, 0.0121));
  const r = await t.research.pull({ client: "p1", feature: "gap", source: "dataforseo", confirm: true });
  assert.equal(dataCalls(t.calls).length, 1, "the second request was never made");
  assert.match(r.stopped, /ceiling/);
  assert.equal(r.reads.filter((x) => x.ok).length, 1, "what was fetched is kept");
  assert.equal((await t.research.gapView("p1")).rows.length, 1);
  ok("the spend ceiling stops the read before the next request, keeps what it has and says why");
  // a ceiling already reached: nothing is called and nothing stored
  const z = setup({ ceiling: 0 });
  const rz = await z.research.pull({ client: "p1", feature: "pages", source: "dataforseo", confirm: true });
  assert.equal(z.calls.length, 0);
  assert.equal(rz.wrote, false);
  assert.match(rz.stopped, /ceiling/);
  assert.equal(JSON.stringify(z.store.stats()), JSON.stringify({ reads: 0, keywords: 0, pages: 0, authority: 0, broken: 0 }), "no read row for a refused read");
  ok("a ceiling already reached calls nothing and stores nothing");
}

// --- errors: a failed read is kept, flagged, and stops the run -------------------------------------------------------------------
{
  const t = setup();
  t.setHandler(() => json({ error: { message: "Invalid token" } }, 401));
  const r = await t.research.pull({ client: "p1", feature: "gap", source: "ahrefs", confirm: true });
  assert.equal(r.ok, false);
  assert.match(r.stopped, /Invalid token/);
  assert.equal(dataCalls(t.calls).length, 1, "nothing is bought in a loop after a failure");
  assert.equal(t.store.reads({ feature: "gap" })[0].status, "failed");
  const noKey = createResearch({ store: t.store, spend: t.spend, readProject: async () => project, fetchImpl: async () => json({}), env: {}, now });
  const nk = await noKey.pull({ client: "p1", feature: "gap", source: "ahrefs", confirm: true });
  assert.equal(nk.code, "no-key");
  ok("an error answer stops the run and is kept as a failed read; a missing key is refused before any request");
}

// --- the monthly authority switch: off until switched on, its monthly cost shown, one pass a month ---------------------------------
{
  const t = setup();
  t.setHandler((u, init, h) => {
    h.bump(50);
    const p = new URL(u).pathname;
    if (p.endsWith("domain-rating-history")) return json({ domain_ratings: [{ date: "2026-10-01", domain_rating: 33 }] });
    if (p.endsWith("metrics-history")) return json({ metrics: [{ date: "2026-10-01", org_traffic: 100 }] });
    return json({ refdomains: [{ date: "2026-10-01", refdomains: 9 }] });
  });
  const sched = createResearchScheduler({ research: t.research, store: t.store, readProject: async () => project, now, log: { warn() {} } });
  let tick = await sched.tick();
  assert.deepEqual(tick.clients, [], "off for every client by default");
  assert.equal(t.calls.length, 0);
  const dry = await t.research.setAuthoritySwitch({ client: "p1", on: true, source: "ahrefs" });
  assert.equal(dry.wrote, false, "switching on without confirm only shows the monthly cost");
  assert.equal(dry.switch.on, false);
  assert.equal(dry.domains, 3);
  assert.equal(dry.monthly.ahrefsUnits, 3 * 3 * 50, "the monthly cost shown first");
  assert.match(dry.note, /3 sites once a month/);
  assert.equal(t.store.getSwitch("p1", "authority").on, false);
  const on = await t.research.setAuthoritySwitch({ client: "p1", on: true, source: "ahrefs", confirm: true });
  assert.equal(on.switch.on, true);
  assert.equal(on.switch.source, "ahrefs");
  tick = await sched.tick();
  assert.equal(tick.clients[0].reads, 3);
  assert.equal(dataCalls(t.calls).length, 9);
  const n = t.calls.length;
  tick = await sched.tick();
  assert.equal(tick.clients[0].status, "everything already read this month");
  assert.equal(t.calls.length, n, "a second pass in the same month makes no request");
  assert.equal(t.store.reads({ feature: "authority" })[0].trigger, "schedule");
  const off = await t.research.setAuthoritySwitch({ client: "p1", on: false });
  assert.equal(off.switch.on, false, "off needs no confirm");
  clock = Date.parse("2026-11-02T00:00:00Z");
  tick = await sched.tick();
  assert.deepEqual(tick.clients, [], "off again: nothing runs next month");
  clock = Date.parse("2026-10-21T12:00:00Z");
  ok("the monthly switch: off by default, monthly cost first, on needs confirm, one pass a month, nothing after it is switched off");
}

// --- two reads at once never buy a site's month twice ----------------------------------------------------------------------------
{
  const t = setup();
  t.setHandler(async (u, init, h) => {
    await new Promise((r) => setTimeout(r, 5));
    h.bump(50);
    const p = new URL(u).pathname;
    if (p.endsWith("domain-rating-history")) return json({ domain_ratings: [{ date: "2026-10-01", domain_rating: 33 }] });
    if (p.endsWith("metrics-history")) return json({ metrics: [{ date: "2026-10-01", org_traffic: 100 }] });
    return json({ refdomains: [{ date: "2026-10-01", refdomains: 9 }] });
  });
  const [a, b] = await Promise.all([t.research.pull({ client: "p1", feature: "authority", source: "ahrefs", confirm: true }), t.research.pull({ client: "p1", feature: "authority", source: "ahrefs", confirm: true, trigger: "schedule" })]);
  assert.equal(dataCalls(t.calls).length, 9, "3 requests x 3 sites, once");
  assert.equal(t.store.reads({ feature: "authority" }).filter((r) => r.status === "ok").length, 3);
  assert.equal([...a.reads, ...b.reads].filter((r) => r.skipped).length, 3, "the other run skipped every site, saying why");
  ok("two reads at once (a person and the monthly pass) buy a site's month once");
}

// --- the DataForSEO spend ledger sees the run: feature, client, who asked, what it was expected to cost -------------------------------
{
  const t = setup();
  const recorded = [];
  const runs = [];
  setSpendHooks({ record: (c) => void recorded.push(c), beginRun: (ctx) => (runs.push(ctx), { id: "run1" }), endRun: () => {}, beforeCall: () => {} });
  try {
    t.setHandler(() => task({ items: [] }, 0.012));
    await t.research.pull({ client: "p1", feature: "pages", source: "dataforseo", competitors: ["rival-a.example"], confirm: true });
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].ctx.feature, "competitor-research");
    assert.equal(recorded[0].ctx.client, "p1");
    assert.equal(recorded[0].ctx.source, "person");
    assert.equal(recorded[0].expected, +(0.012 + 50 * 0.00012).toFixed(4), "the price shown is the price the ledger judges the charge against");
    assert.equal(recorded[0].json.tasks[0].cost, 0.012, "the answer's own cost is what the ledger books");
    assert.equal(runs[0].action, "Top pages");
    // an Ahrefs read makes no DataForSEO call: the ledger sees nothing
    recorded.length = 0;
    t.setHandler(() => json({ pages: [] }));
    await t.research.pull({ client: "p1", feature: "pages", source: "ahrefs", competitors: ["rival-a.example"], confirm: true });
    assert.equal(recorded.length, 0);
  } finally {
    setSpendHooks(null);
  }
  ok("the spend ledger is told the run (feature, client, who asked, the expected price); an Ahrefs read is not a DataForSEO charge");
}

// --- the HTTP routes: plan and a dry-run pull are free; confirm runs; a second start while running is refused ---------------------
{
  const t = setup();
  t.setHandler(() => task({ items: [] }, 0.012));
  const sent = [];
  const api = createResearchApi({ research: t.research, store: t.store, sendJson: (res, status, body) => sent.push({ status, body }), latestChecks: async () => [{ keyword: "kw", checkedAt: 1, items: [{ type: "organic", rankGroup: 4, domain: "client.example" }] }], now, waitMs: 5 });
  const call = (method, path) => api({ method }, {}, new URL(`http://x${path}`));
  await call("GET", "/api/research/plan?client=p1&feature=pages&source=dataforseo");
  assert.equal(sent.at(-1).status, 200);
  assert.equal(sent.at(-1).body.dryRun, true);
  await call("POST", "/api/research/pull?client=p1&feature=pages&source=dataforseo");
  assert.equal(sent.at(-1).body.dryRun, true, "a pull without confirm=1 is the plan");
  assert.equal(t.calls.length, 0);
  await call("POST", "/api/research/pull?client=p1&feature=pages&source=dataforseo&confirm=1");
  assert.equal(sent.at(-1).status, 200);
  assert.equal(sent.at(-1).body.wrote, true);
  await call("GET", "/api/research/gap?client=p1");
  assert.deepEqual(sent.at(-1).body.ownChecks, [{ keyword: "kw", position: 4, checkedAt: 1 }], "the client's own latest-check positions ride along, free");
  await call("POST", "/api/research/pull?client=nope&feature=pages&source=dataforseo");
  assert.equal(sent.at(-1).status, 404);
  await call("POST", "/api/research/pull?client=p1&feature=nonsense&source=dataforseo");
  assert.equal(sent.at(-1).status, 400);
  ok("routes: plan and an unconfirmed pull are free; confirm=1 runs; the client's checks ride along on the gap read; bad input is refused");
}

console.log("research_check: all passed");
process.exit(0);
