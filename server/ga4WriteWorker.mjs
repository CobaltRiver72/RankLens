// The heavy writes to the GA4 store, on their own thread with their own connection (the pattern of gscWriteWorker.mjs): Hostinger's disk is
// throttled, and a day's write waiting on it must never be the event loop's. Messages: { id, fn, args } in; { id, ok, value | error } out.
// Only the functions in workerData.writes can be called.
import { parentPort, workerData } from "node:worker_threads";
import { openGa4Store } from "./ga4Store.mjs";

const opened = await openGa4Store(workerData.file);
if (!opened.ok) throw new Error(opened.reason);
const store = opened.store;
const allowed = new Set(workerData.fns);

parentPort.on("message", ({ id, fn, args }) => {
  try {
    if (!allowed.has(fn) || typeof store[fn] !== "function") throw new Error(`not a write: ${fn}`);
    parentPort.postMessage({ id, ok: true, value: store[fn](...args) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
});
parentPort.postMessage({ ready: true });
