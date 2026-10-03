// Stored Search Console history that no client uses (GET/DELETE /api/gsc/orphans): the admin action for
// the orphaned cornerstonetint.com data. It must be hard to do by accident: the confirm repeats the property,
// a whole-store backup comes first, and it refuses anything a client uses or that is still being synced.
// Run: node test/gsc_orphans_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { createGscApi } from "../server/gscApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsc-orphans-"));
const backupDir = path.join(dir, "backups");
const { store } = await openGscStore(path.join(dir, "gsc.sqlite"));
const from = toDay("2026-07-01");
const to = toDay("2026-07-20");
const fill = (site, tracked = false) => {
  const total = [];
  for (let d = from; d <= to; d++) total.push({ day: d, keys: [], clicks: 5, impressions: 100, position: 5 });
  store.replaceDays(site, from, to, { total }, () => true);
  if (tracked) store.setTracked(site, true);
};
const USED = "sc-domain:used.example";
const ORPHAN = "sc-domain:cornerstonetint.com";
const SYNCING = "sc-domain:still-syncing.example";
const CONNECTED_DURING_BACKUP = "sc-domain:connected-during-backup.example";
const BUSY = "sc-domain:busy.example";
fill(USED, true);
fill(ORPHAN);
fill(SYNCING, true);
const clients = [{ clientId: "used", projectId: "p-used", name: "Used Co", gscProperty: USED }];
const sendJson = (res, code, body) => Object.assign(res, { code, body });
const api = createGscApi({ store, ingest: { status: () => ({ running: false, sites: {} }) }, getClients: async () => clients, sendJson, backupDir });
const call = async (method, query = "") => {
  const res = {};
  const handled = await api.handle({ method }, res, new URL(`http://x/api/gsc/orphans${query}`));
  assert.equal(handled, true);
  return res;
};

// listing
{
  const r = await call("GET");
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.orphans.map((o) => o.property).sort(), [ORPHAN, SYNCING].sort(), "stored properties no client points at");
  assert.equal(r.body.orphans.find((o) => o.property === ORPHAN).tracked, false);
  assert.equal(r.body.orphans.find((o) => o.property === ORPHAN).stored.daysWithData, 20);
  ok("lists stored properties that no client uses, and whether each is still synced");
}

// refusals: nothing happens
{
  assert.equal((await call("DELETE")).body.code, "confirm-required");
  assert.equal((await call("DELETE", `?property=${encodeURIComponent(ORPHAN)}`)).body.code, "confirm-required", "no confirm");
  assert.equal((await call("DELETE", `?property=${encodeURIComponent(ORPHAN)}&confirm=sc-domain:other.example`)).body.code, "confirm-required", "confirm must repeat the property");
  const used = await call("DELETE", `?property=${encodeURIComponent(USED)}&confirm=${encodeURIComponent(USED)}`);
  assert.equal(used.code, 409);
  assert.equal(used.body.code, "in-use", "a client's property is never removed here");
  assert.match(used.body.message, /Used Co/);
  const syncing = await call("DELETE", `?property=${encodeURIComponent(SYNCING)}&confirm=${encodeURIComponent(SYNCING)}`);
  assert.equal(syncing.code, 409);
  assert.equal(syncing.body.code, "tracked");
  const none = await call("DELETE", `?property=${encodeURIComponent("sc-domain:nothing.example")}&confirm=${encodeURIComponent("sc-domain:nothing.example")}`);
  assert.equal(none.code, 404);
  assert.deepEqual(store.storedSites().sort(), [ORPHAN, SYNCING, USED].sort(), "every refusal left everything in place");
  assert.equal(fs.existsSync(backupDir), false, "and took no backup");
  ok("refused without the exact confirm, for a client's property, for one still being synced, or for one that isn't stored");
}

// No client list on the server (never pushed, or unreadable) makes every property look orphaned:
// nothing is listed and nothing is deleted.
{
  const emptyApi = createGscApi({ store, ingest: { status: () => ({ running: false, sites: {} }) }, getClients: async () => [], sendJson, backupDir });
  const listed = {};
  await emptyApi.handle({ method: "GET" }, listed, new URL("http://x/api/gsc/orphans"));
  assert.equal(listed.code, 200);
  assert.deepEqual(listed.body.orphans, [], "nothing offered without a client list");
  const del = {};
  await emptyApi.handle({ method: "DELETE" }, del, new URL(`http://x/api/gsc/orphans?property=${encodeURIComponent(ORPHAN)}&confirm=${encodeURIComponent(ORPHAN)}`));
  assert.equal(del.code, 409);
  assert.equal(del.body.code, "no-client-list");
  assert.ok(store.storedSites().includes(ORPHAN), "the history stays");
  ok("an empty client list lists nothing and deletes nothing");
}

// A property can become used while the paced whole-store backup is being made.
// The route must re-read registry and tracking state after the backup and refuse.
{
  fill(CONNECTED_DURING_BACKUP);
  let reads = 0;
  const raceApi = createGscApi({
    store,
    ingest: { status: () => ({ running: false, sites: {} }) },
    getClients: async () => ++reads === 1 ? clients : [{ clientId: "late", projectId: "late", name: "Late Client", gscProperty: CONNECTED_DURING_BACKUP }],
    sendJson,
    backupDir,
  });
  const res = {};
  await raceApi.handle(
    { method: "DELETE" },
    res,
    new URL(`http://x/api/gsc/orphans?property=${encodeURIComponent(CONNECTED_DURING_BACKUP)}&confirm=${encodeURIComponent(CONNECTED_DURING_BACKUP)}`),
  );
  assert.equal(res.code, 409);
  assert.equal(res.body.code, "in-use", "a property connected during backup is no longer eligible");
  assert.ok(store.storedSites().includes(CONNECTED_DURING_BACKUP), "the late-connected property's history remains");
  ok("rechecks registry usage after backup and refuses a property connected during the backup");
}

// A connect/track route arriving while the delete is checking its registry must
// see the per-property lock before it can mark the property as syncing.
{
  fill(BUSY);
  let releaseClients;
  const clientsGate = new Promise((resolve) => { releaseClients = resolve; });
  let firstRead = true;
  const busyClient = { clientId: "busy", projectId: "busy", name: "Busy Client", gscProperty: BUSY };
  const lockApi = createGscApi({
    store,
    ingest: { status: () => ({ running: false, sites: {} }) },
    getClients: async () => {
      if (firstRead) { firstRead = false; return clientsGate; }
      return [busyClient];
    },
    canSync: async () => ({ ok: true }),
    sendJson,
    backupDir,
  });
  const deleteResponse = {};
  const deleting = lockApi.handle(
    { method: "DELETE" },
    deleteResponse,
    new URL(`http://x/api/gsc/orphans?property=${encodeURIComponent(BUSY)}&confirm=${encodeURIComponent(BUSY)}`),
  );
  await Promise.resolve(); // DELETE has reserved the property before awaiting the client list.
  const trackResponse = {};
  await lockApi.handle({ method: "POST" }, trackResponse, new URL("http://x/api/gsc/track?client=busy&on=1"));
  assert.equal(trackResponse.code, 409);
  assert.equal(trackResponse.body.code, "property-busy");
  assert.ok(!store.trackedSites().includes(BUSY), "the competing request never starts a sync");
  releaseClients(clients);
  await deleting;
  assert.equal(deleteResponse.code, 409, "the final registry check notices the client");
  assert.ok(store.storedSites().includes(BUSY), "the property remains intact");
  ok("blocks a concurrent sync start while an orphan deletion is in progress");
}

// the delete: backup first, only that property
{
  const r = await call("DELETE", `?property=${encodeURIComponent(ORPHAN)}&confirm=${encodeURIComponent(ORPHAN)}`);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.property, ORPHAN);
  assert.ok(r.body.deletedDays >= 20);
  const backups = fs.readdirSync(backupDir);
  const orphanBackup = backups.find((f) => /^purge-orphan-sc-domain-cornerstonetint-com-.*\.sqlite$/.test(f));
  assert.ok(orphanBackup, "a whole-store copy, kept apart from the daily rotation");
  assert.ok(fs.statSync(path.join(backupDir, orphanBackup)).size > 0);
  assert.deepEqual(store.storedSites().sort(), [BUSY, CONNECTED_DURING_BACKUP, SYNCING, USED].sort(), "only that property went");
  assert.equal((await call("GET")).body.orphans.some((o) => o.property === ORPHAN), false);
  // the backup really holds it
  const { store: copy } = await openGscStore(path.join(backupDir, orphanBackup));
  assert.ok(copy.storedSites().includes(ORPHAN), "the history is in the backup, so the delete can be undone");
  copy.close();
  ok("a backup of the whole store first, then only that property is removed; the backup still holds it");
}

// no backup folder: no delete
{
  const noBackup = createGscApi({ store, ingest: { status: () => ({ running: false, sites: {} }) }, getClients: async () => clients, sendJson });
  fill("sc-domain:another-orphan.example");
  const res = {};
  await noBackup.handle({ method: "DELETE" }, res, new URL(`http://x/api/gsc/orphans?property=${encodeURIComponent("sc-domain:another-orphan.example")}&confirm=${encodeURIComponent("sc-domain:another-orphan.example")}`));
  assert.equal(res.code, 500);
  assert.equal(res.body.code, "no-backup-dir");
  assert.ok(store.storedSites().includes("sc-domain:another-orphan.example"), "no backup, no delete");
  ok("with no backup folder nothing is deleted");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("gsc orphans checks passed");
