// ---------------------------------------------------------------------------
// The read side of the lifetime GSC store, on its own thread.
//
// A large property's "all stored history" keyword table or every keyword ×
// page pair takes one to two seconds of SQLite work (audit item 12), and on
// the main thread that second is every other request's second too: sign-in,
// the vault, the next page. Here it runs beside the server instead. The
// connection is read-only; in WAL mode it never blocks the writer (the main
// thread's fetcher) and always sees whole committed writes.
//
// Messages: { id, fn, args } in; { id, ok: true, value } or
// { id, ok: false, error } out. Only the read functions listed in READS can be
// called (gscReader.mjs passes the list in) — a message can never write.
// ---------------------------------------------------------------------------

import { parentPort, workerData } from "node:worker_threads";
import { openGscStore } from "./gscStore.mjs";

const opened = await openGscStore(workerData.file, { readOnly: true });
if (!opened.ok) throw new Error(opened.reason);
const store = opened.store;
const allowed = new Set(workerData.reads);

parentPort.on("message", ({ id, fn, args }) => {
  try {
    if (!allowed.has(fn)) throw new Error(`not a read: ${fn}`);
    parentPort.postMessage({ id, ok: true, value: store[fn](...args) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
});
parentPort.postMessage({ ready: true });
