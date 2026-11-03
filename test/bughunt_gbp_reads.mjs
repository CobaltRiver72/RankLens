// Bug hunt, Business Profile reads (server/gbpTracker.mjs, server/gbpExtras.mjs, server/gbpExtrasStore.mjs, server/gbpExtrasScheduler.mjs):
//   10. a monthly pass that failed half way (posts batch failed, the ceiling stopped it, only some businesses answered) is tried again after a day,
//       not forgotten for 29 days because the profile batch wrote ok rows with the same timestamp
//   12. an empty profile answer is a failed read: never stored, never diffed into false "categories removed / added" events
//   13. the tracker picks businesses from the client's ACTIVE tracked keywords' map checks only: not a retired keyword's, not find-listing's brand search
//   15. a read started by a request is booked as that request's source, not "schedule" (the run scope's source is a default)
// Fake provider, fake spend ceiling: nothing real is called. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_gbp_reads.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { monthlyDue } from "../src/lib/gbp/extras.ts";
import { hasProfileData, lastProfileRead } from "../src/lib/gbp/tracking.ts";
import { withDfsContext, setSpendHooks } from "../server/dfsClient.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGbpExtrasStore } from "../server/gbpExtrasStore.mjs";
import { createGbpExtras } from "../server/gbpExtras.mjs";
import { createGbpExtrasScheduler } from "../server/gbpExtrasScheduler.mjs";
import { businessesFor, createGbpTracker } from "../server/gbpTracker.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-10-06T12:00:00Z");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bh-gbp-"));
const biz = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, domain: o.domain, category: "Auto detailing service", ratingValue: 4.8, ratingVotes: 100, totalPhotos: 50, ...o });
const KW = ["ceramic coating naples", "window tint naples"];
const mapsItems = (names) => names.map((n, i) => (n === "me" ? biz(i + 1, "So Fresh", "me", { domain: "sofresh.invalid" }) : biz(i + 1, `Rival ${n}`, n, { domain: `${n}.invalid` })));

// --- 10 ------------------------------------------------------------------------------------------------------------------
{
  assert.equal(hasProfileData(null), false);
  assert.equal(hasProfileData({ cid: "x" }), false, "a bare { cid } is no profile");
  assert.equal(hasProfileData({ cid: "x", title: "T" }), true);
  // The rule: a failed pass waits a day, then is tried again whatever the age of the last good pass; three in a row wait for the month.
  const at = (d) => NOW - d * DAY;
  assert.equal(monthlyDue({ on: true, lastOkAt: at(5), lastFailAt: at(0.5) }, NOW), false, "a failed pass waits a day");
  assert.equal(monthlyDue({ on: true, lastOkAt: at(5), lastFailAt: at(2) }, NOW), true, "then it is tried again, though the last good pass was only 5 days ago");
  assert.equal(monthlyDue({ on: true, lastOkAt: at(5), lastFailAt: at(2), failedInARow: 3 }, NOW), false, "three failed passes in a row: wait for the month");
  assert.equal(monthlyDue({ on: true, lastOkAt: at(40), lastFailAt: at(2), failedInARow: 3 }, NOW), true, "the month's own rule still opens");
  assert.equal(monthlyDue({ on: true, lastOkAt: at(5), lastFailAt: at(7) }, NOW), false, "an old failure before a good pass changes nothing");
}
{
  const mstore = (await openMarketStore(path.join(dir, "x.sqlite"))).store;
  let clock = NOW;
  const xstore = createGbpExtrasStore(mstore.db, { now: () => clock });
  const project = { id: "p", name: "So Fresh", domain: "sofresh.invalid", cities: ["Naples"], homePoint: { cid: "me", lat: 26.1, lng: -81.8 }, business: { gmbName: "So Fresh" } };
  const tables = { trackedKeyword: KW.map((q) => ({ projectId: "p", query: q, tier: "money", status: "active" })), servicePage: [] };
  KW.forEach((q, i) => mstore.addCheck({ id: `m${i}`, projectId: "p", keyword: q, kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: NOW - DAY, items: mapsItems(["r1", "r2", "me", "r3"]) }, "schedule"));
  const spend = { async reserve() { return { ok: true }; } };
  const asked = { info: [], reviews: [], posts: [] };
  const fail = { posts: false, reviewsFor: null, emptyInfoFor: null };
  const provider = {
    available: () => true,
    async info(req) {
      asked.info.push(req.map((r) => r.cid));
      return req.map((r) => ({ id: r.id, cid: r.cid, ok: true, data: fail.emptyInfoFor === r.cid ? null : { cid: r.cid, title: r.cid, category: "Auto detailing service", additionalCategories: ["Car wash"] } }));
    },
    async posts(req) {
      asked.posts.push(req.map((r) => r.cid));
      return req.map((r) => (fail.posts ? { id: r.id, cid: r.cid, ok: false, error: "timeout" } : { id: r.id, cid: r.cid, ok: true, data: [] }));
    },
    async reviews(req) {
      asked.reviews.push(req.map((r) => r.cid));
      return req.map((r) => (fail.reviewsFor === r.cid ? { id: r.id, cid: r.cid, ok: false, error: "timeout" } : { id: r.id, cid: r.cid, ok: true, costUsd: 0.001, data: [{ reviewId: `${r.cid}-${clock}`, rating: 5, text: "good", at: clock, reviewer: "A" }] }));
    },
    async extended() { return []; },
  };
  const extras = createGbpExtras({ store: mstore, xstore, spend, provider, readProject: async () => project, readTables: async () => tables, fetchTitle: async () => null, now: () => clock });
  const sched = createGbpExtrasScheduler({ extras, readProject: async () => project, now: () => clock, log: { warn() {} } });

  // posts: the profile batch works, the posts batch fails.
  await extras.setSwitch(project, "posts", { on: true, confirm: true });
  fail.posts = true;
  let t = await sched.tick();
  assert.match(t.passes[0].status, /^read \d+ of \d+/);
  assert.equal(xstore.lastPass("p", "posts").okAt, null, "the pass did not succeed");
  assert.ok(xstore.lastPass("p", "posts").failAt, "the pass is written down as failed");
  clock += 2 * 3_600_000;
  t = await sched.tick();
  assert.equal(t.passes[0].status, "not due", "a failed pass waits a day");
  clock += DAY;
  fail.posts = false;
  const postsAsks = asked.posts.length;
  t = await sched.tick();
  assert.notEqual(t.passes[0].status, "not due", "a day later the failed pass is tried again (the profile batch's ok rows no longer hide it for 29 days)");
  assert.ok(asked.posts.length > postsAsks, "the posts were asked for again");
  assert.ok(xstore.lastPass("p", "posts").okAt, "and the pass now stands as done");
  clock += DAY;
  assert.equal((await sched.tick()).passes[0].status, "not due", "once it worked it is not tried again until next month");
  await extras.setSwitch(project, "posts", { on: false });

  // reviews: only SOME businesses answer; the pass was 'ok' unless every read failed.
  await extras.setSwitch(project, "reviews", { on: true, confirm: true });
  fail.reviewsFor = "r2";
  t = await sched.tick();
  const reviewsPass = t.passes.find((p) => p.feature === "reviews");
  assert.match(reviewsPass.status, /^read \d+ of \d+/);
  assert.equal(xstore.lastPass("p", "reviews").okAt, null, "one business failed: the pass is not done");
  clock += DAY + 3_600_000;
  fail.reviewsFor = null;
  const before = asked.reviews.length;
  t = await sched.tick();
  assert.equal(asked.reviews.length, before + 1, "retried after the day");
  assert.deepEqual(asked.reviews.at(-1), ["r2"], "only the business that failed is bought again; the others were read lately");
  ok("a pass that failed half way (posts batch, or one business of the race) is written down as failed and tried again after a day, buying only what is missing");

  // 12: an empty profile answer is a failed read, not a profile.
  await extras.setSwitch(project, "reviews", { on: false });
  await extras.setSwitch(project, "posts", { on: true, confirm: true });
  clock += 40 * DAY;
  fail.emptyInfoFor = "r1";
  mstore.putProfile("p", "r1", clock - DAY, { cid: "r1", title: "r1", category: "Auto detailing service", additionalCategories: ["Car wash"] });
  const events0 = mstore.events("p", { limit: 100 }).length;
  const run = await extras.pull(project, "posts", { confirm: true });
  const r1 = run.reads.find((x) => x.cid === "r1" && x.kind === "profile");
  assert.equal(r1.ok, false, "a profile read that came back empty is a failed read");
  assert.match(r1.error, /no profile data/);
  assert.equal(mstore.latestProfiles("p").r1.profile.additionalCategories.length, 1, "the earlier profile stands: nothing blank was stored over it");
  assert.equal(mstore.gbpRuns("p")["r1|profile"].failReason.includes("no profile data"), true);
  void events0;
  ok("extras: an empty profile answer is a failed read; the profile on file is kept");
  mstore.close();
}

// --- 12, 13, 15 on the tracker -----------------------------------------------------------------------------------------
{
  const s = (await openMarketStore(path.join(dir, "t.sqlite"))).store;
  let clock = NOW;
  const P = { id: "t", name: "So Fresh", client: "https://sofresh.invalid/", business: { gmbName: "So Fresh" }, homePoint: { lat: 26.1, lng: -81.8, source: "gbp", confirmedAt: 1, cid: "me" }, gbpTracking: { on: true, reviews: false, posts: false } };
  const add = (id, keyword, names, kind = "maps") => s.addCheck({ id, projectId: "t", keyword, kind, locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsItems(names) }, "schedule");
  add("m1", "ceramic coating naples", ["r1", "r2", "me", "r3"]);
  // A keyword that was retired, and the one-off brand search find-listing stores as an ordinary map check: neither is the client's tracking.
  add("m2", "old retired keyword", ["x1", "x2", "me", "x3"]);
  add("maps|find|t|1", "so fresh naples", ["f1", "f2", "me", "f3"]);
  const keywords = [{ projectId: "t", query: "ceramic coating naples", status: "active", tier: "money" }, { projectId: "t", query: "old retired keyword", status: "retired" }];
  const cids = (b) => b.businesses.map((x) => x.cid).sort();
  assert.deepEqual(cids(businessesFor(s, P, keywords)), ["me", "r1", "r2", "r3"], "only the active tracked keyword's map checks pick (and pay for) businesses");
  assert.ok(!cids(businessesFor(s, P)).some((c) => c.startsWith("f")), "a caller with no keyword list still never counts find-listing's brand search");
  assert.ok(cids(businessesFor(s, P)).includes("x1"), "(no list: a retired keyword's check can't be told from an active one)");
  ok("the tracker reads the active tracked keywords' map checks only; the find-listing brand search never picks businesses");

  const spend = { async reserve() { return { ok: true }; } };
  let emptyFor = null;
  const events = [];
  const provider = {
    available: () => true,
    async info(items) { return items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: i.cid === emptyFor ? null : { title: `Biz ${i.cid}`, category: "Auto detailing service", additionalCategories: ["Car wash", "Window tinting service"] } })); },
    async reviews(items) { return items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: [] })); },
    async posts(items) { return items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: [] })); },
  };
  const tracker = createGbpTracker({ store: s, spend, provider, now: () => clock });
  const tables = { project: [P], trackedKeyword: keywords };
  await tracker.run(tables, {}, {});
  assert.equal(Object.keys(s.latestProfiles("t")).length, 4);
  clock += DAY + 3_600_000;
  emptyFor = "r1";
  const run = {};
  await tracker.run(tables, run, {});
  assert.equal(run.gbp.failed, 1, "the empty profile answer counts as a failed read");
  assert.equal(s.latestProfiles("t").r1.profile.additionalCategories.length, 2, "the profile on file is not overwritten by { cid }");
  assert.ok(s.gbpRuns("t")["r1|profile"].failAt, "and it is marked failed: it waits a day");
  assert.equal(s.events("t", { limit: 100 }).filter((e) => e.kind === "gbp_category").length, 0, "no false 'categories removed' event");
  clock += DAY + 3_600_000;
  emptyFor = null;
  await tracker.run(tables, {}, {});
  assert.equal(s.events("t", { limit: 100 }).filter((e) => e.kind === "gbp_category").length, 0, "and no false 'categories added' event when the real profile comes back");
  ok("tracker: an empty profile answer is a failed read; no false removed / added categories events");

  // 15
  const seen = [];
  setSpendHooks({ beginRun: (ctx) => (seen.push(ctx.source), { id: `r${seen.length}` }), endRun() {}, record() {} });
  try {
    clock += 40 * DAY;
    await withDfsContext({ source: "person" }, () => tracker.run(tables, {}, { projectId: "t", force: true }));
    clock += 40 * DAY;
    await tracker.run(tables, {}, { force: true });
  } finally {
    setSpendHooks(null);
  }
  assert.ok(seen.length >= 2);
  assert.equal(seen[0], "person", "a read the person started is booked as theirs");
  assert.equal(seen.at(-1), "schedule", "with no request around it, the schedule's");
  ok("a read inside a request is booked as that request's source (the 'schedule' in the run scope is only a default)");
  s.close();
}

// --- 11: "Last read" on the Business Profiles screen ------------------------------------------------------------------------
{
  const runs = { "me|profile": { okAt: 1000 }, "r1|reviews": { okAt: 2000 }, "r1|posts": { okAt: null, failAt: 9000 }, "-|area": { okAt: 5000 } };
  assert.equal(lastProfileRead(runs), 2000, "the shops-nearby pull's '-|area' row is not a profile read");
  assert.equal(lastProfileRead({ "-|area": { okAt: 5000 } }), 0, "only an area pull: nothing read yet");
  assert.equal(lastProfileRead(null), 0);
  ok("Last read ignores the shops-nearby pull's row");
}
console.log("bughunt gbp reads checks passed");
