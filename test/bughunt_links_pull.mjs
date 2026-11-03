// Bug hunt, backlink pulls (server/backlinkPull.mjs, server/marketApi.mjs), against FAKE provider answers: nothing is called, nothing is spent.
//   1. a partial pull (stopped, a sample, one link per site) must not replace a bigger current import
//   2. a network error part-way keeps the pages already paid for
//   3. a second press while a pull is still running is refused (every source), and a kept-apart pull still counts for the once-a-day rule
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_links_pull.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lastApiPull, pullCompetitorBacklinks } from "../server/backlinkPull.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bh-links-"));
const { store } = await openMarketStore(path.join(dir, "market.sqlite"));
const env = { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p", AHREFS_API_KEY: "a" };
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

let pagesAllowed = Infinity; // how many page reservations the daily ceiling lets through
const spend = {
  async reserve() {
    if (pagesAllowed <= 0) return { ok: false, reason: "daily DataForSEO ceiling reached" };
    pagesAllowed--;
    return { ok: true };
  },
  async record() {},
};
let total = 2500;
let failOnCall = null; // the Nth DataForSEO call throws like a dropped connection
let dfsCalls = 0;
const dfsLink = (n, target = "rival.example") => ({ domain_from: `site${n}.example`, url_from: `https://site${n}.example/p`, url_to: `https://${target}/`, anchor: `a${n}`, dofollow: true, first_seen: "2025-01-02 00:00:00 +00:00", last_seen: "2026-10-01 00:00:00 +00:00", is_lost: false });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "api.dataforseo.com") {
    dfsCalls++;
    if (failOnCall && dfsCalls === failOnCall) throw new Error("socket hang up");
    const task = JSON.parse(init.body)[0];
    const items = [];
    for (let n = task.offset; n < Math.min(task.mode === "one_per_domain" ? 300 : total, task.offset + task.limit); n++) items.push(dfsLink(n, task.target));
    return json({ tasks: [{ status_code: 20000, cost: 0.06, result: [{ total_count: task.mode === "one_per_domain" ? 300 : total, items }] }] });
  }
  if (u.hostname === "api.ahrefs.com") {
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: 0 } });
    ahrefsCalls++;
    if (ahrefsCalls === 2) throw new Error("ECONNRESET");
    return json({ backlinks: [1, 2].map((n) => ({ url_from: `https://x${ahrefsCalls}-${n}.example/`, url_to: `https://${u.searchParams.get("target")}/`, first_seen: `2026-0${ahrefsCalls}-0${n}T00:00:00Z`, is_dofollow: true })) });
  }
  throw new Error(`unexpected ${url}`);
};
let ahrefsCalls = 0;
let clock = Date.parse("2026-10-05T12:00:00Z");
const deps = { store, spend, fetchImpl, env, now: () => (clock += 60_000) };
const cur = () => store.competitorImports("p1", "rival.example").filter((i) => i.current && i.tool === "dataforseo");

// --- 1: a partial pull never retires a bigger current import ---------------------------------------------------------
{
  const full = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", limit: 5000 });
  assert.equal(full.rows, 2500);
  assert.equal(full.keptAsPartial, undefined, "the first import is the current one");
  assert.deepEqual(cur().map((i) => i.rows), [2500]);

  // Stopped at the ceiling after one page: 1,000 of the 2,500.
  pagesAllowed = 1;
  const stopped = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", limit: 5000 });
  pagesAllowed = Infinity;
  assert.equal(stopped.ok, true);
  assert.equal(stopped.rows, 1000);
  assert.match(stopped.stopped, /ceiling/);
  assert.equal(stopped.keptAsPartial, true);
  assert.match(stopped.message, /stopped at 1,000 rows: kept as partial, the earlier import \(2,500 links\) stays current/);
  assert.deepEqual(cur().map((i) => i.rows), [2500], "the 2,500-row import is still the current one");
  assert.equal(store.competitorSummaries("p1").find((c) => c.competitor === "rival.example").links, 2500, "links, dofollow share and the gap still count all 2,500");
  const kept = store.db.prepare("SELECT rows, complete FROM bl_import WHERE id = ?").get(stopped.importId);
  assert.deepEqual({ ...kept }, { rows: 1000, complete: 0 }, "the partial pull is kept (rows stored, never deleted), just not current");

  // A smaller sample by choice (limit 1,000 of 2,500).
  const sample = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", limit: 1000 });
  assert.equal(sample.keptAsPartial, true);
  assert.deepEqual(cur().map((i) => i.rows), [2500]);

  // The pulls kept apart were paid for: "when was it last pulled" (the daily rule, the monthly schedule) sees them though the store's committed imports don't.
  assert.equal(lastApiPull(store, "p1", "rival.example", "dataforseo").at, store.db.prepare("SELECT MAX(started_at) AS at FROM bl_import WHERE competitor = 'rival.example' AND project = 'p1'").get().at);
  assert.ok(lastApiPull(store, "p1", "rival.example", "dataforseo").at > store.lastImportAt("p1", "rival.example", "dataforseo"), "newer than the last committed import");
  assert.equal(lastApiPull(store, "p1", "nobody.example", "dataforseo"), null);

  // One link per site: a different, narrower view.
  const perSite = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", perDomain: true, limit: 1000 });
  assert.equal(perSite.keptAsPartial, true);
  assert.deepEqual(cur().map((i) => i.rows), [2500], "a per-site pull does not replace the full links");

  // The competitor really lost links: a pull that read to the END (1,800 < the 5,000 asked) is the truth and becomes current.
  total = 1800;
  const shrunk = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "rival.example", source: "dataforseo", limit: 5000 });
  assert.equal(shrunk.keptAsPartial, undefined);
  assert.deepEqual(cur().map((i) => i.rows), [1800], "a complete read that is smaller is still the current one");

  // Nothing to protect: a first-ever pull that stopped is committed (the rows were paid for and are all there is).
  total = 2500;
  pagesAllowed = 1;
  const first = await pullCompetitorBacklinks(deps, { project: "p1", competitor: "other.example", source: "dataforseo", limit: 5000 });
  pagesAllowed = Infinity;
  assert.equal(first.keptAsPartial, undefined);
  assert.equal(store.competitorImports("p1", "other.example").filter((i) => i.current).length, 1, "with no earlier import the partial pull is the current one");
  ok("a stopped, sampled or per-site pull is kept apart when a bigger import is current; a complete smaller read, or a first pull, still counts");
}

// --- 2: a network error keeps the pages already paid for -------------------------------------------------------------
{
  total = 5000;
  dfsCalls = 0;
  failOnCall = 3; // pages 1 and 2 answer, page 3 drops
  const r = await pullCompetitorBacklinks(deps, { project: "p2", competitor: "rival.example", source: "dataforseo", limit: 5000 });
  failOnCall = null;
  assert.equal(r.ok, true, "the call does not reject: the paid pages are kept");
  assert.equal(r.rows, 2000);
  assert.match(r.stopped, /socket hang up/);
  assert.equal(store.competitorImports("p2", "rival.example").filter((i) => i.current)[0].rows, 2000, "the 2,000 rows are stored");
  // Nothing in hand yet: still an error, as before.
  dfsCalls = 0;
  failOnCall = 1;
  await assert.rejects(pullCompetitorBacklinks(deps, { project: "p2", competitor: "nothing.example", source: "dataforseo", limit: 1000 }), /socket hang up/);
  failOnCall = null;
  // Ahrefs: the second date page drops.
  ahrefsCalls = 0;
  const a = await pullCompetitorBacklinks(deps, { project: "p2", competitor: "rival.example", source: "ahrefs", limit: 1000 });
  assert.equal(a.ok, true);
  assert.equal(a.rows, 2);
  assert.match(a.stopped, /ECONNRESET/);
  ok("DataForSEO and Ahrefs: a network error on a later page keeps the rows already fetched and says it stopped");
}

// --- 3: the route: one paid pull at a time, and a kept-apart pull still counts for once a day -------------------------
{
  total = 2500;
  let release;
  const gate = new Promise((r) => (release = r));
  let started = 0;
  const slow = async (url, init) => {
    started++;
    await gate;
    return fetchImpl(url, init);
  };
  const sent = [];
  const sendJson = (res, code, body) => Object.assign(res, { code, body }) && sent.push({ code, body });
  const t0 = Date.parse("2026-10-06T00:00:00Z");
  const api = createMarketApi({ store, sendJson, spend, now: () => t0, pullDeps: { env, fetchImpl: slow } });
  const call = async (pathAndQuery) => {
    const res = {};
    await api({ method: "POST", headers: {} }, res, new URL(`http://x${pathAndQuery}`));
    return res;
  };
  const q = "/api/market/backlinks/pull?client=p3&competitor=rival.example&source=dataforseo&limit=1000";
  const first = call(`${q}&confirm=1`);
  await new Promise((r) => setTimeout(r, 20));
  const second = await call(`${q}&confirm=1`);
  assert.equal(second.code, 429);
  assert.equal(second.body.code, "pull-running", "a retry while the first is still buying pages is refused");
  assert.equal(started, 1, "no second paid request was started");
  assert.equal((await call(q)).body.pullRunning, true, "the estimate says a pull is running");
  release();
  const done = await first;
  assert.equal(done.code, 200);
  const third = await call(`${q}&confirm=1`);
  assert.equal(third.body.code, "pulled-today", "once finished, the once-a-day rule holds");

  // A pull stopped at the ceiling and kept apart (stored uncommitted) was paid for: it counts too.
  const q2 = "/api/market/backlinks/pull?client=p3&competitor=rival2.example&source=dataforseo&limit=5000";
  const seed = await call(`${q2}&confirm=1`);
  assert.equal(seed.code, 200);
  const api2 = createMarketApi({ store, sendJson, spend, now: () => t0 + 25 * 3_600_000, pullDeps: { env, fetchImpl } });
  pagesAllowed = 1;
  const res = {};
  await api2({ method: "POST", headers: {} }, res, new URL(`http://x${q2}&confirm=1`));
  pagesAllowed = Infinity;
  assert.equal(res.body.keptAsPartial, true, "kept apart: not current");
  const res2 = {};
  await api2({ method: "POST", headers: {} }, res2, new URL(`http://x${q2}&confirm=1`));
  assert.equal(res2.code, 429);
  assert.equal(res2.body.code, "pulled-today", "the paid, kept-apart pull blocks a second buy within the day");
  ok("route: a second press while a pull runs is refused for every source; a kept-apart pull counts for the day");
}
store.close();
console.log("bughunt links pull checks passed");
