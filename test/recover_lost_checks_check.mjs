// Free recovery of lost Google checks (server/recoverChecks.mjs). A FAKE provider only: nothing here can reach DataForSEO or buy anything. The fake has
// a `post` (and serpCheck) that throws, so any path that tried to buy a task would fail the test; the only call it may receive is `poll` (task_get, free).
//   1. errored "Task Not Found" rows with a task id come back as good checks: same keyword / place / device / depth / proof, the ORIGINAL checked_at,
//      source schedule, id `<errored id>|recovered`, task id kept; the errored row stays
//   2. a second run stores nothing twice
//   3. skipped: a row older than 29 days, a row without a task id, an error that is not Not Found, a good check, a map pack check
//   4. a task the provider still cannot find stays unrecovered (stillNotFound) and is asked again on a later run, where it is recovered when it is ready
//   5. the free read is asked with no wait (deadline 0) and the request rebuilt from the row (a point asks by coordinate)
//   6. a keyword with a recovered check no longer shows as failing; one still not found does
//   7. dryRun reads nothing; no key / a throwing provider is counted as errors and stores nothing
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/recover_lost_checks_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { recoverLostChecks, RECOVER_WINDOW_MS } from "../server/recoverChecks.mjs";
import { createMarketApi } from "../server/marketApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-03T12:00:00Z");
const NAPLES = "Naples,Florida,United States";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-recover-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
// A key on this machine must never matter: nothing below may reach the network.
delete process.env.DATAFORSEO_LOGIN;
delete process.env.DATAFORSEO_PASSWORD;

const NF = "Task Not Found. (persisted past the 120s grace window)";
const organic = (order) => order.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/p/`, title: d }));
const base = { locationName: NAPLES, locationCode: undefined, locationScope: "local", device: "desktop", depth: 20, items: [], itemTypes: [] };
let seq = 0;
/** One check as the scheduler stores it: id `sched|<client>|<keyword>|<place>|<device>|<time>`. */
function put(over) {
  const c = { ...base, id: `sched|${over.projectId}|${over.keyword}|naples|${over.device ?? "desktop"}|${over.checkedAt}|${++seq}`, ...over };
  assert.ok(store.addCheck(c, "schedule"), `stored ${c.id}`);
  return c;
}
const ago = (days) => NOW - days * DAY;

const lost = put({ projectId: "c1", keyword: "ppf naples", checkedAt: ago(3), error: NF, taskId: "T-ppf" });
const lostPoint = put({ projectId: "c1", keyword: "tint naples", checkedAt: ago(4), device: "mobile", depth: 30, error: NF, taskId: "T-tint", checkedFrom: { kind: "home", label: "the shop", lat: 26.14, lng: -81.79 } });
const lostOther = put({ projectId: "c2", keyword: "wraps miami", checkedAt: ago(2), locationName: "Miami,Florida,United States", locationCode: 1015116, locationScope: "local", error: NF, taskId: "T-wraps" });
const timedOut = put({ projectId: "c2", keyword: "coating miami", checkedAt: ago(5), locationName: "Miami,Florida,United States", error: "Timed out waiting for DataForSEO (still not answered).", taskId: "T-coat" });
const stillLost = put({ projectId: "c1", keyword: "detail naples", checkedAt: ago(3), error: NF, taskId: "T-gone" });
// Not candidates:
put({ projectId: "c1", keyword: "old naples", checkedAt: NOW - RECOVER_WINDOW_MS - 1000, error: NF, taskId: "T-old" });
put({ projectId: "c1", keyword: "notask naples", checkedAt: ago(3), error: NF });
put({ projectId: "c1", keyword: "refused naples", checkedAt: ago(3), error: "DataForSEO did not accept the task (40501: Invalid Field: 'location_code')", taskId: "T-refused" });
put({ projectId: "c1", keyword: "fine naples", checkedAt: ago(3), items: organic(["a.example"]), itemTypes: ["organic"], taskId: "T-fine" });
put({ projectId: "c1", keyword: "maps naples", kind: "maps", checkedAt: ago(3), error: NF, taskId: "T-maps" });

// The fake provider. `answers` says what each task id gives; anything else is "not found".
const answers = {
  "T-ppf": { items: organic(["rival.example", "client.example"]), itemTypes: ["organic"], proof: { checkUrl: "https://www.google.com/search?q=ppf", sent: { locationName: NAPLES }, resultsCount: 2 } },
  "T-tint": { items: organic(["client.example", "rival.example"]), itemTypes: ["organic"], proof: { sent: { locationCoordinate: "x" } } },
  "T-wraps": { items: [], itemTypes: [] }, // "No search results": a real, empty answer
  "T-coat": { items: organic(["rival.example"]), itemTypes: ["organic"] },
};
const calls = [];
let poked = 0;
const fake = {
  available: () => true,
  async post() {
    poked++;
    throw new Error("a recovery must never post (buy) a task");
  },
  async serpCheck() {
    poked++;
    throw new Error("a recovery must never post (buy) a task");
  },
  async poll(tasks, opts, onResult) {
    calls.push({ tasks, opts });
    for (const t of tasks) {
      const a = answers[t.taskId];
      if (a) await onResult({ id: t.id, taskId: t.taskId, keyword: t.item.keyword, checkedAt: NOW + 999, ...a });
      else await onResult({ id: t.id, taskId: t.taskId, keyword: t.item.keyword, checkedAt: NOW + 999, items: [], itemTypes: [], error: "Timed out waiting for DataForSEO (still not answered). The answer stays retrievable there, free, for 30 days." });
    }
  },
};

const count = () => store.db.prepare("SELECT COUNT(*) AS n FROM serp_check").get().n;
const failing = (p) => [...store.failedChecks(p).values()].map((f) => f.keyword).sort();

// --- 7a. a dry run first: counts, reads nothing, stores nothing ----------------------------------------------------------------------------------------
{
  assert.deepEqual(failing("c1"), ["detail naples", "notask naples", "old naples", "ppf naples", "refused naples", "tint naples"], "all of c1's errored keywords fail before the run (the map pack one is another kind)");
  const before = count();
  const dry = await recoverLostChecks({ store, serp: fake, now: () => NOW, dryRun: true });
  assert.equal(calls.length, 0, "a dry run reads nothing");
  assert.equal(count(), before, "and stores nothing");
  assert.equal(dry.dryRun, true);
  assert.equal(dry.candidates, 5, "the five lost, recent, task-id'd, Not Found / timed out organic rows");
  assert.deepEqual(dry.byClient, { c1: { candidates: 3, recovered: 0, stillNotFound: 0 }, c2: { candidates: 2, recovered: 0, stillNotFound: 0 } });
  assert.equal(dry.recovered, 0);
  ok("a dry run counts the 5 candidates by client, reads nothing and stores nothing");
}

// --- 1 + 3 + 4 + 5: the real run ---------------------------------------------------------------------------------------------------------------------
const kwFailing = failing("c1");
assert.ok(kwFailing.includes("ppf naples") && kwFailing.includes("tint naples") && kwFailing.includes("detail naples"), "before the run these keywords show as failing");
const before = count();
const r1 = await recoverLostChecks({ store, serp: fake, now: () => NOW });
assert.equal(poked, 0, "nothing was posted");
assert.equal(r1.candidates, 5);
assert.equal(r1.recovered, 4, "four answers were there (one an empty 'no results' answer)");
assert.equal(r1.stillNotFound, 1, "one task cannot be found yet");
assert.equal(r1.alreadyRecovered, 0);
assert.equal(r1.errors, 0);
assert.deepEqual(r1.byClient, { c1: { candidates: 3, recovered: 2, stillNotFound: 1 }, c2: { candidates: 2, recovered: 2, stillNotFound: 0 } });
assert.equal(count(), before + 4, "four new rows, nothing removed");
ok("recovered 4, still not found 1, 0 errors; four rows added, none removed");

{
  const row = store.db.prepare("SELECT * FROM serp_check WHERE id = ?").get(`${lost.id}|recovered`);
  assert.ok(row, "the recovered row has the errored row's id + |recovered");
  assert.equal(row.checked_at, lost.checkedAt, "the ORIGINAL time, not the time of the read");
  assert.equal(row.error, null);
  assert.equal(row.source, "schedule");
  assert.equal(row.task_id, "T-ppf", "the task id is kept");
  assert.equal(row.keyword, "ppf naples");
  assert.equal(row.location, NAPLES);
  assert.equal(row.device, "desktop");
  assert.equal(row.depth, 20);
  assert.equal(row.kind, "organic");
  assert.equal(row.suspect, null, "not judged, not set aside");
  assert.equal(row.check_url, "https://www.google.com/search?q=ppf", "the proof is kept");
  assert.equal(row.results_count, 2);
  assert.deepEqual(store.db.prepare("SELECT pos, domain FROM serp_item WHERE check_id = ? ORDER BY pos").all(row.id).map((x) => ({ ...x })), [{ pos: 1, domain: "rival.example" }, { pos: 2, domain: "client.example" }]);
  const orig = store.db.prepare("SELECT * FROM serp_check WHERE id = ?").get(lost.id);
  assert.equal(orig.error, NF, "the errored row is left as it is");
  assert.equal(orig.task_id, "T-ppf");

  const mob = store.db.prepare("SELECT * FROM serp_check WHERE id = ?").get(`${lostPoint.id}|recovered`);
  assert.equal(mob.device, "mobile");
  assert.equal(mob.depth, 30);
  assert.equal(mob.checked_at, lostPoint.checkedAt);
  assert.equal(JSON.parse(mob.asked_location).from.label, "the shop", "where it was checked from is kept");

  const empty = store.db.prepare("SELECT * FROM serp_check WHERE id = ?").get(`${lostOther.id}|recovered`);
  assert.ok(empty && empty.error === null, "an empty (no results) answer is a good check too");
  assert.equal(empty.location_code, 1015116);
  assert.ok(store.db.prepare("SELECT 1 FROM serp_check WHERE id = ?").get(`${timedOut.id}|recovered`), "a timed-out check is recovered the same way");
  assert.equal(store.db.prepare("SELECT 1 FROM serp_check WHERE id = ?").get(`${stillLost.id}|recovered`), undefined, "the one not found stores nothing");
  ok("a recovered check: the original time, id |recovered, source schedule, task id and proof kept, not suspect; the errored row stays");
}

{
  // Skipped rows stay as they were: no recovered twin for any of them.
  const twins = store.db.prepare("SELECT id FROM serp_check WHERE id LIKE '%|recovered'").all().length;
  assert.equal(twins, 4);
  const asked = calls.flatMap((c) => c.tasks.map((t) => t.taskId)).sort();
  assert.deepEqual(asked, ["T-coat", "T-gone", "T-ppf", "T-tint", "T-wraps"], "only the five candidates were read: not the old one, the one without an id, the refusal, the good check, the map pack check");
  ok("skipped (never read): older than 29 days, no task id, another error, a good check, a map pack check");
}

{
  const { tasks, opts } = calls[0];
  assert.equal(opts.deadline, 0, "each task is asked once, with no wait");
  assert.equal(opts.initialDelayMs, 0);
  const byId = Object.fromEntries(tasks.map((t) => [t.taskId, t]));
  assert.deepEqual(byId["T-ppf"].item, { id: "T-ppf", keyword: "ppf naples", locationName: NAPLES, device: "desktop", depth: 20 }, "a place with no code is asked by name");
  assert.equal(byId["T-tint"].item.locationCoordinate, "26.14,-81.79,200", "a point is asked by its coordinate, as the scheduler did");
  assert.equal(byId["T-tint"].item.device, "mobile");
  assert.equal(byId["T-wraps"].item.locationCode, 1015116, "a place with a code is asked by code");
  ok("the free read: no wait, the request rebuilt from the row (name, code, or the point's coordinate)");
}

// --- 6. failing --------------------------------------------------------------------------------------------------------------------------------------
{
  const f1 = failing("c1");
  assert.ok(!f1.includes("ppf naples") && !f1.includes("tint naples"), `recovered keywords no longer fail: ${f1}`);
  assert.ok(f1.includes("detail naples"), "the one still not found still shows");
  assert.deepEqual(failing("c2"), [], "both of the other client's keywords are cleared");
  // A good check stamped at the very same time as the error clears it (failedChecks counts only errors NEWER than the last good one).
  assert.equal(store.failedChecks("c1").get(`ppf naples|${NAPLES.toLowerCase()}|desktop`), undefined);
  ok("failing / hold logic: a recovered keyword is no longer listed; the one still lost is");
}

// --- 2 + 4. a second run -----------------------------------------------------------------------------------------------------------------------------
{
  const n = count();
  const r2 = await recoverLostChecks({ store, serp: fake, now: () => NOW + 60_000 });
  assert.equal(count(), n, "a second run stores nothing twice");
  assert.equal(r2.recovered, 0);
  assert.equal(r2.alreadyRecovered, 4);
  assert.equal(r2.candidates, 1, "only the one not found is asked again");
  assert.equal(r2.stillNotFound, 1);
  assert.deepEqual(calls.at(-1).tasks.map((t) => t.taskId), ["T-gone"]);
  // Later it is ready: the same run, on a later day, recovers it.
  answers["T-gone"] = { items: organic(["client.example"]), itemTypes: ["organic"] };
  const r3 = await recoverLostChecks({ store, serp: fake, now: () => NOW + DAY });
  assert.equal(r3.recovered, 1);
  assert.equal(r3.stillNotFound, 0);
  assert.equal(r3.alreadyRecovered, 4);
  assert.equal(count(), n + 1);
  assert.ok(!failing("c1").includes("detail naples"), "and then it stops failing too");
  assert.equal((await recoverLostChecks({ store, serp: fake, now: () => NOW + DAY })).candidates, 0, "nothing left to do");
  ok("a second run stores nothing twice; a task not ready is asked again and recovered once it is");
}

// --- 7b. no key, a throwing provider, the answered-by-the-scheduler case -----------------------------------------------------------------------------
{
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-recover2-"));
  const s2 = (await openMarketStore(path.join(dir2, "market.sqlite"))).store;
  s2.addCheck({ ...base, id: "e1", projectId: "z", keyword: "kw one", checkedAt: ago(1), error: NF, taskId: "T-1" }, "schedule");
  s2.addCheck({ ...base, id: "e2", projectId: "z", keyword: "kw two", checkedAt: ago(1), error: NF, taskId: "T-2" }, "schedule");
  // The scheduler's own later read of this task already stored its answer: nothing to recover.
  s2.addCheck({ ...base, id: "sched|z|kw two|naples|desktop|x|collected", projectId: "z", keyword: "kw two", checkedAt: ago(1), items: organic(["a.example"]), itemTypes: ["organic"], taskId: "T-2" }, "schedule");
  const nokey = await recoverLostChecks({ store: s2, serp: { available: () => false, poll: async () => assert.fail("no key: no call") }, now: () => NOW });
  assert.equal(nokey.candidates, 1);
  assert.equal(nokey.alreadyRecovered, 1, "a task whose answer is already stored is not read again");
  assert.equal(nokey.errors, 1);
  assert.match(nokey.error, /no DataForSEO key/);
  const boom = await recoverLostChecks({ store: s2, serp: { poll: async () => { throw new Error("DataForSEO is down"); } }, now: () => NOW });
  assert.equal(boom.errors, 1);
  assert.equal(boom.recovered, 0);
  assert.match(boom.error, /down/);
  assert.equal(s2.db.prepare("SELECT COUNT(*) AS n FROM serp_check").get().n, 3, "nothing was stored by either");
  s2.close();
  ok("no key, or a provider that fails: counted as errors, nothing stored, retry-able; a task already answered is not read");
}

// --- the route: a dry run by default (no key, no network) ---------------------------------------------------------------------------------------------
{
  let sent = null;
  const handle = createMarketApi({ store, scheduler: null, now: () => NOW, sendJson: (res, status, body) => (sent = { status, body }) });
  const url = new URL("http://x/api/market/recover-checks");
  assert.equal(await handle({ method: "POST", headers: {} }, {}, url), true);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.dryRun, true, "without confirm=1 it is a dry run");
  assert.equal(sent.body.candidates, 0, "everything this store holds was recovered above");
  sent = null;
  await handle({ method: "GET", headers: {} }, {}, url);
  assert.equal(sent?.status, 404, "POST only: a GET is not this route");
  ok("POST /api/market/recover-checks is a dry run unless confirm=1");
}

store.close();
console.log("recover_lost_checks_check: passed");
process.exit(0);
