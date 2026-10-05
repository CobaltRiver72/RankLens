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
const fetchImpl = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  const u = new URL(url);
  if (u.hostname === "api.dataforseo.com") {
    const task = JSON.parse(init.body)[0];
    assert.equal(task.target, "rival.example");
    assert.match(init.headers.authorization, /^Basic /);
    if (u.pathname.endsWith("/referring_domains/live")) return json({ tasks: [{ status_code: 20000, cost: 0.0251, result: [{ items: [{ domain: "news.example", rank: 410, backlinks: 7, first_seen: "2025-03-01 10:00:00 +00:00" }] }] }] });
    return json({ tasks: [{ status_code: 20000, cost: 0.0249, result: [{ items: [
      { domain_from: "news.example", url_from: "https://news.example/a", url_to: "https://rival.example/", anchor: "Rival", dofollow: true, first_seen: "2025-01-02 00:00:00 +00:00", last_seen: "2026-10-01 00:00:00 +00:00", is_lost: false, domain_from_rank: 410, item_type: "anchor" },
      { domain_from: "blog.example", url_from: "https://www.blog.example/b", url_to: "https://rival.example/ppf/", anchor: "ppf naples", dofollow: false, first_seen: "2025-05-02 00:00:00 +00:00", is_lost: true, domain_from_rank: 120 },
    ] }] }] });
  }
  if (u.hostname === "api.ahrefs.com") {
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: ahrefsUsage } });
    assert.equal(u.searchParams.get("target"), "rival.example");
    assert.equal(u.searchParams.get("history"), "live");
    assert.match(u.searchParams.get("select"), /domain_rating_source/);
    ahrefsUsage += 20000; // more than the estimate: the difference is booked
    return json({ backlinks: [{ url_from: "https://forum.example/t/1", url_to: "https://rival.example/", anchor: "click here", is_dofollow: true, domain_rating_source: 44, first_seen: "2024-06-01T00:00:00Z", last_seen: "2026-10-01T00:00:00Z", is_lost: false }] });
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
  assert.deepEqual(pullSources(env), { dataforseo: true, ahrefs: true, semrush: true });
  assert.deepEqual(pullSources({}), { dataforseo: false, ahrefs: false, semrush: false });
  assert.equal(estimatePull({ source: "dataforseo", limit: 1000 }).dataforseoUsd, 0.06);
  assert.equal(estimatePull({ source: "ahrefs", limit: 5 }).ahrefsUnits, 50, "Ahrefs' 50-unit minimum");
  assert.equal(estimatePull({ source: "semrush", limit: 100 }).semrushUnits, 4000);
  assert.equal(estimatePull({ source: "dataforseo", limit: 99999 }).rows, 1000, "one request at most");
  assert.throws(() => estimatePull({ source: "moz" }), /source must be/);
  ok("estimates: DataForSEO $0.024 + $0.000036 a row, Ahrefs 50-unit minimum, Semrush 40 a line, capped at 1,000 rows");
}
{
  const r = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "https://www.Rival.example/", source: "dataforseo" });
  assert.equal(r.ok, true);
  assert.equal(r.rows, 2);
  assert.equal(r.spent.dataforseoUsd, 0.0249, "the provider's own cost");
  assert.equal(booked.dataforseoUsd, 0.06, "reserved through the ceiling before the call");
  const s = store.competitorSummaries("p1").find((c) => c.competitor === "rival.example");
  assert.equal(s.imports[0].source, "api");
  assert.equal(s.dofollowShare, 0.5);
  const d = store.competitorDomains("p1");
  assert.equal(d.find((x) => x.domain === "news.example").rank, 410, "DataForSEO's rank kept apart from DR");
  assert.equal(d.find((x) => x.domain === "news.example").dr, null);
  assert.ok(d.some((x) => x.domain === "blog.example"), "www. stripped from the referring domain");
  const ref = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", perDomain: true });
  assert.equal(ref.report, "refdomains");
  ok("DataForSEO: backlinks and referring domains stored as an API import, the provider's cost recorded");
}
{
  const r = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "ahrefs", limit: 100 });
  assert.equal(r.ok, true);
  assert.equal(r.spent.ahrefsUnits, 20000, "read back from the account's usage");
  assert.equal(booked.ahrefsUnits, 20000, "the estimate (600) plus the difference: the ceiling sees the real use");
  const links = store.competitorLinks("p1", "rival.example");
  assert.ok(links.some((l) => l.sourceDomain === "forum.example" && l.dr === 44));
  ok("Ahrefs: live backlinks with DR, real units booked against the daily ceiling");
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
  await assert.rejects(pullCompetitorBacklinks({ ...deps, env: {} }, { project: "p1", competitor: "rival.example", source: "semrush" }), /SEMRUSH_API_KEY/);
  await assert.rejects(pullCompetitorBacklinks(deps, { project: "p1", competitor: "not a domain", source: "dataforseo" }), /must be a domain/);
  ok("over the daily ceiling nothing is called; a missing key or a bad domain is refused before any call");
}
store.close();
console.log("backlink pull checks passed");
