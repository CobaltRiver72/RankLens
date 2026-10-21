// ---------------------------------------------------------------------------
// The GA4 store's reads and writes on worker threads (the pattern of gscReader.mjs and gscWriter.mjs, in one file):
//
//   const writer = await createGa4Writer(store);   await writer.call("replaceDays", client, from, to, rows, flags, finalUpTo);
//   const reader = await createGa4Reader(store);   const r = await reader.read("pages", client, start, end, opts);
//
// Writes run one at a time, in order. Both fall back to the main-thread store whenever the worker is not there (it failed to start or
// crashed; restarted after a pause), so the worst case is the old behaviour, never a lost write. A SQL error inside the worker is the
// call's own answer and is reported, never retried. A read that timed out is not re-run on the main thread: it answers 503.
// ---------------------------------------------------------------------------

import { Worker } from "node:worker_threads";
import { GA4_READS, GA4_WRITES } from "./ga4Store.mjs";

function createPool({ workerFile, store, fns, label, timeoutMs = 0, restartPauseMs = 5_000, serial = false, log = console }) {
  const allowed = new Set(fns);
  let worker = null;
  let ready = null;
  let nextId = 1;
  let restartAfter = 0;
  const pending = new Map();
  const stats = { worker: 0, fallback: 0, starts: 0, lastError: null, busy: 0 };
  const NO_WORKER = Symbol("no worker");
  let queue = Promise.resolve();

  const failAll = (err) => {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
      pending.delete(id);
    }
  };

  function start() {
    if (ready) return ready;
    ready = new Promise((resolve) => {
      let w;
      try {
        w = new Worker(new URL(workerFile, import.meta.url), { workerData: { file: store.file, fns } });
      } catch (e) {
        stats.lastError = String(e?.message || e);
        log.warn(`[ga4] ${label} worker could not start, using the main thread: ${stats.lastError}`);
        restartAfter = Date.now() + restartPauseMs;
        ready = null;
        return resolve(false);
      }
      let up = false;
      w.on("message", (m) => {
        if (m?.ready) {
          up = true;
          worker = w;
          if (stats.starts++ > 0) log.log(`[ga4] ${label} worker restarted`);
          w.unref();
          return resolve(true);
        }
        const p = pending.get(m?.id);
        if (!p) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (pending.size === 0) w.unref();
        if (m.ok) p.resolve(m.value);
        else p.reject(Object.assign(new Error(m.error), { fromWorker: true }));
      });
      const down = (why) => {
        stats.lastError = why;
        if (worker === w) worker = null;
        ready = null;
        restartAfter = Date.now() + restartPauseMs;
        failAll(new Error(`${label} worker stopped: ${why}`));
        if (!up) resolve(false);
      };
      w.on("error", (e) => {
        log.warn(`[ga4] ${label} worker error: ${e?.message || e}`);
        down(String(e?.message || e));
      });
      w.on("exit", (code) => {
        if (worker === w || !up) down(`exited with code ${code}`);
      });
    });
    return ready;
  }

  async function viaWorker(fn, args) {
    if (!worker) {
      if (Date.now() < restartAfter) return NO_WORKER;
      if (!(await start())) return NO_WORKER;
    }
    const w = worker;
    if (!w) return NO_WORKER;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            pending.delete(id);
            stats.lastError = `timed out after ${timeoutMs} ms (${fn})`;
            log.warn(`[ga4] ${label} worker ${stats.lastError}; restarting it`);
            void w.terminate();
            reject(new Error(stats.lastError));
          }, timeoutMs)
        : null;
      pending.set(id, { resolve, reject, timer });
      w.ref();
      w.postMessage({ id, fn, args });
    });
  }

  async function run(fn, args) {
    if (!allowed.has(fn)) throw new Error(`not allowed: ${fn}`);
    let value = NO_WORKER;
    try {
      value = await viaWorker(fn, args);
    } catch (e) {
      if (e.fromWorker) throw e;
      if (timeoutMs) {
        // A read that hung or lost its worker is not run again here: a long read on the main thread would hold sign-in and the vault.
        stats.busy++;
        throw Object.assign(new Error(`The Analytics store is busy (${e.message}). Try again in a moment.`), { status: 503, code: "ga4-busy" });
      }
      // A write that never committed left nothing behind, so running it here is safe.
    }
    if (value !== NO_WORKER) {
      stats.worker++;
      return value;
    }
    stats.fallback++;
    return store[fn](...args);
  }

  return {
    start,
    call: (fn, ...args) => {
      if (!serial) return run(fn, args);
      const p = queue.then(() => run(fn, args));
      queue = p.catch(() => {});
      return p;
    },
    status: () => ({ running: !!worker, ...stats }),
    close: async () => {
      failAll(new Error(`${label} closed`));
      if (worker) await worker.terminate();
      worker = null;
    },
  };
}

/** @param {import("./ga4Store.mjs").Ga4Store} store */
export async function createGa4Writer(store, o = {}) {
  const pool = createPool({ workerFile: "./ga4WriteWorker.mjs", store, fns: GA4_WRITES, label: "write", serial: true, ...o });
  await pool.start();
  return { call: pool.call, status: pool.status, close: pool.close };
}

/** @param {import("./ga4Store.mjs").Ga4Store} store */
export async function createGa4Reader(store, o = {}) {
  const pool = createPool({ workerFile: "./ga4ReadWorker.mjs", store, fns: GA4_READS, label: "read", timeoutMs: o.timeoutMs ?? 60_000, ...o });
  await pool.start();
  return { read: pool.call, status: pool.status, close: pool.close };
}
