// ---------------------------------------------------------------------------
// The heavy writes, answered on the write worker (gscWriteWorker.mjs) so a
// stalled disk never holds the event loop:
//
//   const writer = await createGscWriter(store);
//   await writer.replaceDays(site, from, to, rows, finalUpTo);
//   await writer.deleteSiteInSlices(site);
//   await writer.compactInSlices();
//
// One call at a time, in order. Falls back to the main-thread store whenever
// the worker is not there (it failed to start or crashed; restarted with a
// pause), so the worst case is the old behaviour, never a lost write. A write
// that fails inside the worker (SQL error) is reported, never retried here.
// ---------------------------------------------------------------------------

import { Worker } from "node:worker_threads";

// setTracked / setDeleted are tiny, but on the main thread they waited (busy_timeout, up to 15 s) behind a big write transaction with
// the event loop held: they go through the same queue.
export const GSC_WRITES = ["replaceDays", "deleteSiteInSlices", "compactInSlices", "setTracked", "setDeleted"];

/**
 * @param {import("./gscStore.mjs").GscStore} store
 * @param {{ restartPauseMs?: number, log?: Pick<Console, "warn"|"log"> }} [o]
 */
export async function createGscWriter(store, { restartPauseMs = 5_000, log = console } = {}) {
  let worker = null;
  let ready = null;
  let nextId = 1;
  let restartAfter = 0;
  const pending = new Map();
  const stats = { worker: 0, fallback: 0, starts: 0, lastError: null };
  let queue = Promise.resolve();

  const local = {
    replaceDays: (site, from, to, rows, finalUpTo) => store.replaceDays(site, from, to, rows, (d) => d <= finalUpTo),
    deleteSiteInSlices: (site, o) => store.deleteSiteInSlices(site, o),
    compactInSlices: (o) => store.compactInSlices(o),
    setTracked: (site, on) => store.setTracked(site, on),
    setDeleted: (site, on, client) => store.setDeleted(site, on, client),
  };

  function failAll(err) {
    for (const [id, p] of pending) {
      p.reject(err);
      pending.delete(id);
    }
  }

  function start() {
    if (ready) return ready;
    ready = new Promise((resolve) => {
      let w;
      try {
        w = new Worker(new URL("./gscWriteWorker.mjs", import.meta.url), { workerData: { file: store.file, writes: GSC_WRITES } });
      } catch (e) {
        stats.lastError = String(e?.message || e);
        log.warn(`[gsc] write worker could not start, writing on the main thread: ${stats.lastError}`);
        restartAfter = Date.now() + restartPauseMs;
        ready = null;
        return resolve(false);
      }
      let up = false;
      w.on("message", (m) => {
        if (m?.ready) {
          up = true;
          worker = w;
          if (stats.starts++ > 0) log.log("[gsc] write worker restarted");
          w.unref();
          return resolve(true);
        }
        const p = pending.get(m?.id);
        if (!p) return;
        pending.delete(m.id);
        if (pending.size === 0) w.unref();
        if (m.ok) p.resolve(m.value);
        else p.reject(Object.assign(new Error(m.error), { fromWorker: true }));
      });
      const down = (why) => {
        stats.lastError = why;
        if (worker === w) worker = null;
        ready = null;
        restartAfter = Date.now() + restartPauseMs;
        failAll(new Error(`write worker stopped: ${why}`));
        if (!up) resolve(false);
      };
      w.on("error", (e) => {
        log.warn(`[gsc] write worker error: ${e?.message || e}`);
        down(String(e?.message || e));
      });
      w.on("exit", (code) => {
        if (worker === w || !up) down(`exited with code ${code}`);
      });
    });
    return ready;
  }

  async function run(fn, args) {
    if (!worker && Date.now() >= restartAfter) await start();
    const w = worker;
    if (w) {
      try {
        const value = await new Promise((resolve, reject) => {
          const id = nextId++;
          pending.set(id, { resolve, reject });
          w.ref();
          w.postMessage({ id, fn, args });
        });
        stats.worker++;
        return value;
      } catch (e) {
        // The write's own failure is the answer. Only a worker that went away
        // mid-call is retried here — and a transaction that did not commit
        // left nothing behind, so running it again is safe.
        if (e.fromWorker) throw e;
      }
    }
    stats.fallback++;
    return local[fn](...args);
  }

  /** Writes run one at a time, in the order asked. */
  function enqueue(fn, args) {
    const p = queue.then(() => run(fn, args));
    queue = p.catch(() => {});
    return p;
  }

  await start();
  return {
    replaceDays: (...a) => enqueue("replaceDays", a),
    deleteSiteInSlices: (...a) => enqueue("deleteSiteInSlices", a),
    compactInSlices: (...a) => enqueue("compactInSlices", a),
    setTracked: (...a) => enqueue("setTracked", a),
    setDeleted: (...a) => enqueue("setDeleted", a),
    status: () => ({ running: !!worker, ...stats }),
    close: async () => {
      failAll(new Error("writer closed"));
      if (worker) await worker.terminate();
      worker = null;
    },
  };
}
