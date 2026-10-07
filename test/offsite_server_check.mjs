// The off-server backup through the real server process: its routes, its
// sources (today's local GSC backup, the vault, the activity log, the client
// registry — never a token), against a fake R2 on a throwaway state directory.
// Run: node test/offsite_server_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../server/auth.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const creds = { bucket: "ranklens-backups", accessKeyId: "e2e-key", secretAccessKey: "e2e-secret" };
const fake = await startFakeR2(creds);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-offsite-e2e-"));
const vaultDir = path.join(stateDir, "vault");
const dataDir = path.join(stateDir, "companion");
fs.mkdirSync(vaultDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(vaultDir, "ranklens-vault.json"), JSON.stringify({ version: 1, tables: { project: [{ id: "p1", name: "Throwaway" }] } }));
fs.writeFileSync(path.join(dataDir, "clients.json"), JSON.stringify([{ clientId: "c1", name: "Throwaway" }]));
fs.writeFileSync(path.join(dataDir, "gsc-token.json"), JSON.stringify({ refresh_token: "must-never-leave" }));

const PASSWORD = "offsite e2e";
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
    RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    RANKLENS_R2_ACCESS_KEY_ID: creds.accessKeyId,
    RANKLENS_R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
    RANKLENS_R2_BUCKET: creds.bucket,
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
  assert.match(log, /offsite\s+R2 bucket ranklens-backups, capped at 5 GB/);

  const res = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD, next: "/" }),
    redirect: "manual",
  });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  const H = { cookie, "sec-fetch-site": "same-origin" };

  assert.equal((await fetch(`${base}/api/backup/offsite`)).status, 401, "signed out: 401");
  const s0 = await (await fetch(`${base}/api/backup/offsite`, { headers: H })).json();
  assert.equal(s0.configured, true);
  assert.equal(s0.lastSetDate, null);
  assert.equal(s0.capBytes, 5e9);
  for (const k of ["accessKeyId", "secretAccessKey", "accountId"]) assert.ok(!JSON.stringify(s0).includes(creds[k] ?? "0123456789abcdef"), `status never shows ${k}`);
  console.log("  ✓ status: on, 5 GB cap, no credentials in it");

  assert.equal((await fetch(`${base}/api/backup/offsite/run`, { method: "POST", headers: H })).status, 400, "run needs confirm");

  const waitIdle = async () => {
    for (let i = 0; i < 300; i++) {
      const s = await (await fetch(`${base}/api/backup/offsite`, { headers: H })).json();
      if (!s.running) return s;
      await sleep(100);
    }
    throw new Error("still running");
  };

  // No local GSC backup yet today: it waits rather than send a set without it.
  assert.equal((await fetch(`${base}/api/backup/offsite/run?confirm=run`, { method: "POST", headers: H })).status, 202);
  await sleep(200);
  const s1 = await waitIdle();
  assert.equal(s1.lastSetDate, null);
  assert.equal(fake.objects.size, 0, "nothing sent while waiting for the GSC backup");
  console.log("  ✓ waits for today's local GSC backup");

  // Today's local backup appears (as the daily job would make it).
  const today = new Date().toISOString().slice(0, 10);
  const gscBackup = path.join(stateDir, "gsc", "backups", `gsc-${today}.sqlite`);
  fs.mkdirSync(path.dirname(gscBackup), { recursive: true });
  const db = new DatabaseSync(gscBackup);
  db.exec("CREATE TABLE t (x TEXT); INSERT INTO t VALUES ('history Google no longer has')");
  db.close();

  assert.equal((await fetch(`${base}/api/backup/offsite/run?confirm=run`, { method: "POST", headers: H })).status, 202);
  await sleep(200);
  const s2 = await waitIdle();
  assert.equal(s2.last?.ok, true, JSON.stringify(s2.last));
  assert.equal(s2.lastSetDate, today);
  const keys = [...fake.objects.keys()].sort();
  assert.deepEqual(keys, [`sets/${today}/clients.json.gz`, `sets/${today}/gsc.sqlite.gz`, `sets/${today}/manifest.json`, `sets/${today}/reports.sqlite.gz`, `sets/${today}/vault.json.gz`]);
  for (const [k, o] of fake.objects) {
    const text = k.endsWith(".gz") ? zlib.gunzipSync(o.body).toString("latin1") : o.body.toString();
    assert.ok(!text.includes("must-never-leave"), `${k} holds no Google token`);
  }
  const restored = path.join(stateDir, "restored.sqlite");
  fs.writeFileSync(restored, zlib.gunzipSync(fake.objects.get(`sets/${today}/gsc.sqlite.gz`).body));
  const back = new DatabaseSync(restored, { readOnly: true });
  assert.equal(back.prepare("SELECT x FROM t").get().x, "history Google no longer has");
  back.close();
  // The stored client reports are in the set too (approved ones can't be rebuilt the same): the copy opens as a real reports store.
  const reportsCopy = path.join(stateDir, "restored-reports.sqlite");
  fs.writeFileSync(reportsCopy, zlib.gunzipSync(fake.objects.get(`sets/${today}/reports.sqlite.gz`).body));
  const rb = new DatabaseSync(reportsCopy, { readOnly: true });
  assert.ok(rb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'client_report'").get(), "the reports copy has its table");
  rb.close();
  console.log(`  ✓ set ${today} in R2: GSC backup, vault, registry (no token), reports; the GSC copy opens and reads`);

  const v = await (await fetch(`${base}/api/backup/offsite/verify?date=latest`, { method: "POST", headers: H })).json();
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal((await fetch(`${base}/api/backup/offsite/verify?date=2001-01-01`, { method: "POST", headers: H })).status, 404);
  console.log("  ✓ verify over HTTP: every file matches");

  assert.equal((await fetch(`${base}/api/backup/offsite/run?confirm=run`, { method: "POST", headers: { cookie, "sec-fetch-site": "cross-site" } })).status, 403, "cross-site POST refused");
  console.log("  ✓ cross-site run refused");
  console.log("offsite_server_check: passed");
} catch (e) {
  console.error(log);
  throw e;
} finally {
  child.kill();
  await fake.close();
  fs.rmSync(stateDir, { recursive: true, force: true });
}
