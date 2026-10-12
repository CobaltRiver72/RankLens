// The off-server backup to Cloudflare R2 (server/offsiteBackup.mjs, r2Client.mjs),
// against an in-memory fake of R2's S3 API. Above all: the bucket never holds
// more than the cap, so the bill cannot leave the free tier.
// Run: node test/offsite_backup_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { signRequest, createR2Client, EMPTY_SHA256 } from "../server/r2Client.mjs";
import { createOffsiteBackup, r2ConfigFromEnv, planRetention, groupSets, MAX_CAP_BYTES } from "../server/offsiteBackup.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "offsite-"));
const quiet = { log() {}, warn() {} };
let passed = 0;
const ok = (name) => {
  passed++;
  console.log(`  ✓ ${name}`);
};

// 1. SigV4 matches AWS's published example (S3 docs, "GET Object").
{
  const h = signRequest({
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    headers: { range: "bytes=0-9" },
    payloadHash: EMPTY_SHA256,
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
    now: new Date("2013-05-24T00:00:00Z"),
  });
  assert.equal(
    h.Authorization,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  ok("SigV4 signature equals AWS's worked example");
}

// 2. Settings: RankLens's own bucket only, and the cap can never be raised past the free tier.
{
  const base = { RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", RANKLENS_R2_ACCESS_KEY_ID: "k", RANKLENS_R2_SECRET_ACCESS_KEY: "s" };
  assert.equal(r2ConfigFromEnv({}).ok, false);
  assert.match(r2ConfigFromEnv({}).reason, /RANKLENS_R2_ACCESS_KEY_ID/);
  const c = r2ConfigFromEnv(base);
  assert.equal(c.ok, true);
  assert.equal(c.bucket, "ranklens-backups");
  assert.equal(c.capBytes, 5e9, "5 GB: the files bucket has the other 4 of the free 10");
  assert.equal(r2ConfigFromEnv({ ...base, RANKLENS_R2_MAX_GB: "50" }).capBytes, MAX_CAP_BYTES, "cap clamped to 5.5 GB");
  assert.equal(r2ConfigFromEnv({ ...base, RANKLENS_R2_MAX_GB: "2" }).capBytes, 2e9);
  for (const other of ["cloudpush", "setup-kit-assets", "nvscustoms-media", "Ranklens"]) {
    const r = r2ConfigFromEnv({ ...base, RANKLENS_R2_BUCKET: other });
    assert.equal(r.ok, false, `${other} refused`);
    assert.match(r.reason, /not RankLens's/);
  }
  assert.equal(r2ConfigFromEnv({ ...base, RANKLENS_R2_ACCOUNT_ID: "nope" }).ok, false);
  assert.match(r2ConfigFromEnv({ ...base, RANKLENS_R2_ACCOUNT_ID: "nope" }).reason, /got 4 characters/);
  for (const pasted of ["https://0123456789ABCDEF0123456789abcdef.r2.cloudflarestorage.com", " 0123456789abcdef0123456789abcdef ", '"0123456789abcdef0123456789abcdef"', "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/ranklens-backups"]) {
    const r = r2ConfigFromEnv({ ...base, RANKLENS_R2_ACCOUNT_ID: pasted });
    assert.equal(r.accountId, "0123456789abcdef0123456789abcdef", `from ${pasted}`);
  }
  ok("only a ranklens* bucket is accepted; cap ≤ 5.5 GB whatever the env says");
}

// 3. Retention: 7 daily + 5 weekly + 13 monthly (the 1st of each), newest always kept.
{
  const dates = [];
  for (let i = 0; i < 700; i++) dates.push(new Date(Date.UTC(2025, 0, 1) + i * 86400e3).toISOString().slice(0, 10));
  const keep = planRetention(dates);
  const newest = dates.at(-1);
  assert.ok(keep.has(newest));
  for (const d of dates.slice(-7)) assert.ok(keep.has(d), `daily ${d}`);
  assert.ok(keep.size <= 25 && keep.size >= 18, `kept ${keep.size}`);
  const months = new Set([...keep].map((d) => d.slice(0, 7)));
  assert.ok(months.size >= 13, `${months.size} months represented`);
  assert.ok(keep.has("2025-12-01") && keep.has("2026-06-01"), "the 1st of a month is the monthly set");
  assert.ok(!keep.has("2025-01-01"), "older than 13 months is not kept by the monthly rule");
  assert.equal(planRetention([]).size, 0);
  assert.deepEqual([...planRetention(["2026-09-01"])], ["2026-09-01"]);
  ok(`retention keeps ${keep.size} of 700 daily sets (7 daily, 5 weekly, 13 monthly)`);
}

// --- the fake R2 -------------------------------------------------------------
const creds = { bucket: "ranklens-backups", accessKeyId: "test-key", secretAccessKey: "test-secret" };
const fake = await startFakeR2({ ...creds, pageSize: 3 });
const config = (capBytes = 8e9) => ({ ok: true, ...creds, accountId: "x", endpoint: fake.endpoint, capBytes });

// Source files: a GSC backup that compresses to more than one 16 MiB part, and small ones.
const gscFile = path.join(dir, "gsc.sqlite");
fs.writeFileSync(gscFile, Buffer.concat([randomBytes(20 * 1024 * 1024), Buffer.alloc(30 * 1024 * 1024, 7)]));
const vaultFile = path.join(dir, "ranklens-vault.json");
fs.writeFileSync(vaultFile, JSON.stringify({ tables: { project: Array.from({ length: 2000 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}` })) } }));
const clientsFile = path.join(dir, "clients.json");
fs.writeFileSync(clientsFile, JSON.stringify([{ clientId: "c1", name: "SFSC" }]));
const sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const sources = async () => ({
  files: [
    { name: "gsc.sqlite", path: gscFile },
    { name: "vault.json", path: vaultFile },
    { name: "activity.jsonl", path: path.join(dir, "missing.jsonl") }, // absent: skipped, not an error
    { name: "clients.json", path: clientsFile },
  ],
});
let clock = new Date("2026-09-29T08:00:00Z");
const now = () => clock;
const day = (n) => {
  clock = new Date(clock.getTime() + n * 86400e3);
};

// 4. A first set: multipart upload, manifest last, read back and checked.
{
  const stateFile = path.join(dir, "state1.json");
  const job = createOffsiteBackup({ config: config(), stateFile, sources, readMBps: 200, now, log: quiet });
  const r = await job.runOnce();
  assert.equal(r.ok, true, JSON.stringify(r));
  const keys = [...fake.objects.keys()].sort();
  assert.deepEqual(keys, ["sets/2026-09-29/clients.json.gz", "sets/2026-09-29/gsc.sqlite.gz", "sets/2026-09-29/manifest.json", "sets/2026-09-29/vault.json.gz"]);
  const manifest = JSON.parse(fake.objects.get("sets/2026-09-29/manifest.json").body);
  assert.equal(manifest.app, "ranklens");
  const g = manifest.files.find((f) => f.name === "gsc.sqlite");
  assert.equal(g.sha256, sha(gscFile));
  assert.equal(g.rawBytes, fs.statSync(gscFile).size);
  assert.ok(g.gzBytes > 16 * 1024 * 1024, "big enough to need parts");
  assert.equal(fake.uploads.size, 0, "no unfinished uploads left");
  assert.equal(fake.stats.badSignatures, 0);
  const st = job.status();
  assert.equal(st.lastSetDate, "2026-09-29");
  assert.equal(st.sets.length, 1);
  assert.equal(st.usedBytes, fake.stored());
  // Nothing secret in a set.
  for (const k of keys) assert.doesNotMatch(k, /token|secret/i);
  ok(`first set uploaded in parts (${Math.round(g.gzBytes / 1e6)} MB gz), manifest last, read back and matched`);

  // Same day again: nothing is sent at all.
  const before = fake.stats.requests;
  assert.equal((await job.runOnce()).skipped, "already-done");
  assert.equal(fake.stats.requests, before, "no request when today's set exists");
  ok("a second run the same day makes no request");

  // Verify reads it back without writing anything.
  const v = await job.verify("latest");
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal(v.files.length, 3);
  ok("verify: every file of the set matches its manifest");

  // Two runs at once share one upload.
  day(1);
  const [a, b] = await Promise.all([job.runOnce(), job.runOnce()]);
  assert.equal(a, b);
  assert.equal(groupSets([...fake.objects].map(([key, o]) => ({ key, size: o.body.length }))).sets.length, 2);
  ok("two runs at once share one upload");
}

// 5. Forty days: retention holds, and the bucket never passes the cap.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  fake.stats.maxStoredBytes = 0;
  clock = new Date("2026-08-01T08:00:00Z");
  // Cap: room for four sets. Room is made for 1.5× the last set's size (the
  // estimate's margin), so three stay: two old ones and the new one.
  const job0 = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "probe.json"), sources, readMBps: 200, now, log: quiet });
  await job0.runOnce();
  const one = fake.stored();
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  const cap = Math.floor(one * 4);
  fake.stats.maxStoredBytes = 0;
  const job = createOffsiteBackup({ config: config(cap), stateFile: path.join(dir, "state2.json"), sources, readMBps: 200, now, log: quiet });
  for (let i = 0; i < 40; i++) {
    const r = await job.runOnce();
    assert.equal(r.ok, true, `day ${i}: ${JSON.stringify(r)}`);
    assert.ok(fake.stored() <= cap, `day ${i}: ${fake.stored()} > cap ${cap}`);
    day(1);
  }
  assert.ok(fake.stats.maxStoredBytes <= cap, `peak ${fake.stats.maxStoredBytes} passed the cap ${cap} at some moment`);
  const { sets } = groupSets([...fake.objects].map(([key, o]) => ({ key, size: o.body.length })));
  assert.equal(sets.length, 3, `kept ${sets.length} sets under a 4-set cap`);
  assert.equal(sets.at(-1).date, "2026-09-09", "newest kept");
  ok(`40 days under a ${Math.round(cap / 1e6)} MB cap: never above it, even mid-upload (peak ${Math.round(fake.stats.maxStoredBytes / 1e6)} MB); oldest sets made room`);

  // With room to spare, retention (not the cap) decides.
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  clock = new Date("2026-03-01T08:00:00Z");
  const roomy = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "state3.json"), sources: async () => ({ files: [{ name: "clients.json", path: clientsFile }] }), readMBps: 200, now, log: quiet });
  for (let i = 0; i < 200; i++) {
    await roomy.runOnce();
    day(1);
  }
  const kept = groupSets([...fake.objects].map(([key, o]) => ({ key, size: o.body.length }))).sets.map((s) => s.date);
  const expected = [...planRetention(Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 2, 1) + i * 86400e3).toISOString().slice(0, 10)))].sort();
  assert.deepEqual(kept, expected);
  ok(`200 days with room: ${kept.length} sets kept, exactly the retention plan`);
}

// 6. A set that cannot fit is not uploaded, and nothing already there is lost.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  clock = new Date("2026-09-01T08:00:00Z");
  const small = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "state4.json"), sources: async () => ({ files: [{ name: "clients.json", path: clientsFile }] }), readMBps: 200, now, log: quiet });
  await small.runOnce();
  const existing = [...fake.objects.keys()];
  day(1);
  // The GSC file alone is ~50 MB raw; a 10 MB cap cannot hold it.
  const tight = createOffsiteBackup({ config: config(10e6), stateFile: path.join(dir, "state4.json"), sources, readMBps: 200, now, log: quiet });
  const r = await tight.runOnce();
  assert.equal(r.ok, false);
  assert.equal(r.code, "over-cap");
  assert.deepEqual([...fake.objects.keys()], existing, "the set already there is untouched");
  assert.equal(fake.uploads.size, 0);
  assert.ok(fake.stored() <= 10e6);
  assert.equal(tight.status().last.ok, false);
  ok("a copy too big for the cap is refused before anything is sent; the existing set stays");

  // An estimate that is too low (the last ratio was for tiny text): the upload stops part-way.
  day(1);
  const st = JSON.parse(fs.readFileSync(path.join(dir, "state4.json"), "utf8"));
  st.last = { ok: true, rawBytes: 100, gzBytes: 1 }; // pretend everything compresses 100x
  fs.writeFileSync(path.join(dir, "state4.json"), JSON.stringify(st));
  const fooled = createOffsiteBackup({ config: config(10e6), stateFile: path.join(dir, "state4.json"), sources, readMBps: 200, now, log: quiet });
  fake.stats.maxStoredBytes = 0;
  const r2 = await fooled.runOnce();
  assert.equal(r2.code, "over-cap", JSON.stringify(r2));
  assert.ok(fake.stats.maxStoredBytes <= 10e6, `peak ${fake.stats.maxStoredBytes}`);
  assert.deepEqual([...fake.objects.keys()], existing);
  assert.equal(fake.uploads.size, 0, "the parts sent were discarded");
  ok("a wrong estimate still cannot pass the cap: the upload stops at the part that would, parts discarded");
}

// 7. Failures leave nothing half-done.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  clock = new Date("2026-09-10T08:00:00Z");
  const stateFile = path.join(dir, "state5.json");
  const job = createOffsiteBackup({ config: config(), stateFile, sources, readMBps: 200, now, log: quiet });
  await job.runOnce();
  const good = [...fake.objects.keys()];
  day(1);
  fake.faults.failWhen = (method, url) => method === "PUT" && url.searchParams.get("partNumber") === "2";
  const r = await job.runOnce();
  assert.equal(r.ok, false);
  assert.equal(r.code, "upload-failed");
  assert.deepEqual([...fake.objects.keys()].sort(), good.sort(), "only yesterday's set remains");
  assert.equal(fake.uploads.size, 0);
  assert.equal(job.status().lastSetDate, "2026-09-10", "today not marked done");
  // Next hour it tries again, and succeeds.
  const again = await job.runOnce();
  assert.equal(again.ok, true);
  ok("a failed part aborts the upload, leaves yesterday's set, and the next try succeeds");

  // A set without its manifest (a restart mid-set) is removed, and stale parts discarded.
  day(1);
  fake.objects.set("sets/2026-09-05/gsc.sqlite.gz", { body: Buffer.alloc(1000), meta: {}, lastModified: Date.now() });
  fake.uploads.set("stale1", { key: "sets/2026-09-05/vault.json.gz", parts: new Map([[1, Buffer.alloc(5000)]]), initiated: clock.getTime() - 3 * 3600e3 });
  await job.runOnce();
  assert.ok(!fake.objects.has("sets/2026-09-05/gsc.sqlite.gz"));
  assert.ok(!fake.uploads.has("stale1"));
  ok("an unfinished set and a stale half-upload from a restart are cleaned up");

  // A tampered object fails verify.
  const k = "sets/2026-09-12/vault.json.gz";
  const o = fake.objects.get(k);
  fake.objects.set(k, { ...o, body: (await import("node:zlib")).gzipSync(Buffer.from("not the vault")) });
  const v = await job.verify("2026-09-12");
  assert.equal(v.ok, false);
  assert.equal(v.files.find((f) => f.name === "vault.json").ok, false);
  assert.equal((await job.verify("2020-01-01")).code, "no-such-set");
  ok("verify catches a changed object and a missing set");
}

// 7b. Re-making today's set: the new copy goes up beside the old one, and the old one goes only once the new one is read back.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  clock = new Date("2026-09-20T08:00:00Z");
  const job = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "state5b.json"), sources, readMBps: 200, now, log: quiet });
  assert.equal((await job.runOnce()).ok, true);
  const first = [...fake.objects.keys()].sort();
  const manifestBefore = fake.objects.get("sets/2026-09-20/manifest.json").body.toString();
  fake.faults.failWhen = (method, url) => method === "PUT" && url.searchParams.get("partNumber") === "2";
  const r = await job.runOnce({ force: true });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.deepEqual([...fake.objects.keys()].sort(), first, "a failed re-run leaves today's set as it was");
  assert.equal(fake.objects.get("sets/2026-09-20/manifest.json").body.toString(), manifestBefore);
  assert.equal((await job.verify("2026-09-20")).ok, true);
  assert.equal((await job.runOnce({ force: true })).ok, true);
  const after = [...fake.objects.keys()];
  assert.equal(after.length, first.length, "the old files of today's set were removed");
  assert.ok(after.every((k) => k.endsWith("manifest.json") || !first.includes(k)), "the new copy has its own file names");
  assert.equal((await job.verify("2026-09-20")).ok, true);
  ok("re-making today's set keeps the old one until the new one is read back; a failure leaves it as it was");
}

// 8. Reads from this disk are paced.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  const f = path.join(dir, "ten.bin");
  fs.writeFileSync(f, Buffer.alloc(10e6, 1));
  const job = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "state6.json"), sources: async () => ({ files: [{ name: "ten.bin", path: f }] }), readMBps: 5, now, log: quiet });
  const t = Date.now();
  assert.equal((await job.runOnce({ force: true })).ok, true);
  const s = (Date.now() - t) / 1000;
  assert.ok(s >= 1.7, `10 MB at 5 MB/s took only ${s.toFixed(2)} s`);
  ok(`10 MB read at 5 MB/s took ${s.toFixed(1)} s`);
}

// 9. Not set up: nothing runs, the reason is shown.
{
  const job = createOffsiteBackup({ config: r2ConfigFromEnv({}), stateFile: path.join(dir, "state7.json"), sources, log: quiet });
  assert.equal((await job.runOnce()).code, "not-configured");
  assert.equal(job.status().configured, false);
  assert.match(job.status().reason, /missing/);
  ok("without settings it does nothing and says what is missing");
}

// 10. The client pages through a long listing.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  for (let i = 0; i < 10; i++) fake.objects.set(`sets/2026-01-0${i}/x & y.gz`, { body: Buffer.alloc(i), meta: {}, lastModified: Date.now() });
  const client = createR2Client({ ...creds, accountId: "x", endpoint: fake.endpoint });
  const all = await client.list("");
  assert.equal(all.length, 10, "pages of 3 joined");
  assert.equal(all[0].key, "sets/2026-01-00/x & y.gz", "escaped names round-trip");
  assert.equal((await client.head("sets/2026-01-05/x & y.gz")).size, 5);
  assert.equal(await client.head("nope"), null);
  ok("listing pages are joined; odd characters in keys round-trip");
}

await fake.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`offsite_backup_check: ${passed} passed`);
