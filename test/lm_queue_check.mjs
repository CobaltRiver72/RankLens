// The LinkMap job queue and results (docs/LINKMAP-API-CONTRACT.md §4, §5, §7): leases and the expiry race, dedupe and
// cancel-the-older, complete in one transaction, backoff, the switch OFF meaning nothing is queued, scopes, over a real
// throwaway server. The planner (what each change queues) is checked on its own first.
// Run: node test/lm_queue_check.mjs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { BACKOFF_MS, LEASE_MS, MAX_ATTEMPTS, checkPayload, createLmQueue, subjectKeyOf, ulid } from "../server/lmQueue.mjs";
import { draftSha, liveSha, manualJob, plannedJobs } from "../server/lmEnqueue.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const MIN = 60_000;
const rejects = async (fn, status, code) => {
  try {
    await fn();
  } catch (e) {
    assert.equal(e.status, status, `${e.message}`);
    if (code) assert.equal(e.code, code);
    return e;
  }
  assert.fail(`expected ${status} ${code ?? ""}`);
};
const SCORE = { schemaVersion: 1, value: 0.49, verdict: "buy", reasons: ["on topic"], suggestions: [{ what: "anchor → partial", why: "natural" }], estimate: true };

// --- the queue, with a fake clock ---------------------------------------------------------------------
{
  let clock = 1_000_000_000_000;
  const db = new DatabaseSync(":memory:");
  const q = createLmQueue({ db, now: () => clock });
  const sub = (id, stage = "draft") => ({ itemId: id, stage });
  const enq = (id, o = {}) => q.enqueue({ client: "c1", kind: "score_placement", subject: sub(id, o.stage), ...o });

  assert.match(ulid(clock), /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(ulid(clock) < ulid(clock + 1000), "ids sort by time");
  const same = [ulid(clock + 5000), ulid(clock + 5000), ulid(clock + 5000)];
  assert.deepEqual([...same].sort(), same, "ids made in one millisecond keep their order");
  assert.equal(subjectKeyOf("score_placement", "c1", sub("i1")), "score_placement|c1|i1|draft");

  // enqueue: validation, dedupe (even after done), cancel-the-older on the same subject.
  await rejects(() => q.enqueue({ client: "c1", kind: "nonsense", subject: {} }), 400);
  await rejects(() => q.enqueue({ client: "c1", kind: "score_placement", subject: { itemId: "i1" } }), 400);
  await rejects(() => q.enqueue({ client: "c1", kind: "compare_options", subject: { itemId: "i1", options: [{ label: "a" }] } }), 400);
  const a1 = enq("i1", { dedupeKey: "placement|i1|draft|v1" });
  assert.equal(a1.created, true);
  assert.equal(enq("i1", { dedupeKey: "placement|i1|draft|v1" }).created, false, "the same content is never queued twice");
  clock += 1000;
  const a2 = enq("i1", { dedupeKey: "placement|i1|draft|v2" });
  assert.equal(a2.created, true);
  assert.equal(a2.cancelled, 1, "a newer job for the same subject cancels the older queued one");
  assert.equal(q.job(a1.job.id).status, "cancelled");
  // A → B → A: the same content again re-queues the job that was only REPLACED, and the latest content wins.
  const back = enq("i1", { dedupeKey: "placement|i1|draft|v1" });
  assert.equal(back.job.id, a1.job.id, "the same content is still one job");
  assert.equal(back.created, true, "a job that was only replaced by a newer one is queued again");
  assert.equal(back.cancelled, 1, "and the newer (B) queued job is cancelled: A is the latest content");
  assert.equal(q.job(a1.job.id).status, "queued");
  assert.equal(q.job(a2.job.id).status, "cancelled");
  // A job the USER cancelled is not brought back by a scan of unchanged content.
  const mine = enq("i-user", { dedupeKey: "placement|i-user|draft|v1" });
  q.cancel(mine.job.id, "c1");
  assert.equal(enq("i-user", { dedupeKey: "placement|i-user|draft|v1" }).created, false, "cancelled by the user: it stays cancelled");
  assert.equal(q.job(mine.job.id).status, "cancelled");
  const live1 = enq("i1", { stage: "live", dedupeKey: "placement|i1|live|x" });
  assert.equal(live1.cancelled, 0, "the live stage is another subject");
  ok("enqueue: validation, dedupe on content, a newer job for the same subject cancels the older queued one");

  // claim: priority then oldest, kinds / clients filters, max, lease, heartbeat.
  const lo = q.enqueue({ client: "c2", kind: "score_page", subject: { pageUrl: "https://x.invalid/p", keyword: "k" }, priority: 6 });
  const hi = q.enqueue({ client: "c1", kind: "score_placement", subject: sub("i9"), priority: 1 });
  const order = q.claim({ max: 10, worker: "LinkMap" });
  assert.deepEqual(order.map((j) => j.id), [hi.job.id, a1.job.id, live1.job.id, lo.job.id], "priority 1 first, then oldest");
  assert.ok(order.every((j) => j.lease && j.attempts === 1 && j.leaseUntil === clock + LEASE_MS));
  assert.deepEqual(q.claim({ max: 5, worker: "LinkMap" }), [], "nothing left to claim");
  assert.equal(q.job(hi.job.id).status, "claimed");
  clock += 5 * MIN;
  const hb = q.heartbeat(hi.job.id, { lease: order[0].lease, worker: "LinkMap" });
  assert.equal(hb.leaseUntil, clock + LEASE_MS, "a heartbeat extends the lease 10 minutes");
  // filters + the max cap
  for (let i = 0; i < 12; i++) q.enqueue({ client: "cx", kind: i % 2 ? "score_page" : "score_placement", subject: i % 2 ? { pageUrl: `https://x.invalid/${i}` } : sub(`m${i}`) });
  assert.equal(q.claim({ kinds: ["score_page"], clients: ["cx"], max: 99, worker: "w" }).length, 6, "kinds filter; max is capped at 10");
  assert.equal(q.claim({ clients: ["nobody"], max: 3, worker: "w" }).length, 0);
  assert.equal(q.claim({ clients: ["cx"], max: 3, worker: "w" }).length, 3);
  ok("claim: priority then oldest, kinds and clients filters, max ≤ 10, a 10-minute lease, heartbeat extends it");

  // The lease-expiry race: A's lease runs out, B claims, A is told lease_lost on everything; B finishes.
  const db2 = new DatabaseSync(":memory:");
  const q2 = createLmQueue({ db: db2, now: () => clock });
  const job = q2.enqueue({ client: "c1", kind: "score_placement", subject: sub("race") }).job;
  const [A] = q2.claim({ max: 1, worker: "LinkMap" });
  clock += LEASE_MS + 1;
  const [B] = q2.claim({ max: 1, worker: "LinkMap" });
  assert.equal(B.id, job.id, "the expired lease went back to queued and was claimed again");
  assert.equal(B.attempts, 2);
  assert.notEqual(A.lease, B.lease);
  await rejects(() => q2.heartbeat(job.id, { lease: A.lease, worker: "LinkMap" }), 409, "lease_lost");
  await rejects(() => q2.complete(job.id, { lease: A.lease, worker: "LinkMap" }, { result: SCORE }), 409, "lease_lost");
  await rejects(() => q2.fail(job.id, { lease: A.lease, worker: "LinkMap" }, { error: "x", retryable: true }), 409, "lease_lost");
  assert.equal(q2.job(job.id).status, "claimed", "A's attempts changed nothing");
  const done = q2.complete(job.id, { lease: B.lease, worker: "LinkMap" }, { result: SCORE, costUsd: 0.04, linkmapVersion: "lm-1.2" });
  assert.ok(done.resultId);
  assert.equal(q2.complete(job.id, { lease: B.lease, worker: "LinkMap" }, { result: SCORE }).resultId, done.resultId, "a repeated complete (lost reply) returns the same result, stores nothing new");
  await rejects(() => q2.complete(job.id, { lease: A.lease, worker: "LinkMap" }, { result: SCORE }), 409, "lease_lost");
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM lm_result").get().n, 1);
  await rejects(() => q2.heartbeat("nope", { lease: "x" }), 404, "not-found");
  // Without a lease string the token's name is the fallback: the same worker name can still finish a job it holds.
  const j3 = q2.enqueue({ client: "c1", kind: "score_placement", subject: sub("noLease") }).job;
  q2.claim({ max: 1, worker: "LinkMap" });
  await rejects(() => q2.heartbeat(j3.id, { worker: "SomeoneElse" }), 409, "lease_lost");
  assert.ok(q2.heartbeat(j3.id, { worker: "LinkMap" }).leaseUntil);
  q2.complete(j3.id, { worker: "LinkMap" }, { result: SCORE }); // finished, so it cannot be re-queued by the clock moves below
  // Three expiries fail the job.
  const j4 = q2.enqueue({ client: "c1", kind: "score_placement", subject: sub("expiring") }).job;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    q2.claim({ max: 1, worker: "w" });
    clock += LEASE_MS + 1;
  }
  q2.claim({ max: 1, worker: "w" });
  assert.equal(q2.job(j4.id).status, "failed");
  assert.match(q2.job(j4.id).error, /expired three times/);
  ok("the lease-expiry race: the first worker gets 409 lease_lost on heartbeat, complete and fail; the second finishes; a repeated complete is harmless; three expiries fail the job");

  // complete is ONE transaction: the result row and the job's state stand or fall together.
  const db3 = new DatabaseSync(":memory:");
  const q3 = createLmQueue({ db: db3, now: () => clock });
  const j5 = q3.enqueue({ client: "c1", kind: "score_placement", subject: sub("tx") }).job;
  const [L5] = q3.claim({ max: 1, worker: "w" });
  await rejects(() => q3.complete(j5.id, { lease: L5.lease, worker: "w" }, { result: { schemaVersion: 2 } }), 400);
  await rejects(() => q3.complete(j5.id, { lease: L5.lease, worker: "w" }, { result: SCORE, costUsd: -1 }), 400);
  assert.equal(q3.job(j5.id).status, "claimed", "a bad result changes nothing: the worker can fix it and complete again");
  db3.exec("CREATE TRIGGER boom BEFORE UPDATE ON lm_job WHEN NEW.status = 'done' BEGIN SELECT RAISE(ABORT, 'boom'); END;");
  await assert.rejects(async () => q3.complete(j5.id, { lease: L5.lease, worker: "w" }, { result: SCORE }), /boom/);
  assert.equal(db3.prepare("SELECT COUNT(*) AS n FROM lm_result").get().n, 0, "the job update failed, so the result row was rolled back with it");
  assert.equal(q3.job(j5.id).status, "claimed");
  db3.exec("DROP TRIGGER boom");
  assert.ok(q3.complete(j5.id, { lease: L5.lease, worker: "w" }, { result: SCORE }).resultId);
  ok("complete is one transaction: a failure in the middle leaves no result and the job still leased; a bad result is refused and changes nothing");

  // fail: retryable with backoff 5 min × attempts, at most 3 attempts; otherwise failed.
  const j6 = q3.enqueue({ client: "c1", kind: "score_page", subject: { pageUrl: "https://x.invalid/f" } }).job;
  let [c] = q3.claim({ max: 1, worker: "w" });
  const f1 = q3.fail(j6.id, { lease: c.lease }, { error: "Jev is down", retryable: true });
  assert.equal(f1.status, "queued");
  assert.equal(f1.retryAt, clock + BACKOFF_MS * 1, "5 minutes after the first attempt");
  assert.deepEqual(q3.claim({ max: 1, worker: "w" }), [], "not before the backoff is over");
  clock += BACKOFF_MS;
  [c] = q3.claim({ max: 1, worker: "w" });
  assert.equal(c.attempts, 2);
  assert.equal(q3.fail(j6.id, { lease: c.lease }, { error: "again", retryable: true }).retryAt, clock + BACKOFF_MS * 2, "10 minutes after the second");
  clock += BACKOFF_MS * 2;
  [c] = q3.claim({ max: 1, worker: "w" });
  assert.equal(c.attempts, 3);
  assert.equal(q3.fail(j6.id, { lease: c.lease }, { error: "third", retryable: true }).status, "failed", "three attempts: failed, whatever the worker says");
  const j7 = q3.enqueue({ client: "c1", kind: "score_page", subject: { pageUrl: "https://x.invalid/g" } }).job;
  [c] = q3.claim({ max: 1, worker: "w" });
  assert.equal(q3.fail(j7.id, { lease: c.lease }, { error: "over LinkMap's own spend ceiling", retryable: false }).status, "failed");
  assert.equal(q3.job(j7.id).error, "over LinkMap's own spend ceiling");
  ok("fail: retryable goes back with a backoff of 5 minutes × attempts, three attempts at most; not retryable fails at once with its reason");

  // cancel / retry (the user's controls), results.
  const j8 = q3.enqueue({ client: "c1", kind: "score_page", subject: { pageUrl: "https://x.invalid/h" } }).job;
  assert.equal(q3.cancel(j8.id, "c1").status, "cancelled");
  await rejects(() => q3.cancel(j8.id, "c1"), 409, "bad-state");
  await rejects(() => q3.cancel(j8.id, "someone-elses-client"), 404);
  assert.equal(q3.retry(j8.id, "c1").status, "queued");
  const [h8] = q3.claim({ max: 1, worker: "w" });
  q3.cancel(j8.id, "c1");
  await rejects(() => q3.heartbeat(j8.id, { lease: h8.lease }), 409, "lease_lost");
  const newer = q3.enqueue({ client: "c1", kind: "score_page", subject: { pageUrl: "https://x.invalid/h" } });
  await rejects(() => q3.retry(j8.id, "c1"), 409, "superseded");
  assert.ok(newer.created);
  const lst = q3.list({ client: "c1" });
  assert.ok(lst.counts.queued >= 1 && lst.counts.failed >= 1 && lst.counts.done >= 1);
  const lr = q3.latestResult("c1", "score_placement", subjectKeyOf("score_placement", "c1", sub("tx")));
  assert.equal(lr.result.payload.value, 0.49);
  assert.equal(lr.pending, null);
  assert.equal(lr.failed, null);
  const lrf = q3.latestResult("c1", "score_page", subjectKeyOf("score_page", "c1", { pageUrl: "https://x.invalid/f" }));
  assert.equal(lrf.result, null);
  assert.equal(lrf.failed.error, "third", "a failure with no result is shown, not hidden");
  assert.equal(q3.latestResults("c1", "score_placement").length, 1);
  ok("cancel and retry (a running job's worker loses its lease; a superseded job can't be retried), the panel's counts, the newest result, a newer failure");

  // The result's shape as far as RankLens relies on it.
  assert.throws(() => checkPayload("score_placement", { schemaVersion: 1, verdict: "maybe" }), /verdict/);
  assert.throws(() => checkPayload("score_placement", { schemaVersion: 1, suggestions: ["text"] }), /suggestions/);
  assert.throws(() => checkPayload("score_page", { schemaVersion: 1, changes: [{ type: "h1" }] }), /changes/);
  assert.throws(() => checkPayload("compare_options", { schemaVersion: 1, options: [] }), /ranking/);
  assert.doesNotThrow(() => checkPayload("score_placement", { schemaVersion: 1, value: null, verdict: null, jev: { run: false } }), "the Jev-not-run payload is valid");
  assert.throws(() => checkPayload("score_placement", { schemaVersion: 1, value: 0.1, pad: "x".repeat(300 * 1024) }), /256 KB/);
  ok("result shape checks, including the 'Jev not run' payload");
}

// --- the planner -------------------------------------------------------------------------------------
{
  const P = { id: "p1" };
  const t0 = 1_000;
  const tables = {
    linkPlanItem: [
      { id: "i-draft", projectId: "p1", status: "planned", targetPage: "https://c.invalid/a/", anchorText: "ceramic coating", updatedAt: t0 + 10 },
      { id: "i-old", projectId: "p1", status: "ordered", targetPage: "https://c.invalid/b/", updatedAt: t0 - 500 },
      { id: "i-live", projectId: "p1", status: "verified", targetPage: "https://c.invalid/c/", verifiedAt: t0 + 20, updatedAt: t0 + 20 },
      { id: "i-cancelled", projectId: "p1", status: "cancelled", targetPage: "https://c.invalid/d/", updatedAt: t0 + 30 },
      { id: "i-other", projectId: "p2", status: "planned", targetPage: "https://z.invalid/", updatedAt: t0 + 30 },
    ],
    placementKit: [
      { id: "k1", projectId: "p1", linkPlanItemId: "i-draft", copyText: "article one", link: { anchorText: "ceramic coating" }, updatedAt: t0 + 10 },
      { id: "k2", projectId: "p1", linkPlanItemId: "i-old", copyText: "old article", link: { anchorText: "x" }, updatedAt: t0 - 500 },
      { id: "k3", projectId: "p1", linkPlanItemId: "i-cancelled", copyText: "gone", link: { anchorText: "x" }, updatedAt: t0 + 30 },
      { id: "k4", projectId: "p1", linkPlanItemId: "i-live", copyText: "live item's kit", link: { anchorText: "x" }, updatedAt: t0 + 5 },
    ],
    placementVersion: [
      { id: "v1", projectId: "p1", kind: "live", linkPlanItemId: "i-live", capturedAt: t0 + 20, copyText: "the page", linkContext: { href: "https://c.invalid/c/", anchor: "x", rel: "dofollow" } },
      { id: "v0", projectId: "p1", kind: "live", linkPlanItemId: "i-live", capturedAt: t0 + 1, copyText: "older" },
      { id: "vs", projectId: "p1", kind: "sent", linkPlanItemId: "i-draft", capturedAt: t0 + 12, copyText: "sent" },
    ],
    trackedKeyword: [
      { id: "p1|a", projectId: "p1", query: "Ceramic Coating Naples", status: "active", pageUrl: "https://c.invalid/a/", competitors: [{ domain: "b.invalid" }, { domain: "a.invalid" }], updatedAt: t0 + 40 },
      { id: "p1|b", projectId: "p1", query: "no page", status: "active", updatedAt: t0 + 40 },
      { id: "p1|c", projectId: "p1", query: "retired", status: "retired", pageUrl: "https://c.invalid/z/", updatedAt: t0 + 40 },
      { id: "p1|d", projectId: "p1", query: "old keyword", status: "active", pageUrl: "https://c.invalid/y/", addedAt: t0 - 900 },
    ],
  };
  const jobs = plannedJobs({ project: P, tables, since: t0 });
  const by = (f) => jobs.filter(f);
  assert.deepEqual(by((j) => j.subject.itemId === "i-draft").map((j) => j.subject.stage), ["draft"], "a kit saved: a draft score");
  assert.ok(!by((j) => j.subject.itemId === "i-old").length, "changed before the switch was turned on: not queued");
  assert.ok(!by((j) => j.subject.itemId === "i-cancelled").length, "a cancelled item: never");
  const live = by((j) => j.subject.itemId === "i-live");
  assert.deepEqual(live.map((j) => j.subject.stage), ["live"], "verified live: a live score from the newest live version, not a draft");
  assert.match(live[0].dedupeKey, /^placement\|i-live\|live\|v1\|/);
  assert.ok(!jobs.some((j) => j.subject.itemId === "i-other"), "another client's records are not touched");
  const page = by((j) => j.kind === "score_page");
  assert.equal(page.length, 1, "one target page (the keyword without a page, the retired one and the old one are not)");
  assert.deepEqual(page[0].subject, { pageUrl: "https://c.invalid/a/", keyword: "Ceramic Coating Naples" });
  // The same state twice gives the same keys; an edited article or changed competitors give new ones.
  assert.deepEqual(plannedJobs({ project: P, tables, since: t0 }).map((j) => j.dedupeKey), jobs.map((j) => j.dedupeKey));
  const edited = structuredClone(tables);
  edited.placementKit[0].copyText = "article two";
  edited.placementKit[0].updatedAt = t0 + 99;
  assert.notEqual(plannedJobs({ project: P, tables: edited, since: t0 }).find((j) => j.subject.itemId === "i-draft").dedupeKey, jobs.find((j) => j.subject.itemId === "i-draft").dedupeKey, "the latest article wins: a new key");
  const comp = structuredClone(tables);
  comp.trackedKeyword[0].competitors = [{ domain: "c.invalid" }];
  assert.notEqual(plannedJobs({ project: P, tables: comp, since: t0 }).find((j) => j.kind === "score_page").dedupeKey, page[0].dedupeKey, "the page's competitors changed: a new key");
  assert.equal(plannedJobs({ project: P, tables, since: 0 }).filter((j) => j.subject.itemId === "i-old").length, 1, "since 0 would include history (never used by the scanner for a switch just turned on)");
  assert.equal(draftSha(tables.linkPlanItem[0], tables.placementKit[0]).length, 16);
  assert.equal(liveSha(tables.placementVersion[0]).length, 16);
  assert.equal(manualJob({ project: P, tables, kind: "score_placement", subject: { itemId: "i-draft", stage: "live" }, nonce: "n1" }).subject.stage, "live");
  assert.throws(() => manualJob({ project: P, tables, kind: "score_placement", subject: { itemId: "i-other" }, nonce: "n" }), /No such Link Plan item/);
  assert.throws(() => manualJob({ project: P, tables, kind: "score_page", subject: { pageUrl: "not a url" }, nonce: "n" }), /page address/);
  ok("the planner: a kit saved, a link live, a target page set or its competitors changed; only changes after the switch; stable keys, a new key for new content; one client's records only");
}

// --- over a real server: the switch, scopes, the whole round trip ------------------------------------------
const srv = await startThrowawayServer();
try {
  const P = { id: "p-lm", name: "LM Test", client: "https://lm-test.invalid/", createdAt: 1, updatedAt: 1 };
  const base = (extra = {}) => ({
    project: [{ ...P, ...extra }],
    trackedKeyword: [{ id: `${P.id}|ceramic`, projectId: P.id, query: "ceramic", status: "active", addedAt: 1, updatedAt: Date.now(), pageUrl: "https://lm-test.invalid/ceramic/", competitors: [] }],
    linkPlanItem: [{ id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://lm-test.invalid/ceramic/", anchorType: "partial", anchorText: "ceramic coating", status: "planned", createdAt: 1, updatedAt: Date.now() }],
    placementKit: [{ id: "kit1", projectId: P.id, linkPlanItemId: "lp1", title: "T", copyText: "First article text.", copyHtml: "", wordCount: 3, link: { anchorText: "ceramic coating", targetUrl: "https://lm-test.invalid/ceramic/" }, images: [], status: "draft", createdAt: 1, updatedAt: Date.now() }],
    placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal((await srv.putVault(base())).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const LM = await mk("LinkMap", ["read", "jobs", "results"]);
  const JOBS_ONLY = await mk("jobs only", ["jobs"]);
  const READ_ONLY = await mk("read only", ["read"]);
  const claim = (t, body = { max: 5 }) => srv.v1(t, "POST", "/api/v1/jobs/claim", body);

  // The switch is OFF: nothing is queued, however many ways it is asked.
  const off = await srv.app("POST", "/api/linkmap/scan");
  assert.equal(off.body.queued, 0);
  assert.equal(off.body.clients, 0, "a client that is off is not even read");
  const manualOff = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_placement", subject: { itemId: "lp1", stage: "draft" } });
  assert.equal(manualOff.status, 409);
  assert.equal(manualOff.body.code, "switch-off");
  assert.equal((await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body.counts.queued, 0);
  assert.deepEqual((await claim(LM)).body.jobs, []);
  ok("the switch OFF: a scan and a manual job queue nothing, a worker is handed nothing");

  // Switched ON (the browser writes project.linkmapSync): only what changes from then on is queued.
  const since = Date.now() - 1000;
  assert.equal((await srv.putVault(base({ linkmapSync: { on: true, since } }))).status, 200);
  const on = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.equal(on.body.queued, 2, "the kit's draft score and the target page");
  assert.equal((await srv.app("POST", `/api/linkmap/scan?client=${P.id}`)).body.queued, 0, "scanning the same state again queues nothing");
  const q1 = (await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body;
  assert.equal(q1.on, true);
  assert.deepEqual(q1.jobs.map((j) => j.kind).sort(), ["score_page", "score_placement"]);
  assert.equal(q1.counts.queued, 2);
  // An edited article: a new job, the older queued one cancelled (the latest article wins).
  const edited = base({ linkmapSync: { on: true, since } });
  edited.placementKit[0].copyText = "Second, better article text.";
  edited.placementKit[0].updatedAt = Date.now();
  await srv.putVault(edited);
  const again = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.equal(again.body.queued, 1);
  const q2 = (await srv.app("GET", `/api/linkmap/queue?client=${P.id}`)).body;
  assert.equal(q2.counts.queued, 2);
  assert.equal(q2.counts.cancelled, 1, "the first draft job was replaced");
  ok("switched on: a scan queues the changed records once (deduped), an edited article replaces its queued job");

  // Scopes: claim needs jobs; complete needs jobs AND results.
  assert.equal((await srv.v1(null, "POST", "/api/v1/jobs/claim", {})).status, 401);
  assert.equal((await claim(READ_ONLY)).status, 403);
  assert.equal((await claim(READ_ONLY)).body.scope, "jobs");
  assert.equal((await srv.v1(LM, "GET", "/api/v1/jobs/claim")).status, 404, "claim is a POST");
  const got = (await claim(LM, { kinds: ["score_placement"], max: 5 })).body.jobs;
  assert.equal(got.length, 1);
  const job = got[0];
  assert.deepEqual(job.subject, { itemId: "lp1", stage: "draft" });
  assert.equal(job.kind, "score_placement");
  assert.equal(job.client, P.id);
  assert.equal(job.attempts, 1);
  assert.ok(job.lease && job.leaseUntil > Date.now());
  assert.equal((await claim(LM, { kinds: ["bogus"] })).status, 400);
  const hb = await srv.v1(LM, "POST", `/api/v1/jobs/${job.id}/heartbeat`, { lease: job.lease });
  assert.equal(hb.status, 200);
  assert.ok(hb.body.leaseUntil >= job.leaseUntil);
  const noResults = await srv.v1(JOBS_ONLY, "POST", `/api/v1/jobs/${job.id}/complete`, { result: SCORE });
  assert.equal(noResults.status, 403, "a token with jobs but not results can't post a result");
  assert.equal(noResults.body.scope, "results");
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/${job.id}/complete`, { result: { schemaVersion: 9 } })).status, 400);
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/${job.id}/heartbeat`, { lease: "not-my-lease" })).status, 409);
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/${job.id}/heartbeat`, { lease: "not-my-lease" })).body.code, "lease_lost");
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/nope/heartbeat`, {})).status, 404);
  const done = await srv.v1(LM, "POST", `/api/v1/jobs/${job.id}/complete`, { result: SCORE, costUsd: 0.05, linkmapVersion: "lm-1", lease: job.lease });
  assert.equal(done.status, 200);
  assert.ok(done.body.resultId);
  const res = (await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_placement&subject=lp1&stage=draft`)).body;
  assert.equal(res.result.payload.value, 0.49);
  assert.equal(res.result.costUsd, 0.05);
  assert.equal(res.result.linkmapVersion, "lm-1");
  assert.equal(res.pending, null);
  const all = (await srv.app("GET", `/api/linkmap/results?client=${P.id}&kind=score_placement`)).body;
  assert.equal(all.results.length, 1);
  assert.equal(all.pending.length, 1, "the page job is still waiting");
  ok("over HTTP: 401 / 403 by scope, claim with kinds, the lease on the job, heartbeat, a bad result 400, lease_lost 409, a result stored and shown");

  // A job fails (retryable), the user retries a failed one and cancels a queued one; a switched-off client's queue is not served.
  const [pj] = (await claim(LM, { kinds: ["score_page"] })).body.jobs;
  const fl = await srv.v1(LM, "POST", `/api/v1/jobs/${pj.id}/fail`, { error: "over LinkMap's own spend ceiling", retryable: false, lease: pj.lease });
  assert.equal(fl.status, 200);
  assert.equal(fl.body.status, "failed");
  assert.equal((await srv.v1(LM, "POST", `/api/v1/jobs/${pj.id}/fail`, { retryable: true })).status, 400, "an error text is required");
  const failedQ = (await srv.app("GET", `/api/linkmap/queue?client=${P.id}&status=failed`)).body;
  assert.equal(failedQ.jobs[0].error, "over LinkMap's own spend ceiling");
  const retried = await srv.app("POST", `/api/linkmap/jobs/${pj.id}/retry?client=${P.id}`);
  assert.equal(retried.body.job.status, "queued");
  const cancelled = await srv.app("POST", `/api/linkmap/jobs/${pj.id}/cancel?client=${P.id}`);
  assert.equal(cancelled.body.job.status, "cancelled");
  assert.equal((await srv.app("POST", `/api/linkmap/jobs/${pj.id}/retry?client=other`)).status, 404, "another client's job");
  // A manual job while on; then the client is switched OFF and its queued job is not handed out.
  const man = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_page", subject: { pageUrl: "https://lm-test.invalid/ceramic/", keyword: "ceramic" } });
  assert.equal(man.body.created, true);
  await srv.putVault(base({ linkmapSync: { on: false, since } }));
  assert.deepEqual((await claim(LM)).body.jobs, [], "switched off: a job queued earlier is not handed to a worker");
  assert.equal((await srv.app("POST", `/api/linkmap/scan?client=${P.id}`)).body.queued, 0);
  await srv.putVault(base({ linkmapSync: { on: true, since } }));
  assert.equal((await claim(LM)).body.jobs.length, 1, "and is again when it is switched back on");
  assert.ok(!srv.log().includes(LM) && !srv.log().includes(JOBS_ONLY), "no token in the log");
  ok("fail / retry / cancel, the user's controls are per client, a switched-off client's queued job is not served");
} finally {
  await srv.stop();
}
console.log("lm_queue_check: all passed");
process.exit(0);
