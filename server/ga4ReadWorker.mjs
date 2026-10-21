// The read side of the GA4 store, on its own thread (the pattern of gscReadWorker.mjs): a long range summed over a big client never holds the
// event loop. The connection is read-only, so a message can never write. Only the functions in workerData.fns can be called.
import { parentPort, workerData } from "node:worker_threads";
import { openGa4Store } from "./ga4Store.mjs";

const opened = await openGa4Store(workerData.file, { readOnly: true });
if (!opened.ok) throw new Error(opened.reason);
const store = opened.store;
const allowed = new Set(workerData.fns);

parentPort.on("message", ({ id, fn, args }) => {
  try {
    if (!allowed.has(fn) || typeof store[fn] !== "function") throw new Error(`not a read: ${fn}`);
    parentPort.postMessage({ id, ok: true, value: store[fn](...args) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
});
parentPort.postMessage({ ready: true });
