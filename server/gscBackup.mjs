// ---------------------------------------------------------------------------
// The daily copy of the lifetime GSC store, paced and off the main thread.
//
// The plan's disk does 20 MB/s, shared by every site on it. A copy made in one
// go (VACUUM INTO) held the event loop for its whole length and used all of
// that 20 MB/s while it ran: half a minute for a 0.6 GB store, with every
// other site on the plan slowed meanwhile (audit item 13).
//
// Here a worker thread copies it with SQLite's online backup, `pagesPerStep`
// pages at a time, and sleeps between steps so the copy stays near
// `targetMBps`. The rules backupTo() already follows are kept: written under a
// temporary name, checked (quick_check, has tables), and only then renamed.
// An interrupted copy never takes a backup's name.
//
// Where node:sqlite has no backup() (Node before 22.16), the worker falls back
// to VACUUM INTO: not paced, but still off the main thread.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

/**
 * @param {string} file  the live store
 * @param {string} dest  the backup's final name
 * @param {{ targetMBps?: number, pagesPerStep?: number, timeoutMs?: number, check?: "quick"|"integrity" }} [o]
 * @returns {Promise<{ method: "backup"|"vacuum-into", bytes: number, ms: number, steps: number }>}
 */
export function backupPaced(file, dest, o = {}) {
  // One copy at a time, whoever asks (the daily copy, a client delete, an orphan delete): two or three
  // paced copies at once would take most of the plan's shared 20 MB/s disk.
  const mine = backupQueue.then(() => backupOne(file, dest, o));
  backupQueue = mine.catch(() => {});
  return mine;
}
let backupQueue = Promise.resolve();

/** Room for a full copy of the store plus a margin, or an error saying so (nothing is started). */
export async function assertRoomFor(file, dest, { margin = 64 * 1024 * 1024 } = {}) {
  if (typeof fsp.statfs !== "function") return;
  const need = (await fsp.stat(file)).size + margin;
  const fsInfo = await fsp.statfs(path.dirname(dest)).catch(() => null);
  if (!fsInfo) return;
  const free = Number(fsInfo.bavail) * Number(fsInfo.bsize);
  if (free < need) {
    const mb = (n) => Math.round(n / 1024 / 1024);
    throw Object.assign(new Error(`not enough free disk space for a copy of the store (${mb(free)} MB free, ${mb(need)} MB needed)`), { code: "no-space" });
  }
}

async function backupOne(file, dest, { targetMBps = 5, pagesPerStep = 256, timeoutMs = 30 * 60_000, check = "quick" } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await assertRoomFor(file, dest);
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { file, dest, targetMBps, pagesPerStep, check } });
    const timer = setTimeout(() => {
      // terminate() skips the worker's own clean-up: remove its half-written copy here.
      void w.terminate().finally(() => removeTmp(`${dest}.partial`));
      reject(new Error(`backup did not finish in ${Math.round(timeoutMs / 60_000)} min`));
    }, timeoutMs);
    w.once("message", (m) => {
      clearTimeout(timer);
      if (m.ok) resolve(m.result);
      else reject(new Error(m.error));
    });
    w.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    w.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`backup worker exited with code ${code}`));
    });
  });
}

/** How many times a paced copy may start over (the store written meanwhile) before VACUUM INTO makes it instead. */
const MAX_RESTARTS = 3;

const removeTmp = (tmp) => {
  for (const f of [tmp, `${tmp}-journal`, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true });
};

async function run({ file, dest, targetMBps, pagesPerStep, check: checkKind = "quick" }) {
  const sqlite = await import("node:sqlite");
  const { DatabaseSync } = sqlite;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.partial`;
  removeTmp(tmp);
  const t0 = Date.now();
  let method = "vacuum-into";
  let steps = 0;
  const src = new DatabaseSync(file, { readOnly: true });
  try {
    if (typeof sqlite.backup === "function") {
      method = "backup";
      const pageSize = src.prepare("PRAGMA page_size").get().page_size;
      // Pause after each step so the copy runs near targetMBps. The progress
      // callback runs on this worker's own thread between steps, so sleeping
      // here delays the next step without touching the server's event loop.
      const pauseMs = Math.max(0, Math.round(((pagesPerStep * pageSize) / (targetMBps * 1024 * 1024)) * 1000));
      const nap = new Int32Array(new SharedArrayBuffer(4));
      // SQLite starts an online backup over whenever another connection writes the source, and the write worker commits every
      // few seconds during a first backfill: a paced copy could restart until it hit its 30-minute timeout, and a delete that
      // needs a copy first was refused. After a few restarts it stops, and the copy is made with VACUUM INTO instead (one read
      // transaction, so writes don't disturb it; not paced, but still off the main thread).
      let restarts = 0;
      let lastRemaining = Infinity;
      try {
        await sqlite.backup(src, tmp, {
          rate: pagesPerStep,
          progress: (p) => {
            steps++;
            const remaining = Number(p?.remainingPages);
            if (Number.isFinite(remaining)) {
              if (remaining > lastRemaining) restarts++;
              lastRemaining = remaining;
            }
            if (restarts >= MAX_RESTARTS) throw new Error("the store kept changing while it was copied");
            if (pauseMs) Atomics.wait(nap, 0, 0, pauseMs);
          },
        });
      } catch (e) {
        if (restarts < MAX_RESTARTS) throw e;
        removeTmp(tmp);
        method = "vacuum-into";
        src.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
      }
    } else {
      src.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
    }
  } catch (e) {
    src.close();
    removeTmp(tmp);
    throw e;
  }
  src.close();
  try {
    // The copy inherits the store's WAL mode, which would leave -wal and -shm
    // files beside it. A backup is one self-contained file: fold the log in
    // and switch it to a plain rollback journal before it is checked.
    const own = new DatabaseSync(tmp);
    own.exec("PRAGMA journal_mode = DELETE");
    own.close();
    for (const f of [`${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true });
    const check = new DatabaseSync(tmp, { readOnly: true });
    try {
      // `integrity` is the full check: every page and every index against its table. The daily copies of the small stores use it;
      // the quick one stays the default for the big GSC store's local copy.
      const ok = check.prepare(checkKind === "integrity" ? "PRAGMA integrity_check" : "PRAGMA quick_check").get();
      const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get();
      if (Object.values(ok ?? {})[0] !== "ok" || !tables?.n) throw new Error("the copy did not verify");
    } finally {
      check.close();
    }
    for (const f of [dest, `${dest}-journal`]) fs.rmSync(f, { force: true });
    fs.renameSync(tmp, dest);
  } catch (e) {
    removeTmp(tmp);
    throw e;
  }
  return { method, bytes: fs.statSync(dest).size, ms: Date.now() - t0, steps };
}

/**
 * Open a database file read-only on a worker thread, run `PRAGMA integrity_check` (unless `integrity: false`), and count the rows of
 * every table. Used on a copy before it is uploaded (the counts go into the set's manifest) and on a restored copy (they are compared
 * with the manifest's). `sizes: true` adds the bytes each table and index takes (SQLite's dbstat; left out where the build has none).
 * @returns {Promise<{ integrity: string|null, tables: Record<string, number>, sizes?: Record<string, number> }>}
 */
export function inspectSqlite(file, { timeoutMs = 30 * 60_000, integrity = true, sizes = false } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { inspect: file, integrity, sizes } });
    const timer = setTimeout(() => {
      void w.terminate();
      reject(new Error(`checking ${path.basename(file)} did not finish in ${Math.round(timeoutMs / 60_000)} min`));
    }, timeoutMs);
    w.once("message", (m) => {
      clearTimeout(timer);
      if (m.ok) resolve(m.result);
      else reject(new Error(m.error));
    });
    w.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    w.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`check worker exited with code ${code}`));
    });
  });
}

async function inspect(file, { integrity: wantIntegrity = true, sizes: wantSizes = false } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    let integrity = null;
    if (wantIntegrity) {
      const first = db.prepare("PRAGMA integrity_check").all();
      // One row "ok" when sound; otherwise a row per problem (the first few are enough to read).
      integrity = first.length === 1 && Object.values(first[0])[0] === "ok" ? "ok" : first.slice(0, 5).map((r) => Object.values(r)[0]).join("; ");
    }
    const tables = {};
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
      tables[t.name] = Number(db.prepare(`SELECT COUNT(*) AS n FROM "${String(t.name).replaceAll('"', '""')}"`).get().n);
    }
    const out = { integrity, tables };
    if (wantSizes) {
      try {
        out.sizes = Object.fromEntries(db.prepare("SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name").all().map((r) => [r.name, Number(r.bytes)]));
      } catch {
        /* this SQLite has no dbstat: the row counts stand in */
      }
    }
    return out;
  } finally {
    db.close();
  }
}

if (!isMainThread && parentPort && workerData?.dest) {
  run(workerData).then(
    (result) => parentPort.postMessage({ ok: true, result }),
    (e) => parentPort.postMessage({ ok: false, error: String(e?.message || e) }),
  );
} else if (!isMainThread && parentPort && workerData?.inspect) {
  inspect(workerData.inspect, workerData).then(
    (result) => parentPort.postMessage({ ok: true, result }),
    (e) => parentPort.postMessage({ ok: false, error: String(e?.message || e) }),
  );
}

/**
 * The whole-store copies taken right before a permanent client delete
 * (gscApi.mjs, purge-<client>-<time>.sqlite) are there to undo a mistaken
 * delete, and each is a full copy of the store: kept 30 days — the trash
 * window a delete already sat through — and never more than the newest 5.
 */
export async function prunePurgeCopies(dir, { now = Date.now(), keepDays = 30, keepMax = 5, log = console } = {}) {
  let all;
  try {
    all = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const names = all.filter((n) => /^purge-.+\.sqlite$/.test(n));
  const withTime = [];
  for (const n of names) {
    const st = await fsp.stat(path.join(dir, n)).catch(() => null);
    if (st) withTime.push({ n, t: st.mtimeMs, orphan: n.startsWith("purge-orphan-") });
  }
  withTime.sort((a, b) => b.t - a.t);
  // Counted apart: a run of orphan removals never pushes out a client delete's copy inside its undo window.
  const drop = [false, true].flatMap((orphan) => withTime.filter((f) => f.orphan === orphan).filter((f, i) => i >= keepMax || now - f.t > keepDays * 86_400_000).map((f) => f.n));
  // A copy cut short by a restart leaves its temporary file behind: gone after a day.
  for (const n of all.filter((x) => /\.partial(-journal|-wal|-shm)?$/.test(x))) {
    const st = await fsp.stat(path.join(dir, n)).catch(() => null);
    if (st && now - st.mtimeMs > 86_400_000) drop.push(n);
  }
  for (const n of drop) {
    await fsp.unlink(path.join(dir, n)).catch(() => {});
    log.log(`[ranklens] removed old pre-delete copy ${n}`);
  }
  return drop;
}
