// Mangools (LinkMiner) as a fourth source for competitor backlink pulls (server/backlinkPull.mjs,
// server/mangoolsClient.mjs, the background job in server/marketApi.mjs), against a FAKE Mangools:
// nothing real is called, there is no key, nothing is spent. Time is faked too: no test waits 11 seconds.
// Run: node test/mangools_pull_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { estimatePull, estimatePullWithQuota, fetchBacklinks, mangoolsRow, pullCompetitorBacklinks, pullSources } from "../server/backlinkPull.mjs";
import { LINKS_GAP_MS, createGate, mangoolsRowsLeft } from "../server/mangoolsClient.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-mangools-"));
const { store } = await openMarketStore(path.join(dir, "market.sqlite"));
const env = { MANGOOLS_API_KEY: "test-key-0000" };

// --- a fake clock: a sleep moves it, so spacing and waits can be read off ------------------------------------------
let clock = 1_000_000;
const sleeps = [];
const fakeSleep = async (ms) => {
  sleeps.push(ms);
  clock += ms;
};
const newGate = () => createGate({ sleep: fakeSleep, now: () => clock });

// --- a fake Mangools: 1,200 links for rival.example, one per domain for 700 of them ------------------------------
let rowsLeft = 1_198_500;
const calls = [];
const linksCalls = () => calls.filter((c) => c.path === "/linkminer/links");
const answers = []; // scripted answers for the next links requests, consumed in order; empty: the normal answer
const reply = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[String(k).toLowerCase()] ?? null }, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const TOTAL = 1200;
const link = (n) => ({ source: `https://site${n}.example/page`, target: "https://rival.example/", title: "t", url: "u", type: n % 2 ? "ImageLink" : "TextLink", anchor: n === 0 ? "Rival" : `anchor ${n}`, first_seen: "2025-01-02", last_seen: "2026-10-01", source_tf: 14, source_cf: 20, no_follow: n % 3 === 0, deleted: n === 5, domainId: n % 2 ? `site${n}.example` : `www.site${n}.example` });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  assert.equal(u.hostname, "api.mangools.com", "only Mangools is called");
  assert.equal(init.headers["x-access-token"], "test-key-0000", "the key goes in the X-Access-Token header");
  calls.push({ path: u.pathname.replace(/^\/v3/, ""), q: Object.fromEntries(u.searchParams), at: clock });
  if (u.pathname === "/v3/kwfinder/limits") return reply({ resources: { links: { limit: 1_200_000, remaining: rowsLeft, reset: 10 * 86400 + 3600 } } });
  if (u.pathname === "/v3/kwfinder/requests") return reply([]);
  assert.equal(u.pathname, "/v3/linkminer/links");
  const scripted = answers.shift();
  if (scripted) return scripted;
  assert.equal(u.searchParams.get("source"), "0", "all links");
  assert.equal(u.searchParams.get("url"), "rival.example");
  const page = Number(u.searchParams.get("page"));
  const perDomain = u.searchParams.get("links_per_domain") === "1";
  const total = perDomain ? 1200 : TOTAL;
  const links = [];
  for (let n = page * 500; n < Math.min(total, page * 500 + 500); n++) links.push(link(n));
  return reply({ meta: { url_type: "Domain", available_links: total }, links });
};

let booked = 0;
let ceiling = Infinity;
const spend = {
  async reserve(c) {
    if (booked + (c.mangoolsRows ?? 0) > ceiling) return { ok: false, reason: "daily Mangools ceiling reached" };
    booked += c.mangoolsRows ?? 0;
    return { ok: true };
  },
};
const deps = () => ({ store, spend, env, fetchImpl, gate: newGate(), now: () => 1_700_000_000_000 });

{
  const e = estimatePull({ source: "mangools", limit: 1000 });
  assert.equal(e.rows, 1000);
  assert.equal(e.mangoolsRows, 1000);
  assert.equal(e.requests, 2, "1,000 rows are 2 requests of 500");
  assert.ok(!("dataforseoUsd" in e) && !("ahrefsUnits" in e) && !("semrushUnits" in e), "never dollars or other units");
  assert.ok(!e.label.includes("$") && /1,000 backlink rows of the Mangools plan.*no dollars/.test(e.label), e.label);
  assert.equal(estimatePull({ source: "mangools", limit: 700 }).rows, 1000, "pages of 500 are paid whole: 700 is 2 pages");
  assert.equal(estimatePull({ source: "mangools", limit: 99999 }).rows, 20000, "up to 20,000 rows");
  const q = await estimatePullWithQuota({ source: "mangools", limit: 1000 }, { env, fetchImpl });
  assert.equal(q.rowsLeft, 1_198_500);
  assert.equal(q.enough, true);
  assert.match(q.label, /1,198,500 rows left this month, resets in 11 days/);
  rowsLeft = 600;
  const low = await estimatePullWithQuota({ source: "mangools", limit: 1000 }, { env, fetchImpl });
  assert.equal(low.enough, false);
  assert.match(low.label, /NOT ENOUGH ROWS LEFT/);
  rowsLeft = 1_198_500;
  const noKey = await estimatePullWithQuota({ source: "mangools", limit: 1000 }, { env: {}, fetchImpl });
  assert.equal(noKey.rowsLeft, undefined, "without a key nothing is asked");
  const down = await estimatePullWithQuota({ source: "mangools", limit: 1000 }, { env, fetchImpl: async () => reply("<html>429</html>", 500) });
  assert.equal(down.rowsLeft, null, "when the rows left can't be read the estimate stands alone");
  assert.equal(estimatePull({ source: "dataforseo", limit: 1000 }).dataforseoUsd, 0.06, "the other sources' estimates are as before");
  ok("estimate: rows in pages of 500 plus the rows left this month, never dollars; the other estimates unchanged");
}
{
  assert.equal(pullSources(env).mangools, true);
  assert.equal(pullSources({}).mangools, false);
  assert.deepEqual(Object.keys(pullSources({})), ["dataforseo", "ahrefs", "semrush", "mangools"]);
  await assert.rejects(fetchBacklinks({ ...deps(), env: {} }, { target: "rival.example", source: "mangools" }), /No Mangools API key is saved/);
  ok("keysOnServer.mangools follows MANGOOLS_API_KEY; a pull without the key is refused before any call");
}
{
  calls.length = 0;
  sleeps.length = 0;
  booked = 0;
  const progress = [];
  const r = await pullCompetitorBacklinks({ ...deps(), now: () => 1_700_000_000_000 }, { project: "p1", competitor: "https://www.Rival.example/", source: "mangools", limit: 5000, onProgress: (p) => progress.push(p) });
  assert.equal(r.ok, true);
  assert.equal(r.rows, 1200, "pages of 500, 500 and 200 until the short page");
  assert.equal(r.total, 1200);
  assert.equal(r.pages, 3);
  assert.deepEqual(r.spent, { mangoolsRows: 1200 }, "rows, never dollars");
  assert.deepEqual(linksCalls().map((c) => c.q.page), ["0", "1", "2"], "paged by page, from 0");
  assert.ok(linksCalls().every((c) => c.q.links_per_domain === "0" && c.q.source === "0" && c.q.url === "rival.example"));
  const at = linksCalls().map((c) => c.at);
  assert.ok(at[1] - at[0] >= LINKS_GAP_MS && at[2] - at[1] >= LINKS_GAP_MS, `at least 11 seconds between requests (${at[1] - at[0]}, ${at[2] - at[1]})`);
  assert.deepEqual(sleeps.filter((ms) => ms > 0), [LINKS_GAP_MS, LINKS_GAP_MS], "the gate waited the gap, twice");
  assert.equal(booked, 500 + 500 + 200, "each page reserved through the ceiling first; the last one only what is left to read");
  assert.equal(calls[0].path, "/kwfinder/limits", "the rows left are read before any link");
  assert.deepEqual(progress.map((p) => [p.pages, p.expectedPages, p.rows]), [[1, 10, 500], [2, 10, 1000], [3, 10, 1200]], "progress after every page");
  const s = store.competitorSummaries("p1").find((c) => c.competitor === "rival.example");
  assert.equal(s.imports[0].tool, "mangools", "labelled as Mangools, like an export would be");
  assert.equal(s.imports[0].report, "backlinks");
  assert.equal(s.imports[0].source, "api");
  assert.equal(s.imports[0].rows, 1200);
  assert.equal(store.competitorLinks("p1", "rival.example").length, 1200, "stored where competitor_backlinks, link_gap and anchor_compare read");
  ok("paging: 3 requests (500 + 500 + 200), 11 seconds apart, each page through the ceiling, progress each page, stored as a Mangools import");
}
{
  calls.length = 0;
  booked = 0;
  const r = await fetchBacklinks(deps(), { target: "rival.example", source: "mangools", perDomain: true, limit: 500 });
  assert.equal(linksCalls().length, 1, "500 rows is one page");
  assert.equal(linksCalls()[0].q.links_per_domain, "1", "perDomain → links_per_domain=1");
  assert.equal(r.report, "backlinks", "one per domain is still real links, with anchors");
  assert.equal(r.total, null);
  ok("perDomain asks for links_per_domain=1");
}
{
  // Field mapping.
  const row = mangoolsRow({ source: "https://www.blog.example/post/1", target: "https://rival.example/ppf/", anchor: "paint protection film", type: "TextLink", no_follow: true, deleted: true, first_seen: "2024-03-09", last_seen: "2026-09-30", source_tf: 41, source_cf: 52, domainId: "blog.example" });
  assert.deepEqual(row, { sourceUrl: "https://www.blog.example/post/1", sourceDomain: "blog.example", targetUrl: "https://rival.example/ppf/", anchor: "paint protection film", nofollow: true, linkType: "TextLink", firstSeen: "2024-03-09", lastSeen: "2026-09-30", lost: true });
  const bare = mangoolsRow({ source: "https://www.shop.example/a", target: "https://rival.example/", type: "ImageLink", anchor: null });
  assert.equal(bare.sourceDomain, "shop.example", "no domainId: from the source URL, www. stripped");
  assert.equal(bare.anchor, "");
  assert.equal(bare.nofollow, undefined, "rel unknown stays unknown, not 'follow'");
  assert.equal(bare.lost, false);
  assert.equal(bare.firstSeen, null);
  assert.ok(!("domainRating" in row) && !("rank" in row), "Trust Flow / Citation Flow are not stored as DR or DataForSEO rank");
  // And as stored: the same shape the other sources produce.
  const links = store.competitorLinks("p1", "rival.example");
  const l = links.find((x) => x.sourceUrl === "https://site1.example/page");
  assert.deepEqual({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow, firstSeen: l.firstSeen, lost: l.lost, dr: l.dr }, { sourceDomain: "site1.example", targetUrl: "https://rival.example/", anchor: "anchor 1", nofollow: false, firstSeen: "2025-01-02", lost: false, dr: null });
  assert.equal(links.find((x) => x.sourceDomain === "site0.example").nofollow, true, "no_follow → nofollow, www. stripped from the domain");
  assert.equal(links.find((x) => x.sourceDomain === "site5.example").lost, true, "deleted → lost");
  ok("field mapping: source/target/anchor/type/no_follow/deleted/first_seen/last_seen/domainId → the stored row; no DR invented from Trust Flow");
}
{
  // The 429 rules.
  const run = async (script, limit = 500) => {
    calls.length = 0;
    sleeps.length = 0;
    answers.push(...script);
    return pullCompetitorBacklinks({ ...deps(), now: () => 1_700_000_000_001 }, { project: "p2", competitor: "rival.example", source: "mangools", limit });
  };
  const rate = (secs) => reply({ error: { type: "RateLimit", message: "Too many requests", retry_after: secs } }, 429);
  let r = await run([rate(30)]);
  assert.equal(r.ok, true);
  assert.ok(sleeps.includes(30_000), "a RateLimit waits the body's retry_after");
  assert.deepEqual(linksCalls().map((c) => c.q.page), ["0", "0"], "and sends the SAME request again (page 0 twice)");
  r = await run([reply({ error: { type: "RateLimit" } }, 429, { "retry-after": "7" })]);
  assert.ok(sleeps.includes(7000), "no retry_after in the body: the Retry-After header");
  r = await run([reply("<html><head><title>429 Too Many Requests</title></head></html>", 429)]);
  assert.equal(r.ok, true, "the gateway's HTML 429 is waited out and retried too");
  assert.ok(sleeps.includes(10_000), "a short wait when it says nothing");
  r = await run([rate(30), rate(30)]);
  assert.equal(r.ok, true, "more than one 429 in a row still works");
  assert.equal(sleeps.filter((ms) => ms === 30_000).length, 2);
  await assert.rejects(run([rate(30), rate(30), rate(30), rate(30)]), /still rate limited after waiting 3 times/);
  // A spent quota is not retried.
  answers.length = 0;
  calls.length = 0;
  sleeps.length = 0;
  answers.push(reply({ error: { type: "CreditLimit", message: "limit" } }, 429));
  await assert.rejects(pullCompetitorBacklinks({ ...deps(), now: () => 1_700_000_000_002 }, { project: "p2", competitor: "rival.example", source: "mangools", limit: 500 }), /backlink rows on the plan are used up/);
  assert.equal(linksCalls().length, 1, "a CreditLimit is never sent again");
  assert.equal(sleeps.filter((ms) => ms >= 1000).length, 0, "and never waited for");
  // Out of rows part-way: what was read is kept and the stop is said.
  answers.length = 0;
  calls.length = 0;
  let n = 0;
  const flaky = async (url, init) => {
    if (new URL(url).pathname === "/v3/linkminer/links" && ++n === 2) return reply({ error: { type: "CreditLimit", message: "limit" } }, 429);
    return fetchImpl(url, init);
  };
  const partial = await pullCompetitorBacklinks({ ...deps(), fetchImpl: flaky, now: () => 1_700_000_000_003 }, { project: "p3", competitor: "rival.example", source: "mangools", limit: 1500 });
  assert.equal(partial.ok, true);
  assert.equal(partial.rows, 500, "page 1 kept");
  assert.match(partial.stopped, /used up/, "the stop says why");
  // A bad key.
  await assert.rejects(fetchBacklinks({ ...deps(), fetchImpl: async (url) => (String(url).includes("limits") ? reply({ resources: { links: { remaining: 5000, limit: 5000 } } }) : reply({ error: { type: "AuthError", message: "Invalid API Key" } }, 401)) }, { target: "rival.example", source: "mangools" }), /doesn't accept this key \(Invalid API Key\)/);
  ok("429: RateLimit waits retry_after (or Retry-After, or a short wait for the gateway's HTML page) and resends the same request; CreditLimit stops and keeps what was read; a bad key is said");
}
{
  // Refuse a pull that could exceed the rows left, before any link is asked for.
  rowsLeft = 600;
  calls.length = 0;
  booked = 0;
  const r = await pullCompetitorBacklinks(deps(), { project: "p4", competitor: "rival.example", source: "mangools", limit: 1000 });
  assert.equal(r.ok, false);
  assert.match(r.stopped, /600 backlink rows left this month and this pull could use 1,000/);
  assert.equal(linksCalls().length, 0, "no link was asked for");
  assert.equal(booked, 0, "nothing reserved");
  rowsLeft = 0;
  const none = await pullCompetitorBacklinks(deps(), { project: "p4", competitor: "rival.example", source: "mangools", limit: 500 });
  assert.match(none.stopped, /no backlink rows left this month \(or doesn't accept the key\)/);
  rowsLeft = 1_198_500;
  // The daily ceiling stops a pull between pages and keeps what it has.
  calls.length = 0;
  booked = 0;
  ceiling = 500;
  const cut = await pullCompetitorBacklinks(deps(), { project: "p4", competitor: "rival.example", source: "mangools", limit: 1500 });
  assert.equal(cut.ok, true);
  assert.equal(cut.rows, 500);
  assert.match(cut.stopped, /ceiling/);
  assert.equal(linksCalls().length, 1, "the second page was never asked for");
  ceiling = 0;
  const refused = await pullCompetitorBacklinks(deps(), { project: "p4", competitor: "rival.example", source: "mangools", limit: 500 });
  assert.equal(refused.ok, false);
  ceiling = Infinity;
  ok("refused when the rows left can't cover it (nothing asked, nothing reserved); the daily ceiling stops between pages and keeps the rows read");
}
{
  const left = await mangoolsRowsLeft({ env, fetchImpl });
  assert.deepEqual(left, { rowsLeft: 1_198_500, rowsLimit: 1_200_000, resetsInSeconds: 10 * 86400 + 3600 });
  const unknownKey = await mangoolsRowsLeft({ env, fetchImpl: async () => reply({ resources: {} }) });
  assert.equal(unknownKey.rowsLeft, 0, "Mangools answers 200 with nothing left for an unknown key: that reads as 0");
  ok("rows left read from /kwfinder/limits (resources.links)");
}
{
  // The server route: estimate, a background job with progress, the result, and the own-links refusal.
  const sent = [];
  const sendJson = (res, code, body) => Object.assign(res, { code, body }) && sent.push({ code, body });
  const gate = newGate();
  const api = createMarketApi({ store, sendJson, spend, now: () => 1_700_000_000_004, pullDeps: { env, fetchImpl, gate } });
  const call = async (method, pathAndQuery) => {
    const res = {};
    const url = new URL(`http://x${pathAndQuery}`);
    await api({ method, headers: {} }, res, url);
    return res;
  };
  const dry = await call("POST", "/api/market/backlinks/pull?client=p5&competitor=rival.example&source=mangools&limit=1000");
  assert.equal(dry.code, 200);
  assert.equal(dry.body.dryRun, true);
  assert.equal(dry.body.estimate.rowsLeft, 1_198_500, "the dry run shows the rows left");
  assert.equal(dry.body.sources.mangools, true, "keysOnServer includes mangools");
  assert.equal((await call("GET", "/api/market/backlinks/sources")).body.sources.mangools, true);
  calls.length = 0;
  booked = 0;
  const started = await call("POST", "/api/market/backlinks/pull?client=p5&competitor=rival.example&source=mangools&limit=1000&confirm=1");
  assert.equal(started.code, 202, "a Mangools pull is a background job: answered at once");
  assert.equal(started.body.started, true);
  const again = await call("POST", "/api/market/backlinks/pull?client=p5&competitor=rival.example&source=mangools&limit=1000&confirm=1");
  assert.equal(again.body.alreadyRunning, true, "asking twice joins the running job instead of pulling twice");
  assert.equal(again.body.jobId, started.body.jobId);
  let status;
  for (let i = 0; i < 200; i++) {
    status = await call("GET", `/api/market/backlinks/pull-status?job=${started.body.jobId}`);
    if (status.body.job.state !== "running") break;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(status.body.job.state, "done");
  assert.equal(status.body.result.ok, true);
  assert.equal(status.body.result.rows, 1000);
  assert.equal(status.body.result.source, "mangools");
  assert.deepEqual(status.body.result.spent, { mangoolsRows: 1000 });
  assert.equal(status.body.job.pages, 2);
  assert.equal(linksCalls().length, 2, "1,000 rows took 2 requests");
  const byCompetitor = await call("GET", "/api/market/backlinks/pull-status?client=p5&competitor=https://www.rival.example/");
  assert.equal(byCompetitor.body.job.id, started.body.jobId, "found again by client + competitor (a page reload re-attaches)");
  const gone = await call("GET", "/api/market/backlinks/pull-status?job=nope");
  assert.equal(gone.code, 404);
  // A failed pull says why.
  const bad = createMarketApi({ store, sendJson, spend, now: () => 1_700_000_000_005, pullDeps: { env, gate: newGate(), fetchImpl: async () => reply({ error: { type: "AuthError", message: "Invalid API Key" } }, 401) } });
  const res2 = {};
  await bad({ method: "POST", headers: {} }, res2, new URL("http://x/api/market/backlinks/pull?client=p6&competitor=rival.example&source=mangools&limit=500&confirm=1"));
  let st2;
  for (let i = 0; i < 200; i++) {
    const r = {};
    await bad({ method: "GET", headers: {} }, r, new URL(`http://x/api/market/backlinks/pull-status?job=${res2.body.jobId}`));
    st2 = r;
    if (r.body.job.state !== "running") break;
    await new Promise((x) => setTimeout(x, 5));
  }
  assert.equal(st2.body.job.state, "failed");
  assert.match(st2.body.result.message, /Mangools/);
  // No key: refused at once, no job.
  const nokey = createMarketApi({ store, sendJson, spend, pullDeps: { env: {} } });
  const res3 = {};
  await nokey({ method: "POST", headers: {} }, res3, new URL("http://x/api/market/backlinks/pull?client=p6&competitor=rival.example&source=mangools&confirm=1"));
  assert.equal(res3.code, 400);
  assert.equal(res3.body.code, "no-key");
  // The client's own links are not pulled this way.
  const own = await call("POST", "/api/market/backlinks/fetch?target=client.example&source=mangools&limit=500&confirm=1");
  assert.equal(own.code, 400);
  assert.equal(own.body.code, "mangools-competitors-only");
  // The other sources still answer as before (here: a dry run).
  const dfs = await call("POST", "/api/market/backlinks/pull?client=p5&competitor=rival.example&source=dataforseo&limit=1000");
  assert.equal(dfs.body.estimate.dataforseoUsd, 0.06);
  ok("server: dry run shows rows left; confirm starts a background job (202), a second ask joins it, progress and result by job or by competitor, failures and a missing key said; own links refused; other sources unchanged");
}
store.close();
console.log("mangools pull checks passed");
