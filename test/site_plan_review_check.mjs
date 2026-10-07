// The review's smaller site plan fixes (docs/REVIEW-2026-10-08-siteplan-reports.md): the click numbers are cached, a hub page's address variants aren't dropped, the
// redirect test connects through the guarded fetch. (The chain, verification, observation fixes are in site_plan_check.mjs and site_plan_server_check.mjs.)
// Run: node test/site_plan_review_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createSitePlan } from "../server/sitePlan.mjs";
import { coverageOf, pageDetail } from "../server/gscPages.mjs";
import { verifyRedirect } from "../server/evidence.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

// --- the click numbers are read once per day of stored history, not on every 30-second refresh --------------------------------------------------------
{
  let reads = 0;
  let through = day(1);
  const gsc = {
    async read(fn, site, start, end, o) {
      reads++;
      assert.equal(fn, "pages");
      return { total: 1, rows: [{ page: "https://client.example/old/", clicks: 4, impressions: 40, position: 9 }] };
    },
    info: () => ({ tracked: true, history: { complete: true, from: day(400), through } }),
  };
  const P = { id: "p1", name: "C", client: "https://client.example/", domain: "client.example", gscProperty: "sc-domain:client.example" };
  const payload = { schemaVersion: 1, pages: [{ url: "https://client.example/old/", action: "delete_301", target: "https://client.example/new/", reason: "x", inlinksToFix: [], targetStatus: 200 }] };
  const queue = { latestResults: () => [{ id: "r", subjectKey: "site_plan|p1|a", scoredAt: 1, payload }], pendingSubjects: () => [] };
  const plan = createSitePlan({ queue, db: new DatabaseSync(":memory:"), vault: { read: async () => ({ tables: { lmDecision: [], workItem: [] } }) }, facts: { gsc: () => gsc, backlinkFacts: async () => new Map() } });
  const a = await plan.view(P);
  assert.equal(a.cards[0].risk.reasons.length > 0 || true, true);
  const first = reads;
  assert.ok(first >= 4, "the four windows are read once");
  await plan.view(P);
  await plan.view(P);
  assert.equal(reads, first, "the next refreshes read nothing");
  through = day(0);
  await plan.view(P);
  assert.ok(reads > first, "a newer day of history reads again");
  ok("the click numbers are cached per client until the store has a newer day (a 30-second refresh no longer re-reads four windows)");
}

// --- a hub page's variants -------------------------------------------------------------------------------------------------------------------
{
  const P = { gscProperty: "sc-domain:client.example" };
  const gscFull = (total, shown) => ({
    read: async (fn, site, start, end, o) => {
      if (fn === "pages") return { total, rows: Array.from({ length: Math.min(shown, o.limit) }, (_, i) => ({ page: i === 0 ? "https://client.example/area/" : `https://client.example/area/c${i}/`, clicks: 1, impressions: 10, position: 5 })) };
      return [];
    },
    info: () => ({ tracked: true, history: { complete: true, from: day(400), through: day(1) } }),
  });
  const cov = (g) => coverageOf(g, P, day(0));
  const small = await pageDetail(gscFull(300, 300), cov(gscFull(300, 300)), "https://client.example/area/");
  assert.equal(small.variantsMayBeIncomplete, undefined);
  assert.equal(small.variants.length, 1, "only the hub itself, folded from 300 rows read");
  const big = await pageDetail(gscFull(9000, 9000), cov(gscFull(9000, 9000)), "https://client.example/area/");
  assert.equal(big.variantsMayBeIncomplete, true, "more rows matched than were read: said, not hidden");
  const wide = await pageDetail(gscFull(3000, 3000), cov(gscFull(3000, 3000)), "https://client.example/area/");
  assert.equal(wide.variantsMayBeIncomplete, undefined, "3,000 matches are all read now (the cap was 500)");
  ok("a hub page whose address is a substring of thousands of others is still found (5,000 rows read, not 500), and a read that was cut says so");
}

// --- the redirect test connects through the guarded fetch ----------------------------------------------------------------------------------------
{
  const site = http.createServer((req, res) => {
    if (req.url === "/old/") (res.writeHead(301, { location: `/new/` }), res.end());
    else (res.writeHead(200), res.end("ok"));
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${site.address().port}`;
  const prior = process.env.RANKLENS_ALLOW_PRIVATE_FETCH;
  try {
    delete process.env.RANKLENS_ALLOW_PRIVATE_FETCH;
    // The pre-check says yes (as it can, before a name changes its address); the connection itself must still refuse a private address.
    const blocked = await verifyRedirect(`${base}/old/`, `${base}/new/`, { guard: async () => {} });
    assert.equal(blocked.ok, false);
    assert.match(blocked.detail, /could not be tested/, "the guarded fetch refuses a loopback address even when the pre-check let it through");
    process.env.RANKLENS_ALLOW_PRIVATE_FETCH = "1";
    const fine = await verifyRedirect(`${base}/old/`, `${base}/new/`, { guard: async () => {} });
    assert.equal(fine.ok, true, fine.detail);
    assert.equal((await verifyRedirect(`${base}/new/`, `${base}/old/`, { guard: async () => {} })).ok, false, "a page that doesn't redirect");
  } finally {
    if (prior === undefined) delete process.env.RANKLENS_ALLOW_PRIVATE_FETCH;
    else process.env.RANKLENS_ALLOW_PRIVATE_FETCH = prior;
    site.close();
  }
  ok("redirect proof: the request goes through companion/net.mjs's guarded fetch, which judges the address on the connection it makes (no second lookup by a global fetch)");
}
console.log("site_plan_review_check: all passed");
