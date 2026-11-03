// Bug hunt, research reads (2026-11-02): #9 a failed request after earlier ones were paid for keeps the rows already fetched (difficulty chunks, the
// two domain_intersection calls, a second ranked_keywords page, broken-backlink pages) and the other competitors are still read; the DataForSEO base
// is the shared one (DATAFORSEO_SANDBOX / DATAFORSEO_BASE_URL are honoured); #10 the client's own position for a keyword is the desktop check, else the
// best one, not whichever came last. A fake fetch: nothing real is reached, nothing is spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_ai_research_check.mjs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createDifficultyStore, pullDifficulty } from "../server/keywordDifficulty.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createResearchStore } from "../server/researchStore.mjs";
import { createResearch } from "../server/research.mjs";
import { gapDataforseo, brokenDataforseo } from "../server/researchProviders.mjs";
import { DFS_PER_REQUEST } from "../src/lib/difficulty/difficulty.ts";
import { ownPositions } from "../src/lib/research/gap.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const task = (result, cost) => json({ status_code: 20000, tasks: [{ status_code: 20000, cost, result: [result] }] });
const spend = { reserve: async () => ({ ok: true }), record: async () => {} };
const env = { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" };

// --- difficulty: a network error on the second chunk keeps the first chunk's numbers -------------------------------------------------
{
  const { store } = await openMarketStore(":memory:");
  const difficulty = createDifficultyStore(store.db);
  const keywords = Array.from({ length: DFS_PER_REQUEST + 3 }, (_, i) => `keyword number ${i}`);
  let n = 0;
  const fetchImpl = async (url, init) => {
    n++;
    if (n === 2) throw new TypeError("fetch failed");
    const t = JSON.parse(init.body)[0];
    return task({ items: t.keywords.map((k, i) => ({ keyword: k, keyword_difficulty: 10 + (i % 50) })) }, 0.2);
  };
  const out = await pullDifficulty({ difficulty, spend, fetchImpl, env, now: () => Date.UTC(2026, 10, 2) }, { client: "p", keywords, confirm: true });
  assert.equal(out.read, DFS_PER_REQUEST, "the first chunk's rows are returned");
  assert.equal(out.wrote, true, "…and stored");
  assert.match(out.stopped, /fetch failed/, "with the reason it stopped");
  assert.equal(out.left, 3);
  assert.equal(difficulty.rowsOf("p").length, DFS_PER_REQUEST, "stored");
  assert.equal(out.ok, true);
  ok("difficulty: a network error on a later chunk keeps the numbers already paid for and says why it stopped (it used to throw them away)");
}

// --- the DataForSEO base is the shared one -------------------------------------------------------------------------------------------
{
  const { store } = await openMarketStore(":memory:");
  const difficulty = createDifficultyStore(store.db);
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(String(url));
    const t = JSON.parse(init.body)[0];
    return task({ items: (t.keywords ?? []).map((k) => ({ keyword: k, keyword_difficulty: 30 })) }, 0.01);
  };
  await pullDifficulty({ difficulty, spend, fetchImpl, env: { ...env, DATAFORSEO_SANDBOX: "1" }, now: () => 1 }, { client: "p", keywords: ["a b"], confirm: true });
  await pullDifficulty({ difficulty, spend, fetchImpl, env: { ...env, DATAFORSEO_BASE_URL: "http://127.0.0.1:4999" }, now: () => 2 }, { client: "p", keywords: ["c d"], confirm: true });
  await pullDifficulty({ difficulty, spend, fetchImpl, env, now: () => 3 }, { client: "p", keywords: ["e f"], confirm: true });
  assert.match(urls[0], /^https:\/\/sandbox\.dataforseo\.com\/v3\/dataforseo_labs\//, "difficulty honours DATAFORSEO_SANDBOX");
  assert.match(urls[1], /^http:\/\/127\.0\.0\.1:4999\/v3\//, "…and a local DATAFORSEO_BASE_URL");
  assert.match(urls[2], /^https:\/\/api\.dataforseo\.com\//, "…and defaults to the live host");
  const seen = [];
  const f2 = async (url) => (seen.push(String(url)), task({ items: [] }, 0.01));
  const ctx = (e) => ({ fetchImpl: f2, env: e, reserve: spend.reserve, today: () => "2026-11-02" });
  await gapDataforseo(ctx({ ...env, DATAFORSEO_SANDBOX: "1" }), { domain: "rival.example", rows: 10 });
  await brokenDataforseo(ctx({ ...env, DATAFORSEO_BASE_URL: "http://localhost:4999" }), { domain: "client.example", rows: 10 });
  assert.match(seen[0], /^https:\/\/sandbox\.dataforseo\.com\//, "the research reads honour DATAFORSEO_SANDBOX");
  assert.match(seen[1], /^http:\/\/localhost:4999\//, "…and a local DATAFORSEO_BASE_URL");
  ok("difficulty and the research reads use the shared DataForSEO base (sandbox and local test host honoured)");
}

// --- the research providers keep what earlier requests fetched ----------------------------------------------------------------------
{
  const calls = [];
  const ctxWith = (handler) => ({ fetchImpl: async (u, init) => handler(String(u), JSON.parse(init.body)[0], calls.push(1)), env, reserve: spend.reserve, today: () => "2026-11-02" });
  const item = (kw, pos) => ({ keyword_data: { keyword: kw, keyword_info: { search_volume: 100 } }, ranked_serp_element: { serp_item: { rank_group: pos, url: `https://r.example/${kw}` } } });
  // ranked_keywords is one request of at most 1,000 rows (the rows are clamped to what a request returns): there is no second page to lose.
  let page = 0;
  const one = await gapDataforseo(ctxWith((u, t) => (page++, task({ total_count: 5000, items: Array.from({ length: t.limit }, (_, i) => item(`kw${i}`, 5)) }, 0.3))), { domain: "r.example", rows: 2000 });
  assert.equal(page, 1);
  assert.equal(one.rows.length, 1000);
  // the very first request failing is still thrown (nothing was fetched; the read is a failed one)
  await assert.rejects(() => gapDataforseo(ctxWith(() => { throw new TypeError("fetch failed"); }), { domain: "r.example", rows: 10 }), /fetch failed/);
  // domain_intersection: the second call throws
  let k = 0;
  const inter = await gapDataforseo(
    ctxWith(() => {
      if (++k === 2) return json({ status_code: 50000 }, 503);
      return task({ items: [{ keyword_data: { keyword: "tint naples", keyword_info: { search_volume: 500 } }, first_domain_serp_element: { rank_group: 2, url: "https://r.example/t/" }, second_domain_serp_element: null }] }, 0.0121);
    }),
    { domain: "r.example", clientDomain: "client.example", rows: 10, method: "intersection" },
  );
  assert.equal(inter.rows.length, 1, "the first intersection call's rows are kept");
  assert.equal(inter.requests, 1);
  assert.match(inter.error, /503/);
  // broken backlinks: page 2 throws
  let b = 0;
  const broken = await brokenDataforseo(
    ctxWith((u, t) => {
      if (++b === 2) throw new TypeError("fetch failed");
      return task({ items: Array.from({ length: t.limit }, (_, i) => ({ url_from: `https://x.example/${i}`, url_to: "https://client.example/old", url_to_status_code: 404, domain_from: "x.example" })) }, 0.2);
    }),
    { domain: "client.example", rows: 2000 },
  );
  assert.equal(broken.rows.length, 1000);
  assert.match(broken.error, /fetch failed/);
  ok("research providers: a failed second intersection call / later broken-backlinks page keeps the rows already paid for and flags the failure; a failed first request is still thrown");
}

// --- research.pull: one competitor's network error does not stop the others --------------------------------------------------------
{
  const project = { id: "p1", name: "Rival Test", domain: "client.example", competitorDomains: ["rival-a.example", "rival-b.example"], cities: [] };
  const mk = (fetchImpl) => {
    const db = new DatabaseSync(":memory:");
    const rstore = createResearchStore(db, { now: () => Date.UTC(2026, 10, 2) });
    return { rstore, research: createResearch({ store: rstore, spend, readProject: async () => project, fetchImpl, env, now: () => Date.UTC(2026, 10, 2) }) };
  };
  const row = (kw, pos) => ({ keyword_data: { keyword: kw, keyword_info: { search_volume: 100 } }, ranked_serp_element: { serp_item: { rank_group: pos, url: `https://x.example/${kw}` } } });
  // competitor A's request fails with a network error; B must still be read
  let n = 0;
  const a = mk(async (u, init) => {
    n++;
    const t = JSON.parse(init.body)[0];
    if (t.target === "rival-a.example") throw new TypeError("fetch failed");
    return task({ total_count: 1, items: [row("tint naples", 4)] }, 0.0124);
  });
  const r = await a.research.pull({ client: "p1", feature: "gap", source: "dataforseo", confirm: true });
  assert.equal(n, 2, "both competitors were asked");
  assert.equal(r.reads.length, 2);
  assert.equal(r.reads[0].ok, false);
  assert.match(r.reads[0].error, /fetch failed/);
  assert.equal(r.reads[1].ok, true);
  assert.equal(r.errors.length, 1, "the failure is listed");
  assert.equal(r.stopped, undefined, "it did not stop the run");
  assert.equal(r.wrote, true);
  // competitor A's SECOND intersection call fails: its first call's rows are stored, and B is still read
  let calls = 0;
  const b = mk(async (u, init) => {
    calls++;
    const t = JSON.parse(init.body)[0];
    if (t.target1 === "rival-a.example" && t.intersections === true) throw new TypeError("fetch failed");
    return task({ items: [{ keyword_data: { keyword: `tint ${t.target1}`, keyword_info: { search_volume: 500 } }, first_domain_serp_element: { rank_group: 2, url: `https://${t.target1}/t/` }, second_domain_serp_element: null }] }, 0.0121);
  });
  const r2 = await b.research.pull({ client: "p1", feature: "gap", source: "dataforseo", method: "intersection", confirm: true });
  assert.equal(r2.reads.length, 2);
  assert.equal(r2.reads[0].ok, true, "A's first call is stored");
  assert.equal(r2.reads[0].rows, 1);
  assert.match(r2.reads[0].stopped, /fetch failed/, "the read says it stopped short");
  assert.equal(r2.reads[1].rows, 2, "B is read in full (both calls)");
  assert.equal(calls, 4, "A: 2 calls (the second failed), B: 2 calls");
  assert.equal(r2.errors.length, 1);
  assert.equal(r2.ok, true);
  // an account-level failure still stops the run (nothing is bought in a loop)
  let m = 0;
  const c = mk(async () => (m++, json({ status_code: 40100, status_message: "Unauthorized" }, 401)));
  const r3 = await c.research.pull({ client: "p1", feature: "gap", source: "dataforseo", confirm: true });
  assert.equal(m, 1, "a refused login stops the run after one request");
  assert.match(r3.stopped, /Unauthorized/);
  ok("research.pull: one competitor's failure (even a second call) keeps what was fetched and the others are still read; a refused login still stops the run");
}

// --- #10 the client's own position is the desktop check, else the best -----------------------------------------------------------------
{
  const own = ownPositions({
    checks: [
      { keyword: "Tint Naples", position: 4, device: "mobile", location: "Naples, FL" },
      { keyword: "tint naples", position: 9, device: "desktop", location: "Naples, FL" },
      { keyword: "tint naples", position: 2, device: "mobile", location: "Estero, FL" },
      { keyword: "ppf naples", position: 12, device: "mobile", location: "Naples, FL" },
      { keyword: "ppf naples", position: 6, device: "mobile", location: "Estero, FL" },
      { keyword: "wrap naples", position: null, device: "desktop" },
      { keyword: "wrap naples", position: 15 },
    ],
  });
  assert.equal(own.get("tint naples").position, 9, "the desktop check, not the mobile one or whichever came last");
  assert.equal(own.get("ppf naples").position, 6, "no desktop check: the best one");
  assert.equal(own.get("wrap naples").position, 15, "a check with no device counts as desktop; an unranked one is skipped");
  const reversed = ownPositions({ checks: [{ keyword: "tint naples", position: 2, device: "mobile" }, { keyword: "tint naples", position: 9, device: "desktop" }] });
  const forward = ownPositions({ checks: [{ keyword: "tint naples", position: 9, device: "desktop" }, { keyword: "tint naples", position: 2, device: "mobile" }] });
  assert.equal(reversed.get("tint naples").position, forward.get("tint naples").position, "the same answer whatever order the checks come in");
  assert.equal(ownPositions({ checks: [{ keyword: "a", position: 3 }], gsc: [{ query: "a", position: 5.04, impressions: 10 }] }).get("a").source, "gsc", "Search Console still wins");
  ok("#10: a keyword checked on several devices and places has ONE own position: desktop, else the best, in any order");
}

console.log("bughunt_ai_research_check: all passed");
