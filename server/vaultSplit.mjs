// ---------------------------------------------------------------------------
// Emergency, once: move the giant link tables out of the vault file (2026-10-27).
//
// The backlink imports grew ranklens-vault.json to ~830 MB (backlinkRow ~414 MB, linkEntity ~304 MB, domainEntity ~86 MB).
// Every read and save of the file ran the 4 GB Hostinger plan out of memory and the server restarted in a loop. At boot,
// before any request is served, this:
//   1. copies the whole file aside (vault-split/ranklens-vault.before-split-<stamp>.json): the full original, untouched;
//   2. writes each big table's JSON array, byte for byte, to vault-split/<table>.json (never parsed, never a giant string);
//   3. writes the vault back with those tables as [] (tmp file + rename), and a manifest with the row counts and sizes.
// Nothing is deleted: the rows are in the split files and in the full copy. The backlinks store (docs/ARCHITECTURE-PLAN.md)
// imports them from vault-split/. Runs once (the manifest says done) and only when a table is over the threshold.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { tableSpans } from "./vaultPatch.mjs";
import { countsOf } from "./vaultCore.mjs";

export const SPLIT_TABLES = ["backlinkRow", "linkEntity", "domainEntity"];
const THRESHOLD_BYTES = 32 * 1024 * 1024;

/**
 * @param {{ vaultFile: string, outDir: string, tables?: string[], thresholdBytes?: number, now?: () => number, log?: (m: string) => void }} o
 * @returns {Promise<{ done: boolean, reason?: string, moved?: Record<string, { rows: number, bytes: number, file: string }> }>}
 */
export async function splitBigTables(o) {
  const { vaultFile, outDir, tables = SPLIT_TABLES, thresholdBytes = THRESHOLD_BYTES, now = Date.now, log = console.log } = o;
  const manifestFile = path.join(outDir, "manifest.json");
  const prior = await fs.readFile(manifestFile, "utf8").then(JSON.parse).catch(() => null);
  if (prior?.done) return { done: false, reason: "already split", moved: prior.moved };
  const st = await fs.stat(vaultFile).catch(() => null);
  if (!st || st.size < thresholdBytes) return { done: false, reason: "vault small" };

  const buf = await fs.readFile(vaultFile);
  const found = tableSpans(buf);
  if (!found) return { done: false, reason: "vault unreadable (no table spans)" };
  const big = tables.filter((t) => {
    const sp = found.spans.get(t);
    return sp && sp.end - sp.start > thresholdBytes;
  });
  if (!big.length) return { done: false, reason: "no table over the threshold" };

  await fs.mkdir(outDir, { recursive: true });
  const stamp = new Date(now()).toISOString().replace(/[:.]/g, "-");
  // 1. The full original, aside.
  const fullCopy = path.join(outDir, `ranklens-vault.before-split-${stamp}.json`);
  await fs.copyFile(vaultFile, fullCopy);
  const copied = await fs.stat(fullCopy);
  if (copied.size !== buf.length) throw new Error(`vault split: the full copy is ${copied.size} bytes, expected ${buf.length}`);

  // 2. Each big table's array, byte for byte.
  const counts = countsOf(buf) ?? {};
  const moved = {};
  for (const t of big) {
    const sp = found.spans.get(t);
    const slice = buf.subarray(sp.start, sp.end);
    if (slice[0] !== 0x5b || slice[slice.length - 1] !== 0x5d) throw new Error(`vault split: ${t} is not a JSON array`);
    const file = path.join(outDir, `${t}.json`);
    await fs.writeFile(file, slice);
    const w = await fs.stat(file);
    if (w.size !== slice.length) throw new Error(`vault split: ${t} wrote ${w.size} bytes, expected ${slice.length}`);
    moved[t] = { rows: counts[t] ?? null, bytes: slice.length, file: path.basename(file) };
  }

  // 3. The vault with those tables as [] (spans in file order), written atomically.
  const order = big.map((t) => ({ t, ...found.spans.get(t) })).sort((a, b) => a.start - b.start);
  const parts = [];
  let at = 0;
  for (const s of order) {
    parts.push(buf.subarray(at, s.start), Buffer.from("[]"));
    at = s.end;
  }
  parts.push(buf.subarray(at));
  const slim = Buffer.concat(parts);
  const check = tableSpans(slim);
  if (!check || big.some((t) => slim.subarray(check.spans.get(t).start, check.spans.get(t).end).toString() !== "[]")) {
    throw new Error("vault split: the slimmed vault did not read back");
  }
  const tmp = `${vaultFile}.split-tmp`;
  await fs.writeFile(tmp, slim);
  await fs.rename(tmp, vaultFile);

  const manifest = { done: true, at: new Date(now()).toISOString(), beforeBytes: buf.length, afterBytes: slim.length, fullCopy: path.basename(fullCopy), moved };
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  log(`[vault] split: moved ${big.map((t) => `${t} (${moved[t].rows} rows, ${Math.round(moved[t].bytes / 1e6)} MB)`).join(", ")} to ${outDir}; vault ${Math.round(buf.length / 1e6)} MB → ${Math.round(slim.length / 1e6)} MB`);
  return { done: true, moved };
}
