// The business profile gap over a real throwaway server (docs/COMP-GAP-PLAN.md Part G, contract §14.2, §14.3): a seeded market store (a map
// check, profiles, reviews), a vault with a main keyword and its chosen map competitors, then
//   - GET /api/v1/clients/:id/gbp/gap (token, scopes, 400 / 404, the lines with their evidence, guarded, spends nothing) and the app's own route;
//   - the Business profiles compare: the chosen first, and what the switch reads stays what the owner agreed (10 / its own number);
//   - the gbp_decide job: queued by the scan only while Send to LinkMap is on, carrying the gap, deduped, a changed gap is a new job; its
//     result checked (400 with the reason), and read back as owner-only Decisions cards.
// Run: node test/gbp_gap_server_check.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const now = Date.now();
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const NAPLES = "Naples,Florida,United States";
const KW = "auto detailing naples";
const P = { id: "p-gap", name: "Gap Test Detailers", client: "https://client.invalid/", createdAt: 1, updatedAt: 1, business: { gmbName: "Gap Test Detailers" }, linkmapSync: { on: true, since: now - 60_000 }, gbpTracking: { on: true, businesses: 3 } };
const P2 = { id: "p-gap-2", name: "Not Sent", client: "https://other.invalid/", createdAt: 1, updatedAt: 1 };
const chosen = (cid, name, since, domain) => ({ cid, name, ...(domain ? { domain } : {}), chosenBy: "user", since });
const MAP_COMPETITORS = [chosen("111", "Detail Pros", 1, "detailpros.invalid"), chosen("222", "Naples Auto Spa", 2), chosen("333", "Coast Coatings", 3), chosen("999", "Gone Shop", 4), chosen("888", "Never Read", 5)];
const keywords = (mapCompetitors) => [
  { id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", mapCompetitors },
  { id: `${P.id}|ppf naples`, projectId: P.id, query: "ppf naples", status: "active", addedAt: 1, location: "Naples, FL", tier: "supporting" },
];
const mapItem = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, category: "Car detailing service", additionalCategories: ["Paint protection film service"], ratingValue: 4.8, ratingVotes: 150, totalPhotos: 90, isClaimed: true, ...o });

const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    store.addCheck({
      id: "m1", projectId: P.id, keyword: KW, kind: "maps", itemTypes: ["maps"], locationName: NAPLES, device: "desktop", depth: 20, checkedAt: now - DAY,
      items: [
        mapItem(1, "Detail Pros", "111", { domain: "detailpros.invalid" }),
        mapItem(2, "Naples Auto Spa", "222"),
        mapItem(3, "Gap Test Detailers", "42", { domain: "client.invalid", category: "Auto detailing service", additionalCategories: [], ratingValue: 4.4, ratingVotes: 40, totalPhotos: 8 }),
        mapItem(4, "Coast Coatings", "333"),
        mapItem(5, "Busy Shop", "444"),
      ],
    }, "schedule");
    // Daily profile snapshots (tracking read them): the client's, two competitors', and one chosen business that is no longer in the map check.
    store.putProfile(P.id, "42", now, { cid: "42", title: "Gap Test Detailers", category: "Auto detailing service", additionalCategories: [], rating: 4.4, reviews: 40, totalPhotos: 8, services: ["Ceramic coating"], attributes: { available: ["Wi-Fi"] } });
    store.putProfile(P.id, "111", now, { cid: "111", title: "Detail Pros", category: "Car detailing service", additionalCategories: ["Paint protection film service"], rating: 4.9, reviews: 210, totalPhotos: 120, services: ["Paint protection film"], attributes: { available: ["Online estimates", "Wi-Fi"] } });
    store.putProfile(P.id, "222", now, { cid: "222", title: "Naples Auto Spa", category: "Car detailing service", additionalCategories: ["Paint protection film service", "Window tinting service"], rating: 4.8, reviews: 180, totalPhotos: 90, attributes: { available: ["Online estimates"] } });
    store.putProfile(P.id, "999", now, { cid: "999", title: "Gone Shop", category: "Auto detailing service", additionalCategories: [], rating: 4.5, reviews: 60, totalPhotos: 30 });
    store.addReviews(P.id, "111", [1, 2, 3].map((i) => ({ reviewId: `r${i}`, rating: 5, text: "Great", at: now - i * DAY, ownerAnswer: i === 1 ? "Thanks" : null, ownerAt: i === 1 ? now - DAY + 3_600_000 : null })), now);
    store.markGbpRun(P.id, "111", "reviews", true, now);
    store.close();
  },
});
try {
  const BASE = { project: [P, P2], trackedKeyword: keywords(MAP_COMPETITORS), servicePage: [{ id: "sv1", projectId: P.id, name: "Ceramic coating", url: "https://client.invalid/ceramic/" }], workItem: [], lmDecision: [], annotation: [], issue: [], "~tombstones": [] };
  const put = await srv.putVault(BASE);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const J = await mk("jobs only", ["jobs"]);
  const get = (p, t = R) => srv.v1(t, "GET", p);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;
  const URLP = (kw = KW) => `/api/v1/clients/${P.id}/gbp/gap?keyword=${encodeURIComponent(kw)}`;

  // --- §14.2: the route ----------------------------------------------------------------------------------------------------------------------
  assert.equal((await srv.v1(null, "GET", URLP())).status, 401, "no token");
  assert.equal((await get(URLP(), J)).status, 403, "no read scope");
  assert.equal((await get(`/api/v1/clients/nope/gbp/gap?keyword=x`)).status, 404, "unknown client");
  assert.equal((await get(`/api/v1/clients/${P.id}/gbp/gap`)).status, 400, "keyword is required");
  assert.equal((await get(URLP("not tracked"))).status, 404, "an unknown keyword");
  const r = await get(URLP());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b = r.body;
  assert.equal(b.schemaVersion, 1);
  assert.deepEqual(b.client, { id: P.id, name: P.name, domain: "client.invalid" });
  assert.deepEqual([b.keyword, b.main, b.gbpTracking, b.label], [KW, true, true, "evidence-not-a-decision"]);
  assert.deepEqual(b.mapCompetitors.map((c) => c.cid), ["111", "222", "333", "999", "888"], "the owner's choice, in order");
  assert.equal(typeof b.fingerprint, "string");
  const g = b.gap;
  assert.deepEqual(g.competitors.map((c) => [c.cid, c.source]), [["111", "profile"], ["222", "profile"], ["333", "maps"], ["999", "profile"]], "read from a daily profile where tracking has one, else the map check; a chosen business no longer in the check still counts");
  assert.deepEqual(g.notRead, [{ cid: "888", name: "Never Read" }], "chosen but never read: said, not guessed");
  assert.deepEqual([g.competitors[0].readOn, g.competitors[2].readOn], [dayOf(now), dayOf(now - DAY)], "each business's read day");
  assert.equal(g.you.cid, "42");
  const text = g.lines.map((l) => l.text);
  assert.ok(text.includes(`3 of 4 use "Car detailing service" as the main category; yours is "Auto detailing service".`), JSON.stringify(text));
  assert.ok(text.includes(`3 of 4 list "Paint protection film service" as an extra category; you don't.`), JSON.stringify(text));
  assert.ok(text.includes(`1 of 4 list "Window tinting service" as an extra category; you don't.`));
  assert.ok(text.includes(`1 of 1 list the service "Paint protection film"; you don't.`), "services only where a profile snapshot listed them");
  assert.ok(text.includes(`2 of 2 have the attribute "Online estimates"; you don't.`), JSON.stringify(text));
  const ppf = g.lines.find((l) => l.id === "category:paint protection film service");
  assert.deepEqual(ppf.evidence.slice(0, 2), [`Detail Pros, read ${dayOf(now)}`, `Naples Auto Spa, read ${dayOf(now)}`]);
  assert.ok(g.lines.every((l) => l.evidence.length > 0));
  const m30 = g.metrics.find((m) => m.id === "reviews30");
  assert.deepEqual([m30.per.find((p) => p.business.cid === "111").value, m30.per.find((p) => p.business.cid === "222").value], [3, null], "pace only where reviews were read");
  const none = await get(URLP("ppf naples"));
  assert.deepEqual([none.status, none.body.main, none.body.mapCompetitors, typeof none.body.note], [200, false, [], "string"], "a keyword with no map competitors chosen says so");
  const app = await srv.app("GET", `/api/market/gbp/gap?client=${P.id}&keyword=${encodeURIComponent(KW)}`);
  assert.deepEqual([app.status, app.body.gap.lines.map((l) => l.text)], [200, text], "the app and LinkMap read the same gap");
  const kwr = (await get(`/api/v1/clients/${P.id}/keywords`)).body.items;
  assert.deepEqual(kwr.find((k) => k.query === KW).mapCompetitors.map((c) => [c.cid, c.name, c.domain]), [["111", "Detail Pros", "detailpros.invalid"], ["222", "Naples Auto Spa", null], ["333", "Coast Coatings", null], ["999", "Gone Shop", null], ["888", "Never Read", null]], "LinkMap reads the owner's map choice on the keywords");
  assert.deepEqual(kwr.find((k) => k.query === "ppf naples").mapCompetitors, []);
  ok("§14.2 gbp/gap: 401 / 403 / 404 / 400, the chosen map competitors in the owner's order, read day per business, the lines with their evidence (main category 3 of 4, extra categories, services only when listed, attributes the client lacks, out of the businesses whose profile listed them), a chosen business not read yet named, the app reads the same");

  // --- who the switch reads ----------------------------------------------------------------------------------------------------------------
  const cmp = await srv.app("GET", `/api/market/gbp/compare?client=${P.id}`);
  assert.equal(cmp.status, 200, JSON.stringify(cmp.body));
  assert.equal(cmp.body.mapCompetitorsChosen, 5);
  assert.deepEqual(cmp.body.trackedBusinesses.map((t) => t.cid), ["42", "111", "222"], "the client, then the chosen in order; it stops at the 3 the owner agreed (the switch was made at 3)");
  assert.deepEqual([cmp.body.wouldRead.businesses > 3, cmp.body.wouldRead.cost.usd > cmp.body.cost.usd], [true, true], "reading every chosen business would cost more: shown, and not spent until the owner agrees");
  assert.deepEqual(cmp.body.table.rows.slice(0, 3).map((r) => r.cid), ["42", "111", "222"]);
  const plan = await srv.app("GET", `/api/market/gbp/plan?client=${P.id}`);
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.deepEqual([plan.body.businesses.map((x) => x.cid).slice(0, 6), plan.body.chosen], [["42", "111", "222", "333", "999", "888"], 5], "what a switch would read: the client, then every chosen business, each once");
  assert.ok(plan.body.cost.usd > 0 && plan.body.cost.businesses === plan.body.businesses.length);
  ok("who is read: the client, then the chosen map competitors first; a switch that is on stays at what was agreed (3), and the cost of reading them all is shown; a new switch is shown the full cost");

  // --- §14.3: the gbp_decide job ----------------------------------------------------------------------------------------------------------------
  const scan = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.equal(scan.status, 200, JSON.stringify(scan.body));
  assert.equal(scan.body.queued, 1, "one job for the one main keyword that has map competitors (the other keyword is not a main one)");
  const q = await srv.app("GET", `/api/linkmap/queue?client=${P.id}`);
  const queued = q.body.jobs.filter((j) => j.kind === "gbp_decide");
  assert.deepEqual([queued.length, queued[0].subject.keyword, queued[0].trigger, "gap" in queued[0].subject && queued[0].subject.gap !== undefined], [1, KW, "gap-changed", false], "the panel's list doesn't carry the gap");
  const again = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.deepEqual([again.body.queued, again.body.deduped], [0, 1], "the same gap is never queued twice");
  const off = await srv.app("POST", `/api/linkmap/scan?client=${P2.id}`);
  assert.equal(off.body.queued, 0, "a client with Send to LinkMap off gets nothing");
  const claim = await srv.v1(W, "POST", "/api/v1/jobs/claim", { kinds: ["gbp_decide"], max: 1 });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  const job = claim.body.jobs[0];
  assert.equal(job.kind, "gbp_decide");
  assert.equal(job.subject.keyword, KW);
  const gap = job.subject.gap;
  assert.deepEqual([gap.schemaVersion, gap.label, gap.competitors.length, gap.client.name], [1, "evidence-not-a-decision", 4, "Gap Test Detailers"]);
  assert.deepEqual(gap.competitors[0], { name: "Detail Pros", cid: "111", readOn: dayOf(now), mainCategory: "Car detailing service", extraCategories: ["Paint protection film service"], services: ["Paint protection film"], attributes: ["Online estimates", "Wi-Fi"], reviews: 210, rating: 4.9, reviewsLast30: 3, postsLast30: null, photos: 120, hoursPerWeek: null });
  assert.deepEqual(gap.servicePages, [{ name: "Ceramic coating", url: "https://client.invalid/ceramic/" }], "which of the client's pages exist for each service");
  const post = (result) => srv.v1(W, "POST", `/api/v1/jobs/${job.id}/complete`, { lease: job.lease, costUsd: 0, linkmapVersion: "t", result });
  const D = (o = {}) => ({ type: "category", subject: "Paint protection film service", answer: "add", reason: "competitors-list-it", confidence: 0.8, given: ["3 of 4 competitors list it (read today)"], ...o });
  for (const [what, result] of [
    ["no decisions list", { schemaVersion: 1 }],
    ["an empty answer", { schemaVersion: 1, decisions: [D({ answer: "" })] }],
    ["a confidence over 1", { schemaVersion: 1, decisions: [D({ confidence: 2 })] }],
    ["given that is not text", { schemaVersion: 1, decisions: [D({ given: [1] })] }],
    ["the wrong schemaVersion", { schemaVersion: 2, decisions: [D()] }],
  ]) {
    const bad = await post(result);
    assert.equal(bad.status, 400, `${what}: ${JSON.stringify(bad.body)}`);
  }
  const done = await post({ schemaVersion: 1, decisions: [D(), D({ type: "service-page", subject: "Ceramic coating", answer: "needs-page", reason: "no-page-yet", given: "Detail Pros lists it" }), D({ type: "attribute", subject: "Online estimates", answer: "skip", reason: "low-value" }), D({ type: "category", subject: "Window tinting service", answer: "maybe", reason: "listed-by-one", confidence: 0.4 })] });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const dec = (await get(`/api/v1/clients/${P.id}/decisions`)).body.items.filter((d) => d.kind === "gbp");
  assert.deepEqual(dec.map((d) => [d.type, d.subject, d.state, d.ownerOnly, d.keyword]).sort(), [["category", "Paint protection film service", "open", true, KW], ["category", "Window tinting service", "open", true, KW], ["service-page", "Ceramic coating", "open", true, KW]].sort(), "owner-only cards; a 'skip' is no card");
  assert.ok(dec.every((d) => /^lmd:g:auto detailing naples:[0-9a-f]{8}$/.test(d.key) && d.page === null));
  // A changed gap is a new job.
  const changed = await srv.putVault({ ...BASE, trackedKeyword: keywords(MAP_COMPETITORS.filter((c) => c.cid !== "333")) });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const rescan = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.equal(rescan.body.queued, 1, "a competitor dropped from the choice changes the gap: a new job");
  // Jev off in LinkMap: the job completes with no decisions and jev "not_run": accepted, shown as "Jev hasn't decided", never retried.
  const job2 = (await srv.v1(W, "POST", "/api/v1/jobs/claim", { kinds: ["gbp_decide"], max: 1 })).body.jobs[0];
  assert.equal(job2.subject.gap.competitors.length, 3, "the changed gap: 333 is out");
  const notRun = (body) => srv.v1(W, "POST", `/api/v1/jobs/${job2.id}/complete`, { lease: job2.lease, costUsd: 0, linkmapVersion: "t", result: body });
  assert.equal((await notRun({ schemaVersion: 1, decisions: [], jev: "running" })).status, 400, 'only "not_run" is a word jev may be');
  assert.equal((await notRun({ schemaVersion: 1, decisions: [], jev: "not_run" })).status, 200);
  const one = await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=gbp_decide&subject=${encodeURIComponent(KW)}`);
  assert.deepEqual([one.status, one.body.on, one.body.result.payload.jev, one.body.result.payload.decisions, one.body.pending], [200, true, "not_run", [], null]);
  assert.deepEqual((await get(`/api/v1/clients/${P.id}/decisions`)).body.items.filter((d) => d.kind === "gbp"), [], "no decisions: no cards");
  assert.equal((await srv.app("POST", `/api/linkmap/scan?client=${P.id}`)).body.queued, 0, "the same gap is not asked again");
  // "Ask Jev again": the owner's button queues the keyword's current gap now.
  const ask = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "gbp_decide", subject: { keyword: KW } });
  assert.deepEqual([ask.status, ask.body.created, ask.body.job.kind, ask.body.job.trigger], [200, true, "gbp_decide", "manual"], JSON.stringify(ask.body));
  assert.equal((await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "gbp_decide", subject: { keyword: "ppf naples" } })).status, 404, "a keyword with no map competitors has no gap to send");
  assert.equal((await srv.app("POST", `/api/linkmap/jobs?client=${P2.id}`, { kind: "gbp_decide", subject: { keyword: KW } })).status, 409, "with Send to LinkMap off nothing is queued");
  const pending = await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=gbp_decide&subject=${encodeURIComponent(KW)}`);
  assert.equal(pending.body.pending.status, "queued");
  ok("Jev off: a result with decisions [] and jev \"not_run\" is accepted (other words refused), makes no card, is not asked again by the scan, and \"Ask Jev again\" queues the current gap now (404 with no gap, 409 with Send to LinkMap off)");

  ok("§14.3 gbp_decide: queued by the scan for the main keyword only, without the gap in the panel's list, once per gap, nothing for a client with Send to LinkMap off; the worker's claim carries the gap and the client's service pages; a bad result is 400; answers become owner-only cards (a 'skip' none); a changed gap is a new job");

  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing here spent anything");
  ok("nothing spent");
  console.log("gbp gap server: all checks passed");
} catch (e) {
  console.error(e);
  console.error("--- server log ---\n" + srv.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await srv.stop();
}
process.exit(process.exitCode ?? 0);
