// Reading a backlink export file (Ahrefs / Semrush / Mangools / Search Console CSV, XLSX or ZIP) exactly as the app does.
//
// The app parses exports in a browser worker (src/lib/worker/backlinks.worker.ts): header detection, column mapping, rel and
// lost flags, dates, URL keys, in-file dedupe. That code imports through the app's "@/" alias and sets itself up on a worker's
// `self`, so Node can't load it directly. This loads the very same module through tsx (the app's own dev dependency, which has
// the alias) with a stand-in `self`, then sends it the same "parse" message the app sends. There is no second parser to drift:
// whatever the app would read from the file, this reads.
//
// Needs the repo's own `npm install` (tsx, papaparse, xlsx, jszip). Without it the error says so.
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER = path.join(ROOT, "src/lib/worker/backlinks.worker.ts");
const TSCONFIG = path.join(ROOT, "tsconfig.app.json");

/** @type {Promise<{ onmessage: Function, postMessage: Function }> | null} */
let loading = null;
let queue = Promise.resolve();

async function load() {
  loading ??= (async () => {
    let tsImport;
    try {
      ({ tsImport } = await import("tsx/esm/api"));
    } catch {
      throw new Error("Reading export files needs the RankLens app's own dependencies (tsx, papaparse, xlsx, jszip): run `npm install` in the RankLens folder, then reconnect the MCP.");
    }
    // The worker captures `self` once, when its module runs. No postMessage yet, so papaparse does not take this for a worker
    // thread; it is added per call below.
    const stand = { onmessage: null };
    const had = Object.getOwnPropertyDescriptor(globalThis, "self");
    globalThis.self = stand;
    try {
      await tsImport(WORKER, { parentURL: import.meta.url, tsconfig: TSCONFIG });
    } finally {
      if (had) Object.defineProperty(globalThis, "self", had);
      else delete globalThis.self;
    }
    if (typeof stand.onmessage !== "function") throw new Error("The export reader did not start (the app's backlinks worker did not register).");
    return stand;
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

/**
 * Parse export files the way the app's Import backlinks dialog does.
 * @param {{ name: string, buffer: Buffer | ArrayBuffer | Uint8Array }[]} files
 * @returns {Promise<{ files: object[] }>} ParsedBacklinkImport: one entry per table, with tool, reportType, rows, asOf, truncated…
 */
export async function parseBacklinkExports(files, manualMappings) {
  const stand = await load();
  const inputs = files.map((f) => {
    const b = f.buffer;
    const ab = b instanceof ArrayBuffer ? b : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    return { name: f.name, buffer: ab };
  });
  const run = () =>
    new Promise((resolve, reject) => {
      stand.postMessage = (m) => {
        if (m.type === "parsed") resolve(m.result);
        else if (m.type === "error") reject(new Error(m.message));
      };
      stand.onmessage({ data: { type: "parse", files: inputs, manualMappings } });
    });
  // One parse at a time: the worker answers through a single shared channel.
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}
