// ---------------------------------------------------------------------------
// Round 7's hard rules, enforced on the SERVER for every vault write — the
// MCP's record patches and the browser's whole-vault saves alike — so no
// path can skip them (src/lib/placement/guards.ts holds the rules; the app
// and the MCP run the same code before they write).
//
// Only the four tables the rules read are looked at (placementKit, prRelease,
// authorProfile, linkPlanItem), sliced out of the file without parsing the
// rest. The live file's slices are kept from the last write, so a save does
// not have to read 80 MB back off a 20 MB/s disk to compare against.
//
// Fails CLOSED: if the rules cannot be loaded, a write that changes one of
// those tables is refused (every other write goes through).
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { tableSpans } from "./vaultPatch.mjs";

export const GUARD_TABLES = ["placementKit", "prRelease", "authorProfile", "linkPlanItem", "workItem"];
// Tables whose bytes are sliced out along with the guarded ones, for the vault's save hooks to read (the issue history: server/historyStore.mjs).
// The rules above never look at them: checkGuards only walks GUARD_TABLES.
const EXTRA_SLICES = ["issue"];

let packageBudgetGuard=null;
export function setPackageBudgetGuard(check){packageBudgetGuard=check;}
let rules = null;
let loadError = null;
async function loadRules() {
  if (rules || loadError) return;
  try {
    rules = await import("../src/lib/placement/guards.ts");
  } catch (e) {
    loadError = e;
    console.error("[vault] placement rules could not be loaded; writes to placement tables are refused:", e?.message || e);
  }
}

/** The guarded tables' raw bytes, or null when the file is unreadable. */
export function guardSlices(buf) {
  if (typeof buf === "string") buf = Buffer.from(buf, "utf8");
  const t = tableSpans(buf);
  if (!t) return null;
  const out = {};
  for (const name of [...GUARD_TABLES, ...EXTRA_SLICES]) {
    const s = t.spans.get(name);
    out[name] = s ? Buffer.from(buf.subarray(s.start, s.end)) : null;
  }
  return out;
}

/**
 * guardSlices of a file, read and walked on a worker thread: a whole-vault
 * save is ~80 MB, and walking it is ~90 ms on a Mac (more on Hostinger) that
 * the event loop should not spend. Falls back to doing it here.
 */
export function guardSlicesOfFile(file, { timeoutMs = 30_000 } = {}) {
  return new Promise((resolve) => {
    let w;
    try {
      w = new Worker(new URL(import.meta.url), { workerData: { guardSlicesOf: file } });
    } catch {
      return void fs.readFile(file).then((b) => resolve(guardSlices(b)), () => resolve(null));
    }
    const timer = setTimeout(() => {
      void w.terminate();
      resolve(null);
    }, timeoutMs);
    w.once("message", (m) => {
      clearTimeout(timer);
      resolve(m ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v ? Buffer.from(v) : null])) : null);
    });
    w.once("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

if (!isMainThread && workerData?.guardSlicesOf && parentPort) {
  fs.readFile(workerData.guardSlicesOf).then(
    (b) => parentPort.postMessage(guardSlices(b)),
    () => parentPort.postMessage(null),
  );
}

const parse = (raw) => {
  if (!raw) return [];
  const v = JSON.parse(raw.toString("utf8"));
  return Array.isArray(v) ? v : [];
};

/**
 * The hard-rule violations a write would introduce.
 * @param {Record<string, Buffer|null>|null} prev  guardSlices of the live file (null: no vault yet)
 * @param {Record<string, Buffer|null>} next       guardSlices of what is being written
 * @returns {Promise<Array<{table:string,id:string,code:string,message:string,field?:string}>>}
 */
export async function checkGuards(prev, next) {
  const changed = GUARD_TABLES.filter((n) => {
    const a = prev?.[n] ?? null;
    const b = next[n] ?? null;
    if (!a && !b) return false;
    return !(a && b && a.equals(b));
  });
  if (!changed.length) return [];
  await loadRules();
  if (!rules) return [{ table: changed[0], id: "", code: "rules-unavailable", message: "The placement rules could not be loaded on the server, so placement records can't be saved right now." }];
  const p = {};
  const n = {};
  for (const name of GUARD_TABLES) {
    p[name] = parse(prev?.[name]);
    n[name] = parse(next[name]);
  }
  return [...rules.guardViolations(p,n),...(packageBudgetGuard&&changed.includes("linkPlanItem")?await packageBudgetGuard(p,n):[])];
}

/** The 409 body for a refused write. */
export const refusal = (violations) => ({
  ok: false,
  code: "placement-rule",
  message: violations[0]?.message ?? "A placement rule refused this write.",
  violations,
});
