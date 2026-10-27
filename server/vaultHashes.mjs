// ---------------------------------------------------------------------------
// The vault's per-table fingerprints (vaultPatch.mjs tableHashes), computed on
// a worker thread, streamed (vaultScan.mjs). Walking and hashing a 78 MB vault is ~160 ms of CPU on a
// Mac and roughly half a second on Hostinger — on the main thread, a stall for
// every request, once per vault version. Here it costs the event loop nothing.
// Falls back to computing in-process if a worker cannot start.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { scanVault } from "./vaultScan.mjs";

/** @returns {Promise<{ mtimeMs: number, hashes: Record<string, string>, sizes: Record<string, { rows: number, bytes: number }> } | null>} null when the file is missing or unreadable. `sizes` is each table's rows and JSON bytes, from the same scan (the sidebar's sync hover reads them). */
export function hashesOffThread(file, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    let w;
    try {
      w = new Worker(new URL(import.meta.url), { workerData: { file } });
    } catch {
      return void inProcess(file).then(resolve, () => resolve(null));
    }
    const timer = setTimeout(() => {
      void w.terminate();
      resolve(null);
    }, timeoutMs);
    w.once("message", (m) => {
      clearTimeout(timer);
      resolve(m ?? null);
    });
    w.once("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

async function inProcess(file) {
  const fh = await fs.open(file, "r").catch(() => null);
  if (!fh) return null;
  try {
    const st = await fh.stat();
    // Streamed from the open handle: the file is never held (it was ~500 MB, and the worker held all of it to hash it).
    if (st.size === 0) return { mtimeMs: st.mtimeMs, hashes: {}, sizes: {} };
    const { hashes, tables } = await scanVault("", { source: fh.createReadStream({ autoClose: false }), hash: true });
    return { mtimeMs: st.mtimeMs, hashes, sizes: Object.fromEntries(Object.entries(tables).map(([name, t]) => [name, { rows: t.rows, bytes: t.bytes }])) };
  } finally {
    await fh.close().catch(() => {});
  }
}

if (!isMainThread && workerData?.file && parentPort) {
  inProcess(workerData.file).then(
    (r) => parentPort.postMessage(r),
    () => parentPort.postMessage(null),
  );
}
