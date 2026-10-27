// ---------------------------------------------------------------------------
// The one-time move of the backlink rows out of the vault into the backlink store (backlinkStore.mjs), and the drop of the two tables derived from
// them (linkEntity, domainEntity: 304 MB and 86 MB of the 828 MB vault; each browser rebuilds its own from the rows, the server reconciles per client).
//
// Done with the vault locked against every other writer (vaultCore.mjs `exclusive`), in ONE streaming pass over the live file
// (vaultScan.mjs: 1 MB chunks, a row at a time — never one string, never the table in memory):
//   1. a full gzip copy of the vault is taken first (the usual backups/ checkpoint tagged "pre-move", plus a hard link to it under
//      pre-backlink-move/ that no pruning rule ever touches);
//   (If the emergency split (vaultSplit.mjs) already took the big tables out of the vault, their rows come from <splitDir>/backlinkRow.json the same
//   way, one row at a time, checked against the manifest's row and byte counts; the vault then has none left to give and this pass finishes the job.)
//   2. every `backlinkRow` goes into the store (each import's record from `backlinkImport` with it) while the vault is being rewritten
//      to a staged file without those rows and without linkEntity / domainEntity — everything else, `backlinkImport` included, passes through
//      byte for byte (the dropped derived tables stay in the pre-move copy);
//   3. per import, the rows in the store are counted and fingerprinted (their ids) and must equal what the vault held; the staged file is
//      scanned again and every table's row count must equal the live one's (the three moved tables: 0);
//   4. only then is the staged file renamed over the live vault and the move recorded in the store (`vault_rows_moved_at`).
// Any failure before step 4 leaves the vault exactly as it was (rows already copied stay in the store: harmless, a re-run replaces them by id).
//
// Safe to run twice: once recorded, a run does nothing. Rolling back: restore the "pre-move" backup (POST /__vault/backups/restore), then
// clear the record (`rollback()` / POST /api/backlinks/migrate/rollback) so the vault takes rows again; the store keeps its copy.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { once } from "node:events";
import { Readable } from "node:stream";
import { scanVault } from "./vaultScan.mjs";

const TABLE = "backlinkRow";
/** Leave the vault with the rows: derived from them, so they are dropped (the pre-move copy keeps them), not stored. */
const DERIVED = ["linkEntity", "domainEntity"];
const IMPORTS = "backlinkImport";
const BATCH = 500;

/** fnv1a, 32 bits: the fingerprint of an id. The sum of them over an import's rows is order-free. */
function fnv32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const MOVED_KEY = "vault_rows_moved_at";

/**
 * @param {{
 *   vault: { exclusive: Function, paths: { dataDir: string, file: string, backupsDir: string } },
 *   store: ReturnType<typeof import("./backlinkStore.mjs").openBacklinkStore> extends Promise<infer R> ? (R extends { store: infer S } ? S : never) : never,
 *   splitDir?: string | null,   where the emergency split (vaultSplit.mjs) put the big tables: <dir>/manifest.json and <dir>/backlinkRow.json
 *   log?: { log: Function, warn: Function },
 * }} deps
 */
export function createBacklinkMigration({ vault, store, splitDir = null, log = console }) {
  const state = { state: "idle", startedAt: null, finishedAt: null, phase: null, rowsDone: 0, rowsTotal: null, error: null, report: null };
  let running = null;

  const moved = () => store.meta(MOVED_KEY) != null;

  /**
   * The rows the emergency split (vaultSplit.mjs, 2026-10-27) wrote out of the vault: <splitDir>/backlinkRow.json, the table's JSON array byte for byte,
   * with the rows and bytes it holds in manifest.json. Null when there was no split (the rows are still in the vault, or there are none).
   */
  async function splitSource() {
    if (!splitDir) return null;
    const manifest = await fsp.readFile(path.join(splitDir, "manifest.json"), "utf8").then(JSON.parse).catch(() => null);
    const m = manifest?.done ? manifest.moved?.[TABLE] : null;
    if (!m?.file) return null;
    const file = path.join(splitDir, m.file);
    const st = await fsp.stat(file).catch(() => null);
    if (!st) throw Object.assign(new Error(`the split file ${file} named in the manifest is missing`), { code: "split-missing" });
    if (typeof m.bytes === "number" && st.size !== m.bytes) throw Object.assign(new Error(`the split file is ${st.size} bytes, the manifest says ${m.bytes}`), { code: "split-size" });
    return { file, rows: typeof m.rows === "number" ? m.rows : null, bytes: st.size };
  }

  /** The split file as a vault-shaped stream — {"backlinkRow": <the array> } — so the same streaming scan reads it a row at a time. */
  function splitStream(file) {
    return Readable.from(
      (async function* () {
        yield Buffer.from(`{"${TABLE}":`);
        for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) yield chunk;
        yield Buffer.from("}");
      })(),
    );
  }

  /** Where the rows are, for the vault's gate (vaultCore opts.backlinkMove). */
  const move = () => ({ moved: moved(), running: state.state === "running" });

  /** What is in the vault, per table (rows and bytes), without moving anything. One streaming pass. */
  async function plan() {
    const t = Date.now();
    const r = await scanVault(vault.paths.file, {});
    const tables = Object.entries(r.tables)
      .map(([name, v]) => ({ name, rows: v.rows, bytes: v.bytes }))
      .sort((a, b) => b.bytes - a.bytes);
    const split = await splitSource().catch((e) => ({ error: String(e?.message || e) }));
    return { vaultBytes: r.bytes, scannedMs: Date.now() - t, moved: moved(), movedAt: store.meta(MOVED_KEY), tables, storeRows: store.totalRows(), split };
  }

  /** Compare each import's rows in the store with what the vault held. Returns the problems found (empty: all match). */
  async function verify(seen) {
    const problems = [];
    const idSum = (importId) => {
      let n = 0;
      let sum = 0;
      for (const r of store.db.prepare("SELECT id FROM backlink_row WHERE import_id = ? ORDER BY seq").iterate(importId)) {
        n++;
        sum = (sum + fnv32(r.id)) >>> 0;
      }
      return { n, sum };
    };
    for (const [importId, v] of seen) {
      await new Promise((r) => setImmediate(r)); // an import at a time: the event loop gets its turn
      const got = idSum(importId);
      if (got.n !== v.count || got.sum !== v.sum) problems.push({ importId, projectId: v.projectId, vault: v.count, store: got.n, ids: got.sum === v.sum ? "match" : "differ" });
    }
    return problems;
  }

  async function runLocked(h, { dryRun }) {
    const { file, dataDir } = h;
    const startedAt = Date.now();
    const m0 = await h.mtime();
    if (m0 === null) throw Object.assign(new Error("there is no vault to move rows out of"), { code: "no-vault" });
    const counts = await h.liveCounts();
    const split = await splitSource();
    state.rowsTotal = (counts?.[TABLE] ?? 0) + (split?.rows ?? 0) || null;

    // 1. The full copy first. Never pruned: a hard link under pre-backlink-move/.
    let backup = null;
    if (!dryRun) {
      state.phase = "backup";
      await h.backupOutgoing("pre-move");
      const names = (await fsp.readdir(vault.paths.backupsDir)).filter((f) => /\.pre-move\.json(\.gz)?$/.test(f)).sort();
      const newest = names[names.length - 1];
      if (!newest) throw Object.assign(new Error("the pre-move copy of the vault was not written"), { code: "no-backup" });
      const keepDir = path.join(dataDir, "pre-backlink-move");
      await fsp.mkdir(keepDir, { recursive: true });
      const keep = path.join(keepDir, newest);
      await fsp.rm(keep, { force: true });
      await fsp.link(path.join(vault.paths.backupsDir, newest), keep).catch(() => fsp.copyFile(path.join(vault.paths.backupsDir, newest), keep));
      backup = { name: newest, keptAt: keep, bytes: (await fsp.stat(keep)).size };
    }

    // 2. One pass: rows into the store, the vault (minus the rows) into a staged file.
    state.phase = "copy";
    const known = new Set(store.allImportStates().map((s) => s.id));
    const imports = new Map(); // import id → its record from the vault's backlinkImport
    const seen = new Map(); // import id → { projectId, count, sum } of the rows the vault held
    const pending = new Map(); // import id → rows waiting to be written
    let pendingN = 0;
    const samples = []; // every 997th row, to compare whole afterwards
    let n = 0;

    const flush = () => {
      for (const [importId, rows] of pending) {
        if (!known.has(importId)) {
          // The import's own record when the vault's backlinkImport came first in the file (it does: tables are written in schema order), so every
          // row lands with its import's tool at once. Otherwise a stub (the rows came first, or the import is gone), replaced below.
          const rec = imports.get(importId);
          if (rec && typeof rec.projectId === "string") store.upsertImport(rec, { source: "vault" });
          else store.upsertImport({ id: importId, projectId: String(rows[0].projectId ?? ""), rowCount: 0 }, { source: "vault-stub" });
          known.add(importId);
        }
        store.addRows(importId, rows);
      }
      pending.clear();
      pendingN = 0;
    };
    const onRow = (table, json) => {
      if (table === IMPORTS) {
        const rec = JSON.parse(json);
        if (rec && typeof rec.id === "string") imports.set(rec.id, rec);
        return;
      }
      const row = JSON.parse(json);
      const importId = String(row.importId ?? "");
      if (!importId || !row.id) throw Object.assign(new Error(`a ${TABLE} row without an id or an import: ${json.slice(0, 120)}`), { code: "bad-row" });
      let v = seen.get(importId);
      if (!v) seen.set(importId, (v = { projectId: String(row.projectId ?? ""), count: 0, sum: 0 }));
      v.count++;
      v.sum = (v.sum + fnv32(String(row.id))) >>> 0;
      let list = pending.get(importId);
      if (!list) pending.set(importId, (list = []));
      list.push(row);
      pendingN++;
      n++;
      if (n % 997 === 0) samples.push(row);
    };
    const afterChunk = async () => {
      if (pendingN >= BATCH) {
        flush();
        state.rowsDone = n;
        await new Promise((r) => setImmediate(r)); // the event loop gets its turn between batches
      }
    };

    const staged = dryRun ? null : h.tmpPath(dataDir, "ranklens-vault");
    const out = staged ? fs.createWriteStream(staged) : null;
    out?.on("error", () => {}); // a failed scan destroys it mid-write: that is reported by the scan's own error, not as an unhandled one
    let scan;
    let splitScan = null;
    try {
      scan = await scanVault(file, { extract: [TABLE, IMPORTS], strip: [TABLE, ...DERIVED], onRow, afterChunk, out });
      // The emergency split's rows (the vault itself holds none now): the same rows, the same checks, read a row at a time from the split file.
      if (split) {
        state.phase = "copy-split";
        const sr = await scanVault("", { source: splitStream(split.file), extract: [TABLE], onRow, afterChunk });
        splitScan = { rows: sr.extracted[TABLE] ?? 0, bytes: sr.tables[TABLE]?.bytes ?? 0 };
      }
      flush();
      state.rowsDone = n;
      if (out) {
        out.end();
        await once(out, "finish");
      }
    } catch (e) {
      out?.destroy();
      if (staged) await fsp.rm(staged, { force: true });
      throw e;
    }

    try {
      // The imports: each one's record (the rows' own import id when the vault has no record), complete once its rows are in.
      state.phase = "verify";
      const orphans = [];
      for (const [importId, v] of seen) {
        const rec = imports.get(importId);
        if (rec) {
          store.upsertImport({ ...rec, projectId: rec.projectId ?? v.projectId }, { source: "vault" });
        } else {
          orphans.push({ importId, projectId: v.projectId, rows: v.count });
        }
      }
      // An import the vault lists with no rows at all is recorded too (a manual-links import that is still empty).
      for (const [importId, rec] of imports) if (!seen.has(importId) && typeof rec.projectId === "string") store.upsertImport(rec, { source: "vault" });
      // Rows whose import is not in the vault keep an import record of their own (no tool, report "orphan"), so no row is lost. They stay readable by
      // client / domain / URL as they were in the vault, but no import list or reconcile names them (those start from the vault's import records).
      for (const o of orphans) store.upsertImport({ id: o.importId, projectId: o.projectId, tool: null, reportType: "orphan", rowCount: o.rows, label: "rows without an import (moved from the vault)" }, { source: "vault-orphan" });
      const problems = await verify(seen);
      // Sampled rows, compared whole (the JSON the store keeps against the parsed row from the vault).
      const sampleBad = [];
      for (const row of samples) {
        const got = store.db.prepare("SELECT json FROM backlink_row WHERE id = ?").get(String(row.id));
        if (!got || JSON.stringify(JSON.parse(got.json)) !== JSON.stringify({ ...row, importId: row.importId, projectId: row.projectId })) sampleBad.push(row.id);
      }
      const total = (scan.tables[TABLE]?.rows ?? 0) + (splitScan?.rows ?? 0);
      if (total !== n) problems.push({ table: TABLE, vault: total, copied: n });
      // The split file against its manifest: the rows and the bytes the split wrote must be the ones read back.
      if (split && split.rows !== null && split.rows !== splitScan.rows) problems.push({ table: TABLE, manifestRows: split.rows, splitFileRows: splitScan.rows });
      if (split && split.bytes !== splitScan.bytes) problems.push({ table: TABLE, manifestBytes: split.bytes, splitFileBytes: splitScan.bytes });
      const report = {
        rows: n,
        imports: seen.size,
        importRecords: imports.size,
        orphanImports: orphans,
        byProject: Object.fromEntries([...seen.values()].reduce((m, v) => m.set(v.projectId, (m.get(v.projectId) ?? 0) + v.count), new Map())),
        vaultBytesBefore: scan.bytes,
        fromSplit: split ? { file: path.basename(split.file), rows: splitScan.rows, bytes: split.bytes, manifestRows: split.rows } : null,
        mismatches: problems,
        sampleChecked: samples.length,
        sampleMismatches: sampleBad,
        tables: scan.tables,
        droppedDerived: Object.fromEntries(DERIVED.map((n) => [n, scan.tables[n] ?? { rows: 0, bytes: 0 }])),
        backup,
        dryRun,
        ms: Date.now() - startedAt,
      };
      if (problems.length || sampleBad.length) throw Object.assign(new Error(`the store does not match the vault (${problems.length} import(s) differ, ${sampleBad.length} sampled row(s))`), { code: "verify-failed", report });
      if (dryRun) {
        report.note = "a dry run: the rows were copied to the store (safe to repeat) and compared; the vault was not touched";
        return report;
      }

      // 3. The staged vault must be the old one minus the rows: every table's row count equal, backlinkRow empty.
      state.phase = "check-staged";
      const after = await scanVault(staged, {});
      const bad = [];
      for (const [name, v] of Object.entries(scan.tables)) {
        const want = name === TABLE || DERIVED.includes(name) ? 0 : v.rows;
        if ((after.tables[name]?.rows ?? -1) !== want) bad.push({ table: name, want, got: after.tables[name]?.rows ?? null });
      }
      for (const name of Object.keys(after.tables)) if (!(name in scan.tables)) bad.push({ table: name, want: null, got: after.tables[name].rows });
      if (bad.length) throw Object.assign(new Error(`the rewritten vault differs in ${bad.length} table(s): ${JSON.stringify(bad.slice(0, 5))}`), { code: "staged-differs", report });

      // 4. Swap it in: only if no save landed since the pass began (the lock held, so none can have; checked anyway).
      if ((await h.mtime()) !== m0) throw Object.assign(new Error("the vault changed during the move"), { code: "changed", report });
      state.phase = "swap";
      const nextCounts = Object.fromEntries(Object.entries(scan.tables).map(([name, v]) => [name, name === TABLE || DERIVED.includes(name) ? 0 : v.rows]));
      for (const importId of seen.keys()) store.commitImport(importId, {});
      await h.swapIn(staged, nextCounts);
      report.vaultBytesAfter = after.bytes;
      store.setMeta(MOVED_KEY, new Date().toISOString());
      store.setMeta("vault_rows_moved_report", JSON.stringify({ rows: n, imports: seen.size, vaultBytesBefore: scan.bytes, vaultBytesAfter: after.bytes, backup }));
      return report;
    } catch (e) {
      if (staged) await fsp.rm(staged, { force: true });
      throw e;
    }
  }

  /**
   * Move the rows. `dryRun: true` copies and compares but leaves the vault alone. Returns the report; a second call while one runs
   * waits for it.
   */
  function run({ dryRun = false } = {}) {
    if (running) return running;
    if (!dryRun && moved()) return Promise.resolve({ alreadyMoved: true, movedAt: store.meta(MOVED_KEY) });
    Object.assign(state, { state: "running", startedAt: Date.now(), finishedAt: null, phase: "lock", rowsDone: 0, error: null });
    running = vault
      .exclusive((h) => runLocked(h, { dryRun }))
      .then(
        (report) => {
          Object.assign(state, { state: dryRun ? "dry-run-ok" : "done", finishedAt: Date.now(), phase: null, report });
          log.log(`[backlinks] ${dryRun ? "dry run" : "moved"}: ${report.rows} rows, ${report.imports} imports, vault ${Math.round(report.vaultBytesBefore / 1e6)} MB${report.vaultBytesAfter ? ` → ${Math.round(report.vaultBytesAfter / 1e6)} MB` : ""}`);
          return report;
        },
        (e) => {
          Object.assign(state, { state: "failed", finishedAt: Date.now(), phase: null, error: `${e?.code ? `${e.code}: ` : ""}${e?.message || e}`, report: e?.report ?? null });
          log.warn(`[backlinks] the move failed, the vault is untouched: ${e?.message || e}`);
          throw e;
        },
      )
      .finally(() => {
        running = null;
      });
    return running;
  }

  /** Clear the record that the rows moved (after restoring the pre-move backup), so the vault takes rows again. The store keeps its copy. */
  function rollback() {
    if (state.state === "running") throw Object.assign(new Error("a move is running"), { code: "running" });
    const at = store.meta(MOVED_KEY);
    store.db.prepare("DELETE FROM backlink_meta WHERE key = ?").run(MOVED_KEY);
    state.state = "idle";
    return { wasMovedAt: at };
  }

  return { run, plan, move, moved, rollback, status: () => ({ ...state, moved: moved(), movedAt: store.meta(MOVED_KEY) }) };
}
