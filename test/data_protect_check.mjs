// Data plan, Phase 1 (Protect): every store in the daily set with its integrity check and row counts, sets kept for good, the cap
// guard that stops instead of removing them, the restore test, the monthly size check, the archive made before a client is deleted,
// AI answer text kept 13 months (first round for good), and the first grid scan of a keyword marked as its baseline.
// All on throwaway data and a fake R2. Run: node test/data_protect_check.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createOffsiteBackup, planProtected, planRetention, groupSets, groupArchives, monthsAgo, MAX_SETTABLE_CAP_BYTES } from "../server/offsiteBackup.mjs";
import { createRestoreDrill, pickMonthlySet, restoreTestDue } from "../server/restoreDrill.mjs";
import { createSizeWatch, judge, sizeCheckDue, folderBytes } from "../server/sizeWatch.mjs";
import { buildArchive, createClientArchiver, readTar, writeTarGz } from "../server/clientArchive.mjs";
import { backupPaced, inspectSqlite } from "../server/gscBackup.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { openReportStore } from "../server/reportStore.mjs";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { openPageWatchStore } from "../server/pageWatchStore.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "protect-"));
const quiet = { log() {}, warn() {} };
let passed = 0;
const ok = (name) => {
  passed++;
  console.log(`  ✓ ${name}`);
};
const DAY = 86_400_000;

// --- 1. Sets kept for good ------------------------------------------------------------------------------------------------------
{
  const dates = [];
  for (let i = 0; i < 800; i++) dates.push(new Date(Date.UTC(2026, 0, 1) + i * DAY).toISOString().slice(0, 10));
  const forever = planProtected(dates, { startedOn: [{ name: "SFSC", startedOn: "2026-03-15" }, { name: "Later", startedOn: "2099-01-01" }, { name: "Bad", startedOn: "soon" }] });
  assert.deepEqual([...forever.keys()].sort(), ["2026-01-01", "2026-03-15", "2027-01-01", "2028-01-01"], "each January 1st and the start day; a start day that has no set yet or is not a date protects nothing");
  assert.match(forever.get("2026-03-15")[0], /SFSC/);
  // A start day with no set of its own is protected by the next set after it.
  assert.ok(planProtected(["2026-01-01", "2026-03-16", "2026-03-20"], { startedOn: [{ name: "X", startedOn: "2026-03-15" }] }).has("2026-03-16"));
  // The January 1st set missed: the first one in January stands in for it.
  assert.ok(planProtected(["2026-12-30", "2027-01-02", "2027-01-03"]).has("2027-01-02"));
  ok("January 1st sets and each client's start-day set are protected; a missing day falls to the next set");
}

// --- the fake R2 and a clock ----------------------------------------------------------------------------------------------------
const creds = { bucket: "ranklens-backups", accessKeyId: "test-key", secretAccessKey: "test-secret" };
const fake = await startFakeR2({ ...creds, pageSize: 50 });
const config = (capBytes = 5e9) => ({ ok: true, ...creds, accountId: "x", endpoint: fake.endpoint, capBytes });
let clock = new Date("2026-01-01T08:00:00Z");
const now = () => clock;
const day = (n = 1) => {
  clock = new Date(clock.getTime() + n * DAY);
};
const wipe = () => {
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
};
const setsInR2 = () => groupSets([...fake.objects].map(([key, o]) => ({ key, size: o.body.length }))).sets.map((s) => s.date);
const clientsFile = path.join(dir, "clients.json");
fs.writeFileSync(clientsFile, JSON.stringify([{ clientId: "c1", name: "SFSC" }]));
const small = async () => ({ files: [{ name: "clients.json", path: clientsFile }] });

// --- 2. 15 months of daily sets: the protected ones stay, the rest follow 7/5/13 -------------------------------------------------
{
  wipe();
  const job = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s1.json"), sources: small, startDays: async () => [{ name: "SFSC", startedOn: "2026-02-10" }], readMBps: 500, now, log: quiet });
  for (let i = 0; i < 470; i++) {
    const r = await job.runOnce();
    assert.equal(r.ok, true, JSON.stringify(r));
    day();
  }
  const kept = setsInR2();
  assert.ok(kept.includes("2026-01-01"), "the 2026 January 1st set is still there 15 months on");
  assert.ok(kept.includes("2026-02-10"), "SFSC's start-day set is still there");
  assert.ok(kept.includes("2027-01-01"), "and the next January 1st");
  assert.ok(!kept.includes("2026-02-11") && !kept.includes("2026-04-20"), "ordinary old sets are gone");
  const monthly = kept.filter((d) => d.endsWith("-01")).length;
  assert.ok(monthly >= 13, `${monthly} first-of-month sets`);
  const st = job.status();
  assert.deepEqual(st.sets.find((s) => s.date === "2026-02-10").keptForGood.length, 1);
  assert.match(st.sets.find((s) => s.date === "2026-01-01").keptForGood[0], /January 1st 2026/);
  ok(`470 daily runs: ${kept.length} sets kept, January 1st and the start day among them, the status says why`);
}

// --- 3. The cap guard never removes a protected set: it stops and warns ----------------------------------------------------------
{
  wipe();
  const stateFile = path.join(dir, "s2.json");
  const tmpl = fs.readFileSync(path.join(dir, "clients.json"));
  const big = path.join(dir, "bigish.bin");
  fs.writeFileSync(big, randomBytes(200_000)); // incompressible, so a set's size is steady
  const sources = async () => ({ files: [{ name: "big.bin", path: big }] });
  clock = new Date("2026-12-28T08:00:00Z");
  // Probe how big a set is under compression of a constant buffer, then cap at about 3 sets.
  const probe = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "probe2.json"), sources, readMBps: 500, now, log: quiet });
  await probe.runOnce();
  const one = [...fake.objects.values()].reduce((n, o) => n + o.body.length, 0);
  wipe();
  const cap = Math.floor(one * 3.5);
  const job = createOffsiteBackup({ config: config(cap), stateFile, sources, readMBps: 500, now, log: quiet });
  // Days around the new year: 2027-01-01 is protected. Run until the cap is reached with only protected + newest sets.
  let blocked = null;
  for (let i = 0; i < 20; i++) {
    const r = await job.runOnce();
    if (!r.ok) {
      blocked = r;
      break;
    }
    day();
  }
  assert.equal(blocked, null, "with room made from ordinary sets, the runs go on");
  assert.ok(setsInR2().includes("2027-01-01"), "the January 1st set stayed through every squeeze");
  // Now a cap so tight that the protected set and the newest cannot both stay: stop, warn, remove nothing.
  const before = [...fake.objects.keys()].sort();
  const tight = createOffsiteBackup({ config: config(Math.floor(one * 1.2)), stateFile, sources, readMBps: 500, now, log: quiet });
  day();
  const r = await tight.runOnce();
  assert.equal(r.ok, false);
  assert.equal(r.code, "over-cap");
  assert.ok(setsInR2().includes("2027-01-01"), "the protected set is untouched");
  const alert = tight.status().alerts.find((a) => a.kind === "cap-blocked");
  assert.ok(alert, "a cap-blocked alert is raised");
  assert.match(alert.message, /kept for good/);
  void tmpl;
  ok("the cap guard removes ordinary sets, never a protected one; when that is not enough it stops and says so");
}

// --- 4. Real databases: integrity check, row counts, a damaged one left out ------------------------------------------------------
const mkDb = (file, rows) => {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE a (id INTEGER PRIMARY KEY, v TEXT); CREATE TABLE b (k TEXT);");
  for (let i = 0; i < rows; i++) db.prepare("INSERT INTO a (v) VALUES (?)").run(`row ${i} ${"x".repeat(200)}`);
  db.prepare("INSERT INTO b (k) VALUES ('one')").run();
  db.close();
};
const live = path.join(dir, "live");
fs.mkdirSync(live);
mkDb(path.join(live, "market.sqlite"), 400);
mkDb(path.join(live, "ai.sqlite"), 50);
fs.writeFileSync(path.join(live, "vault.json"), JSON.stringify({ project: [{ id: "p1" }, { id: "p2" }], workItem: [{ id: "w1" }], "~tombstones": [] }));
fs.writeFileSync(path.join(live, "activity.jsonl"), `${JSON.stringify({ at: 1, projectId: "p1" })}\n${JSON.stringify({ at: 2, projectId: "p2" })}\n`);
{
  const copy = path.join(dir, "stage-market.sqlite");
  const b = await backupPaced(path.join(live, "market.sqlite"), copy, { targetMBps: 100, check: "integrity" });
  assert.ok(b.bytes > 0);
  const found = await inspectSqlite(copy);
  assert.equal(found.integrity, "ok");
  assert.deepEqual(found.tables, { a: 400, b: 1 });
  assert.ok((await inspectSqlite(copy, { integrity: false, sizes: true })).sizes?.a > 0, "table sizes from dbstat");
  ok("a database is copied with SQLite's backup, passes integrity_check, and its row counts are read");
}
{
  wipe();
  clock = new Date("2026-10-01T08:00:00Z");
  const stage = path.join(dir, "stage");
  fs.mkdirSync(stage, { recursive: true });
  const sources = async () => {
    const problems = [];
    const files = [];
    for (const n of ["market.sqlite", "ai.sqlite"]) {
      const dest = path.join(stage, n);
      await backupPaced(path.join(live, n), dest, { targetMBps: 100, check: "integrity" });
      files.push({ name: n, path: dest, sqlite: true });
    }
    files.push({ name: "vault.json", path: path.join(live, "vault.json") }, { name: "activity.jsonl", path: path.join(live, "activity.jsonl") });
    return { files, problems };
  };
  const job = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s3.json"), sources, readMBps: 500, now, log: quiet });
  const r = await job.runOnce();
  assert.equal(r.ok, true, JSON.stringify(r));
  const manifest = JSON.parse(fake.objects.get("sets/2026-10-01/manifest.json").body);
  assert.deepEqual(manifest.files.find((f) => f.name === "market.sqlite").tables, { a: 400, b: 1 });
  assert.equal(manifest.files.find((f) => f.name === "market.sqlite").integrity, "ok");
  assert.equal(manifest.files.find((f) => f.name === "vault.json").tables, undefined);
  assert.equal(job.status().alerts.length, 0);
  const v = await job.verify("latest");
  assert.equal(v.ok, true);
  ok("the manifest carries each database's integrity result and row counts");

  // A damaged database is left out of the set, the rest goes, and an alert says which.
  day();
  const bad = path.join(stage, "ai.sqlite");
  const bytes = fs.readFileSync(bad);
  for (let i = 4096; i < 4130 && i < bytes.length; i++) bytes[i] = 0xff; // a b-tree page header
  fs.writeFileSync(bad, bytes);
  const sources2 = async () => ({ files: [{ name: "market.sqlite", path: path.join(stage, "market.sqlite"), sqlite: true }, { name: "ai.sqlite", path: bad, sqlite: true }, { name: "vault.json", path: path.join(live, "vault.json") }] });
  const job2 = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s3.json"), sources: sources2, readMBps: 500, now, log: quiet });
  const r2 = await job2.runOnce();
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.ok(r2.problems?.[0]?.startsWith("ai.sqlite"), JSON.stringify(r2.problems));
  const m2 = JSON.parse(fake.objects.get("sets/2026-10-02/manifest.json").body);
  assert.deepEqual(m2.files.map((f) => f.name).sort(), ["market.sqlite", "vault.json"]);
  assert.equal(m2.problems.length, 1);
  assert.equal(job2.status().alerts[0].kind, "backup-incomplete");
  assert.match(job2.status().alerts[0].message, /ai\.sqlite/);
  // The next good day clears it.
  day();
  const job3 = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s3.json"), sources, readMBps: 500, now, log: quiet });
  await job3.runOnce();
  assert.equal(job3.status().alerts.length, 0, "a good set clears the alert");
  ok("a damaged database is left out, the set still goes, and the alert shows until a good set follows");

  // --- 5. The restore test --------------------------------------------------------------------------------------------------------
  const offsite = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s3.json"), sources, readMBps: 500, now, log: quiet });
  const drill = createRestoreDrill({ offsite, scratchRoot: path.join(dir, "scratch"), live: () => ({ "market.sqlite": path.join(live, "market.sqlite"), "ai.sqlite": path.join(live, "ai.sqlite") }), mbps: 500, now, log: quiet });
  assert.equal(pickMonthlySet(["2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03"]), "2026-10-01");
  assert.equal(restoreTestDue(Date.parse("2026-10-01T10:00:00Z"), null), false, "not on the 1st");
  assert.equal(restoreTestDue(Date.parse("2026-10-02T10:00:00Z"), null), true, "on the 2nd");
  assert.equal(restoreTestDue(Date.parse("2026-10-09T10:00:00Z"), { at: "2026-10-02T10:00:00Z", ok: true }), false, "once a month");
  assert.equal(restoreTestDue(Date.parse("2026-10-09T10:00:00Z"), null), true, "a server that was down on the 2nd tests when it is back");
  assert.equal(restoreTestDue(Date.parse("2026-10-09T10:00:00Z"), { at: "2026-10-02T10:00:00Z", ok: false }), true, "a failed test is retried");
  const res = await drill.runOnce();
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.setDate, "2026-10-01");
  assert.deepEqual(res.files.map((f) => f.name).sort(), ["activity.jsonl", "ai.sqlite", "market.sqlite", "vault.json"]);
  assert.equal(res.files.find((f) => f.name === "market.sqlite").rows, 401);
  assert.equal(res.files.find((f) => f.name === "vault.json").rows, 3);
  assert.equal(fs.existsSync(path.join(dir, "scratch")) ? fs.readdirSync(path.join(dir, "scratch")).length : 0, 0, "the scratch folder is deleted");
  assert.equal(offsite.status().restoreTest.ok, true);
  assert.equal(offsite.status().alerts.length, 0);
  ok("the restore test brings the 1st's set back, opens every database, matches the manifest's row counts, and cleans up");

  // A set whose database does not match what the manifest recorded fails, and says so on the card.
  const mk = "sets/2026-10-01/manifest.json";
  const m = JSON.parse(fake.objects.get(mk).body);
  m.files.find((f) => f.name === "market.sqlite").tables.a = 999;
  fake.objects.set(mk, { ...fake.objects.get(mk), body: Buffer.from(JSON.stringify(m)) });
  const bad1 = await drill.runOnce();
  assert.equal(bad1.ok, false);
  assert.match(bad1.problems.join(" "), /table a has 400 rows, the set recorded 999/);
  assert.equal(offsite.status().alerts.find((a) => a.kind === "restore-test-failed")?.message.includes("2026-10-01"), true);
  // An object damaged in R2 fails too.
  m.files.find((f) => f.name === "market.sqlite").tables.a = 400;
  fake.objects.set(mk, { ...fake.objects.get(mk), body: Buffer.from(JSON.stringify(m)) });
  const k = "sets/2026-10-01/vault.json.gz";
  const orig = fake.objects.get(k);
  fake.objects.set(k, { ...orig, body: zlib.gzipSync(Buffer.from('{"project":[]}')) });
  const bad2 = await drill.runOnce();
  assert.equal(bad2.ok, false);
  assert.match(bad2.problems.join(" "), /vault\.json: came back different/);
  // Put it right: the next test passes and the alert clears.
  fake.objects.set(k, orig);
  const good = await drill.runOnce();
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.equal(offsite.status().alerts.find((a) => a.kind === "restore-test-failed"), undefined);
  ok("a changed count or a damaged object fails the restore test and raises an alert; a pass clears it");
}

// --- 6. The size check ---------------------------------------------------------------------------------------------------------
{
  assert.deepEqual(judge({ serverBytes: 10e9, r2Used: 1e9, r2Cap: 5e9, biggest: [] }), []);
  const w = judge({ serverBytes: 51e9, r2Used: 4.1e9, r2Cap: 5e9, biggest: [{ store: "gsc", table: "d_qp", bytes: 30e9 }] });
  assert.equal(w.length, 2);
  assert.match(w[0], /51 GB/);
  assert.match(w[0], /gsc d_qp/);
  assert.match(w[1], /82%/);
  assert.equal(sizeCheckDue(Date.parse("2026-10-09T00:00:00Z"), { at: "2026-10-01T00:00:00Z" }), false);
  assert.equal(sizeCheckDue(Date.parse("2026-11-01T00:00:00Z"), { at: "2026-10-30T00:00:00Z" }), true);
  const offsite = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s4.json"), sources: small, now, log: quiet });
  const watch = createSizeWatch({ offsite, dirs: [live], stores: () => ({ market: path.join(live, "market.sqlite") }), now, log: quiet });
  const r = await watch.runOnce();
  assert.ok(r.serverBytes > 50_000);
  assert.equal(r.biggest[0].table, "a");
  assert.equal(offsite.status().sizeCheck.serverBytes, r.serverBytes);
  assert.equal(await folderBytes(path.join(dir, "no-such-folder")), 0);
  ok("the size check measures the data, names the biggest tables, and warns at 50 GB or 80% of the cap");
}

// --- 7. The cap is a setting; nothing raises it ----------------------------------------------------------------------------------
{
  const job = createOffsiteBackup({ config: config(5e9), stateFile: path.join(dir, "cap", "s5.json"), sources: small, now, log: quiet });
  assert.equal(job.status().capBytes, 5e9);
  await assert.rejects(() => job.setCapBytes(30e9), /between/);
  await assert.rejects(() => job.setCapBytes(0.1e9), /between/);
  assert.equal(await job.setCapBytes(8e9), 8e9);
  assert.equal(createOffsiteBackup({ config: config(5e9), stateFile: path.join(dir, "cap", "s5.json"), sources: small, now, log: quiet }).status().capBytes, 8e9, "remembered across a restart");
  assert.equal(job.status().capLimits.maxBytes, MAX_SETTABLE_CAP_BYTES);
  ok("the cap is the owner's setting (1–20 GB), remembered, and 5 GB until they change it");
}

// --- 8. The archive made before a client is deleted ----------------------------------------------------------------------------
{
  const A = { id: "proj-a", name: "Client A", apiClientId: "client-a", gscProperty: "https://a.example/" };
  const B = { id: "proj-b", name: "Client B", apiClientId: "client-b", gscProperty: "https://b.example/" };
  const stores = { gsc: path.join(dir, "gsc.sqlite"), market: path.join(dir, "market.sqlite"), ai: path.join(dir, "ai.sqlite"), reports: path.join(dir, "reports.sqlite"), watch: path.join(dir, "watch.sqlite") };
  const g = await openGscStore(stores.gsc);
  for (const [site, q] of [[A.gscProperty, "ceramic coating"], [B.gscProperty, "window tint"]]) {
    g.store.replaceDays(site, toDay("2026-01-01"), toDay("2026-01-01"), { query: [{ day: toDay("2026-01-01"), keys: [q], clicks: 3, impressions: 30, position: 4 }], page: [{ day: toDay("2026-01-01"), keys: [`${site}p`], clicks: 3, impressions: 30, position: 4 }], total: [{ day: toDay("2026-01-01"), keys: [], clicks: 3, impressions: 30, position: 4 }] }, () => true);
  }
  g.store.close?.();
  const m = await openMarketStore(stores.market);
  for (const p of [A, B]) {
    m.store.addCheck({ id: `chk-${p.id}`, projectId: p.id, keyword: "kw", locationName: "Naples", device: "desktop", depth: 20, checkedAt: Date.now(), items: [{ type: "organic", rankGroup: 1, domain: "x.com", url: "https://x.com", title: "t" }] }, "schedule");
    m.store.createScan({ id: `scan-${p.id}`, client: p.id, keyword: "kw", center: { lat: 1, lng: 2 }, size: 3, spacing: 1, zoom: 13, device: "desktop", startedAt: Date.now(), source: "manual" });
    m.store.addGridPoints(`scan-${p.id}`, [{ row: 0, col: 0, lat: 1, lng: 2, rank: 1, top: ["a"] }], [{ key: "a", title: "A", domain: "a.com" }]);
  }
  m.store.close();
  const ai = await openAiStore(stores.ai);
  for (const p of [A, B]) ai.store.addRuns([{ id: `run-${p.id}`, client: p.id, promptId: "p", promptText: "t", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt: 1 }], 1);
  ai.store.close();
  const rep = await openReportStore(stores.reports);
  rep.store.db.prepare("INSERT INTO client_report (client, month, status, built_at, report, html) VALUES (?, '2026-09', 'approved', 1, '{}', '<p>r</p>')").run(A.id);
  rep.store.db.prepare("INSERT INTO client_report (client, month, status, built_at, report, html) VALUES (?, '2026-09', 'approved', 1, '{}', '<p>r</p>')").run(B.id);
  rep.store.close();
  const pw = await openPageWatchStore(stores.watch);
  for (const p of [A, B]) {
    const snap = pw.store.addSnapshot({ client: p.id, url: `https://${p.id}.example/x/`, fetchedAt: 1000, status: 200, facts: { title: "t", words: 10, schema: [], internalLinks: 1 }, baseline: true });
    pw.store.addChanges([{ id: `c-${p.id}`, client: p.id, url: `https://${p.id}.example/x/`, at: 2000, field: "title", kind: "title", before: "a", after: "b", summary: "Title changed", snapshotId: snap.id }]);
  }
  pw.store.close();
  const activity = path.join(dir, "activity.jsonl");
  fs.writeFileSync(activity, `${JSON.stringify({ projectId: A.id, what: "a1" })}\n${JSON.stringify({ projectId: B.id, what: "b1" })}\n`);
  const backlinks = path.join(dir, "client-a.json");
  fs.writeFileSync(backlinks, JSON.stringify({ rows: [1, 2, 3] }));
  const work = path.join(dir, "arch-work");
  fs.mkdirSync(path.join(work, "vault"), { recursive: true });
  fs.writeFileSync(path.join(work, "vault", "trackedKeyword.json"), JSON.stringify([{ id: "k1", projectId: A.id }]));
  const out = path.join(dir, "a.tar.gz");
  const built = await buildArchive({ out, workDir: work, project: A, ids: [A.id, A.apiClientId], gscSite: A.gscProperty, stores, activityFiles: [activity], backlinksFile: backlinks });
  // The system's own tar reads it (so any tool can).
  const listing = execFileSync("tar", ["-tzf", out]).toString().split("\n").filter(Boolean);
  assert.ok(listing.includes("README.txt") && listing.includes("manifest.json") && listing.includes("gsc/d_query.jsonl"), listing.join(","));
  const entries = readTar(zlib.gunzipSync(fs.readFileSync(out)));
  const text = (n) => entries.find((e) => e.name === n)?.data.toString("utf8") ?? "";
  assert.match(text("gsc/d_query.jsonl"), /ceramic coating/);
  assert.doesNotMatch(text("gsc/d_query.jsonl"), /window tint/, "another client's Search Console days are not in it");
  assert.equal(built.counts["market/serp_check.jsonl"], 1);
  assert.equal(built.counts["market/serp_item.jsonl"], 1);
  assert.equal(built.counts["market/grid_point.jsonl"], 1);
  assert.equal(built.counts["ai/ai_run.jsonl"], 1);
  assert.equal(built.counts["reports/client_report.jsonl"], 1);
  assert.equal(built.counts["watch/pw_snapshot.jsonl"], 1);
  assert.equal(built.counts["watch/pw_change.jsonl"], 1);
  assert.doesNotMatch(text("watch/pw_change.jsonl"), /proj-b/);
  assert.equal(built.counts["activity.jsonl"], 1);
  assert.doesNotMatch(text("activity.jsonl"), /b1/);
  assert.doesNotMatch(text("market/serp_check.jsonl"), /proj-b/);
  assert.equal(JSON.parse(text("vault/trackedKeyword.json"))[0].id, "k1");
  assert.ok(entries.some((e) => e.name === "backlinks-cache.json"));
  assert.equal(JSON.parse(text("manifest.json")).project.id, "proj-a");
  ok("the archive holds this client's rows from every store (and not the other client's), and the system tar can read it");

  // A property another client shares is not archived (it is not deleted either).
  const work2 = path.join(dir, "arch-work2");
  const built2 = await buildArchive({ out: path.join(dir, "a2.tar.gz"), workDir: work2, project: A, ids: [A.id, A.apiClientId], gscSite: null, stores, activityFiles: [] });
  assert.ok(!Object.keys(built2.counts).some((k) => k.startsWith("gsc/")));
  ok("a shared Search Console property is left out of the archive");

  // The whole path through a worker thread, to R2 under archive/<client>/<date>.tar.gz, read back; and refused over the cap.
  wipe();
  clock = new Date("2026-10-09T08:00:00Z");
  const offsite = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s6.json"), sources: small, readMBps: 500, now, log: quiet });
  const archiver = createClientArchiver({
    offsite,
    scratchRoot: path.join(dir, "scratch2"),
    stores: () => stores,
    activityFiles: () => [activity],
    backlinksFile: () => backlinks,
    vaultRows: async () => ({ trackedKeyword: [{ id: "k1", projectId: A.id }], project: [A] }),
    log: quiet,
  });
  const r = await archiver.archive({ project: A, gscSite: A.gscProperty });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.key, "archive/client-a/2026-10-09.tar.gz");
  assert.ok(fake.objects.has(r.key));
  assert.ok(readTar(zlib.gunzipSync(fake.objects.get(r.key).body)).some((e) => e.name === "vault/project.json"));
  assert.deepEqual(groupArchives([{ key: r.key, size: 5 }, { key: "sets/2026-01-01/x", size: 1 }]), [{ key: r.key, client: "client-a", date: "2026-10-09", bytes: 5 }]);
  assert.equal(offsite.status().archives[0].client, "client-a");
  assert.equal(fs.existsSync(path.join(dir, "scratch2")) ? fs.readdirSync(path.join(dir, "scratch2")).length : 0, 0, "scratch cleaned");
  const tiny = createOffsiteBackup({ config: config(150), stateFile: path.join(dir, "s7.json"), sources: small, readMBps: 500, now, log: quiet });
  const archiver2 = createClientArchiver({ offsite: tiny, scratchRoot: path.join(dir, "scratch3"), stores: () => stores, activityFiles: () => [], vaultRows: async () => ({}), log: quiet });
  const r2 = await archiver2.archive({ project: B, gscSite: B.gscProperty });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, "over-cap");
  assert.ok(![...fake.objects.keys()].some((k) => k.includes("client-b")), "nothing of a refused archive is left");
  assert.ok(tiny.status().alerts.some((a) => a.kind === "archive-failed"));
  const none = createClientArchiver({ offsite: createOffsiteBackup({ config: { ok: false, reason: "not set up", bucket: "b", capBytes: 1 }, stateFile: path.join(dir, "s8.json"), sources: small, log: quiet }), scratchRoot: dir, stores: () => stores, activityFiles: () => [], vaultRows: async () => ({}), log: quiet });
  assert.equal((await none.archive({ project: A })).code, "not-configured");
  ok("the archive goes to archive/<client>/<date>.tar.gz and is read back; over the cap it is refused, and with no backup set up there is nothing to save to");

  // Archives older than 13 months are removed by the daily run; newer ones are not.
  wipe();
  clock = new Date("2026-10-09T08:00:00Z");
  fake.objects.set("archive/old/2025-08-01.tar.gz", { body: Buffer.alloc(10), meta: {}, lastModified: Date.now() });
  fake.objects.set("archive/new/2025-09-15.tar.gz", { body: Buffer.alloc(10), meta: {}, lastModified: Date.now() });
  assert.equal(monthsAgo(clock.getTime(), 13), "2025-09-09");
  const job = createOffsiteBackup({ config: config(), stateFile: path.join(dir, "s9.json"), sources: small, readMBps: 500, now, log: quiet });
  await job.runOnce();
  assert.ok(!fake.objects.has("archive/old/2025-08-01.tar.gz"), "13 months and a bit old: removed");
  assert.ok(fake.objects.has("archive/new/2025-09-15.tar.gz"), "12 months old: kept");
  ok("archives are kept 13 months");
}

// --- 9. tar writer on its own ---------------------------------------------------------------------------------------------------
{
  const out = path.join(dir, "t.tar.gz");
  await writeTarGz(out, [{ name: "a.txt", buffer: Buffer.from("hello") }, { name: "dir/b.bin", buffer: Buffer.alloc(1500, 7) }]);
  assert.deepEqual(execFileSync("tar", ["-tzf", out]).toString().trim().split("\n"), ["a.txt", "dir/b.bin"]);
  const e = readTar(zlib.gunzipSync(fs.readFileSync(out)));
  assert.equal(e[0].data.toString(), "hello");
  assert.equal(e[1].size, 1500);
  ok("the tar writer makes archives the system's tar reads, with sizes that are not multiples of 512");
}

// --- 10. AI answers keep their text 13 months; the first round for good ---------------------------------------------------------
{
  const opened = await openAiStore(":memory:");
  const store = opened.store;
  const T0 = Date.UTC(2025, 5, 1);
  const answer = { analysis: { mentioned: true, rank: 1, cited: false, citedUrls: [], competitors: [], named: [], snippet: "s" }, parsed: { text: "FULL ANSWER", sources: [], fanOut: [] } };
  let n = 0;
  const add = (client, kind, at) => {
    const id = `r${++n}`;
    store.addRuns([{ id, client, promptId: "p", promptText: "t", platform: "chatgpt", sample: n, kind, cycleAt: at }], at);
    store.markPosted(id, { taskId: `t${n}`, endpoint: "e" }, at);
    store.complete(id, answer, at + 1000);
    return id;
  };
  const first = add("c", "cycle", T0);
  const second = add("c", "cycle", T0 + 7 * DAY);
  const oldDaily = add("c", "daily", T0 + 8 * DAY);
  const recent = add("c", "cycle", Date.UTC(2026, 8, 1));
  const other = add("d", "cycle", T0 + 3 * DAY); // another client's first round
  const md = (id) => store.answer(id).answer.markdown;
  const freed = store.trimMarkdown(13, Date.UTC(2026, 9, 9)); // 9 Oct 2026: the cutoff is 9 Sep 2025
  assert.equal(md(first), "FULL ANSWER", "the client's first round keeps its text for good");
  assert.equal(md(other), "FULL ANSWER", "so does every client's own first round");
  assert.equal(md(second), null, "a later round past 13 months is trimmed");
  assert.equal(md(oldDaily), null, "and an old daily answer");
  assert.equal(md(recent), "FULL ANSWER", "within 13 months it is kept");
  assert.equal(freed, 2);
  assert.equal(store.answer(second).answer.snippet, "s", "the extracted fields stay");
  assert.equal(store.trimMarkdown(13, Date.UTC(2026, 9, 9)), 0, "nothing more to trim the second time");
  // 12 months after: the same `second` is still inside the window.
  const store2 = (await openAiStore(":memory:")).store;
  store2.addRuns([{ id: "x", client: "c", promptId: "p", promptText: "t", platform: "chatgpt", sample: 1, kind: "cycle", cycleAt: T0 }], T0);
  store2.markPosted("x", { taskId: "t", endpoint: "e" }, T0);
  store2.complete("x", answer, T0 + 1000);
  store2.addRuns([{ id: "y", client: "c", promptId: "p", promptText: "t", platform: "chatgpt", sample: 2, kind: "cycle", cycleAt: T0 + 7 * DAY }], T0);
  store2.markPosted("y", { taskId: "t2", endpoint: "e" }, T0);
  store2.complete("y", answer, T0 + 7 * DAY + 1000);
  store2.trimMarkdown(13, Date.UTC(2026, 5, 1));
  assert.equal(store2.answer("y").answer.markdown, "FULL ANSWER", "a round 12 months old keeps its text");
  ok("AI answer text is kept 13 months; each client's first round keeps it for good");
}

// --- 11. The first grid scan of a keyword is its baseline ---------------------------------------------------------------------
{
  const m = (await openMarketStore(path.join(dir, "grid.sqlite"))).store;
  const scan = (id, client, keyword, at, status) => {
    m.createScan({ id, client, keyword, center: { lat: 1, lng: 2 }, size: 3, spacing: 1, zoom: 13, device: "desktop", startedAt: at, source: "manual" });
    m.finishScan(id, { status, finishedAt: at + 1000 });
  };
  scan("s1", "c", "ceramic coating", 1000, "failed");
  scan("s2", "c", "ceramic coating", 2000, "done");
  scan("s3", "c", "ceramic coating", 3000, "done");
  scan("s4", "c", "window tint", 2500, "partial");
  scan("s5", "d", "ceramic coating", 500, "done");
  const flags = Object.fromEntries(["s1", "s2", "s3", "s4", "s5"].map((id) => [id, !!m.scanById(id === "s5" ? "d" : id === "s4" ? "c" : "c", id).baseline]));
  assert.deepEqual(flags, { s1: false, s2: true, s3: false, s4: true, s5: true }, "the first FINISHED scan of each client's keyword, once");
  scan("s6", "c", "ceramic coating", 1500, "done"); // an older scan arriving late does not take the mark
  assert.equal(!!m.scanById("c", "s6").baseline, false);
  assert.equal(!!m.scanById("c", "s2").baseline, true);
  assert.equal(m.markGridBaselines(), 0, "marking again changes nothing");
  m.close();
  // A database made before the column existed is filled in when it is opened.
  const old = path.join(dir, "old-grid.sqlite");
  const raw = new DatabaseSync(old);
  const sch = (await openMarketStore(path.join(dir, "tmp-schema.sqlite"))).store.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'grid_scan'").get().sql.replace(/,\s*baseline INTEGER NOT NULL DEFAULT 0/, "");
  raw.exec(sch.replace("CREATE TABLE grid_scan", "CREATE TABLE IF NOT EXISTS grid_scan"));
  raw.prepare("INSERT INTO grid_scan (id, client, keyword, center_lat, center_lng, size, spacing, zoom, device, started_at, status) VALUES ('o1','c','kw',1,2,3,1,13,'desktop',100,'done'), ('o2','c','kw',1,2,3,1,13,'desktop',200,'done')").run();
  raw.close();
  const reopened = (await openMarketStore(old)).store;
  assert.equal(!!reopened.scanById("c", "o1").baseline, true);
  assert.equal(!!reopened.scanById("c", "o2").baseline, false);
  reopened.close();
  ok("the first finished grid scan of each keyword is marked as its baseline, once; old databases are filled in at open");
}

await fake.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`data_protect_check: ${passed} passed`);
process.exit(0);
