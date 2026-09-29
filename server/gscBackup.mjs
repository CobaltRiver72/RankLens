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
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

/**
 * @param {string} file  the live store
 * @param {string} dest  the backup's final name
 * @param {{ targetMBps?: number, pagesPerStep?: number, timeoutMs?: number }} [o]
 * @returns {Promise<{ method: "backup"|"vacuum-into", bytes: number, ms: number, steps: number }>}
 */
export function backupPaced(file, dest, { targetMBps = 5, pagesPerStep = 256, timeoutMs = 30 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { file, dest, targetMBps, pagesPerStep } });
    const timer = setTimeout(() => {
      void w.terminate();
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

const removeTmp = (tmp) => {
  for (const f of [tmp, `${tmp}-journal`, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true });
};

async function run({ file, dest, targetMBps, pagesPerStep }) {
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
      await sqlite.backup(src, tmp, {
        rate: pagesPerStep,
        progress: () => {
          steps++;
          if (pauseMs) Atomics.wait(nap, 0, 0, pauseMs);
        },
      });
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
      const ok = check.prepare("PRAGMA quick_check").get();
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

if (!isMainThread && workerData?.dest && parentPort) {
  run(workerData).then(
    (result) => parentPort.postMessage({ ok: true, result }),
    (e) => parentPort.postMessage({ ok: false, error: String(e?.message || e) }),
  );
}
