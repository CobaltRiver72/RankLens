// The GA4 store and the pass, against a fake Google (test/lib/fakeGa4.mjs): history in 30-day chunks newest first, the last three days
// re-fetched and replaced, a day final after 4, flags kept, the quota stop, 429 backoff, a 403 that is not retried, two clients that never
// mix, a restart in the middle of a pass, the workers, and channels / leads computed on read.
// Run: node test/ga4_store_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGa4Store, toDay, fromDay } from "../server/ga4Store.mjs";
import { createGa4Google, Ga4Error } from "../server/ga4Google.mjs";
import { createGa4Ingest, dayInZone, QUOTA_FLOOR } from "../server/ga4Ingest.mjs";
import { createGa4Writer, createGa4Reader } from "../server/ga4Workers.mjs";
import { createFakeGa4 } from "./lib/fakeGa4.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ga4-store-"));
const file = path.join(dir, "ga4.sqlite");
const quiet = { log() {}, warn() {} };
const open = async (f = file) => {
  const o = await openGa4Store(f);
  assert.ok(o.ok, o.reason);
  return o.store;
};

// "now" is 15 April 2026, midday in New York (the property's zone): today there is the 15th, the last day to fetch is the 14th.
let NOW = Date.parse("2026-04-15T16:00:00Z");
const fake = createFakeGa4({
  properties: {
    111: { name: "Precision Auto Styling", timeZone: "America/New_York", created: "2026-01-01", keyEvents: ["click_call", "generate_lead"], uri: "https://www.precisionx.com" },
    222: { name: "Other Shop", timeZone: "America/Los_Angeles", created: "2026-03-01", keyEvents: ["form_submit"], uri: "https://www.othershop.com" },
  },
});
const sleeps = [];
const google = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5, log: quiet, pageSize: 40 });
const CLIENTS = [
  { client: "p-precision", propertyId: "111", leadEvents: null },
  { client: "p-other", propertyId: "222", leadEvents: ["form_submit"] },
];
let store = await open();
const mk = (o = {}) => createGa4Ingest({ store, google, listClients: async () => o.clients ?? CLIENTS, now: () => NOW, pauseMs: 0, log: quiet, ...o });

const ranges = (property) => fake.state.requests.filter((r) => r.property === property && r.body.dimensions.length === 6 && r.body.dimensions[5].name === "deviceCategory" && r.body.offset === "0").map((r) => `${r.body.dateRanges[0].startDate}..${r.body.dateRanges[0].endDate}`);

// --- 0. the property's own calendar day ------------------------------------------------------------------------------------------
assert.equal(fromDay(dayInZone("America/New_York", NOW)), "2026-04-15");
assert.equal(fromDay(dayInZone("Pacific/Auckland", Date.parse("2026-04-15T16:00:00Z"))), "2026-04-16");
assert.equal(fromDay(dayInZone("not/a-zone", NOW)), "2026-04-15", "an unknown zone falls back to UTC");

// --- 1. the first pass: all the history, newest first, in 30-day chunks; the last three days apart from the settled ---------------------
const ingest = mk();
await ingest.syncClient(CLIENTS[0]);
const first = ranges("111");
assert.deepEqual(first, ["2026-04-12..2026-04-14", "2026-04-01..2026-04-11", "2026-03-02..2026-03-31", "2026-01-31..2026-03-01", "2026-01-01..2026-01-30"], "history newest first, 30-day chunks, the days still moving fetched apart");
assert.equal(fake.state.requests.filter((r) => r.property === "111" && r.body.offset === "0").length, 5 * 5, "five requests per chunk (traffic, event names, events, cities, hosts), plus the pages after the first");
assert.ok(fake.state.requests.some((r) => r.body.offset !== "0"), "a long answer is read page by page (offset)");
// the host filter names the client's own hosts (with and without www.), except the hosts request
const sample = fake.state.requests.find((r) => r.property === "111" && r.body.dimensions[1]?.name === "hostName" && r.body.dimensions.length === 6);
assert.deepEqual(sample.body.dimensionFilter.filter.inListFilter.values.sort(), ["precisionx.com", "www.precisionx.com"]);
assert.equal(fake.state.requests.find((r) => r.body.dimensions.length === 2 && r.body.dimensions[1].name === "hostName").body.dimensionFilter, undefined);
assert.ok(fake.state.requests.every((r) => r.body.returnPropertyQuota === true), "returnPropertyQuota on every call");

let cov = store.coverage("p-precision");
assert.equal(cov.firstDay, "2026-01-01");
assert.equal(cov.lastDay, "2026-04-14");
assert.equal(cov.daysFetched, 104);
assert.equal(cov.finalThrough, "2026-04-11", "final after 4 days: the 11th is final on the 15th");
assert.equal(cov.lastPass.ok, true);
assert.equal(cov.lastPass.daysWritten, 104);
assert.equal(cov.quota.tokensLeft, 199_900);
const info = store.info("p-precision");
assert.equal(info.propertyId, "111");
assert.equal(info.timeZone, "America/New_York");
assert.deepEqual(info.hosts, ["precisionx.com"]);
assert.deepEqual(info.keyEvents, ["click_call", "generate_lead"]);
assert.equal(info.createdDay, "2026-01-01");

// the numbers match the generator for every day (paging was in play: pageSize 40)
const expectTotal = (a, b, rev) => {
  let t = 0;
  for (let d = toDay(a); d <= toDay(b); d++) t += fake.sessionsOn("111", d, rev);
  return t;
};
let sum = store.summary("p-precision", "2026-01-01", "2026-04-14");
assert.equal(sum.sessions, expectTotal("2026-01-01", "2026-04-14", 0));
assert.equal(sum.days, 104);
const ppfPage = store.page("p-precision", "2026-01-01", "2026-04-14", "precisionx.com/ppf");
assert.ok(ppfPage.sessions > 0 && ppfPage.sessions < sum.sessions, "a landing page /ppf/?utm_source=GBP joins to precisionx.com/ppf");

// --- 2. channels and leads are computed on read ---------------------------------------------------------------------------------
const lead = ["click_call", "generate_lead"];
const ch = store.channels("p-precision", "2026-01-01", "2026-04-14", { leadEvents: lead });
assert.deepEqual(ch.map((c) => c.channel), ["google", "profile", "direct"], "google / organic, GBP / organic (the Business Profile), (direct)");
assert.equal(ch.reduce((t, c) => t + c.sessions, 0), sum.sessions);
assert.equal(ch.find((c) => c.channel === "profile").label, "Business Profile");
const leadsAll = store.summary("p-precision", "2026-01-01", "2026-04-14", { leadEvents: lead }).leads;
assert.ok(leadsAll > 0);
assert.equal(store.summary("p-precision", "2026-01-01", "2026-04-14", { leadEvents: ["click_call"] }).leads < leadsAll, true, "changing the lead events changes every past number the same way");
assert.equal(store.summary("p-precision", "2026-01-01", "2026-04-14", { leadEvents: [] }).leads, 0);
assert.equal(store.summary("p-precision", "2026-01-01", "2026-04-14", { leadEvents: ["page_view"] }).leads, 0, "page_view was never stored: only key events and lead candidates are");
const names = store.eventNames("p-precision", 90).map((e) => e.event).sort();
assert.deepEqual(names, ["click_call", "form_submit", "generate_lead"], "key events and lead candidates, not page_view or scroll or begin_checkout_x");
const onlyGoogle = store.summary("p-precision", "2026-01-01", "2026-04-14", { channel: "google" });
assert.ok(onlyGoogle.sessions > 0 && onlyGoogle.sessions < sum.sessions);
const pages = store.pages("p-precision", "2026-01-01", "2026-04-14", { leadEvents: lead });
assert.equal(pages.total, 2);
assert.deepEqual(pages.rows.map((r) => r.page).sort(), ["precisionx.com/", "precisionx.com/ppf"]);
assert.equal(pages.rows.reduce((t, r) => t + r.sessions, 0), sum.sessions);
assert.equal(pages.rows.reduce((t, r) => t + r.leads, 0), leadsAll);
const cities = store.cities("p-precision", "2026-01-01", "2026-04-14", {});
assert.deepEqual(cities.rows.map((r) => r.city).sort(), ["Alpharetta", "Roswell"], "(not set) is not a city");
const weeks = store.series("p-precision", "2026-03-30", "2026-04-14", { by: "week", leadEvents: lead });
assert.equal(weeks[0].period, "2026-03-30");
assert.equal(weeks.reduce((t, w) => t + w.sessions, 0), store.summary("p-precision", "2026-03-30", "2026-04-14").sessions);
assert.equal(store.series("p-precision", "2026-01-01", "2026-04-14", { by: "month" }).length, 4);
assert.deepEqual(store.hosts("p-precision", null, null, ["precisionx.com"]).map((h) => [h.host, h.ownHost]), [["www.precisionx.com", true]]);

// --- 3. the next pass: only the last three days (and the new one), replaced; settled days never fetched again -------------------------
fake.state.requests.length = 0;
fake.state.revision = 3; // Google revised the days still moving…
fake.state.frozen = new Map([[toDay("2026-02-01"), 0]]); // …and would not touch a settled one
NOW = Date.parse("2026-04-16T16:00:00Z"); // one day later
await ingest.syncClient(CLIENTS[0]);
assert.deepEqual(ranges("111"), ["2026-04-13..2026-04-15", "2026-04-12..2026-04-12"], "yesterday and the days still moving first, then the day that has just become final");
cov = store.coverage("p-precision");
assert.equal(cov.finalThrough, "2026-04-12");
assert.equal(cov.lastDay, "2026-04-15");
assert.equal(cov.daysFetched, 105);
const d13 = store.summary("p-precision", "2026-04-13", "2026-04-13").sessions;
assert.equal(d13, fake.sessionsOn("111", toDay("2026-04-13"), 3), "the day was REPLACED with Google's new numbers, not added to the old");
assert.equal(store.summary("p-precision", "2026-03-01", "2026-03-01").sessions, fake.sessionsOn("111", toDay("2026-03-01"), 0), "a settled day was not fetched again (still the first numbers)");
fake.state.requests.length = 0;
await ingest.syncClient(CLIENTS[0]);
assert.deepEqual(ranges("111"), ["2026-04-13..2026-04-15"], "the 12th is final now and is not fetched a third time");

// --- 4. flags are kept per day and shown as "approx." ---------------------------------------------------------------------------
fake.state.revision = 0;
fake.state.otherRowFor = (a) => a === "2026-04-14";
NOW = Date.parse("2026-04-17T16:00:00Z");
await ingest.syncClient(CLIENTS[0]);
const approx = store.approx("p-precision", "2026-04-01", "2026-04-20");
assert.ok(approx.length >= 1 && approx.every((a) => a.reasons.includes("other-row")), JSON.stringify(approx));
assert.equal(store.coverage("p-precision").daysFlagged, approx.length);
fake.state.otherRowFor = null;
NOW = Date.parse("2026-04-18T16:00:00Z");
await ingest.syncClient(CLIENTS[0]);
assert.equal(store.approx("p-precision", "2026-04-14", "2026-04-20").length, 0, "the flag clears when the re-fetch comes back clean");

// --- 5. hosts that are not the client's are recorded, and not mixed into its pages -----------------------------------------------
fake.state.extraHost = { host: "book.spam-site.com", sessions: 40 };
NOW = Date.parse("2026-04-19T16:00:00Z");
await ingest.syncClient(CLIENTS[0]);
const hosts = store.hosts("p-precision", null, null, ["precisionx.com"]);
const spam = hosts.find((h) => h.host === "book.spam-site.com");
assert.ok(spam && spam.ownHost === false && spam.sessions > 0, "hosts_seen lists the foreign host");
assert.equal(store.pages("p-precision", "2026-04-18", "2026-04-18", {}).rows.every((r) => !r.page.includes("spam-site")), true);
fake.state.extraHost = null;

// --- 6. two clients never mix ---------------------------------------------------------------------------------------------------
await ingest.syncClient(CLIENTS[1]);
assert.equal(store.coverage("p-other").firstDay, "2026-03-01");
const a = store.summary("p-precision", "2026-03-01", "2026-04-10");
const b = store.summary("p-other", "2026-03-01", "2026-04-10");
assert.notEqual(a.sessions, b.sessions);
let want = 0;
for (let d = toDay("2026-03-01"); d <= toDay("2026-04-10"); d++) want += fake.sessionsOn("222", d, d >= toDay("2026-04-15") ? 0 : 0);
assert.equal(b.sessions, want);
assert.deepEqual(store.pages("p-other", "2026-03-01", "2026-04-10", {}).rows.map((r) => r.page).sort(), ["othershop.com/", "othershop.com/ppf"]);
assert.deepEqual(store.eventNames("p-other", 90).map((e) => e.event).sort(), ["click_call", "form_submit", "generate_lead"]);
assert.equal(store.summary("nobody", "2026-03-01", "2026-04-10").sessions, 0);
assert.equal(store.pages("nobody", "2026-03-01", "2026-04-10", {}).total, 0);

// --- 7. 429: waited out with jittered, capped backoff, then the pass goes on ------------------------------------------------------
{
  const st = await open(path.join(dir, "ga4-429.sqlite"));
  const sl = [];
  const g = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async (ms) => void sl.push(ms), random: () => 0, retryDelaysMs: [1000, 4000, 16000, 64000], maxDelayMs: 20_000, log: quiet });
  fake.state.failNext = [{ status: 429, match: "properties/222" }, { status: 429, match: "properties/222" }, { status: 503, match: "properties/222" }];
  const i = createGa4Ingest({ store: st, google: g, listClients: async () => [CLIENTS[1]], now: () => NOW, pauseMs: 0, log: quiet });
  await i.syncClient(CLIENTS[1]);
  assert.deepEqual(sl, [500, 2000, 8000], "jittered (half to full of each step), growing");
  assert.equal(st.coverage("p-other").lastPass.ok, true);
  assert.ok(st.coverage("p-other").daysFetched > 0);
  // forever 429: gives up after the retries, says so, keeps what it had, and the next pass resumes
  const st2 = await open(path.join(dir, "ga4-429b.sqlite"));
  const sl2 = [];
  const g2 = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async (ms) => void sl2.push(ms), random: () => 1, retryDelaysMs: [1000, 4000, 16000, 64000], maxDelayMs: 20_000, log: quiet });
  fake.state.failNext = Array.from({ length: 50 }, () => ({ status: 429, match: "properties/222" }));
  const i2 = createGa4Ingest({ store: st2, google: g2, listClients: async () => [CLIENTS[1]], now: () => NOW, pauseMs: 0, log: quiet });
  await i2.syncClient(CLIENTS[1]);
  assert.deepEqual(sl2, [1000, 4000, 16000, 20000], "the wait is capped");
  const lp = st2.coverage("p-other").lastPass;
  assert.equal(lp.ok, false);
  assert.equal(lp.code, "quota");
  fake.state.failNext = [];
  await i2.syncClient(CLIENTS[1]);
  assert.equal(st2.coverage("p-other").lastPass.ok, true, "the next pass recovers");
  st.close();
  st2.close();
}

// --- 8. 403: said in plain words, not retried, and the other client carries on ---------------------------------------------------
{
  const st = await open(path.join(dir, "ga4-403.sqlite"));
  const sl = [];
  const g = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async (ms) => void sl.push(ms), log: quiet });
  fake.state.forbid = new Set(["111"]);
  const i = createGa4Ingest({ store: st, google: g, listClients: async () => CLIENTS, now: () => NOW, pauseMs: 0, log: quiet });
  await i.runAll();
  const bad = st.coverage("p-precision").lastPass;
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "no-permission");
  assert.match(bad.error, /can't see this property.*Viewer access/);
  assert.deepEqual(sl, [], "a 403 is not waited for");
  assert.equal(st.coverage("p-other").lastPass.ok, true, "one property's 403 does not starve the others");
  fake.state.forbid = new Set();
  st.close();
}

// --- 9. the quota stop -----------------------------------------------------------------------------------------------------------
{
  const st = await open(path.join(dir, "ga4-quota.sqlite"));
  fake.state.quota = { consumed: 190_000, remaining: 10_000 }; // 5% left
  fake.state.requests.length = 0;
  const i = createGa4Ingest({ store: st, google, listClients: async () => [CLIENTS[0]], now: () => NOW, pauseMs: 0, log: quiet });
  await i.syncClient(CLIENTS[0]);
  assert.equal(ranges("111").length, 1, "the pass stopped after the first chunk");
  const c1 = st.coverage("p-precision");
  assert.equal(c1.lastPass.quotaStop, true);
  assert.equal(c1.quota.tokensLeft, 10_000);
  assert.ok(10_000 < 200_000 * QUOTA_FLOOR);
  fake.state.requests.length = 0;
  await i.syncClient(CLIENTS[0]);
  assert.equal(fake.state.requests.length, 0, "no more requests today for a property under 10%");
  fake.state.quota = { consumed: 100, remaining: 199_900 };
  NOW += 86_400_000; // tomorrow its quota is back
  await i.syncClient(CLIENTS[0]);
  assert.ok(fake.state.requests.length > 0);
  assert.equal(st.coverage("p-precision").lastPass.quotaStop, false);
  st.close();
}

// --- 10. restart in the middle of a pass: progress is the fetched table ----------------------------------------------------------
{
  const f = path.join(dir, "ga4-restart.sqlite");
  let st = await open(f);
  // the third chunk's traffic request dies for good
  fake.state.requests.length = 0;
  let seen = 0;
  const flaky = async (url, init) => {
    if (String(url).includes(":runReport") && init?.body && JSON.parse(init.body).dimensions.length === 6 && JSON.parse(init.body).dimensions[5].name === "deviceCategory" && ++seen === 3) throw Object.assign(new Error("connection reset"), {});
    return fake.fetchFn(url, init);
  };
  const g = createGa4Google({ getToken: async () => "tok", fetchFn: flaky, sleep: async () => {}, retryDelaysMs: [], log: quiet });
  const i = createGa4Ingest({ store: st, google: g, listClients: async () => [CLIENTS[0]], now: () => NOW, pauseMs: 0, log: quiet });
  await i.syncClient(CLIENTS[0]);
  const partial = st.coverage("p-precision");
  assert.equal(partial.lastPass.ok, false);
  assert.ok(partial.daysFetched > 0 && partial.daysFetched < 104, `${partial.daysFetched} days kept`);
  st.close();
  // a fresh process: new store handle, new ingest
  st = await open(f);
  fake.state.requests.length = 0;
  const i2 = createGa4Ingest({ store: st, google, listClients: async () => [CLIENTS[0]], now: () => NOW, pauseMs: 0, log: quiet });
  await i2.syncClient(CLIENTS[0]);
  const done = st.coverage("p-precision");
  assert.equal(done.lastPass.ok, true);
  assert.equal(done.firstDay, "2026-01-01");
  assert.ok(ranges("111").length < 5 + 1, "only the days not stored were fetched");
  assert.equal(done.daysFetched, toDay(fromDay(dayInZone("America/New_York", NOW) - 1)) - toDay("2026-01-01") + 1);
  st.close();
}

// --- 11. the per-client lock: asked twice at once, it runs once ------------------------------------------------------------------
{
  const st = await open(path.join(dir, "ga4-lock.sqlite"));
  fake.state.requests.length = 0;
  const i = createGa4Ingest({ store: st, google, listClients: async () => [CLIENTS[1]], now: () => NOW, pauseMs: 0, log: quiet });
  const [x, y] = await Promise.all([i.syncClient(CLIENTS[1]), i.syncClient(CLIENTS[1])]);
  assert.equal(x, y);
  assert.equal(ranges("222").filter((r) => r.startsWith("2026-04-1")).length, 1, "one pass, not two");
  st.close();
}

// --- 12. a property change would mix two histories: refused ---------------------------------------------------------------------
{
  const i = mk({ clients: [{ client: "p-precision", propertyId: "222" }] });
  await i.syncClient({ client: "p-precision", propertyId: "222" });
  const lp = store.coverage("p-precision").lastPass;
  assert.equal(lp.ok, false);
  assert.equal(lp.code, "property-changed");
  assert.equal(store.info("p-precision").propertyId, "111");
}

// --- 13. nothing is fetched while Google (or the Analytics permission) is not connected ------------------------------------------
{
  const st = await open(path.join(dir, "ga4-blocked.sqlite"));
  fake.state.requests.length = 0;
  const callsBefore = fake.state.calls;
  const i = createGa4Ingest({ store: st, google, listClients: async () => CLIENTS, canSync: async () => ({ ok: false, reason: "Analytics permission not granted" }), now: () => NOW, pauseMs: 0, log: quiet });
  await i.runAll();
  await i.refresh("p-other");
  assert.equal(fake.state.calls, callsBefore, "no request to Google");
  assert.equal(i.status().blocked, "Analytics permission not granted");
  assert.equal(st.clients().length, 0, "and no write");
  st.close();
}

// --- 14. a client the owner just connected starts at once (the 2-minute check), one whose pass already failed does not spin ---------
{
  const st = await open(path.join(dir, "ga4-tick.sqlite"));
  const i = createGa4Ingest({ store: st, google, listClients: async () => [CLIENTS[1]], now: () => NOW, pauseMs: 0, log: quiet });
  const t = await i.tick();
  assert.deepEqual(t.started, ["p-other"]);
  await i.runAll();
  assert.ok(st.coverage("p-other").daysFetched > 0);
  assert.deepEqual((await i.tick()).started, [], "already synced: nothing to start");
  st.close();
}

// --- 15. deleted-with-the-client history is never picked up again on its own ----------------------------------------------------
{
  const st = await open(path.join(dir, "ga4-deleted.sqlite"));
  st.setDeleted("p-other", true);
  fake.state.requests.length = 0;
  const i = createGa4Ingest({ store: st, google, listClients: async () => [CLIENTS[1]], now: () => NOW, pauseMs: 0, log: quiet });
  await i.runAll();
  assert.equal(fake.state.requests.length, 0);
  st.setDeleted("p-other", false);
  await i.runAll();
  assert.ok(fake.state.requests.length > 0);
  st.close();
}

// --- 16. rows that differ only in a way the store drops are ADDED, never replaced ---------------------------------------------
{
  const st = await open(path.join(dir, "ga4-add.sqlite"));
  const day = toDay("2026-02-02");
  st.replaceDays("c", day, day, { traffic: [
    { day, page: "x.com/ppf", source: "google", medium: "organic", device: "mobile", sessions: 3, engaged: 1, engSec: 10, keyEvents: 0 },
    { day, page: "x.com/ppf", source: "google", medium: "organic", device: "mobile", sessions: 4, engaged: 2, engSec: 20, keyEvents: 1 },
  ] }, { otherRow: false, sampled: false, thresholded: true }, day);
  const s = st.summary("c", "2026-02-02", "2026-02-02");
  assert.deepEqual([s.sessions, s.engaged, s.engSeconds, s.keyEvents], [7, 3, 30, 1]);
  assert.deepEqual(st.approx("c", "2026-02-02", "2026-02-02"), [{ day: "2026-02-02", reasons: ["thresholded"] }]);
  // replacing the day replaces it
  st.replaceDays("c", day, day, { traffic: [{ day, page: "x.com/ppf", source: "google", medium: "organic", device: "mobile", sessions: 1, engaged: 1, engSec: 1, keyEvents: 0 }] }, null, day);
  assert.equal(st.summary("c", "2026-02-02", "2026-02-02").sessions, 1);
  assert.deepEqual(st.approx("c", "2026-02-02", "2026-02-02"), []);
  st.close();
}

// --- 17. the workers: the same answers on a worker thread as on the main one -----------------------------------------------------
{
  const f = path.join(dir, "ga4-workers.sqlite");
  const st = await open(f);
  const writer = await createGa4Writer(st, { log: quiet });
  const reader = await createGa4Reader(st, { log: quiet });
  const i = createGa4Ingest({ store: st, google, write: (fn, ...args) => writer.call(fn, ...args), listClients: async () => [CLIENTS[1]], now: () => NOW, pauseMs: 0, log: quiet });
  await i.syncClient(CLIENTS[1]);
  assert.equal(writer.status().running, true, "writes ran on the worker");
  assert.ok(writer.status().worker > 0);
  const viaWorker = await reader.read("summary", "p-other", "2026-03-01", "2026-04-10", { leadEvents: ["form_submit"] });
  assert.deepEqual(viaWorker, store.summary("p-other", "2026-03-01", "2026-04-10", { leadEvents: ["form_submit"] }));
  assert.equal(reader.status().running, true);
  await assert.rejects(() => reader.read("replaceDays", "x"), /not allowed/);
  await assert.rejects(() => writer.call("summary", "x"), /not allowed/);
  await reader.close();
  await writer.close();
  // with the workers gone it falls back to the main thread and still answers
  const writer2 = await createGa4Writer(st, { log: quiet, restartPauseMs: 60_000 });
  await writer2.close();
  st.close();
}

// --- 18. the plain-words errors ---------------------------------------------------------------------------------------------------
{
  const g = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, hasAnalytics: () => false, log: quiet });
  await assert.rejects(() => g.property("111"), (e) => e instanceof Ga4Error && e.code === "no-permission" && /Reconnect Google/.test(e.message));
  const g2 = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, log: quiet });
  await assert.rejects(() => g2.property("abc"), /property number/);
  await assert.rejects(() => g2.property("999999"), (e) => e.code === "not-found");
  const list = await g2.accountSummaries();
  assert.deepEqual(list.map((p) => p.propertyId).sort(), ["111", "222"]);
  const streams = await g2.dataStreams("111");
  assert.equal(streams[0].host, "precisionx.com");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("ga4_store_check: ok");
