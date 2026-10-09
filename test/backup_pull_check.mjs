// The Mac's weekly pull (tools/backup-pull/pull.mjs): newest set + every first-of-the-month set + archives, each checked against its
// manifest, read-only against R2, old local sets trimmed to the newest 8 + monthlies. Run: node test/backup_pull_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createOffsiteBackup } from "../server/offsiteBackup.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
const creds = { bucket: "ranklens-backups", accessKeyId: "read-key", secretAccessKey: "read-secret" };
const fake = await startFakeR2(creds);
const methods = new Set();
fake.faults.failWhen = (method) => (methods.add(method), false);
const quiet = { log() {}, warn() {} };
const src = path.join(dir, "clients.json");
fs.writeFileSync(src, JSON.stringify([{ clientId: "c1" }]));
let clock = new Date("2026-08-25T08:00:00Z");
const job = createOffsiteBackup({ config: { ok: true, ...creds, accountId: "x", endpoint: fake.endpoint, capBytes: 5e9 }, stateFile: path.join(dir, "state.json"), sources: async () => ({ files: [{ name: "clients.json", path: src }] }), now: () => clock, log: quiet });
for (let i = 0; i < 20; i++) {
  assert.equal((await job.runOnce()).ok, true);
  clock = new Date(clock.getTime() + 86400e3);
}
fake.objects.set("archive/old-client/2026-09-01.tar.gz", { body: Buffer.from("tar bytes"), meta: {}, lastModified: Date.now() });
methods.clear();

const dest = path.join(dir, "mac");
const env = { ...process.env, RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", RANKLENS_R2_ACCESS_KEY_ID: creds.accessKeyId, RANKLENS_R2_SECRET_ACCESS_KEY: creds.secretAccessKey, RANKLENS_R2_BUCKET: creds.bucket, RANKLENS_R2_ENDPOINT: fake.endpoint };
// Asynchronous: the fake R2 lives in THIS process, so a blocking spawn would starve it.
const exec = (args, e) =>
  new Promise((resolve) => {
    const c = spawn(process.execPath, ["tools/backup-pull/pull.mjs", ...args], { env: e });
    let stdout = "";
    let stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("close", (status) => resolve({ status, stdout, stderr }));
  });
const run = (...a) => exec(["--dir", dest, ...a], env);
let passed = 0;
const ok = (n) => (passed++, console.log(`  ✓ ${n}`));

{
  const r = await run("--dry-run");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /pulling set 2026-09-13/);
  assert.ok(!fs.existsSync(path.join(dest, "sets")), "a dry run downloads nothing");
  ok("dry run says what it would pull and downloads nothing");
}
{
  const r = await run();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const sets = fs.readdirSync(path.join(dest, "sets")).sort();
  assert.ok(sets.includes("2026-09-13"), "the newest set");
  assert.ok(sets.includes("2026-09-01"), "the first set of September");
  assert.ok(sets.includes("2026-08-25"), "and of August (the first R2 holds)");
  assert.ok(fs.existsSync(path.join(dest, "sets", "2026-09-13", "manifest.json")));
  const gz = fs.readFileSync(path.join(dest, "sets", "2026-09-13", "clients.json.gz"));
  assert.equal(JSON.parse(zlib.gunzipSync(gz))[0].clientId, "c1");
  assert.equal(fs.readFileSync(path.join(dest, "archive", "old-client", "2026-09-01.tar.gz"), "utf8"), "tar bytes", "archives come too");
  assert.deepEqual([...methods].filter((m) => !["GET", "HEAD"].includes(m)), [], `read-only: only ${[...methods]} were used`);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dest, "state.json"), "utf8")).newestSet === "2026-09-13");
  ok("pulls the newest set, the first set of each month and the archives; every file matches its manifest; only GET/LIST requests");

  const again = await run();
  assert.equal(again.status, 0);
  assert.match(again.stdout, /0 item\(s\) pulled/);
  ok("a second run pulls nothing new");
}
{
  // Local retention: 12 old local sets are trimmed to the newest 8 plus monthlies; nothing is touched in R2.
  for (let d = 1; d <= 12; d++) fs.mkdirSync(path.join(dest, "sets", `2026-07-${String(d).padStart(2, "0")}`), { recursive: true });
  const before = fake.objects.size;
  const r = await run();
  assert.equal(r.status, 0, r.stderr);
  const left = fs.readdirSync(path.join(dest, "sets")).filter((d) => d.startsWith("2026-07"));
  assert.deepEqual(left, ["2026-07-01", "2026-07-08", "2026-07-09", "2026-07-10", "2026-07-11", "2026-07-12"], "July's first set and the newest 8 overall (the last 5 of July + the 3 pulled) stay; 07-02…07-07 go");
  assert.equal(fake.objects.size, before, "R2 is untouched");
  ok("old local sets are trimmed to the newest 8 and the monthlies; R2 is untouched");
}
{
  // A set that does not match its manifest is deleted and the run fails.
  const m = JSON.parse(fake.objects.get("sets/2026-09-13/manifest.json").body);
  m.files[0].sha256 = "0".repeat(64);
  fake.objects.set("sets/2026-09-14/manifest.json", { ...fake.objects.get("sets/2026-09-13/manifest.json"), body: Buffer.from(JSON.stringify({ ...m, date: "2026-09-14", files: m.files.map((f) => ({ ...f, key: f.key.replace("09-13", "09-14") })) })) });
  fake.objects.set("sets/2026-09-14/clients.json.gz", fake.objects.get("sets/2026-09-13/clients.json.gz"));
  const r = await run();
  assert.notEqual(r.status, 0, "fails");
  assert.ok(!fs.existsSync(path.join(dest, "sets", "2026-09-14")), "nothing half-pulled is left");
  ok("a set that does not match its manifest fails the run and leaves nothing behind");
}
{
  const r = await exec(["--dir", dest], { ...process.env, RANKLENS_R2_ACCOUNT_ID: "", RANKLENS_R2_ACCESS_KEY_ID: "", RANKLENS_R2_SECRET_ACCESS_KEY: "" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Not set up/);
  ok("without settings it says what is missing");
}
await fake.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`backup_pull_check: ${passed} passed`);
process.exit(0);
