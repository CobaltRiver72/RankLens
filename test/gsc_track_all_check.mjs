// "Track all" (server/gscTrackAll.mjs + /api/gsc/track-all), the fetcher's
// retry on Google's "too much", backfill progress in /api/gsc/status, and the
// cleanup of pre-delete store copies.
// Run: node test/gsc_track_all_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { createGscIngest, isRetryable, earliestAvailableDay } from "../server/gscIngest.mjs";
import { createTrackAll } from "../server/gscTrackAll.mjs";
import { createGscApi } from "../server/gscApi.mjs";
import { prunePurgeCopies } from "../server/gscBackup.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsc-trackall-"));
const quiet = { log() {}, warn() {} };
const ok = (m) => console.log(`  ✓ ${m}`);

const { store } = await openGscStore(path.join(dir, "gsc.sqlite"));
let clients = [
  { clientId: "a", name: "Alpha", gscProperty: "https://alpha.example/" },
  { clientId: "b", name: "Bravo", gscProperty: "sc-domain:bravo.example" },
  { clientId: "c", name: "Charlie", gscProperty: "https://charlie.example/" },
  { clientId: "d", name: "Delta", gscProperty: null },
];
const getClients = async () => clients;

// 1. The switch: everything with a property, opt-outs respected, new clients picked up.
{
  const ta = createTrackAll({ file: path.join(dir, "track-all.json"), store, getClients });
  assert.deepEqual(await ta.apply(), [], "off: adds nothing");
  store.setTracked("https://alpha.example/", true);
  const added = await ta.enable();
  assert.deepEqual(added.sort(), ["https://charlie.example/", "sc-domain:bravo.example"]);
  assert.deepEqual(store.trackedSites().sort(), ["https://alpha.example/", "https://charlie.example/", "sc-domain:bravo.example"]);

  // Turned off by hand: stays off through later sweeps.
  store.setTracked("https://charlie.example/", false);
  await ta.noteManual("https://charlie.example/", false);
  clients = [...clients, { clientId: "e", name: "Echo", gscProperty: "https://echo.example/" }];
  assert.deepEqual(await ta.apply(), ["https://echo.example/"], "a client added later is tracked");
  assert.ok(!store.trackedSites().includes("https://charlie.example/"), "opted out stays out");

  // Survives a restart.
  const again = createTrackAll({ file: path.join(dir, "track-all.json"), store, getClients });
  assert.equal(again.status().on, true);
  assert.deepEqual(again.status().optedOut, ["https://charlie.example/"]);

  // Off: stops adding, removes nothing.
  await again.disable();
  clients = [...clients, { clientId: "f", name: "Fox", gscProperty: "https://fox.example/" }];
  assert.deepEqual(await again.apply(), []);
  assert.equal(store.trackedSites().length, 3, "nothing untracked by switching off");
  ok("track all: every property, a later client too; hand opt-outs kept; off removes nothing");
}

// 2. Retry: a 429 or quota message is waited out; a 403 is not.
{
  assert.equal(isRetryable(Object.assign(new Error("Quota exceeded"), { status: 429 })), true);
  assert.equal(isRetryable(Object.assign(new Error("Backend Error"), { status: 503 })), true);
  assert.equal(isRetryable(new Error("Search Analytics load quota exceeded")), true);
  assert.equal(isRetryable(Object.assign(new Error("User does not have sufficient permission"), { status: 403 })), false);
  assert.equal(isRetryable(Object.assign(new Error("quota"), { status: 403 })), false, "403 wins over the message");

  const SITE = "https://retry.example/";
  let fails = 2;
  let calls = 0;
  const q = async (_site, body) => {
    calls++;
    if (fails > 0) {
      fails--;
      throw Object.assign(new Error("Rate Limit Exceeded"), { status: 429 });
    }
    return body.dimensions.length === 1 ? [{ keys: [body.startDate], clicks: 1, impressions: 10, position: 3 }] : [];
  };
  const NOW = Date.parse("2026-09-24T12:00:00Z");
  const ing = createGscIngest({ store, query: q, listSites: async () => [SITE], pauseMs: 0, now: () => NOW, log: quiet, retryDelaysMs: [1, 1, 1] });
  await ing.syncSite(SITE);
  assert.equal(ing.status().sites[SITE].lastError, null, "two 429s waited out");
  assert.ok(store.coverage(SITE).daysFetched > 400);

  const SITE2 = "https://noperm.example/";
  let calls2 = 0;
  const q2 = async () => {
    calls2++;
    throw Object.assign(new Error("User does not have sufficient permission for site"), { status: 403 });
  };
  const ing2 = createGscIngest({ store, query: q2, listSites: async () => [SITE2], pauseMs: 0, now: () => NOW, log: quiet, retryDelaysMs: [1, 1, 1] });
  await ing2.syncSite(SITE2);
  assert.equal(calls2, 1, "a 403 is not retried");
  assert.match(ing2.status().sites[SITE2].lastError, /permission/);

  let calls3 = 0;
  const q3 = async () => {
    calls3++;
    throw Object.assign(new Error("Quota exceeded"), { status: 429 });
  };
  const ing3 = createGscIngest({ store, query: q3, listSites: async () => ["https://q.example/"], pauseMs: 0, now: () => NOW, log: quiet, retryDelaysMs: [1, 1, 1] });
  await ing3.syncSite("https://q.example/");
  assert.equal(calls3, 4, "three retries, then it stops for this run");
  void calls;
  ok("fetcher: 429/5xx/quota waited out and retried (3×), 403 not; a lasting quota stops only that property");
}

// 3. The routes: confirm needed, the fetcher is handed each new property, progress in status.
{
  const res = () => {
    const r = { code: 0, body: null };
    return r;
  };
  const sendJson = (r, code, body) => {
    r.code = code;
    r.body = body;
  };
  const refreshed = [];
  const ingest = { refresh: (u) => refreshed.push(u), status: () => ({ running: false, sites: {} }) };
  clients = [
    { clientId: "a", name: "Alpha", gscProperty: "https://alpha.example/" },
    { clientId: "g", name: "Golf", gscProperty: "https://golf.example/" },
    { clientId: "h", name: "Hotel", gscProperty: "https://hotel.example/" },
    { clientId: "d", name: "Delta", gscProperty: null },
  ];
  const trackAll = createTrackAll({ file: path.join(dir, "track-all-2.json"), store, getClients });
  const api = createGscApi({ store, ingest, getClients, sendJson, trackAll });
  const call = async (method, u) => {
    const r = res();
    await api.handle({ method }, r, new URL(u, "http://x"));
    return r;
  };

  let r = await call("POST", "/api/gsc/track-all?on=1");
  assert.equal(r.code, 400, "needs confirm");
  assert.deepEqual(refreshed, []);

  r = await call("POST", "/api/gsc/track-all?on=1&confirm=track-all");
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.added.map((a) => a.client).sort(), ["Golf", "Hotel"]);
  assert.deepEqual(r.body.withoutProperty, ["Delta"]);
  assert.deepEqual(refreshed.sort(), ["https://golf.example/", "https://hotel.example/"], "each new one queued with the fetcher");

  r = await call("GET", "/api/gsc/status");
  assert.equal(r.body.trackAll.on, true);
  assert.ok(r.body.backfill.tracked >= 3);
  assert.equal(r.body.properties["https://golf.example/"].backfill.complete, false);
  assert.equal(r.body.properties["https://golf.example/"].backfill.daysMissing, r.body.backfill.daysExpected, "nothing fetched yet");
  assert.equal(r.body.properties["https://retry.example/"]?.backfill, undefined, "not a client's: not listed as tracked progress");

  // Fill Golf completely: it reads complete.
  const today = Math.floor(Date.now() / 86_400_000);
  const from = earliestAvailableDay();
  store.replaceDays("https://golf.example/", from, today, { total: [{ day: from, keys: [], clicks: 1, impressions: 1, position: 1 }] }, (d) => d <= today - 5);
  r = await call("GET", "/api/gsc/status");
  assert.equal(r.body.properties["https://golf.example/"].backfill.complete, true);
  assert.ok(r.body.backfill.complete >= 1);

  // Hand-off one, then "track all" again: a fresh "all" includes it again.
  r = await call("POST", "/api/gsc/track?client=Hotel&on=0");
  assert.deepEqual(trackAll.status().optedOut, ["https://hotel.example/"]);
  r = await call("POST", "/api/gsc/track-all?on=0");
  assert.equal(r.body.on, false);
  assert.ok(store.trackedSites().includes("https://golf.example/"), "off keeps what is tracked");
  r = await call("POST", "/api/gsc/track-all?on=1&confirm=track-all");
  assert.deepEqual(r.body.added.map((a) => a.client), ["Hotel"]);
  ok("routes: confirm required; new properties queued one by one; progress per property; off keeps data");
  void toDay;
}

// 4. Pre-delete copies: 30 days, at most 5.
{
  const b = path.join(dir, "backups");
  fs.mkdirSync(b);
  const now = Date.now();
  const mk = (name, ageDays) => {
    const f = path.join(b, name);
    fs.writeFileSync(f, "x");
    fs.utimesSync(f, (now - ageDays * 86_400_000) / 1000, (now - ageDays * 86_400_000) / 1000);
  };
  for (let i = 0; i < 7; i++) mk(`purge-c${i}-2026.sqlite`, i); // 0..6 days old
  mk("purge-old-2026.sqlite", 45);
  mk("gsc-2026-09-01.sqlite", 45); // the daily rotation's own: not touched here
  const dropped = await prunePurgeCopies(b, { now, log: quiet });
  const left = fs.readdirSync(b).sort();
  assert.deepEqual(left, ["gsc-2026-09-01.sqlite", "purge-c0-2026.sqlite", "purge-c1-2026.sqlite", "purge-c2-2026.sqlite", "purge-c3-2026.sqlite", "purge-c4-2026.sqlite"]);
  assert.equal(dropped.length, 3);
  assert.deepEqual(await prunePurgeCopies(path.join(dir, "nope"), { log: quiet }), []);
  ok("pre-delete copies: newest 5 within 30 days kept; daily backups untouched");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("gsc_track_all_check: passed");
