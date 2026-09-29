// ---------------------------------------------------------------------------
// The lifetime GSC store's load-and-crash test, run on the host it will live
// on — the gate before any client's full history is loaded
// (docs/STORAGE-COMPARISON-2026-09-28.md §4).
//
// Always in its own folder with its own file: never the live store. It
//   1. loads `sites` synthetic properties shaped like So Fresh So Clean
//      (≈ 297 keyword rows, 377 keyword × page rows, 38 page rows a day,
//      8,000 keywords, 600 pages, `days` days), plus `big` large ones shaped
//      like the audit's 261 MB property; writes paced to `writeMBps`;
//   2. runs the reads the app and the MCP make, for every property, through
//      the read worker — all history, 90 days, 28 days — and records how long
//      each takes, the main thread's longest pause, and memory;
//   3. kills a writer part-way through a write (a separate process, SIGKILL)
//      and checks the store is intact and has no half-written day;
//   4. interrupts a paced backup, then takes one, restores it, and compares
//      every table row for row (counts and click sums per property);
//   5. deletes a large property and compacts in slices, timing the pauses;
//   6. writes report.json and, unless keep, removes everything it made.
//
//   node server/gscSelfTest.mjs --dir /tmp/gsc-selftest [--sites 60] [--big 2] [--days 486] [--writeMBps 8] [--keep]
//
// The server can start it (POST /api/gsc/selftest) as a child process, so a
// crash here can never take the site down. Progress is one JSON line per step
// on stdout; the report is the last line.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openGscStore, toDay, fromDay } from "./gscStore.mjs";
import { createGscReader } from "./gscReader.mjs";
import { createGscWriter } from "./gscWriter.mjs";
import { backupPaced } from "./gscBackup.mjs";

const HERE = fileURLToPath(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const emit = (o) => process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`);

/** A small deterministic PRNG, so a run is repeatable. */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** One property's days [from, to], shaped by `shape`. Keyword popularity is skewed, as real data is. */
function synthDays(siteIdx, from, to, shape) {
  const r = rng(siteIdx * 7919 + from);
  const host = `site${siteIdx}.selftest.invalid`;
  const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
  const pick = (n) => Math.floor(n * r() ** 2.2); // skewed toward the head
  for (let d = from; d <= to; d++) {
    const seen = new Set();
    for (let i = 0; i < shape.queryPerDay; i++) {
      const q = pick(shape.keywords);
      if (seen.has(q)) continue;
      seen.add(q);
      const impr = 1 + Math.floor(40 * r() ** 3);
      const pos = 1 + 60 * r() ** 1.5;
      const clicks = r() < 0.05 ? 1 : 0;
      const kw = `kw${siteIdx}-${q} service city`;
      rows.query.push({ day: d, keys: [kw], clicks, impressions: impr, position: pos });
      const nPages = r() < shape.qpPerQuery - 1 ? 2 : 1;
      for (let k = 0; k < nPages; k++) {
        const p = (q * 31 + k * 97) % shape.pages;
        rows.queryPage.push({ day: d, keys: [kw, `https://${host}/p${p}/`], clicks: k ? 0 : clicks, impressions: Math.max(1, Math.round(impr / (k + 1))), position: pos + k * 3 });
      }
    }
    for (let p = 0; p < shape.pagePerDay; p++) rows.page.push({ day: d, keys: [`https://${host}/p${pick(shape.pages)}/`], clicks: 0, impressions: 5, position: 20 });
    for (const dev of ["DESKTOP", "MOBILE", "TABLET"]) rows.device.push({ day: d, keys: [dev], clicks: 1, impressions: 30, position: 18 });
    for (let c = 0; c < shape.countryPerDay; c++) rows.country.push({ day: d, keys: [`c${c}`], clicks: 0, impressions: 3, position: 25 });
    rows.total.push({ day: d, keys: [], clicks: 3, impressions: 300, position: 19 });
  }
  // Duplicate (day, key) pairs would violate the primary key: the store expects GSC's own uniqueness.
  const dedupe = (list) => {
    const m = new Map();
    for (const x of list) m.set(`${x.day}\u0000${x.keys.join("\u0000")}`, x);
    return [...m.values()];
  };
  for (const k of Object.keys(rows)) rows[k] = dedupe(rows[k]);
  return rows;
}

export const SMALL = { keywords: 8000, pages: 600, queryPerDay: 330, qpPerQuery: 1.27, pagePerDay: 38, countryPerDay: 26 };
export const LARGE = { keywords: 120000, pages: 6000, queryPerDay: 3300, qpPerQuery: 1.9, pagePerDay: 600, countryPerDay: 60 };

const siteUrl = (i) => `https://site${i}.selftest.invalid/`;

/** Load one property in 30-day chunks, pacing to writeMBps by the file's growth. */
async function loadSite(store, i, shape, days, writeMBps) {
  const last = toDay("2026-09-27");
  const first = last - days + 1;
  for (let from = first; from <= last; from += 30) {
    const to = Math.min(last, from + 29);
    const before = store.sizeBytes();
    const t0 = performance.now();
    store.replaceDays(siteUrl(i), from, to, synthDays(i, from, to, shape), (d) => d < last - 3);
    const grew = Math.max(0, store.sizeBytes() - before);
    const minMs = (grew / (writeMBps * 1024 * 1024)) * 1000;
    const took = performance.now() - t0;
    if (minMs > took) await sleep(minMs - took);
  }
}

function pct(list, p) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(1);
}

/** Run `work` while measuring the main thread's longest pause between 5 ms ticks. */
async function withPauseMeter(work) {
  let last = performance.now();
  let max = 0;
  const t = setInterval(() => {
    const now = performance.now();
    max = Math.max(max, now - last - 5);
    last = now;
  }, 5);
  try {
    const value = await work();
    return { value, maxPauseMs: +max.toFixed(1) };
  } finally {
    clearInterval(t);
  }
}

function tableCounts(file) {
  const { DatabaseSync } = globalThis.__sqlite;
  const d = new DatabaseSync(file, { readOnly: true });
  const out = {};
  for (const t of ["d_total", "d_query", "d_page", "d_qp", "d_device", "d_country", "fetched", "term", "url", "site"]) {
    out[t] = d.prepare(`SELECT count(*) n FROM ${t}`).get().n;
  }
  out.clicksBySite = Object.fromEntries(d.prepare("SELECT s.url u, sum(q.clicks) c, sum(q.impr) i FROM d_query q JOIN site s ON s.id = q.site GROUP BY s.url").all().map((r) => [r.u, `${r.c}/${r.i}`]));
  out.integrity = d.prepare("PRAGMA integrity_check").get().integrity_check;
  d.close();
  return out;
}

/** The part run in a separate process for the crash test: write until killed. */
async function crashWriter(file) {
  const { store } = await openGscStore(file);
  process.stdout.write("writing\n");
  for (let n = 0; ; n++) {
    const from = toDay("2020-01-01") + (n % 20) * 30;
    store.replaceDays(siteUrl(9999), from, from + 29, synthDays(9999, from, from + 29, LARGE), () => true);
  }
}

export async function runSelfTest({ dir, sites = 60, big = 2, days = 486, writeMBps = 8, keep = false }) {
  globalThis.__sqlite = await import("node:sqlite");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "selftest.sqlite");
  const report = { startedAt: new Date().toISOString(), node: process.version, params: { sites, big, days, writeMBps }, checks: [], ok: true };
  const check = (name, pass, detail) => {
    report.checks.push({ name, pass: !!pass, ...(detail === undefined ? {} : { detail }) });
    if (!pass) report.ok = false;
    emit({ step: "check", name, pass: !!pass, detail });
  };

  try {
    // 1. Load.
    const opened = await openGscStore(file);
    if (!opened.ok) throw new Error(opened.reason);
    const store = opened.store;
    const tLoad = performance.now();
    for (let i = 0; i < sites + big; i++) {
      const isBig = i >= sites;
      const t0 = performance.now();
      await loadSite(store, i, isBig ? LARGE : SMALL, days, writeMBps);
      emit({ step: "load", site: i, big: isBig, ms: Math.round(performance.now() - t0), sizeMB: +(store.sizeBytes() / 1e6).toFixed(1), rssMB: Math.round(process.memoryUsage().rss / 1e6) });
    }
    report.load = { ms: Math.round(performance.now() - tLoad), sizeMB: +(store.sizeBytes() / 1e6).toFixed(1), counts: tableCounts(file) };
    check("load finished and the store is intact", report.load.counts.integrity === "ok", report.load.sizeMB + " MB");

    // 2. Reads, through the worker, with the main thread's pauses measured.
    const reader = await createGscReader(store, { timeoutMs: 120_000 });
    check("the read worker is running", reader.status().running);
    const last = "2026-09-27";
    const ranges = { all: [fromDay(toDay(last) - days + 1), last], d90: [fromDay(toDay(last) - 89), last], d28: [fromDay(toDay(last) - 27), last] };
    const timings = {};
    let maxPause = 0;
    let peakRss = 0;
    for (let i = 0; i < sites + big; i++) {
      const s = siteUrl(i);
      for (const [rk, [a, b]] of Object.entries(ranges)) {
        for (const [name, fn, args] of [
          ["summary", "summary", [s, a, b]],
          ["queries", "queries", [s, a, b, { limit: 500000 }]],
          ["pages", "pages", [s, a, b, { limit: 500000 }]],
          ["queryPages", "queryPages", [s, a, b, { limit: 1000000 }]],
          ["series", "series", [s, a, b, {}]],
        ]) {
          const key = `${i >= sites ? "big" : "small"}:${name}:${rk}`;
          const t0 = performance.now();
          const { maxPauseMs } = await withPauseMeter(() => reader.read(fn, ...args));
          (timings[key] ??= []).push(performance.now() - t0);
          maxPause = Math.max(maxPause, maxPauseMs);
          peakRss = Math.max(peakRss, process.memoryUsage().rss);
        }
      }
    }
    const t0 = performance.now();
    await reader.read("fleetSummary", ...ranges.d28);
    timings["fleet:fleetSummary:d28"] = [performance.now() - t0];
    report.reads = Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, { n: v.length, p50: pct(v, 50), p95: pct(v, 95), max: pct(v, 100) }]));
    report.mainThreadMaxPauseMs = +maxPause.toFixed(1);
    report.peakRssMB = Math.round(peakRss / 1e6);
    report.readerStats = reader.status();
    check("reads never paused the main thread for more than 100 ms", maxPause < 100, `${report.mainThreadMaxPauseMs} ms`);
    check("every read went through the worker", reader.status().fallback === 0, reader.status());
    await reader.close();

    // 3. A writer killed mid-write.
    store.close();
    const before = tableCounts(file);
    const child = spawn(process.execPath, [HERE, "--crash-writer", file], { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((resolve) => child.stdout.once("data", resolve));
    await sleep(1500);
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    const reopened = await openGscStore(file);
    const afterCrash = tableCounts(file);
    check("after a writer is killed mid-write, the store opens and passes integrity_check", reopened.ok && afterCrash.integrity === "ok", afterCrash.integrity);
    {
      const { DatabaseSync } = globalThis.__sqlite;
      const d = new DatabaseSync(file, { readOnly: true });
      const crashSite = d.prepare("SELECT id FROM site WHERE url = ?").get(siteUrl(9999))?.id;
      const orphan = crashSite ? d.prepare("SELECT count(*) n FROM d_query q WHERE q.site = ? AND NOT EXISTS (SELECT 1 FROM fetched f WHERE f.site = q.site AND f.day = q.day)").get(crashSite).n : 0;
      d.close();
      check("no half-written day: every stored day is recorded as fetched", orphan === 0, { orphanRows: orphan });
    }
    check("the data from before the crash is unchanged", JSON.stringify(Object.fromEntries(Object.entries(before.clicksBySite))) === JSON.stringify(Object.fromEntries(Object.entries(afterCrash.clicksBySite).filter(([u]) => u !== siteUrl(9999)))));
    const store2 = reopened.store;
    store2.deleteSite(siteUrl(9999));
    store2.compactIfSparse({ minBytes: 0 });

    // 4. Backups: an interrupted one is never kept; a finished one restores exactly.
    const bdir = path.join(dir, "backups");
    const cut = path.join(bdir, "interrupted.sqlite");
    let interrupted = false;
    await backupPaced(file, cut, { targetMBps: 0.5, pagesPerStep: 32, timeoutMs: 1500 }).catch(() => (interrupted = true));
    check("an interrupted backup never takes a backup's name", interrupted && !fs.existsSync(cut));
    const dest = path.join(bdir, "full.sqlite");
    const b = await withPauseMeter(() => backupPaced(file, dest, { targetMBps: writeMBps }));
    report.backup = { ...b.value, mainThreadMaxPauseMs: b.maxPauseMs, MBps: +(b.value.bytes / 1e6 / (b.value.ms / 1000)).toFixed(1) };
    check("the backup kept the main thread free", b.maxPauseMs < 100, `${b.maxPauseMs} ms`);
    const restored = path.join(dir, "restored.sqlite");
    fs.copyFileSync(dest, restored);
    const live = tableCounts(file);
    const back = tableCounts(restored);
    check("a restored backup matches the store, table by table and property by property", JSON.stringify(live) === JSON.stringify(back), { live: live.d_qp, restored: back.d_qp });

    // 5. Delete a large property and compact in slices.
    if (big > 0) {
      const grown = store2.sizeBytes();
      const t1 = performance.now();
      // Through the write worker, as the server does it.
      const writer = await createGscWriter(store2);
      check("the write worker is running", writer.status().running);
      const dl = await withPauseMeter(() => writer.deleteSiteInSlices(siteUrl(sites), { wantTrace: true }));
      const del = performance.now() - t1;
      const delTrace = dl.value?.trace ?? [];
      const cRaw = await withPauseMeter(() => writer.compactInSlices({ minBytes: 0, wantTrace: true }));
      const c = { value: { compacted: cRaw.value?.compacted, pagesFreed: cRaw.value?.pagesFreed }, maxPauseMs: cRaw.maxPauseMs };
      const cTrace = cRaw.value?.trace ?? [];
      await writer.close();
      const slowest = (t, k) => [...t].sort((a, b) => b.ms - a.ms).slice(0, k);
      report.deleteBig = {
        deleteMs: Math.round(del),
        deleteMaxPauseMs: dl.maxPauseMs,
        deleteSlices: delTrace.length,
        slowestDeleteSlices: slowest(delTrace, 6),
        compact: c.value,
        compactMaxPauseMs: c.maxPauseMs,
        slowestCompactSteps: slowest(cTrace, 6),
        fromMB: +(grown / 1e6).toFixed(1),
        toMB: +(store2.sizeBytes() / 1e6).toFixed(1),
      };
      check("deleting a large property never paused the main thread for more than 100 ms", dl.maxPauseMs < 100, `${dl.maxPauseMs} ms over ${Math.round(del)} ms`);
      check("compaction after a delete never paused the main thread for more than 100 ms", c.maxPauseMs < 100, `${c.maxPauseMs} ms`);
      check("and gave the space back", store2.sizeBytes() < grown * 0.9, report.deleteBig);
    }
    store2.close();
  } catch (e) {
    report.ok = false;
    report.error = String(e?.stack || e);
    emit({ step: "error", error: report.error });
  } finally {
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
    if (!keep) for (const f of fs.readdirSync(dir)) if (f !== "report.json") fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }
  emit({ step: "done", ok: report.ok, report });
  return report;
}

if (process.argv[1] === HERE) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--crash-writer") {
    await crashWriter(argv[1]);
  } else {
    const opt = (name, dflt) => {
      const i = argv.indexOf(`--${name}`);
      return i === -1 ? dflt : argv[i + 1];
    };
    const dir = opt("dir", null);
    if (!dir) {
      console.error("usage: node server/gscSelfTest.mjs --dir <empty folder> [--sites 60] [--big 2] [--days 486] [--writeMBps 8] [--keep]");
      process.exit(2);
    }
    const r = await runSelfTest({ dir, sites: Number(opt("sites", 60)), big: Number(opt("big", 2)), days: Number(opt("days", 486)), writeMBps: Number(opt("writeMBps", 8)), keep: argv.includes("--keep") });
    process.exit(r.ok ? 0 : 1);
  }
}
