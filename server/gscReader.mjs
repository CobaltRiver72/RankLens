// ---------------------------------------------------------------------------
// Reads from the lifetime GSC store, answered on a worker thread
// (gscReadWorker.mjs) so a big read never holds the event loop (audit item 12).
//
//   const reader = await createGscReader(store);
//   const rows = await reader.read("queries", site, start, end, opts);
//
// Falls back to the in-process store, the way it worked before, when the
// worker is not there: it failed to start, or it crashed (it is restarted, with
// a pause, for the next read). A read that TIMED OUT, or was in flight when a
// stuck worker was replaced, is not run again here: it answers 503. Running a
// 60 s+ read on the main thread stopped sign-in and the vault answering, and
// terminating the worker sent every other read in flight here at once.
// ---------------------------------------------------------------------------

import { Worker } from "node:worker_threads";

/** The store's read functions. Everything else — writes, tracking, deletes, coverage — stays on the main thread. */
export const GSC_READS = ["summary", "queries", "pages", "queryPages", "series", "rankingUrls", "fleetSummary", "devices", "countries"];

/**
 * @param {import("./gscStore.mjs").GscStore} store  the main-thread store (writer, and the fallback reader)
 * @param {{ timeoutMs?: number, restartPauseMs?: number, log?: Pick<Console, "warn"|"log"> }} [o]
 */
export async function createGscReader(store, { timeoutMs = 60_000, restartPauseMs = 5_000, log = console } = {}) {
  const allowed = new Set(GSC_READS);
  let worker = null;
  let ready = null; // Promise<boolean> while starting
  let nextId = 1;
  let restartAfter = 0;
  const pending = new Map(); // id -> { resolve, reject, timer }
  const stats = { worker: 0, fallback: 0, starts: 0, lastError: null };
  const NO_WORKER = Symbol("no worker");

  function failAll(err) {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
      pending.delete(id);
    }
  }

  function start() {
    if (ready) return ready;
    ready = new Promise((resolve) => {
      let w;
      try {
        w = new Worker(new URL("./gscReadWorker.mjs", import.meta.url), { workerData: { file: store.file, reads: GSC_READS } });
      } catch (e) {
        stats.lastError = String(e?.message || e);
        log.warn(`[gsc] read worker could not start, reading on the main thread: ${stats.lastError}`);
        restartAfter = Date.now() + restartPauseMs;
        ready = null;
        return resolve(false);
      }
      let up = false;
      w.on("message", (m) => {
        if (m?.ready) {
          up = true;
          worker = w;
          if (stats.starts++ > 0) log.log("[gsc] read worker restarted");
          w.unref(); // idle: never keeps the process alive on its own
          return resolve(true);
        }
        const p = pending.get(m?.id);
        if (!p) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (pending.size === 0) w.unref();
        if (m.ok) p.resolve(m.value);
        else p.reject(new Error(m.error));
      });
      const down = (why) => {
        stats.lastError = why;
        if (worker === w) worker = null;
        ready = null;
        restartAfter = Date.now() + restartPauseMs;
        failAll(new Error(`read worker stopped: ${why}`));
        if (!up) resolve(false);
      };
      w.on("error", (e) => {
        log.warn(`[gsc] read worker error: ${e?.message || e}`);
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
      const timer = setTimeout(() => {
        pending.delete(id);
        // A read this slow means the worker is stuck: replace it, and answer this one here.
        stats.lastError = `timed out after ${timeoutMs} ms (${fn})`;
        log.warn(`[gsc] read worker ${stats.lastError}; restarting it`);
        void w.terminate();
        reject(new Error(stats.lastError));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      w.ref(); // a read in flight keeps the process up until it answers
      w.postMessage({ id, fn, args });
    });
  }

  /** One read, on the worker when it is there, else here. */
  async function read(fn, ...args) {
    if (!allowed.has(fn)) throw new Error(`not a read: ${fn}`);
    let value = NO_WORKER;
    try {
      value = await viaWorker(fn, args);
    } catch (e) {
      // A SQL error is the read's own answer, the same on either thread.
      if (!/^read worker stopped|timed out/.test(e.message)) throw e;
      // The worker hung on this read, or went away while it was in flight: not re-run on the main thread (see the header).
      stats.busy = (stats.busy ?? 0) + 1;
      throw Object.assign(new Error(`The Search Console store is busy (${e.message}). Try again in a moment.`), { status: 503, code: "gsc-busy" });
    }
    if (value !== NO_WORKER) {
      stats.worker++;
      return value;
    }
    stats.fallback++;
    return store[fn](...args);
  }

  await start();
  return {
    read,
    status: () => ({ running: !!worker, ...stats }),
    close: async () => {
      failAll(new Error("reader closed"));
      if (worker) await worker.terminate();
      worker = null;
    },
  };
}
