// The sync rules: nothing syncs while Google is not connected (a HARD rule,
// for the timer, a refresh and the routes), a client is tracked only by the
// user's own sync, "track all" is gone; the fetcher's retry on Google's "too
// much"; backfill progress in /api/gsc/status; pre-delete copy cleanup.
// Run: node test/gsc_sync_rules_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { createGscIngest, isRetryable, earliestAvailableDay } from "../server/gscIngest.mjs";
import { createGscApi } from "../server/gscApi.mjs";
import { prunePurgeCopies } from "../server/gscBackup.mjs";
import { retireTrackAll } from "../server/gscTrackAllRetire.mjs";
import { createAutoSync } from "../server/gscAutoSync.mjs";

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

// 1. HARD RULE: Google not connected → the fetcher asks Google for nothing and writes nothing.
{
  const SITE = "https://blocked.example/";
  store.setTracked(SITE, true);
  let calls = 0;
  const q = async () => {
    calls++;
    return [];
  };
  let connected = false;
  const ing = createGscIngest({ store, query: q, listSites: async () => [SITE], pauseMs: 0, log: quiet, canSync: async () => (connected ? { ok: true } : { ok: false, reason: "Google Search Console is not connected" }) });
  await ing.runAll();
  await ing.refresh(SITE);
  assert.equal(calls, 0, "no request to Google while not connected");
  assert.equal(store.coverage(SITE).daysFetched, 0, "nothing written");
  assert.match(ing.status().blocked, /not connected/);
  connected = true;
  await ing.refresh(SITE);
  assert.ok(calls > 0, "connected: it syncs");
  assert.equal(ing.status().blocked, null);
  store.setTracked(SITE, false);
  ok("hard rule: not connected → no request, no write, status says why; connected → syncs");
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

// 3. The routes: a sync needs Google connected, and only the user's sync tracks a client.
{
  const sendJson = (r, code, body) => {
    r.code = code;
    r.body = body;
  };
  const refreshed = [];
  const ingest = { refresh: (u) => refreshed.push(u), status: () => ({ running: false, sites: {} }) };
  clients = [
    { clientId: "g", name: "Golf", gscProperty: "https://golf.example/" },
    { clientId: "h", name: "Hotel", gscProperty: "https://hotel.example/" },
  ];
  let connected = false;
  const api = createGscApi({ store, ingest, getClients, sendJson, canSync: async () => (connected ? { ok: true } : { ok: false, reason: "Google Search Console is not connected" }) });
  const call = async (method, u) => {
    const r = {};
    await api.handle({ method }, r, new URL(u, "http://x"));
    return r;
  };
  const before = store.trackedSites().length;
  let r = await call("POST", "/api/gsc/refresh?client=Golf");
  assert.equal(r.code, 409);
  assert.equal(r.body.code, "gsc-not-connected");
  assert.match(r.body.message, /Imports/);
  r = await call("POST", "/api/gsc/track?client=Golf&on=1");
  assert.equal(r.code, 409);
  assert.equal(store.trackedSites().length, before, "not tracked while not connected");
  assert.deepEqual(refreshed, []);

  r = await call("POST", "/api/gsc/track-all?on=1&confirm=track-all");
  assert.notEqual(r.code, 200, "track-all is gone");
  assert.ok(!store.trackedSites().includes("https://hotel.example/"));

  connected = true;
  r = await call("POST", "/api/gsc/refresh?client=Golf");
  assert.equal(r.code, 202);
  assert.deepEqual(refreshed, ["https://golf.example/"]);
  assert.ok(store.trackedSites().includes("https://golf.example/"), "the user's sync tracks it");
  assert.ok(!store.trackedSites().includes("https://hotel.example/"), "and only that client");

  r = await call("GET", "/api/gsc/status");
  assert.equal(r.body.properties["https://golf.example/"].backfill.complete, false);
  assert.equal(r.body.trackAll, undefined);
  assert.deepEqual(r.body.google, { connected: true, reason: null });
  connected = false;
  r = await call("GET", "/api/gsc/status");
  assert.equal(r.body.google.connected, false, "status says when nothing can sync");
  ok("routes: sync refused (409) and nothing tracked while not connected; track-all gone; only the synced client is tracked");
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

// 4b. Orphan-removal copies are counted apart from client-delete copies; stale .partial files go after a day.
{
  const b = path.join(dir, "backups-b");
  fs.mkdirSync(b);
  const now = Date.now();
  const mk = (name, ageDays) => {
    const f = path.join(b, name);
    fs.writeFileSync(f, "x");
    fs.utimesSync(f, (now - ageDays * 86_400_000) / 1000, (now - ageDays * 86_400_000) / 1000);
  };
  mk("purge-client-a-2026.sqlite", 10); // a client delete still inside its undo window
  for (let i = 0; i < 6; i++) mk(`purge-orphan-o${i}-2026.sqlite`, i * 0.1); // a burst of orphan removals, all newer
  mk("gsc-2026-10-01.sqlite.partial", 2); // left by a restart
  mk("gsc-2026-10-02.sqlite.partial", 0); // a copy being made now
  await prunePurgeCopies(b, { now, log: quiet });
  const left = fs.readdirSync(b);
  assert.ok(left.includes("purge-client-a-2026.sqlite"), "the client delete's copy stays");
  assert.equal(left.filter((n) => n.startsWith("purge-orphan-")).length, 5, "orphan copies: newest 5");
  assert.ok(!left.includes("purge-orphan-o5-2026.sqlite"));
  assert.ok(!left.includes("gsc-2026-10-01.sqlite.partial"), "a day-old partial copy is removed");
  assert.ok(left.includes("gsc-2026-10-02.sqlite.partial"), "one being written now is left alone");
  ok("orphan copies never push out a client delete's copy; stale partial copies are removed");
}

// 5. Retiring "track all": exactly what it added stops syncing; the user's own stay; data kept; once.
{
  const T = Date.parse("2026-09-29T20:59:00Z");
  const rows = new Map([
    ["https://nvs.example/", T - 3 * 86_400_000], // synced by the user, days before
    ["https://sfsc.example/", T - 86_400_000],
    ["https://a.example/", T + 3], // the switch's own, in one request
    ["https://b.example/", T + 9],
    ["https://c.example/", T + 40],
    ["https://fd.example/", T + 2 * 3_600_000], // synced by the user on Imports, after
  ]);
  const fake = {
    trackedRows: () => [...rows].map(([url, since]) => ({ url, since })),
    setTracked: (url, on) => (on ? rows.set(url, Date.now()) : rows.delete(url)),
  };
  const f = path.join(dir, "track-all-retire.json");
  fs.writeFileSync(f, JSON.stringify({ on: true, since: new Date(T).toISOString(), optedOut: [] }));
  const gone = retireTrackAll(f, fake, quiet);
  assert.deepEqual(gone.sort(), ["https://a.example/", "https://b.example/", "https://c.example/"]);
  assert.deepEqual([...rows.keys()].sort(), ["https://fd.example/", "https://nvs.example/", "https://sfsc.example/"]);
  assert.ok(!fs.existsSync(f) && fs.existsSync(`${f}.retired`), "renamed so it runs once");
  assert.equal(retireTrackAll(f, fake, quiet), null, "second boot: nothing to do");
  ok("track-all retired: only its own 3 stop; the user's syncs before and after stay; runs once");
}

// 6. A client the user connected syncs in the background; a client not connected is never touched; no Google, nothing.
{
  const rows = new Set(["https://nvs.example/"]);
  const fake = { trackedSites: () => [...rows], setTracked: (u, on) => (on ? rows.add(u) : rows.delete(u)) };
  let reg = [
    { name: "NVS", gscProperty: "https://nvs.example/" },
    { name: "New", gscProperty: "sc-domain:new.example" },
    { name: "Unconnected", gscProperty: null },
  ];
  const refreshed = [];
  let connected = false;
  const auto = createAutoSync({ store: fake, getClients: async () => reg, canSync: async () => (connected ? { ok: true } : { ok: false, reason: "not connected" }), ingest: { refresh: (u) => refreshed.push(u) }, log: quiet });
  let r = await auto.tick();
  assert.equal(r.blocked, "not connected");
  assert.deepEqual([...rows], ["https://nvs.example/"], "Google not connected: nothing starts");
  connected = true;
  r = await auto.tick();
  assert.deepEqual(r.started, ["sc-domain:new.example"]);
  assert.deepEqual(refreshed, ["sc-domain:new.example"], "queued with the fetcher");
  assert.equal([...rows].length, 2, "the unconnected client is never tracked");
  r = await auto.tick();
  assert.deepEqual(r.started, [], "nothing twice");
  reg = [...reg, { name: "Later", gscProperty: "https://later.example/" }];
  r = await auto.tick();
  assert.deepEqual(r.started, ["https://later.example/"], "a client connected later is picked up");
  ok("background sync: only connected clients, each once, a later one too; nothing while Google is not connected");
}

// 7. Connecting through the MCP's route: a preview that changes nothing, then only with confirm = the property.
{
  const sendJson = (r, code, body) => Object.assign(r, { code, body });
  let reg = [
    { clientId: "fd", projectId: "p-fd", name: "FD Window Tint", gscProperty: null },
    { clientId: "nvs", projectId: "p-nvs", name: "NVS", gscProperty: "https://nvs.example/" },
  ];
  const props = [
    { siteUrl: "https://www.fd.example/", permissionLevel: "siteFullUser" },
    { siteUrl: "https://nvs.example/", permissionLevel: "siteOwner" },
    { siteUrl: "sc-domain:locked.example", permissionLevel: "siteUnverifiedUser" },
  ];
  let connected = true;
  const set = [];
  const refreshed = [];
  const api = createGscApi({
    store,
    ingest: { refresh: (u) => refreshed.push(u), status: () => ({ running: false, sites: {} }) },
    getClients: async () => reg,
    sendJson,
    canSync: async () => (connected ? { ok: true } : { ok: false, reason: "Google Search Console is not connected" }),
    listGoogleProperties: async () => props,
    setClientProperty: async (id, prop) => {
      set.push([id, prop]);
      reg = reg.map((c) => (c.clientId === id ? { ...c, gscProperty: prop } : c));
    },
  });
  const call = async (method, u) => {
    const r = {};
    await api.handle({ method }, r, new URL(u, "http://x"));
    return r;
  };
  let r = await call("GET", "/api/gsc/google-properties");
  assert.deepEqual(r.body.properties.map((x) => [x.property, x.client]), [["https://www.fd.example/", null], ["https://nvs.example/", "NVS"], ["sc-domain:locked.example", null]]);
  r = await call("GET", "/api/gsc/connect?client=p-fd&property=https://www.fd.example/");
  assert.equal(r.body.ok, true);
  assert.equal(r.body.preview.inGoogleAccount, true);
  assert.deepEqual(set, [], "a preview changes nothing");
  r = await call("POST", "/api/gsc/connect?client=p-fd&property=https://www.fd.example/");
  assert.equal(r.code, 400, "no confirm, no connect");
  r = await call("POST", "/api/gsc/connect?client=p-fd&property=https://www.fd.example/&confirm=https://www.other.example/");
  assert.equal(r.code, 400, "confirm must repeat the property");
  r = await call("POST", "/api/gsc/connect?client=p-fd&property=https://nvs.example/&confirm=https://nvs.example/");
  assert.equal(r.body.code, "property-in-use", "another client's property");
  r = await call("POST", "/api/gsc/connect?client=p-fd&property=sc-domain:locked.example&confirm=sc-domain:locked.example");
  assert.equal(r.body.code, "not-in-google-account");
  connected = false;
  r = await call("POST", "/api/gsc/connect?client=p-fd&property=https://www.fd.example/&confirm=https://www.fd.example/");
  assert.equal(r.body.code, "gsc-not-connected");
  assert.deepEqual(set, [], "nothing set by any refused call");
  connected = true;
  r = await call("POST", "/api/gsc/connect?client=p-fd&property=https://www.fd.example/&confirm=https://www.fd.example/");
  assert.equal(r.code, 200);
  assert.deepEqual(set, [["fd", "https://www.fd.example/"]]);
  assert.deepEqual(refreshed, ["https://www.fd.example/"], "connected: it syncs");
  ok("connect route: preview changes nothing; needs confirm = the property; refuses in-use, unreadable, and no Google; then connects and syncs");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("gsc_sync_rules_check: passed");
