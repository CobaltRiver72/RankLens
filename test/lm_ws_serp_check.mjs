// A Google check for any search (docs/LINKMAP-API-CONTRACT.md §15.1) over a real throwaway server with tokens: the newest stored check of a search
// that is not tracked (organic top 10, People Also Ask, the featured snippet, the map pack), the requests LinkMap asks the owner for, and that
// nothing here spends or starts a check. Also the store keeps what the provider now trims in.
// Run: node test/lm_ws_serp_check.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { DAY, P, P2, vaultBase } from "./lib/gapFixture.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const NAPLES = "Naples,Florida,United States";
const Q = "does ceramic coating void my warranty";
const now = Date.now();

const org = (n) => Array.from({ length: n }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `site${i + 1}.example`, url: `https://site${i + 1}.example/p`, title: `Result ${i + 1}` }));

const srv = await startThrowawayServer({
  beforeStart: async (dir) => {
    const store = (await openMarketStore(path.join(dir, "market", "market.sqlite"))).store;
    // Newest check of an untracked search: 12 organic results, the box of questions, a snippet, a 3-pack.
    store.addCheck({ id: "old", projectId: P.id, keyword: Q, locationName: NAPLES, device: "desktop", depth: 10, itemTypes: ["organic"], checkedAt: now - 5 * DAY, items: org(10) }, "manual");
    store.addCheck(
      {
        id: "new", projectId: P.id, keyword: Q, locationName: NAPLES, device: "desktop", depth: 30, itemTypes: ["organic", "people_also_ask", "featured_snippet", "local_pack"], checkedAt: now - 2 * DAY,
        items: [
          { type: "featured_snippet", rankGroup: 1, title: "Warranty answer", url: "https://site3.example/p", domain: "site3.example", description: "Most warranties are not voided by a coating." },
          { type: "people_also_ask", rankGroup: 1, questions: ["Does coating void a paint warranty?", "Can a dealer refuse a coated car?"] },
          ...org(12),
          { type: "local_pack", rankGroup: 1, title: "Shop One", cid: "111", domain: "shop1.example" },
          { type: "local_pack", rankGroup: 2, title: "Shop Two", cid: "222" },
        ],
      },
      "manual",
    );
    // A check made before RankLens kept People Also Ask: the box is in its types, the questions were never stored.
    store.addCheck({ id: "legacy", projectId: P.id, keyword: "ppf cost naples", locationName: NAPLES, device: "desktop", depth: 10, itemTypes: ["organic", "people_also_ask"], checkedAt: now - DAY, items: [...org(10), { type: "people_also_ask", rankGroup: 1 }] }, "manual");
    // The same words at another place and on mobile.
    store.addCheck({ id: "mobile", projectId: P.id, keyword: Q, locationName: NAPLES, device: "mobile", depth: 10, itemTypes: ["organic"], checkedAt: now - 3 * DAY, items: org(10).map((x) => ({ ...x, title: `Mobile ${x.title}` })) }, "manual");
    // A set-aside (suspect) check is never the newest.
    store.addCheck({ id: "suspect", projectId: P.id, keyword: Q, locationName: NAPLES, device: "desktop", depth: 10, itemTypes: ["organic"], checkedAt: now - 60_000, items: org(3) }, "manual", { suspect: "far fewer results than asked" });
    store.close();
  },
});
try {
  assert.equal((await srv.putVault({ ...vaultBase(), serpCheck: [] })).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;
  const search = (q, t = R, id = P.id) => srv.v1(t, "GET", `/api/v1/clients/${id}/serp/search${q}`);

  // --- reading a search ---------------------------------------------------------------------------------------------------------------
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/serp/search?q=x`)).status, 401);
  assert.equal((await search("")).status, 400, "q is required");
  assert.equal((await search(`?q=${encodeURIComponent("x".repeat(201))}`)).status, 400);
  assert.equal((await search(`?q=x&device=tablet`)).status, 400);
  assert.equal((await search("?q=x", R, "nope")).status, 404, "an unknown client");
  const none = await search(`?q=${encodeURIComponent("never checked")}`);
  assert.equal(none.status, 404);
  assert.equal(none.body.code, "not-checked");
  ok("search: 401 without a token, 400 without q (or a bad device), 404 for an unknown client, 404 not-checked for a search never checked");

  const s = await search(`?q=${encodeURIComponent(Q)}&location=${encodeURIComponent("Naples, FL")}&device=desktop`);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.schemaVersion, 1);
  assert.deepEqual(s.body.client, { id: P.id, name: P.name, domain: "client.invalid" });
  assert.equal(s.body.location, NAPLES, "the place as DataForSEO names it");
  assert.equal(s.body.device, "desktop");
  assert.ok(Math.abs(Date.parse(s.body.checkedAt) - (now - 2 * DAY)) < 2000, "the newest GOOD check: not the older one, not the set-aside one");
  assert.deepEqual(s.body.organic.map((x) => x.position), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "the top 10 only");
  assert.deepEqual(s.body.organic[0], { position: 1, url: "https://site1.example/p", domain: "site1.example", title: "Result 1" });
  assert.deepEqual(s.body.peopleAlsoAsk, ["Does coating void a paint warranty?", "Can a dealer refuse a coated car?"], "the questions, as Google showed them");
  assert.deepEqual(s.body.featuredSnippet, { url: "https://site3.example/p", title: "Warranty answer", text: "Most warranties are not voided by a coating." });
  assert.deepEqual(s.body.mapPack, [{ position: 1, name: "Shop One", cid: "111", domain: "shop1.example" }, { position: 2, name: "Shop Two", cid: "222", domain: null }]);
  ok("search: the top 10, the questions, the featured snippet, the map pack with its cids, the check's time and place; the set-aside check is skipped");

  // No place or device: the newest of any. A device narrows it. Another place has nothing.
  assert.equal((await search(`?q=${encodeURIComponent(Q)}`)).body.device, "desktop");
  const mob = await search(`?q=${encodeURIComponent(Q)}&device=mobile`);
  assert.equal(mob.body.organic[0].title, "Mobile Result 1");
  assert.equal(mob.body.peopleAlsoAsk.length, 0, "a check that showed none: an empty list");
  assert.equal(mob.body.featuredSnippet, null);
  assert.equal(mob.body.mapPack, null);
  assert.equal((await search(`?q=${encodeURIComponent(Q)}&location=${encodeURIComponent("Tampa, FL")}`)).status, 404, "never checked there");
  assert.equal((await search(`?q=${encodeURIComponent(Q.toUpperCase() + "  ")}`)).status, 200, "the words are matched the way the tracker matches them");
  const legacy = await search(`?q=${encodeURIComponent("ppf cost naples")}`);
  assert.equal(legacy.body.peopleAlsoAsk, null, "a check from before the questions were kept: unknown, not none");
  assert.match(legacy.body.note, /stored before/);
  ok("search: device and place narrow it, the words match as the tracker matches them, an older check says its questions are unknown (null)");

  // A check the owner ran in the browser lives in the vault until the hourly copy: a read finds it at once.
  const vault = { ...vaultBase(), serpCheck: [{ id: "job1|0", projectId: P.id, keyword: "paint correction naples", locationName: NAPLES, locationScope: "local", device: "desktop", depth: 10, checkedAt: now - 1000, itemTypes: ["organic", "people_also_ask"], items: [...org(10), { type: "people_also_ask", rankGroup: 1, questions: ["What is paint correction?"] }] }] };
  assert.equal((await srv.putVault(vault)).status, 200);
  // A read that misses copies the vault again once 2 s have passed since the last copy (MISS_EVERY_MS).
  await new Promise((r) => setTimeout(r, 2500));
  const fromVault = await search(`?q=${encodeURIComponent("paint correction naples")}`);
  assert.equal(fromVault.status, 200, JSON.stringify(fromVault.body));
  assert.deepEqual(fromVault.body.peopleAlsoAsk, ["What is paint correction?"]);
  ok("search: a check the owner ran in the app (still in the vault) is found at once");

  // --- requests ---------------------------------------------------------------------------------------------------------------------
  const post = (b, t = W, id = P.id) => srv.v1(t, "POST", `/api/v1/clients/${id}/serp/requests`, b);
  const list = (q = "", t = R, id = P.id) => srv.v1(t, "GET", `/api/v1/clients/${id}/serp/requests${q}`);
  assert.equal((await post({ searches: [] }, R)).status, 403, "a read-only token can't ask");
  assert.equal((await post({ searches: [{ query: "x", why: "y" }] }, null)).status, 401);
  assert.equal((await post({ searches: [{ query: "x", why: "y" }] }, W, P2.id)).status, 409, "Send to LinkMap is off for that client");
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ searches: [] })).status, 400);
  assert.equal((await post({ searches: [{ query: "x" }] })).status, 400, "why is required");
  assert.equal((await post({ searches: [{ query: "x", why: "y", device: "tablet" }] })).status, 400);
  assert.equal((await post({ searches: Array.from({ length: 51 }, (_, i) => ({ query: `q${i}`, why: "y" })) })).status, 400, "at most 50 a post");
  assert.equal((await list("", R, P2.id)).status, 200, "reading works whatever the switch");
  ok("requests: 403 without the results scope, 409 while Send to LinkMap is off, 400 for a bad body, more than 50, or no why");

  const a = await post({
    searches: [
      { query: "how long does ceramic coating last", location: "Naples, FL", why: "the article answers it", page: "https://client.invalid/ceramic-coating/" },
      { query: "HOW LONG does ceramic   coating last", location: "Naples, FL", why: "again" },
      { query: "paint correction naples", location: "Naples, FL", device: "desktop", why: "checked a moment ago" },
      { query: "best ppf for tesla", why: "Shop Positioner says so" },
    ],
  });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.kept.length, 2);
  assert.deepEqual(a.body.kept.map((r) => [r.query, r.state, r.device]), [["how long does ceramic coating last", "asked", "desktop"], ["best ppf for tesla", "asked", "desktop"]]);
  assert.equal(a.body.kept[0].page, "https://client.invalid/ceramic-coating/");
  assert.deepEqual(a.body.skipped.map((s) => s.reason), ["already-asked", "checked-recently"], "an open duplicate and a search checked in the last 12 hours are not asked again");
  assert.equal(a.body.open, 2);
  const again = await post({ searches: [{ query: "how long does ceramic coating last", location: "Naples, FL", why: "x" }] });
  assert.equal(again.body.kept.length, 0, "the same open search is not added twice, in a later post either");
  const l = await list();
  assert.equal(l.status, 200);
  assert.deepEqual(l.body.items.map((r) => r.state), ["asked", "asked"]);
  assert.match(l.body.items.find((r) => r.query === "best ppf for tesla").why, /withheld/, "LinkMap's text passes the hard-rule guard when shown");
  assert.equal((await list("?state=run")).body.items.length, 0);
  assert.equal((await list("?state=bogus")).status, 400);
  ok("requests: kept, an open duplicate and a fresh search skipped (and said), listed with their state, their text guarded");

  // The owner declines one in the app; another is answered when its check lands (here: the owner's check arrives through the vault).
  const open = (await srv.app("GET", `/api/linkmap/serp-requests?client=${P.id}`)).body;
  assert.equal(open.ok, true);
  assert.equal(open.on, true);
  assert.equal(open.open.length, 2);
  const tesla = open.open.find((r) => r.query === "best ppf for tesla");
  assert.equal((await srv.app("POST", `/api/linkmap/serp-requests/${tesla.id}/decline?client=${P.id}`)).status, 200);
  assert.equal((await srv.app("POST", `/api/linkmap/serp-requests/${tesla.id}/decline?client=${P.id}`)).status, 409, "only an open request can be declined");
  assert.equal((await list("?state=declined")).body.items.length, 1);
  const last = open.open.find((r) => r.query !== "best ppf for tesla");
  const answered = { ...vault, serpCheck: [...vault.serpCheck, { id: "job2|0", projectId: P.id, keyword: last.query, locationName: NAPLES, locationScope: "local", device: "desktop", depth: 10, checkedAt: Date.now() + 1000, itemTypes: ["organic"], items: org(10) }] };
  assert.equal((await srv.putVault(answered)).status, 200);
  // The mirror is throttled to once every 15 seconds per client; the paint correction read above started that clock.
  await new Promise((r) => setTimeout(r, 15_500));
  const run = await list("?state=run");
  assert.deepEqual(run.body.items.map((r) => r.query), [last.query]);
  assert.ok(run.body.items[0].checkId && run.body.items[0].decidedAt);
  assert.equal((await list("?state=asked")).body.items.length, 0);
  const app2 = (await srv.app("GET", `/api/linkmap/serp-requests?client=${P.id}`)).body;
  assert.equal(app2.open.length, 0);
  assert.equal(app2.recent.length, 2);
  ok("requests: the owner declines one in the app; one is run when its check lands (found through the vault copy of the owner's own check)");

  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing here spends");
  assert.equal((await srv.v1(W, "POST", "/api/v1/serp-checks", { query: "x" })).status, 404, "there is no route that starts a paid check");
  ok("nothing spent, and no route lets LinkMap start a check");
} finally {
  await srv.stop();
}
