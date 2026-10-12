// The GSC store's Hostinger hardening: incremental vacuum, sliced compaction,
// reads on a worker thread, and the paced backup.
// Run: node test/gsc_hardening_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { createGscReader } from "../server/gscReader.mjs";
import { backupPaced } from "../server/gscBackup.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsc-harden-"));
const quiet = { log() {}, warn() {} };

/** A property with `days` days of `kw` keywords × `pages` pages. */
function fill(store, site, { days = 120, kw = 150, pages = 4 } = {}) {
  const d0 = toDay("2026-01-01");
  const rows = { query: [], queryPage: [], page: [], total: [] };
  for (let d = 0; d < days; d++) {
    rows.total.push({ day: d0 + d, keys: [], clicks: 10, impressions: 100, position: 5 });
    for (let p = 0; p < pages; p++) rows.page.push({ day: d0 + d, keys: [`https://${new URL(site).host}/p${p}/`], clicks: 2, impressions: 20, position: 6 });
    for (let q = 0; q < kw; q++) {
      rows.query.push({ day: d0 + d, keys: [`kw ${q} ${"x".repeat(30)}`], clicks: q % 3, impressions: 5 + (q % 7), position: 1 + (q % 40) });
      rows.queryPage.push({ day: d0 + d, keys: [`kw ${q} ${"x".repeat(30)}`, `https://${new URL(site).host}/p${q % pages}/`], clicks: q % 3, impressions: 5 + (q % 7), position: 1 + (q % 40) });
    }
  }
  store.replaceDays(site, d0, d0 + days - 1, rows, () => true);
}

// 1. A new store is incremental; an old one is converted once, at open.
{
  const { store } = await openGscStore(path.join(dir, "new.sqlite"));
  assert.equal(store.freeState().incremental, true, "a new store starts incremental");
  store.close();

  const oldFile = path.join(dir, "old.sqlite");
  const raw = new DatabaseSync(oldFile);
  raw.exec("CREATE TABLE legacy (x TEXT); INSERT INTO legacy VALUES ('kept')");
  assert.equal(raw.prepare("PRAGMA auto_vacuum").get().auto_vacuum, 0);
  raw.close();
  const origLog = console.log;
  console.log = () => {};
  const { store: converted } = await openGscStore(oldFile);
  console.log = origLog;
  assert.equal(converted.freeState().incremental, true, "an old store is converted at open");
  converted.close();
  const check = new DatabaseSync(oldFile, { readOnly: true });
  assert.equal(check.prepare("SELECT x FROM legacy").get().x, "kept", "and keeps its data");
  check.close();
  console.log("incremental vacuum: new stores start so, old ones are converted once");
}

const file = path.join(dir, "gsc.sqlite");
const { store } = await openGscStore(file);
const SITE = "https://keep.example/";
const BIG = "https://big.example/";
fill(store, SITE, { days: 60, kw: 60 });
fill(store, BIG, { days: 250, kw: 1200, pages: 8 }); // 300,000 day-rows per table: a read of a few hundred ms

// 2. Reads on the worker thread: the same answers, and the event loop stays free.
{
  const reader = await createGscReader(store, { log: quiet });
  assert.equal(reader.status().running, true, "the read worker starts");
  const range = ["2026-01-01", "2026-12-31"];
  for (const [fn, ...args] of [
    ["summary", BIG, ...range],
    ["queries", BIG, ...range, { limit: 500000 }],
    ["pages", BIG, ...range, { limit: 1000 }],
    ["queryPages", BIG, ...range, { limit: 1000000 }],
    ["series", BIG, ...range, {}],
    ["rankingUrls", BIG, ...range, "kw 3 " + "x".repeat(30)],
    ["fleetSummary", ...range],
  ]) {
    assert.deepEqual(await reader.read(fn, ...args), store[fn](...args), `${fn}: the worker answers exactly as the store does`);
  }
  await assert.rejects(reader.read("deleteSite", BIG), /not a read/, "a write can never be sent to the reader");

  // The main thread's longest pause while a big read runs: directly, then on the worker.
  // The longest gap between 1 ms timer ticks while `work` runs: how long the
  // main thread could not answer anything else.
  const pauseDuring = async (work) => {
    let last = performance.now();
    let max = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      max = Math.max(max, now - last);
      last = now;
    }, 1);
    await new Promise((r) => setTimeout(r, 5));
    await work();
    await new Promise((r) => setTimeout(r, 5));
    clearInterval(tick);
    return max;
  };
  const heavy = () => store.queryPages(BIG, ...range, { limit: 1000000 });
  const t0 = performance.now();
  heavy();
  const readMs = performance.now() - t0;
  assert.equal(heavy().length, 1200, "the test property really has keyword × page rows (1,200 pairs from 300,000 day-rows)");
  const direct = await pauseDuring(async () => heavy());
  const viaWorker = await pauseDuring(() => reader.read("queryPages", BIG, ...range, { limit: 1000000 }));
  console.log(`  a ${readMs.toFixed(0)} ms read: main thread paused ${direct.toFixed(0)} ms directly, ${viaWorker.toFixed(0)} ms via the worker`);
  assert.ok(readMs > 50, `the read is heavy enough to show it (${readMs.toFixed(0)} ms)`);
  assert.ok(viaWorker < direct / 3, "the worker keeps the main thread free during a big read");

  // A worker that dies: the next read is answered here, and the worker comes back.
  const before = reader.status();
  await reader.close();
  const r2 = await createGscReader(store, { log: quiet, restartPauseMs: 0 });
  assert.deepEqual(await r2.read("summary", SITE, ...range), store.summary(SITE, ...range));
  assert.ok(before.worker > 0 && before.fallback === 0, "every read above went through the worker");
  await r2.close();

  // A store the worker cannot open (gone from disk): reads fall back, no error.
  const ghost = { ...store, file: path.join(dir, "missing", "gsc.sqlite") };
  const r3 = await createGscReader(ghost, { log: quiet });
  assert.equal(r3.status().running, false);
  assert.deepEqual(await r3.read("summary", SITE, ...range), store.summary(SITE, ...range), "falls back to reading on the main thread");
  assert.equal(r3.status().fallback, 1);
  await r3.close();
  console.log("read worker: same answers, main thread free, falls back when the worker is not there");
}

// 3. A delete frees space a slice at a time, and the rest survives.
{
  const grown = store.sizeBytes();
  store.deleteSite(BIG);
  const { compacted, pagesFreed } = await store.compactInSlices({ minBytes: 0, pagesPerSlice: 64, pauseMs: 0 });
  assert.equal(compacted, true);
  assert.ok(pagesFreed > 64, `freed over several slices (${pagesFreed} pages)`);
  assert.ok(store.sizeBytes() < grown / 2, `the file shrank (${grown} → ${store.sizeBytes()})`);
  assert.equal(store.freeState().free, 0, "nothing left free");
  assert.equal(store.queries(SITE, "2026-01-01", "2026-12-31", { limit: 10 }).total, 60, "the other property is intact");
  assert.deepEqual(await store.compactInSlices({ minBytes: 0 }), { compacted: false, pagesFreed: 0 }, "and nothing to do when tight");
  console.log("compaction: incremental, in slices, other data intact");
}

// 3a. A large property deleted in slices: gone completely, the rest intact, the main thread free.
{
  const f3 = path.join(dir, "slicedel.sqlite");
  const { store: s3 } = await openGscStore(f3);
  fill(s3, "https://keep3.example/", { days: 30, kw: 40 });
  fill(s3, "https://huge.example/", { days: 250, kw: 1200, pages: 8 });
  s3.setTracked("https://huge.example/", true);
  let last = performance.now();
  let maxGap = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 1);
  const days = await s3.deleteSiteInSlices("https://huge.example/", { targetSliceMs: 15, pauseMs: 2 });
  clearInterval(tick);
  assert.equal(days, 250, "it reports the days it held");
  assert.equal(s3.coverage("https://huge.example/").daysFetched, 0, "nothing of it is left");
  assert.ok(!s3.storedSites().includes("https://huge.example/") && !s3.trackedSites().includes("https://huge.example/"), "and it is neither stored nor tracked");
  assert.equal(s3.queries("https://keep3.example/", "2026-01-01", "2026-12-31", { limit: 10 }).total, 40, "the other property is intact");
  const raw = new DatabaseSync(f3, { readOnly: true });
  for (const t of ["d_total", "d_query", "d_page", "d_qp", "d_device", "d_country", "fetched"]) {
    assert.equal(raw.prepare(`SELECT count(*) n FROM ${t} WHERE site NOT IN (SELECT id FROM site)`).get().n, 0, `no orphan rows left in ${t}`);
  }
  raw.close();
  assert.ok(maxGap < 150, `the main thread was never held long (${maxGap.toFixed(0)} ms at most)`);
  s3.close();
  console.log(`delete in slices: 250 days gone, main thread paused ${maxGap.toFixed(0)} ms at most`);
}

// 3c. The write worker: the same writes as the store, a heavy delete that
//     leaves the main thread free, a main-thread write that waits its turn,
//     and a fallback when the worker cannot start.
{
  const { createGscWriter } = await import("../server/gscWriter.mjs");
  const f4 = path.join(dir, "writer.sqlite");
  const { store: s4 } = await openGscStore(f4);
  const writer = await createGscWriter(s4, { log: quiet });
  assert.equal(writer.status().running, true, "the write worker starts");

  // A run of days written through the worker reads back exactly as one written directly.
  const d0 = toDay("2026-03-01");
  const rows = { total: [{ day: d0, keys: [], clicks: 4, impressions: 40, position: 3 }], query: [{ day: d0, keys: ["worker kw"], clicks: 4, impressions: 40, position: 3 }] };
  await writer.replaceDays("https://w.example/", d0, d0, rows, d0);
  const { store: s5 } = await openGscStore(path.join(dir, "direct.sqlite"));
  s5.replaceDays("https://w.example/", d0, d0, rows, () => true);
  assert.deepEqual(s4.queries("https://w.example/", "2026-03-01", "2026-03-01"), s5.queries("https://w.example/", "2026-03-01", "2026-03-01"), "a write through the worker reads back as a direct one");
  assert.deepEqual(s4.coverage("https://w.example/"), { ...s5.coverage("https://w.example/"), lastFetchAt: s4.coverage("https://w.example/").lastFetchAt }, "with the same coverage (final day marked)");
  s5.close();

  // The fetcher writes through it.
  const { createGscIngest } = await import("../server/gscIngest.mjs");
  const ing = createGscIngest({ store: s4, write: (...a) => writer.replaceDays(...a), query: async (_s, body) => (body.startRow ? [] : [{ keys: [body.startDate, ...body.dimensions.slice(1).map(() => "x")], clicks: 1, impressions: 2, position: 3 }]), listSites: async () => ["https://ing.example/"], pauseMs: 0, log: quiet, now: () => Date.parse("2026-09-24T12:00:00Z") });
  await ing.syncSite("https://ing.example/");
  assert.ok(s4.coverage("https://ing.example/").daysFetched > 400, "the fetcher's days landed through the worker");
  assert.ok(writer.status().worker >= 2 && writer.status().fallback === 0, "and every write went through it");

  // A heavy delete on the worker; the main thread keeps ticking.
  fill(s4, "https://heavy.example/", { days: 250, kw: 1200, pages: 8 });
  let last = performance.now();
  let maxGap = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 1);
  await s4.setTracked("https://heavy.example/", true);
  const deleting = writer.deleteSiteInSlices("https://heavy.example/", { pauseMs: 0, targetSliceMs: 200 });
  // A main-thread write while the worker holds write transactions: it waits its turn (busy_timeout), never fails.
  s4.setTracked("https://other.example/", true);
  const days = await deleting;
  await new Promise((r) => setTimeout(r, 10));
  clearInterval(tick);
  assert.equal(days, 250);
  assert.equal(s4.coverage("https://heavy.example/").daysFetched, 0, "the property is gone");
  assert.ok(s4.trackedSites().includes("https://other.example/"), "the main thread's write during it landed");
  assert.ok(maxGap < 60, `the main thread was free during a delete of 200 ms slices (${maxGap.toFixed(0)} ms at most)`);
  const c = await writer.compactInSlices({ minBytes: 0, pauseMs: 0 });
  assert.equal(c.compacted, true, "and compaction runs there too");
  await writer.close();

  // No worker: every write falls back to the main thread, and still happens.
  const ghost = { ...s4, file: path.join(f4, "cannot-exist.sqlite") }; // a path under a file: no worker can open it
  const w2 = await createGscWriter(ghost, { log: quiet });
  assert.equal(w2.status().running, false);
  await w2.replaceDays("https://fb.example/", d0, d0, rows, d0);
  assert.equal(s4.coverage("https://fb.example/").daysFetched, 1, "without the worker the write happens on the main thread");
  assert.equal(w2.status().fallback, 1);
  await w2.close();
  s4.close();
  console.log(`write worker: same writes, main thread free during a heavy delete (${maxGap.toFixed(0)} ms), falls back without it`);
}

// 3b. A delete of well under a quarter of the store still gives its space back
//     (the full run found this: the old 25% bar was for VACUUM, not for this).
{
  const f2 = path.join(dir, "fifth.sqlite");
  const { store: s2 } = await openGscStore(f2);
  for (let i = 0; i < 5; i++) fill(s2, `https://p${i}.example/`, { days: 60, kw: 120 });
  s2.compactIfSparse({ minBytes: 0 });
  const full = s2.sizeBytes();
  s2.deleteSite("https://p0.example/");
  const st = s2.freeState();
  assert.ok(st.free / st.pages < 0.25, `the delete freed under a quarter (${Math.round((st.free / st.pages) * 100)}%)`);
  const r = await s2.compactInSlices({ minBytes: 64 * 1024, pauseMs: 0 });
  assert.equal(r.compacted, true, "and it is still given back");
  assert.ok(s2.sizeBytes() < full * 0.9, `the file shrank (${full} → ${s2.sizeBytes()})`);
  s2.close();
  console.log("compaction: a fifth of the store deleted, a fifth given back");
}

// 4. The paced backup: verified, renamed, paced; an interrupted one never takes the name.
{
  fill(store, BIG, { days: 60, kw: 200 });
  const bdir = path.join(dir, "backups");
  const dest = path.join(bdir, "gsc-2026-09-28.sqlite");
  const fast = await backupPaced(store.file, dest, { targetMBps: 1000 });
  assert.equal(fast.method, "backup", "the online backup API is used (Node 22.16+)");
  assert.deepEqual(fs.readdirSync(bdir), ["gsc-2026-09-28.sqlite"], "only the finished copy is left");
  const copy = new DatabaseSync(dest, { readOnly: true });
  assert.equal(copy.prepare("SELECT count(*) n FROM d_query").get().n, new DatabaseSync(store.file, { readOnly: true }).prepare("SELECT count(*) n FROM d_query").get().n, "every row is in the copy");
  copy.close();

  // Paced: 8 pages (32 KB) a step at 1 MB/s is a pause of ~31 ms per step.
  const paced = await backupPaced(store.file, path.join(bdir, "gsc-2026-09-29.sqlite"), { targetMBps: 1, pagesPerStep: 8 });
  const expectMs = (paced.bytes / (1 * 1024 * 1024)) * 1000;
  assert.ok(paced.steps > 3, `copied in steps (${paced.steps})`);
  assert.ok(paced.ms >= expectMs * 0.6, `and paced: ${paced.ms} ms for ${Math.round(paced.bytes / 1e3)} KB, ~${Math.round(expectMs)} ms expected at 1 MB/s`);
  console.log(`  paced copy: ${Math.round(paced.bytes / 1e3)} KB in ${paced.ms} ms, ${paced.steps} steps (unpaced: ${fast.ms} ms)`);

  // Interrupted: a copy stopped part-way never takes the name, and the next run cleans up.
  const cut = path.join(bdir, "gsc-2026-09-30.sqlite");
  await assert.rejects(backupPaced(store.file, cut, { targetMBps: 0.05, pagesPerStep: 16, timeoutMs: 300 }), /did not finish/);
  assert.equal(fs.existsSync(cut), false, "an interrupted copy never takes a backup's name");
  const again = await backupPaced(store.file, cut, { targetMBps: 1000 });
  assert.ok(again.bytes > 0);
  assert.ok(!fs.readdirSync(bdir).some((n) => n.includes(".partial")), "and the next run leaves no partial file");
  console.log("backup: online, paced, verified, renamed; an interrupted one is never kept");
}

// 5. The self-test, started the way the server starts it: a child process in its own folder.
{
  const { createSelfTestRunner } = await import("../server/gscSelfTestRunner.mjs");
  const stDir = path.join(dir, "selftest");
  const runner = createSelfTestRunner({ dir: stDir });
  const origLog = console.log;
  console.log = () => {};
  const started = runner.start({ sites: 2, big: 1, days: 45, writeMBps: 20 });
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(runner.start({ sites: 1 }).code, "already-running", "never two at once");
  for (let i = 0; i < 600 && runner.status().running; i++) await new Promise((r) => setTimeout(r, 200));
  console.log = origLog;
  const st = runner.status();
  assert.equal(st.running, false, "it finished");
  assert.equal(st.report?.ok, true, `every check passed: ${JSON.stringify(st.report?.checks?.filter((c) => !c.pass))} ${st.report?.error ?? ""}`);
  assert.ok(st.report.checks.length >= 12, `${st.report.checks.length} checks ran`);
  assert.deepEqual(fs.readdirSync(stDir), ["report.json"], "and left only its report behind");
  assert.equal(runner.stop().code, "not-running");
  console.log(`self-test runner: a child process, ${st.report.checks.length} checks passed, only report.json left`);
}

// A row that Google repeats across a page boundary (the day in progress moves while the pages are read) is kept once, not
// added to itself: the store sums a repeated key, and a doubled day that turned final was never fetched again.
{
  const { createGscIngest } = await import("../server/gscIngest.mjs");
  const day = "2026-09-20";
  const first = Array.from({ length: 25000 }, (_, i) => ({ keys: [day, `kw ${i}`], clicks: 1, impressions: 2, position: 3 }));
  const repeat = { ...first[24999] }; // the boundary row, seen again on page two
  const query = async (_site, body) => {
    const dims = body.dimensions.join(",");
    if (dims !== "date,query") return body.startRow ? [] : [{ keys: [day, ...body.dimensions.slice(1).map(() => "x")], clicks: 1, impressions: 2, position: 3 }];
    return body.startRow ? [repeat, { keys: [day, "kw tail"], clicks: 5, impressions: 9, position: 2 }] : first;
  };
  let written = null;
  const ing = createGscIngest({
    store: { daysToFetch: () => [toDay(day)], trackedSites: () => [], coverage: () => ({}) },
    write: async (_site, _from, _to, rows) => {
      written = rows;
    },
    query,
    listSites: async () => ["https://dup.example/"],
    pauseMs: 0,
    log: quiet,
    now: () => Date.parse("2026-09-24T12:00:00Z"),
  });
  await ing.syncSite("https://dup.example/");
  const q = written?.query ?? [];
  assert.equal(q.filter((r) => r.keys[0] === "kw 24999").length, 1, "a row repeated across a page boundary is kept once");
  assert.equal(q.length, 25001, "and the row that came after it is still there");
  console.log("gsc ingest: a repeated boundary row is not doubled");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("gsc hardening: ok");
