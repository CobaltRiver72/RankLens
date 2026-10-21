// GA4 history is backed up twice: the daily local copy (seven kept) and the offsite R2 set, and the set's copy is read back by the restore test.
// A real server on a throwaway state directory with a fake R2.
// Run: node test/ga4_backup_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../server/auth.mjs";
import { openGa4Store, toDay } from "../server/ga4Store.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const creds = { bucket: "ranklens-backups", accessKeyId: "e2e-key", secretAccessKey: "e2e-secret" };
const fake = await startFakeR2(creds);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-ga4-backup-"));
const vaultDir = path.join(stateDir, "vault");
const dataDir = path.join(stateDir, "companion");
fs.mkdirSync(vaultDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(vaultDir, "ranklens-vault.json"), JSON.stringify({ project: [{ id: "p1", name: "Precision", ga4: { propertyId: "111" } }] }));
fs.writeFileSync(path.join(dataDir, "clients.json"), JSON.stringify([]));

// Seed a real GA4 store: three days of one client.
{
  const o = await openGa4Store(path.join(stateDir, "ga4", "ga4.sqlite"));
  assert.ok(o.ok);
  const day = toDay("2026-03-01");
  o.store.upsertClient("p1", { propertyId: "111", name: "Precision", timeZone: "America/New_York", hosts: ["precisionx.com"], createdDay: day });
  o.store.replaceDays("p1", day, day + 2, { traffic: [0, 1, 2].map((i) => ({ day: day + i, page: "precisionx.com/ppf", source: "google", medium: "organic", device: "mobile", sessions: 10 + i, engaged: 5, engSec: 100, keyEvents: 1 })) }, null, day + 2);
  o.store.close();
}
// Eight old local copies: the oldest go, seven stay (with today's).
const bdir = path.join(stateDir, "ga4", "backups");
fs.mkdirSync(bdir, { recursive: true });
for (let i = 1; i <= 8; i++) fs.writeFileSync(path.join(bdir, `ga4-2026-01-0${i}.sqlite`), "old");

const PASSWORD = "ga4 backup";
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [path.resolve("server/index.mjs")], {
  env: {
    ...process.env,
    PORT: String(port),
    RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
    RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
    RANKLENS_STATE_DIR: stateDir,
    RANKLENS_VAULT_DIR: vaultDir,
    RANKLENS_DATA_DIR: dataDir,
    PUBLIC_BASE_URL: "",
    RANKLENS_TRUSTED_PROXIES: "0",
    RANKLENS_GSC_INGEST: "0",
    RANKLENS_GA4_INGEST: "0",
    RANKLENS_GA4_BACKUP_DELAY_MS: "300",
    RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    RANKLENS_R2_ACCESS_KEY_ID: creds.accessKeyId,
    RANKLENS_R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
    RANKLENS_R2_BUCKET: creds.bucket,
    RANKLENS_R2_FILES_BUCKET: creds.bucket,
    RANKLENS_R2_ENDPOINT: fake.endpoint,
    RANKLENS_R2_READ_MBPS: "50",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
child.stdout.on("data", (c) => (log += c));
child.stderr.on("data", (c) => (log += c));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (let i = 0; ; i++) {
    if (i > 150) throw new Error(`server did not start:\n${log}`);
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const today = new Date().toISOString().slice(0, 10);

  // 1. the daily local copy: made, verified (opens, has the data), the oldest dropped, seven kept
  const local = path.join(bdir, `ga4-${today}.sqlite`);
  for (let i = 0; i < 100 && !fs.existsSync(local); i++) await sleep(100);
  assert.ok(fs.existsSync(local), `no local copy:\n${log}`);
  await sleep(300);
  const copy = new DatabaseSync(local, { readOnly: true });
  assert.equal(copy.prepare("SELECT SUM(sessions) n FROM d_traffic").get().n, 33);
  assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  copy.close();
  const kept = fs.readdirSync(bdir).filter((n) => /^ga4-\d{4}-\d{2}-\d{2}\.sqlite$/.test(n)).sort();
  assert.equal(kept.length, 7, kept.join(","));
  assert.equal(kept.at(-1), `ga4-${today}.sqlite`);
  assert.ok(!kept.includes("ga4-2026-01-01.sqlite") && !kept.includes("ga4-2026-01-02.sqlite"), "the oldest were dropped");
  console.log("  ✓ daily local copy: verified, seven kept, oldest dropped");

  // 2. the offsite set carries ga4.sqlite.gz, with its integrity check, and the restore test reads it back
  const res = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  const H = { cookie, "sec-fetch-site": "same-origin" };
  // the GSC copy the set waits for
  const gscBackup = path.join(stateDir, "gsc", "backups", `gsc-${today}.sqlite`);
  fs.mkdirSync(path.dirname(gscBackup), { recursive: true });
  const g = new DatabaseSync(gscBackup);
  g.exec("CREATE TABLE t (x TEXT)");
  g.close();
  assert.equal((await fetch(`${base}/api/backup/offsite/run?confirm=run`, { method: "POST", headers: H })).status, 202);
  let s;
  for (let i = 0; i < 300; i++) {
    await sleep(100);
    s = await (await fetch(`${base}/api/backup/offsite`, { headers: H })).json();
    if (!s.running && s.lastSetDate) break;
  }
  assert.equal(s.last?.ok, true, JSON.stringify(s.last));
  const key = `sets/${today}/ga4.sqlite.gz`;
  assert.ok(fake.objects.has(key), [...fake.objects.keys()].join(","));
  const manifest = JSON.parse(fake.objects.get(`sets/${today}/manifest.json`).body);
  const f = manifest.files.find((x) => x.name === "ga4.sqlite");
  assert.equal(f.integrity, "ok");
  assert.equal(f.tables.d_traffic, 3, "its row counts are in the manifest");
  assert.equal(manifest.problems, undefined, JSON.stringify(manifest.problems));
  const restored = path.join(stateDir, "restored-ga4.sqlite");
  fs.writeFileSync(restored, zlib.gunzipSync(fake.objects.get(key).body));
  const back = new DatabaseSync(restored, { readOnly: true });
  assert.equal(back.prepare("SELECT SUM(sessions) n FROM d_traffic").get().n, 33);
  back.close();
  console.log("  ✓ offsite set holds ga4.sqlite.gz: integrity ok, row counts in the manifest, the copy opens and reads");

  assert.equal((await fetch(`${base}/api/backup/offsite/restore-test?confirm=run`, { method: "POST", headers: H })).status, 202);
  let t;
  for (let i = 0; i < 300; i++) {
    await sleep(100);
    t = await (await fetch(`${base}/api/backup/offsite`, { headers: H })).json();
    if (t.restoreTest && !t.restoreRunning) break;
  }
  assert.equal(t.restoreTest?.ok, true, JSON.stringify(t.restoreTest));
  assert.ok(JSON.stringify(t.restoreTest).includes("ga4.sqlite"), "the restore test read ga4.sqlite");
  console.log("  ✓ restore test brought the set back, opened ga4.sqlite and matched its counts");
  console.log("ga4_backup_check: passed");
} catch (e) {
  console.error(log);
  throw e;
} finally {
  child.kill();
  await fake.close?.();
  fs.rmSync(stateDir, { recursive: true, force: true });
}
