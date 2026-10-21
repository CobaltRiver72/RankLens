// Pulling a competitor's backlinks from DataForSEO / Ahrefs / Semrush (server/backlinkPull.mjs, Phase 3),
// against FAKE provider responses: nothing real is called and nothing is spent.
// Run: node test/backlink_pull_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { estimatePull, pullCompetitorBacklinks, pullSources } from "../server/backlinkPull.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pull-"));
const { store } = await openMarketStore(path.join(dir, "market.sqlite"));
const env = { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p", AHREFS_API_KEY: "a", SEMRUSH_API_KEY: "s" };
let booked = { dataforseoUsd: 0, ahrefsUnits: 0, semrushUnits: 0 };
let ceiling = Infinity;
const spend = {
  async reserve(c) {
    const total = (c.dataforseoUsd ?? 0) + (c.ahrefsUnits ?? 0) + (c.semrushUnits ?? 0);
    if (total > ceiling) return { ok: false, reason: "daily ceiling reached" };
    for (const k of Object.keys(booked)) booked[k] += c[k] ?? 0;
    return { ok: true };
  },
  async record(c) {
    for (const k of Object.keys(booked)) booked[k] += c[k] ?? 0;
  },
};
const calls = [];
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
let ahrefsUsage = 1000;
// Fake providers that behave like the real ones: DataForSEO pages by offset with a total_count; Ahrefs returns
// at most AHREFS_CAP rows a request whatever is asked (the plan cap) and filters by `where first_seen`.
const DFS_TOTAL = 2500;
const dfsLink = (n) => ({ domain_from: n % 2 ? `site${n}.example` : `www.blog${n}.example`, url_from: `https://site${n}.example/p`, url_to: "https://rival.example/", anchor: n === 0 ? "Rival" : `anchor ${n}`, dofollow: n % 2 === 0, first_seen: "2025-01-02 00:00:00 +00:00", last_seen: "2026-10-01 00:00:00 +00:00", is_lost: false, domain_from_rank: 1000 - n, backlink_spam_score: n === 1 ? 90 : 3, page_from_rank: 200 + n, semantic_location: ["article", "aside", "footer", "nav", "section", null][n % 6] });
const AHREFS_CAP = 2;
const AHREFS_ROWS = [
  { url_from: "https://a.example/1", first_seen: "2026-09-05T00:00:00Z", domain_rating_source: 44 },
  { url_from: "https://b.example/1", first_seen: "2026-08-01T00:00:00Z", domain_rating_source: 30 },
  { url_from: "https://c.example/1", first_seen: "2026-07-01T00:00:00Z", domain_rating_source: 20 },
  { url_from: "https://d.example/1", first_seen: "2026-07-01T00:00:00Z", domain_rating_source: 10 }, // same time as c: a tie across a page edge
  { url_from: "https://e.example/1", first_seen: "2025-01-01T00:00:00Z", domain_rating_source: 5 },
].map((r) => ({ ...r, url_to: "https://rival.example/", anchor: "a", is_dofollow: true, last_seen: "2026-10-01T00:00:00Z", is_lost: false }));
const fetchImpl = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  const u = new URL(url);
  if (u.hostname === "api.dataforseo.com") {
    const task = JSON.parse(init.body)[0];
    assert.equal(task.target, "rival.example");
    assert.match(init.headers.authorization, /^Basic /);
    assert.ok(!u.pathname.endsWith("/referring_domains/live"), "never the referring-domains endpoint: it has no anchors or rel");
    if (task.mode === "one_per_domain") return json({ tasks: [{ status_code: 20000, cost: 0.0251, result: [{ total_count: 1, items: [{ ...dfsLink(0), domain_from: "news.example", url_from: "https://news.example/a", anchor: "Rival Co" }] }] }] });
    const items = [];
    for (let n = task.offset; n < Math.min(DFS_TOTAL, task.offset + task.limit); n++) items.push(dfsLink(n));
    return json({ tasks: [{ status_code: 20000, cost: +(0.024 + items.length * 0.000036).toFixed(5), result: [{ total_count: DFS_TOTAL, items }] }] });
  }
  if (u.hostname === "api.ahrefs.com") {
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: ahrefsUsage } });
    assert.equal(u.searchParams.get("target"), "rival.example");
    assert.equal(u.searchParams.get("history"), "live");
    assert.equal(u.searchParams.get("order_by"), "first_seen:desc");
    assert.match(u.searchParams.get("select"), /domain_rating_source/);
    let rows = AHREFS_ROWS;
    const where = u.searchParams.get("where");
    if (where) {
      const w = JSON.parse(where);
      const [op, v] = w.is;
      rows = rows.filter((r) => (op === "lte" ? r.first_seen <= v : r.first_seen < v));
    }
    ahrefsUsage += 300;
    return json({ backlinks: rows.slice(0, Math.min(AHREFS_CAP, Number(u.searchParams.get("limit")))) });
  }
  if (u.hostname === "api.semrush.com") {
    assert.equal(u.searchParams.get("target_type"), "root_domain");
    if (u.searchParams.get("target") === "empty.example") return { ok: true, status: 200, text: async () => "ERROR 50 :: NOTHING FOUND" };
    if (u.searchParams.get("target") === "broken.example") return { ok: true, status: 200, text: async () => "ERROR 132 :: API UNITS BALANCE IS ZERO" };
    if (u.searchParams.get("type") === "backlinks_refdomains") return { ok: true, status: 200, text: async () => "Domain;Domain Ascore;Backlinks Num;First Seen;Last Seen\nchamber.example;35;4;1609459200;1727740800\n" };
    return { ok: true, status: 200, text: async () => "Source Url;Target Url;Anchor;Nofollow;Page Ascore;First Seen;Last Seen;Lostlink\nhttps://dir.example/x;https://rival.example/;Rival Detailing;false;12;1609459200;1727740800;false\n" };
  }
  throw new Error(`unexpected ${url}`);
};
const deps = { store, spend, fetchImpl, env, now: () => Date.parse("2026-10-05T12:00:00Z") };

{
  assert.deepEqual(pullSources(env), { dataforseo: true, ahrefs: true, semrush: true, mangools: false }, "no Mangools key in this fake environment");
  assert.deepEqual(pullSources({}), { dataforseo: false, ahrefs: false, semrush: false, mangools: false });
  assert.equal(estimatePull({ source: "dataforseo", limit: 1000 }).dataforseoUsd, 0.06);
  assert.equal(estimatePull({ source: "ahrefs", limit: 5 }).ahrefsUnits, 50, "Ahrefs' 50-unit minimum");
  assert.equal(estimatePull({ source: "semrush", limit: 100 }).semrushUnits, 4000);
  assert.equal(estimatePull({ source: "dataforseo", limit: 99999 }).rows, 20000, "DataForSEO's offset goes to 20,000");
  assert.equal(estimatePull({ source: "dataforseo", limit: 2500 }).dataforseoUsd, +(3 * 0.024 + 2500 * 0.000036).toFixed(4), "three requests");
  assert.throws(() => estimatePull({ source: "moz" }), /source must be/);
  ok("estimates: DataForSEO $0.024 a request + $0.000036 a row, Ahrefs 50-unit minimum, Semrush 40 a line, up to 20,000 rows");
}
{
  const r = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "https://www.Rival.example/", source: "dataforseo", limit: 5000 });
  assert.equal(r.ok, true);
  assert.equal(r.rows, 2500, "every page fetched until the total: 1,000 + 1,000 + 500");
  assert.equal(r.total, 2500);
  assert.equal(r.pages, 3);
  assert.equal(r.spent.dataforseoUsd, +(3 * 0.024 + 2500 * 0.000036).toFixed(4), "the providers' own costs added up");
  const offsets = calls.filter((c) => c.url.includes("dataforseo")).map((c) => JSON.parse(c.init.body)[0].offset);
  assert.deepEqual(offsets, [0, 1000, 2000]);
  assert.equal(booked.dataforseoUsd, +(2 * (0.024 + 1000 * 0.000036) + (0.024 + 1000 * 0.000036)).toFixed(4), "each page reserved through the ceiling before its request");
  const s = store.competitorSummaries("p1").find((c) => c.competitor === "rival.example");
  assert.equal(s.imports[0].source, "api");
  const d = store.competitorDomains("p1");
  assert.equal(d.find((x) => x.domain === "site1.example").spam, 90, "DataForSEO's spam score kept");
  assert.equal(d.find((x) => x.domain === "blog0.example").rank, 1000, "rank kept apart from DR; www. stripped");
  // Contract §13.3: the linking page's strength and where the link sits, for LinkMap's link weight.
  const byDom = new Map(store.competitorLinks("p1", "rival.example").map((l) => [l.sourceDomain, l]));
  assert.deepEqual(["blog0.example", "site1.example", "blog2.example", "site3.example", "blog4.example", "site5.example"].map((x) => [byDom.get(x).pageRank, byDom.get(x).placement]), [[200, "article"], [201, "sidebar"], [202, "footer"], [203, "menu"], [204, "other"], [205, null]], "page rank kept; semantic location → article / sidebar / footer / menu / other, none → not judged");
  const one = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", perDomain: true });
  assert.equal(one.report, "backlinks", "one per domain is still real links, with anchors and rel");
  assert.equal(JSON.parse(calls.at(-1).init.body)[0].mode, "one_per_domain");
  ok("DataForSEO: paged by offset to the total (2,500 = 3 requests), each page through the ceiling, costs recorded");
}
{
  const before = calls.length;
  const bookedBefore = booked.ahrefsUnits;
  const r = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "ahrefs", limit: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.pageCap, 2, "the plan's cap per request, seen on the first page");
  assert.equal(r.rows, 5, "all 5 fetched across date-paged requests, the tie at the page edge included");
  const wheres = calls.slice(before).filter((c) => c.url.includes("all-backlinks")).map((c) => new URL(c.url).searchParams.get("where"));
  assert.equal(wheres[0], null, "the first page has no filter");
  assert.match(wheres[1], /"lte","2026-08-01T00:00:00Z"/, "then: first seen at or before the oldest seen so far");
  const links = store.competitorLinks("p1", "rival.example");
  assert.deepEqual(links.map((l) => l.sourceDomain).filter((d) => /^[a-e]\.example$/.test(d)).sort(), ["a.example", "b.example", "c.example", "d.example", "e.example"]);
  assert.equal(store.competitorSummaries("p1").find((c) => c.competitor === "rival.example").imports.find((i) => i.tool === "ahrefs").rows, 5);
  assert.ok(links.some((l) => l.sourceDomain === "a.example" && l.dr === 44));
  assert.ok(booked.ahrefsUnits - bookedBefore >= r.spent.ahrefsUnits, "the units really used are booked against the ceiling");
  ok("Ahrefs: past the plan's 250-a-request cap by date paging (here a cap of 2), ties kept, real units booked");
}
{
  const r = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "semrush", limit: 10 });
  assert.equal(r.rows, 1);
  assert.equal(r.spent.semrushUnits, 40);
  assert.equal(booked.semrushUnits, 400, "reserved 40 × the limit");
  const sl = store.competitorLinks("p1", "rival.example").find((l) => l.sourceDomain === "dir.example");
  assert.equal(sl.firstSeen, "2021-01-01");
  assert.equal(sl.nofollow, false);
  const ref = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "semrush", perDomain: true, limit: 10 });
  assert.equal(ref.report, "refdomains");
  const empty = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "empty.example", source: "semrush", limit: 10 });
  assert.equal(empty.rows, 0, "NOTHING FOUND is an empty result, not an error");
  await assert.rejects(pullCompetitorBacklinks(deps, { project: "p1", competitor: "broken.example", source: "semrush", limit: 10 }), /API UNITS BALANCE IS ZERO/);
  ok("Semrush: ';' CSV, unix dates, refdomains, 'nothing found' and errors said plainly");
}
{
  ceiling = 0;
  const before = calls.length;
  const r = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo" });
  assert.equal(r.ok, false);
  assert.match(r.stopped, /ceiling/);
  assert.equal(calls.length, before, "over the ceiling: nothing is called");
  await assert.rejects(pullCompetitorBacklinks({ ...deps, env: {} }, { project: "p1", competitor: "rival.example", source: "semrush" }), /No Semrush API key is saved/);
  await assert.rejects(pullCompetitorBacklinks(deps, { project: "p1", competitor: "not a domain", source: "dataforseo" }), /must be a domain/);
  ok("over the daily ceiling nothing is called; a missing key or a bad domain is refused before any call");
}
store.close();
console.log("backlink pull checks passed");
