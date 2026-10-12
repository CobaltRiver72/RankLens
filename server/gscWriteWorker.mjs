// ---------------------------------------------------------------------------
// The heavy writes to the lifetime GSC store, on their own thread with their
// own connection: the fetcher's day writes, a property's delete, and giving
// freed space back.
//
// Hostinger's disk is throttled (20 MB/s, shared by every site on the plan).
// Once its allowance is spent, one ordinary write can wait seconds on the
// disk: the self-test saw a single 8-day delete slice hold the main thread
// for 5.4 s after 2 GB of writes. Here that wait is this thread's, and the
// server keeps answering. SQLite's WAL mode lets this connection write while
// the main one and the read worker read.
//
// Messages: { id, fn, args } in; { id, ok, value | error } out. Only the
// functions in workerData.writes can be called.
// ---------------------------------------------------------------------------

import { parentPort, workerData } from "node:worker_threads";
import { openGscStore } from "./gscStore.mjs";

const opened = await openGscStore(workerData.file, { housekeeping: false });
if (!opened.ok) throw new Error(opened.reason);
const store = opened.store;
const allowed = new Set(workerData.writes);

const call = {
  // isFinal cannot cross threads: the caller sends the last final day instead.
  replaceDays: (site, from, to, rows, finalUpTo) => store.replaceDays(site, from, to, rows, (d) => d <= finalUpTo),
  // wantTrace: the self-test's per-slice diagnostics, returned alongside the answer.
  deleteSiteInSlices: async (site, o = {}) => {
    if (!o.wantTrace) return store.deleteSiteInSlices(site, o);
    const trace = [];
    return { days: await store.deleteSiteInSlices(site, { ...o, trace }), trace };
  },
  setTracked: (site, on) => store.setTracked(site, on),
  setDeleted: (site, on, client) => store.setDeleted(site, on, client),
  compactInSlices: async (o = {}) => {
    if (!o.wantTrace) return store.compactInSlices(o);
    const trace = [];
    return { ...(await store.compactInSlices({ ...o, trace })), trace };
  },
};

parentPort.on("message", async ({ id, fn, args }) => {
  try {
    if (!allowed.has(fn) || !call[fn]) throw new Error(`not a write: ${fn}`);
    parentPort.postMessage({ id, ok: true, value: await call[fn](...args) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
});
parentPort.postMessage({ ready: true });
