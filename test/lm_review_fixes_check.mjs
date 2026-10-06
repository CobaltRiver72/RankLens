// The fixes from docs/REVIEW-2026-10-06-linkmap-api.md, one test each: the reads under load (internal calls don't use the shared
// rate limits), A→B→A edits and stale scores, malformed results, the guard on keys / errors / versions, same-name tokens, a bad
// path escape, page address variants. Real throwaway server; nothing real.
// Run: node test/lm_review_fixes_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { DatabaseSync } from "node:sqlite";
import { createLmQueue, checkPayload, subjectKeyOf } from "../server/lmQueue.mjs";
import { currentHashes, draftSha } from "../server/lmEnqueue.mjs";
import { WITHHELD } from "../server/lmGuard.mjs";
import { createV1Api } from "../server/v1Api.mjs";
import { createV1Read } from "../server/v1Read.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const rejectsWith = (fn, re) => assert.throws(fn, (e) => e.status === 400 && re.test(e.message), `expected 400 ${re}`);

// --- 7. page address variants are one subject ------------------------------------------------------------
{
  const q = createLmQueue({ db: new DatabaseSync(":memory:") });
  assert.equal(subjectKeyOf("score_page", "c", { pageUrl: "https://www.X.invalid/p/", keyword: " Ceramic " }), subjectKeyOf("score_page", "c", { pageUrl: "https://x.invalid/p", keyword: "ceramic" }));
  const first = q.enqueue({ client: "c", kind: "score_page", subject: { pageUrl: "https://www.x.invalid/p", keyword: "k" }, dedupeKey: "a" });
  const second = q.enqueue({ client: "c", kind: "score_page", subject: { pageUrl: "https://x.invalid/p/", keyword: "K" }, dedupeKey: "b" });
  assert.equal(second.cancelled, 1, "a trailing slash and www replace the queued job instead of queueing a second");
  assert.equal(q.job(first.job.id).status, "cancelled");
  const [c] = q.claim({ max: 1, worker: "w" });
  q.complete(c.id, { lease: c.lease }, { result: { schemaVersion: 1 } });
  assert.ok(q.latestResult("c", "score_page", subjectKeyOf("score_page", "c", { pageUrl: "https://X.invalid/p#top", keyword: "k" })).result, "a lookup by another spelling finds the result");
  ok("7. score_page subjects are the page's canonical key: address variants replace each other and find each other's results");
}

// --- 2. the content hash and the A→B→A edit ---------------------------------------------------------------
{
  let clock = 1_000_000;
  const q = createLmQueue({ db: new DatabaseSync(":memory:"), now: () => clock });
  const sub = { itemId: "i1", stage: "draft" };
  const key = subjectKeyOf("score_placement", "c", sub);
  const enq = (v) => q.enqueue({ client: "c", kind: "score_placement", subject: sub, dedupeKey: `placement|i1|draft|${v}`, contentHash: v });
  const job1 = enq("v1");
  const [c1] = q.claim({ max: 1, worker: "w" });
  assert.equal(c1.contentHash, "v1", "the job carries what it is about");
  q.complete(c1.id, { lease: c1.lease }, { result: { schemaVersion: 1, value: 0.1 } });
  assert.equal(q.latestResult("c", "score_placement", key).result.contentHash, "v1", "a result carries the hash (the job's, when the worker doesn't echo)");
  clock += 1000;
  enq("v2");
  const [c2] = q.claim({ max: 1, worker: "w" });
  q.complete(c2.id, { lease: c2.lease }, { result: { schemaVersion: 1, value: 0.9 }, contentHash: "v2-echoed" });
  assert.equal(q.latestResult("c", "score_placement", key).result.contentHash, "v2-echoed", "a worker's echoed hash is what is stored");
  // The article now: back to v1. The v1 result matches it, so IT is shown, current; v2's is the newer but of other content.
  const back = q.latestResult("c", "score_placement", key, "v1");
  assert.equal(back.result.payload.value, 0.1);
  assert.equal(back.result.stale, false);
  // The article is something else again (v3): the newest result is shown, marked out of date.
  const v3 = q.latestResult("c", "score_placement", key, "v3");
  assert.equal(v3.result.payload.value, 0.9);
  assert.equal(v3.result.stale, true);
  assert.equal(q.latestResult("c", "score_placement", key).result.stale, null, "no current hash to compare: unknown, not 'current'");
  assert.equal(q.latestResults("c", "score_placement", new Map([[key, "v1"]]))[0].payload.value, 0.1, "the list picks by the same rule");
  // The scenario that hid a stale score: v1 scored, v2 queued, back to v1 → v2 is cancelled (not scored and shown for v1).
  const q2 = createLmQueue({ db: new DatabaseSync(":memory:") });
  const e = (v) => q2.enqueue({ client: "c", kind: "score_placement", subject: sub, dedupeKey: `d|${v}`, contentHash: v });
  e("v1");
  const [x] = q2.claim({ max: 1, worker: "w" });
  q2.complete(x.id, { lease: x.lease }, { result: { schemaVersion: 1, value: 0.1 } });
  const queuedV2 = e("v2");
  const revert = e("v1");
  assert.equal(revert.created, false);
  assert.equal(revert.cancelled, 1, "reverting to v1 cancels the queued v2 job");
  assert.equal(q2.job(queuedV2.job.id).status, "cancelled");
  assert.equal(q2.claim({ max: 5, worker: "w" }).length, 0, "nothing is left to score v2 and show it for the v1 article");
  // The planner's current hashes match what a result is compared against.
  const P = { id: "c" };
  const kit = { linkPlanItemId: "i1", projectId: "c", copyText: "v1 text", link: { anchorText: "a" }, updatedAt: 1 };
  const item = { id: "i1", projectId: "c", targetPage: "https://c.invalid/", anchorText: "a", status: "planned" };
  const now = currentHashes({ project: P, tables: { linkPlanItem: [item], placementKit: [kit], placementVersion: [], trackedKeyword: [] } });
  assert.equal(now.get(key), draftSha(item, kit));
  ok("2. the content hash: a result carries it, an edit reverted shows the old score as current, a changed article marks the shown score out of date, A→B→A leaves nothing to score the wrong version");
}

// --- 3. a payload that passes must not break a screen: the types are checked --------------------------------
{
  const P = (extra) => ({ schemaVersion: 1, value: 0.5, ...extra });
  rejectsWith(() => checkPayload("score_placement", P({ roi: { valuePer100Usd: "0.3" } })), /valuePer100Usd/);
  rejectsWith(() => checkPayload("score_placement", P({ roi: { priceUsd: "160" } })), /priceUsd/);
  rejectsWith(() => checkPayload("score_placement", P({ roi: "cheap" })), /roi/);
  rejectsWith(() => checkPayload("score_placement", P({ factors: { neighborhood: { score: "high" } } })), /score/);
  rejectsWith(() => checkPayload("score_placement", P({ factors: { neighborhood: "yes" } })), /object/);
  rejectsWith(() => checkPayload("score_placement", P({ factors: [] })), /factors/);
  rejectsWith(() => checkPayload("score_placement", P({ suggestions: [{ what: "x", why: 5 }] })), /why/);
  rejectsWith(() => checkPayload("score_placement", P({ estimate: "yes" })), /estimate/);
  rejectsWith(() => checkPayload("score_placement", P({ jev: { run: "no" } })), /jev.run/);
  rejectsWith(() => checkPayload("score_page", { schemaVersion: 1, changes: [{ what: "x", type: 3 }] }), /type/);
  rejectsWith(() => checkPayload("score_page", { schemaVersion: 1, changes: [{ what: "x", evidence: "https://a" }] }), /evidence/);
  rejectsWith(() => checkPayload("score_page", { schemaVersion: 1, changes: [{ what: "x", evidence: [1] }] }), /evidence/);
  rejectsWith(() => checkPayload("score_page", { schemaVersion: 1, entityGaps: [{ entity: "x", inCompetitors: "3" }] }), /inCompetitors/);
  assert.doesNotThrow(() => checkPayload("score_placement", P({ roi: { valuePer100Usd: 0.3, priceUsd: null }, factors: { a: { score: null, verdict: null } }, suggestions: [{ what: "x" }], jev: { run: false }, upperBound: true })));
  assert.doesNotThrow(() => checkPayload("score_page", { schemaVersion: 1, changes: [{ what: "x", evidence: ["https://a"] }], entityGaps: [{ entity: "e", inCompetitors: 2, onPage: false }] }));
  ok("3. malformed-but-structured results are refused: numbers must be numbers, texts texts, evidence a list of text");
}

// --- 6. the V1 gate: a bad escape, and a 429 from below ---------------------------------------------------------
{
  const tokens = { check: () => ({ ok: true, token: { id: "t", name: "n", scopes: ["read"] } }) };
  const sent = [];
  const headers = {};
  const sendJson = (res, code, body) => sent.push([code, body]);
  const api = createV1Api({ tokens, sendJson, routes: [
    { method: "GET", path: /^\/api\/v1\/x\/([^/]+)$/, scope: "read", handler: async () => sent.push(["handler"]) },
    { method: "GET", path: /^\/api\/v1\/busy$/, scope: "read", handler: async () => { throw Object.assign(new Error("busy"), { status: 429, retryAfter: 30 }); } },
  ] });
  const res = { setHeader: (k, v) => (headers[k] = v) };
  await api.handle({ method: "GET", headers: {} }, res, new URL("http://x/api/v1/x/%E0%A4%A"));
  assert.deepEqual(sent.at(-1)[0], 400);
  assert.equal(sent.at(-1)[1].code, "bad-request");
  assert.equal(sent.filter((x) => x[0] === "handler").length, 0, "the handler never ran on an address it could not read");
  await api.handle({ method: "GET", headers: {} }, res, new URL("http://x/api/v1/busy"));
  assert.equal(sent.at(-1)[0], 429);
  assert.equal(headers["Retry-After"], "30");
  const read = createV1Read({ vault: { read: async () => null }, store: null, sendJson });
  await assert.rejects(read.passRateLimit(async () => { throw new Error("reading RankLens: HTTP 429"); }), (e) => e.status === 429 && e.retryAfter > 0, "a 429 from the vault below is a 429 here, not a 500");
  await assert.rejects(read.passRateLimit(async () => { throw new Error("boom"); }), /boom/);
  ok("6. a malformed % escape is 400 and never reaches a handler; a 429 from below is passed on with Retry-After (not a 500)");
}

// --- the rest, over a real server ------------------------------------------------------------------------------
const srv = await startThrowawayServer({
  // A stored check and a competitor's links, so what-it-takes has something to work from.
  beforeStart: async (stateDir) => {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const items = ["rival.invalid", "fix-test.invalid", "other.invalid"].map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/ceramic/`, title: d }));
    store.addCheck({ id: "c1", projectId: "p-fix", keyword: "ceramic", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: Date.now() - 3_600_000, items, itemTypes: ["organic"] }, "schedule");
    store.beginImport({ id: "bl1", project: "p-fix", competitor: "rival.invalid", tool: "ahrefs", report: "backlinks", now: Date.now() - 86_400_000 });
    store.addLinkRows("bl1", Array.from({ length: 8 }, (_, i) => ({ sourceUrl: `https://n${i}.example/s`, sourceDomain: `n${i}.example`, targetUrl: "https://rival.invalid/ceramic/", anchor: "Rival", nofollow: false, domainRating: 40 + i, firstSeen: "2026-08-01" })));
    store.commitImport("bl1");
    store.close();
  },
});
try {
  const P = { id: "p-fix", name: "Fix Test", client: "https://fix-test.invalid/", createdAt: 1, updatedAt: 1, linkmapSync: { on: true, since: Date.now() - 5000 } };
  const now = Date.now();
  const tablesFor = (copy, extra = {}) => ({
    project: [{ ...P, ...extra }],
    trackedKeyword: [{ id: `${P.id}|ceramic`, projectId: P.id, query: "ceramic", status: "active", addedAt: 1, updatedAt: now, pageUrl: "https://fix-test.invalid/ceramic/", competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }] }],
    linkPlanItem: [{ id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://fix-test.invalid/ceramic/", anchorType: "partial", anchorText: "ceramic coating", status: "planned", createdAt: 1, updatedAt: Date.now() }],
    placementKit: [{ id: "kit1", projectId: P.id, linkPlanItemId: "lp1", title: "T", copyText: copy, copyHtml: "", wordCount: 2, link: { anchorText: "ceramic coating", targetUrl: "https://fix-test.invalid/ceramic/" }, images: [], status: "draft", createdAt: 1, updatedAt: Date.now() }],
    backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 }],
    backlinkRow: [0, 1, 2].map((i) => ({ id: `br${i}`, importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: `https://s${i}.example/p`, targetUrlRaw: "https://fix-test.invalid/ceramic/", sourceUrlKey: `s${i}.example/p`, sourceUrlLenient: `s${i}.example/p`, sourceDomainKey: `s${i}.example`, sourceRegDomain: `s${i}.example`, targetUrlKey: "fix-test.invalid/ceramic", linkKey: `s${i}.example/p fix-test.invalid/ceramic`, anchor: "x", domainRating: 30 })),
    placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], domainFlag: [], "~tombstones": [],
  });
  assert.equal((await srv.putVault(tablesFor("Article one."))).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const LM = await mk("LinkMap", ["read", "jobs", "results"]);
  const LM2 = await mk("LinkMap", ["read", "jobs", "results"]); // the SAME name
  const res = (itemId = "lp1") => srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_placement&subject=${itemId}&stage=draft`).then((r) => r.body);
  const claim = async (t, body = { max: 10 }) => (await srv.v1(t, "POST", "/api/v1/jobs/claim", body)).body.jobs;
  const finish = async (j, result, extra = {}) => srv.v1(LM, "POST", `/api/v1/jobs/${j.id}/complete`, { result, costUsd: 0, linkmapVersion: "w1", lease: j.lease, ...extra });
  const SCORE = (value) => ({ schemaVersion: 1, value, verdict: "buy", reasons: ["fine"], suggestions: [{ what: "do it", why: "so" }], estimate: true });

  // --- 2 over HTTP: the scanner, the stale flag, A → B → A -----------------------------------------------------
  assert.equal((await srv.app("POST", `/api/linkmap/scan?client=${P.id}`)).body.queued, 2);
  let jobs = await claim(LM, { kinds: ["score_placement"] });
  assert.equal(jobs.length, 1);
  assert.ok(jobs[0].contentHash, "the job carries the hash of the article it is about");
  assert.equal((await finish(jobs[0], SCORE(0.4))).status, 200);
  let r = (await res()).result;
  assert.equal(r.payload.value, 0.4);
  assert.equal(r.stale, false, "scored from the article as it is now");
  // The article is edited: a new job is queued, the shown score is the old one, marked out of date.
  assert.equal((await srv.putVault(tablesFor("Article two, different."))).status, 200);
  assert.equal((await srv.app("POST", `/api/linkmap/scan?client=${P.id}`)).body.queued, 1);
  r = (await res()).result;
  assert.equal(r.stale, true, "the article changed since this was scored");
  const list = (await srv.app("GET", `/api/linkmap/results?client=${P.id}&kind=score_placement`)).body.results;
  assert.equal(list[0].stale, true, "the list says so too (the Link Plan's column)");
  // Reverted before the job ran: the queued job is cancelled and the old score is current again.
  assert.equal((await srv.putVault(tablesFor("Article one."))).status, 200);
  const rev = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.equal(rev.body.queued, 0);
  const q = (await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body;
  assert.equal(q.jobs.filter((j) => j.kind === "score_placement" && j.status === "queued").length, 0, "the job for the intermediate article is gone");
  assert.ok(q.counts.cancelled >= 1);
  assert.equal((await claim(LM, { kinds: ["score_placement"] })).length, 0, "nothing left that could score article two and show it for article one");
  r = (await res()).result;
  assert.equal(r.payload.value, 0.4);
  assert.equal(r.stale, false);
  ok("2 over HTTP: edit → the shown score says out of date; revert before it runs → the job is cancelled and the score is current again");

  // --- 5. two tokens with one name -----------------------------------------------------------------------------
  assert.equal((await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_placement", subject: { itemId: "lp1", stage: "draft" } })).body.created, true);
  const [mine] = await claim(LM, { kinds: ["score_placement"] });
  const other = await srv.v1(LM2, "POST", `/api/v1/jobs/${mine.id}/heartbeat`, {});
  assert.equal(other.status, 409, "another token with the same name, no lease: it does not own the job");
  assert.equal(other.body.code, "lease_lost");
  assert.equal((await srv.v1(LM2, "POST", `/api/v1/jobs/${mine.id}/fail`, { error: "x", retryable: false })).status, 409);
  assert.equal((await srv.v1(LM2, "POST", `/api/v1/jobs/${mine.id}/complete`, { result: SCORE(0.2) })).status, 409);
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/${mine.id}/heartbeat`, {})).status, 200, "the token that holds it, with no lease, still can");
  ok("5. same-name tokens: without a lease, only the token that claimed the job can touch it");

  // --- 4. the guard on keys, errors and versions ------------------------------------------------------------------------
  const BAD = { schemaVersion: 1, value: 0.3, verdict: "buy", factors: { "Shop Positioner": { score: 0.5, by: "rule" }, neighborhood: { score: 1, by: "jev" } }, reasons: ["ok"], suggestions: [], estimate: true };
  assert.equal((await finish(mine, BAD, { linkmapVersion: "Shop Positioner v2", contentHash: undefined })).status, 200);
  const g = (await res()).result;
  assert.ok(!JSON.stringify(g).match(/positioner/i), "no key, value or version carries the agency's name");
  assert.ok(Object.keys(g.payload.factors).includes("neighborhood"));
  assert.ok(Object.keys(g.payload.factors).some((k) => k.startsWith("withheld-")), "a key that breaks a rule is renamed");
  assert.equal(g.linkmapVersion, WITHHELD);
  assert.ok(g.withheld.some((w) => w.path === "linkmapVersion"));
  await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_page", subject: { pageUrl: "https://fix-test.invalid/other/" } });
  const [pj] = await claim(LM, { kinds: ["score_page"] });
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/${pj.id}/fail`, { error: "Shop Positioner said no, and disavow", retryable: false, lease: pj.lease })).status, 200);
  const failedList = (await srv.app("GET", `/api/linkmap/queue?client=${P.id}&status=failed`)).body.jobs;
  assert.equal(failedList[0].error, WITHHELD, "a job's error text is guarded before the panel shows it");
  assert.ok(!JSON.stringify(failedList).match(/positioner|disavow/i));
  ok("4. the guard covers object keys (factor names), a job's error text and linkmapVersion");

  // --- 1. the reads under load ----------------------------------------------------------------------------------
  const one = await srv.v1(LM, "GET", `/api/v1/clients/${P.id}/links?page=fix-test.invalid/ceramic`);
  assert.equal(one.status, 200);
  assert.equal(one.body.total, 3);
  // Far more than the shared per-address buckets allow (vmeta / vtables: 120 a minute): every one answers. Each token itself is
  // limited to 120 a minute, so use several tokens.
  const tokens = [LM, await mk("t2", ["read"]), await mk("t3", ["read"]), await mk("t4", ["read"])];
  const codes = [];
  const t0 = Date.now();
  for (let round = 0; round < 3; round++) {
    const batch = [];
    for (let i = 0; i < 40; i++) batch.push(srv.v1(tokens[i % 4], "GET", `/api/v1/clients/${P.id}/links?page=fix-test.invalid/ceramic`).then((x) => codes.push(x.status)));
    await Promise.all(batch);
  }
  for (let i = 0; i < 12; i++) codes.push((await srv.v1(tokens[i % 4], "GET", `/api/v1/clients/${P.id}/what-it-takes?keyword=ceramic`)).status);
  assert.deepEqual([...new Set(codes)], [200], `every call answered 200 (${codes.filter((c) => c !== 200).length} did not)`);
  // And the browser and the MCP, which share the address's buckets, were not used up by it.
  const meta = await Promise.all(Array.from({ length: 30 }, () => fetch(`${srv.base}/__vault/meta`, { headers: { cookie: srv.cookie } }).then((r) => r.status)));
  assert.deepEqual([...new Set(meta)], [200], "the vault's own buckets are untouched by the worker's reads");
  assert.ok(!srv.log().includes("HTTP 429"));
  // The internal marker cannot be forged from outside: a guess does not skip the limits.
  const forged = [];
  for (let i = 0; i < 140; i++) forged.push((await fetch(`${srv.base}/__vault/meta`, { headers: { cookie: srv.cookie, "x-ranklens-internal": "guess" } })).status);
  assert.ok(forged.includes(429), "a request with a wrong internal secret is still rate limited");
  ok(`1. ${codes.length} reads of /links and /what-it-takes in ${Math.round((Date.now() - t0) / 1000)} s all answer 200 and leave the shared limits alone; a forged internal header does not skip the limits`);

  // --- 6 over HTTP ------------------------------------------------------------------------------------------------
  const status = await new Promise((resolve, reject) => {
    const u = new URL(srv.base);
    http.get({ host: u.hostname, port: u.port, path: "/api/v1/clients/%E0%A4%A/pages", headers: { authorization: `Bearer ${LM}` } }, (res2) => {
      let b = "";
      res2.on("data", (c) => (b += c));
      res2.on("end", () => resolve({ code: res2.statusCode, body: b }));
    }).on("error", reject);
  });
  assert.equal(status.code, 400);
  assert.ok(!/at .*\.mjs/.test(status.body), "no stack trace");
  ok("6 over HTTP: a malformed % escape in the path is 400 with no stack trace");
} finally {
  await srv.stop();
}
console.log("lm_review_fixes_check: all passed");
process.exit(0);
