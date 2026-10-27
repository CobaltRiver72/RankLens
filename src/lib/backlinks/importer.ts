// ---------------------------------------------------------------------------
// Backlinks importer — main-thread orchestration for the backlinks module.
//
// The worker (backlinks.worker.ts) does the CPU work (decode/detect/parse and
// the pure reconcile pass); ALL Dexie I/O lives here, mirroring
// src/lib/import/importer.ts. Flow: parse files → commit raw layer (with
// duplicate / replace-in-place / wrong-project guards) → recompute derived
// layer (linkEntity + domainEntity) with a deterministic-id upsert + stale
// sweep on [projectId+computedAt].
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { keysForDomain, domainKeys } from "@/lib/backlinks/canonical";
import { scopeFromName } from "@/lib/backlinks/detect";
import { pushBacklinksSnapshot } from "@/lib/backlinks/companionSync";
import { addRows, beginImport, commitImport, retireImport, rowBackend, rowsByImport } from "@/lib/backlinks/rowStore";
import type {
  BacklinkImport,
  BacklinkImportFileResult,
  BacklinkImportSummary,
  BacklinkManualMapping,
  BacklinkRow,
  BacklinkWorkerRequest,
  BacklinkWorkerResponse,
  ParsedBacklinkFile,
  ParsedBacklinkImport,
  ParsedBacklinkRow,
  ReconcileInput,
  ReconcileInputImport,
  ReconcileOutput,
} from "@/lib/backlinks/types";
import type { InputFile } from "@/lib/worker/messages";

type ProgressFn = (pct: number, message: string) => void;

const CHUNK = 2000;

async function bulkInsert<T>(table: { bulkAdd: (items: T[]) => Promise<unknown> }, items: T[]): Promise<void> {
  for (let i = 0; i < items.length; i += CHUNK) {
    await table.bulkAdd(items.slice(i, i + CHUNK));
  }
}
async function bulkUpsert<T>(table: { bulkPut: (items: T[]) => Promise<unknown> }, items: T[]): Promise<void> {
  for (let i = 0; i < items.length; i += CHUNK) {
    await table.bulkPut(items.slice(i, i + CHUNK));
  }
}

async function toInputFiles(files: File[] | InputFile[]): Promise<InputFile[]> {
  const out: InputFile[] = [];
  for (const f of files) {
    if (f instanceof File) out.push({ name: f.name, buffer: await f.arrayBuffer() });
    else out.push(f);
  }
  return out;
}

function spawnWorker(): Worker {
  return new Worker(new URL("../worker/backlinks.worker.ts", import.meta.url), { type: "module" });
}

// --- Parse ------------------------------------------------------------------

/**
 * Parse export files into ParsedBacklinkImport in the worker (no DB writes).
 * `manualMappings` (keyed by fileName) lets the UI re-parse unrecognized files
 * with a user-supplied column mapping — auto-detection is unaffected.
 */
export function parseBacklinkFiles(
  files: File[] | InputFile[],
  onProgress?: ProgressFn,
  manualMappings?: Record<string, BacklinkManualMapping>,
): Promise<ParsedBacklinkImport> {
  return new Promise((resolve, reject) => {
    void toInputFiles(files).then((inputs) => {
      const worker = spawnWorker();
      worker.onmessage = (e: MessageEvent<BacklinkWorkerResponse>) => {
        const msg = e.data;
        if (msg.type === "progress") onProgress?.(msg.pct, msg.message);
        else if (msg.type === "parsed") {
          worker.terminate();
          resolve(msg.result);
        } else if (msg.type === "error") {
          worker.terminate();
          reject(new Error(msg.message));
        }
      };
      worker.onerror = (e) => {
        worker.terminate();
        reject(new Error(e.message || "Backlinks worker failed"));
      };
      const req: BacklinkWorkerRequest = { type: "parse", files: inputs, manualMappings };
      worker.postMessage(req, inputs.map((f) => f.buffer));
    }, reject);
  });
}

// --- Commit -----------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const HASH_CHUNK = 10_000;

/**
 * contentHash over the parsed rows.
 *
 * One JSON string of every row was fine until the rows were many: an Ahrefs row
 * with its context columns serialises to ~1.6 KB, so from ~340k rows the string
 * passes V8's maximum length and JSON.stringify throws "Invalid string length" —
 * the whole import failed after parsing had finished. Big files are hashed chunk
 * by chunk and the digests hashed together. A file of one chunk or less still
 * hashes exactly as before, so imports stored earlier keep matching as duplicates.
 */
async function rowsHash(rows: ParsedBacklinkRow[]): Promise<string> {
  if (rows.length <= HASH_CHUNK) return sha256Hex(JSON.stringify(rows));
  const parts: string[] = [];
  for (let i = 0; i < rows.length; i += HASH_CHUNK) {
    parts.push(await sha256Hex(JSON.stringify(rows.slice(i, i + HASH_CHUNK))));
  }
  return sha256Hex(parts.join(""));
}

/**
 * Fold together the files of ONE batch that are parts of the same export.
 *
 * Replace-in-place keys on tool + report + scope + as-of, and as-of is the
 * newest "Last seen" — which the parts of one export share. An export split to
 * stay under a plan's row cap, or by DR range, used to be written part by part,
 * each part deleting the one before it inside its own transaction: two files in,
 * one file's links kept, and nothing on screen said so. A batch is one snapshot,
 * so same-key files become one import. (Duplicate rows across parts are left for
 * reconcile, which already merges rows sharing a link identity.)
 */
function mergeBatchParts(files: ParsedBacklinkFile[]): { file: ParsedBacklinkFile; scope: string }[] {
  const out: { file: ParsedBacklinkFile; scope: string }[] = [];
  const byKey = new Map<string, ParsedBacklinkFile>();
  const rank: Record<string, number> = { exact: 0, fuzzy: 1, manual: 2 };
  for (const f of files) {
    const scope = scopeFromName(f.fileName);
    if (f.tool === null || f.reportType === null) {
      out.push({ file: f, scope });
      continue;
    }
    const key = `${f.tool}|${f.reportType}|${scope}|${f.asOf ?? ""}`;
    const cur = byKey.get(key);
    if (!cur) {
      const copy = { ...f };
      byKey.set(key, copy);
      out.push({ file: copy, scope });
      continue;
    }
    cur.fileName = `${cur.fileName} + ${f.fileName}`;
    cur.rows = cur.rows.concat(f.rows); // not push(...): a spread of 100k+ rows overflows the stack
    cur.rowCount += f.rowCount;
    cur.truncated = cur.truncated || f.truncated;
    cur.duplicatesMerged += f.duplicatesMerged;
    cur.skippedRows += f.skippedRows;
    cur.columnsDetected = [...new Set([...cur.columnsDetected, ...f.columnsDetected])];
    cur.unmappedHeaders = [...new Set([...cur.unmappedHeaders, ...f.unmappedHeaders])];
    if (rank[f.formatConfidence] > rank[cur.formatConfidence]) cur.formatConfidence = f.formatConfidence;
  }
  return out;
}

/** Extract the project's registrable domain from its GSC property (best-effort). */
function projectDomainKey(gscProperty?: string): string {
  if (!gscProperty) return "";
  const prop = gscProperty.replace(/^sc-domain:/i, "").trim();
  return keysForDomain(prop).domainKey;
}

/** Delete a stored import and its raw rows in Dexie (explicit delete, local backend). */
async function deleteImportAndRows(importId: string): Promise<void> {
  await db.transaction("rw", [db.backlinkImport, db.backlinkRow], async () => {
    await db.backlinkRow.where("importId").equals(importId).delete();
    await db.backlinkImport.delete(importId);
  });
}

/**
 * Persist parsed files to the raw layer, then recompute the derived layer.
 * NOTE: contentHash is a SHA-256 over a stable serialization of the parsed rows
 * (not the original file bytes) — the parser drops the raw buffer before this
 * step, and row-level dedupe is deterministic, so equal files hash equal.
 */
export async function commitParsedBacklinks(
  projectId: string,
  parsed: ParsedBacklinkImport,
  onProgress?: ProgressFn,
): Promise<BacklinkImportSummary> {
  const project = await db.project.get(projectId);
  const projHost = projectDomainKey(project?.gscProperty);

  const fileResults: BacklinkImportFileResult[] = [];
  const warnings: string[] = [];
  let totalRows = 0;
  let skippedRows = 0;

  // Where the rows go: the server's backlink store when there is one (the vault cannot hold them), else Dexie as before.
  const mode = await rowBackend();
  onProgress?.(2, mode === "server" ? "Saving…" : "Saving to local database…");
  let fileNo = 0;
  const fileTotal = Math.max(1, parsed.files.length);

  for (const { file, scope: targetScope } of mergeBatchParts(parsed.files)) {
    skippedRows += file.skippedRows;

    // Unrecognized files are surfaced but never written.
    if (file.tool === null || file.reportType === null) {
      fileResults.push({
        fileName: file.fileName,
        tool: file.tool,
        reportType: file.reportType,
        rowCount: 0,
        truncated: file.truncated,
        duplicate: false,
        replaced: false,
        formatConfidence: "unrecognized",
      });
      warnings.push(`Could not recognize ${file.fileName} — skipped.`);
      continue;
    }

    const tool = file.tool;
    const reportType = file.reportType;
    const asOf = file.asOf ?? new Date().toISOString().slice(0, 10);
    const contentHash = await rowsHash(file.rows);

    // Duplicate-file guard: identical content already imported → skip.
    const dupe = await db.backlinkImport.where("[projectId+contentHash]").equals([projectId, contentHash]).first();
    if (dupe) {
      fileResults.push({
        fileName: file.fileName,
        tool,
        reportType,
        rowCount: file.rowCount,
        truncated: file.truncated,
        duplicate: true,
        replaced: false,
        formatConfidence: file.formatConfidence,
      });
      warnings.push(`${file.fileName} is identical to an import from ${dupe.asOf} — skipped.`);
      continue;
    }

    // Replace-in-place: same tool + reportType + scope + asOf. The prior import
    // is deleted INSIDE the same transaction that writes the replacement (below)
    // — deleting first in its own transaction meant any failure while writing
    // the new rows (quota, etc.) lost the previous import with nothing to show.
    const priors = await db.backlinkImport
      .where("[projectId+tool+reportType]")
      .equals([projectId, tool, reportType])
      .filter((imp) => imp.targetScope === targetScope && imp.asOf === asOf)
      .toArray();
    const replaced = priors.length > 0;
    // Said out loud: a replace deletes the earlier import's rows, and a second
    // part of an export dropped in a LATER batch lands here too.
    if (replaced) {
      const what = priors.map((p) => `${p.fileName ?? p.label} (${p.rowCount} rows)`).join(", ");
      warnings.push(
        `${file.fileName} replaced ${what} — same tool, report, scope and date. If they were parts of one export, import them together.`,
      );
    }

    // Wrong-project guard (advisory only — still imports).
    if (projHost) {
      let targets = 0;
      let matches = 0;
      for (const r of file.rows) {
        if (!r.targetUrlKey) continue;
        targets++;
        if (domainKeys(r.targetUrlKey).domainKey === projHost) matches++;
      }
      if (targets > 0 && matches / targets < 0.5) {
        warnings.push(
          `${file.fileName}: fewer than half of the target links point at ${projHost} — imported anyway.`,
        );
      }
    }

    const importId = uid();
    const importRec: BacklinkImport = {
      id: importId,
      projectId,
      tool,
      reportType,
      asOf,
      importedAt: Date.now(),
      label: `${tool} ${reportType} · ${asOf}`,
      rowCount: file.rowCount,
      contentHash,
      targetScope,
      fileName: file.fileName,
      truncated: file.truncated,
      columnsDetected: file.columnsDetected,
      unmappedHeaders: file.unmappedHeaders,
      formatConfidence: file.formatConfidence,
      duplicatesMerged: file.duplicatesMerged,
      skippedRows: file.skippedRows,
    };
    const rows: BacklinkRow[] = file.rows.map((r) => ({ id: uid(), importId, projectId, ...r }));

    if (mode === "server") {
      // The rows go to the server's store. The import is invisible there until it is committed, and the imports it replaces are retired
      // in the same step: nothing is retired unless every row arrived. Only then does the Dexie record change (it is small).
      // The replaced imports' own rows, if Dexie holds any, are left alone.
      const base = 5 + Math.floor((85 * fileNo) / fileTotal);
      const span = Math.max(1, Math.floor(85 / fileTotal));
      const send = (done: number, total: number): void => {
        const pct = total ? Math.round((done / total) * 100) : 100;
        onProgress?.(base + Math.floor((span * pct) / 100), `Sending rows to the server… ${pct}%`);
      };
      send(0, rows.length);
      await beginImport(importRec, mode);
      await addRows(importId, rows, { onProgress: send, mode });
      await commitImport(importId, rows.length, priors.map((p) => p.id), mode);
      await db.transaction("rw", [db.backlinkImport], async () => {
        for (const p of priors) await db.backlinkImport.delete(p.id);
        await db.backlinkImport.add(importRec);
      });
    } else {
      await db.transaction("rw", [db.backlinkImport, db.backlinkRow], async () => {
        // Atomic replace: old import goes away only if the new one lands.
        for (const p of priors) {
          await db.backlinkRow.where("importId").equals(p.id).delete();
          await db.backlinkImport.delete(p.id);
        }
        await db.backlinkImport.add(importRec);
        await bulkInsert(db.backlinkRow, rows);
      });
    }
    fileNo++;

    totalRows += rows.length;
    fileResults.push({
      fileName: file.fileName,
      tool,
      reportType,
      rowCount: file.rowCount,
      truncated: file.truncated,
      duplicate: false,
      replaced,
      formatConfidence: file.formatConfidence,
    });
  }

  // Recompute the derived layer from the new current set.
  await recomputeBacklinks(projectId, onProgress);

  // Read the reconciled counts back out for the summary.
  const links = await db.linkEntity.where("projectId").equals(projectId).toArray();
  const domains = await db.domainEntity.where("projectId").equals(projectId).count();
  const matchedMultiTool = links.filter(
    (e) => (e.gsc !== "none" ? 1 : 0) + (e.inAhrefs ? 1 : 0) + (e.inSemrush ? 1 : 0) >= 2,
  ).length;

  return {
    files: fileResults,
    totalRows,
    uniqueLinks: links.length,
    refDomains: domains,
    matchedMultiTool,
    skippedRows,
    warnings,
  };
}

// --- Recompute --------------------------------------------------------------

/** Latest import per (tool + reportType + targetScope), ordered by asOf then importedAt. */
export function currentSet(imports: BacklinkImport[]): BacklinkImport[] {
  const best = new Map<string, BacklinkImport>();
  const manual: BacklinkImport[] = [];
  for (const imp of imports) {
    // Hand-entered links are one growing list, not snapshots that supersede each
    // other. A second manual import — two tabs or two synced browsers each
    // creating one, or a restore — used to hide every link in the first.
    if (imp.tool === "manual") {
      manual.push(imp);
      continue;
    }
    const key = `${imp.tool}|${imp.reportType}|${imp.targetScope}`;
    const cur = best.get(key);
    if (!cur || isNewer(imp, cur)) best.set(key, imp);
  }
  return [...best.values(), ...manual];
}

/** Ids of the imports reconcile actually reads — the rest are superseded history. */
export function currentImportIds(imports: BacklinkImport[]): Set<string> {
  return new Set(currentSet(imports).map((i) => i.id));
}
function isNewer(a: BacklinkImport, b: BacklinkImport): boolean {
  const da = Date.parse(a.asOf);
  const db_ = Date.parse(b.asOf);
  if (Number.isFinite(da) && Number.isFinite(db_) && da !== db_) return da > db_;
  return a.importedAt > b.importedAt;
}

function reconcileInWorker(input: ReconcileInput, onProgress?: ProgressFn): Promise<ReconcileOutput> {
  return new Promise((resolve, reject) => {
    const worker = spawnWorker();
    worker.onmessage = (e: MessageEvent<BacklinkWorkerResponse>) => {
      const msg = e.data;
      if (msg.type === "progress") onProgress?.(msg.pct, msg.message);
      else if (msg.type === "reconciled") {
        worker.terminate();
        resolve(msg.result);
      } else if (msg.type === "error") {
        worker.terminate();
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "Backlinks worker failed"));
    };
    const req: BacklinkWorkerRequest = { type: "reconcile", input };
    worker.postMessage(req);
  });
}

async function recomputeInner(
  projectId: string,
  onProgress?: ProgressFn,
): Promise<{ links: number; domains: number }> {
  const runStart = Date.now();

  // Mark running (bump generation).
  const meta = await db.backlinkMeta.get(projectId);
  const generation = (meta?.lastRecompute?.generation ?? 0) + 1;
  await db.backlinkMeta.put({
    id: projectId,
    lastRecompute: { status: "running", startedAt: runStart, generation },
  });

  try {
    const allImports = await db.backlinkImport.where("projectId").equals(projectId).toArray();
    const current = currentSet(allImports);

    const imports: ReconcileInputImport[] = [];
    for (const imp of current) {
      const rows = await rowsByImport(projectId, imp.id);
      imports.push({ import: imp, rows });
    }
    const verifications = await db.verificationResult.where("projectId").equals(projectId).toArray();

    const input: ReconcileInput = { projectId, imports, verifications, computedAt: runStart };
    const output = await reconcileInWorker(input, onProgress);

    await db.transaction("rw", [db.linkEntity, db.domainEntity], async () => {
      await bulkUpsert(db.linkEntity, output.links);
      await bulkUpsert(db.domainEntity, output.domains);
      // Stale sweep: anything not touched by this run (older computedAt) is gone.
      await db.linkEntity
        .where("[projectId+computedAt]")
        .between([projectId, 0], [projectId, runStart], true, false)
        .delete();
      await db.domainEntity
        .where("[projectId+computedAt]")
        .between([projectId, 0], [projectId, runStart], true, false)
        .delete();
    });

    await db.backlinkMeta.put({
      id: projectId,
      lastRecompute: { status: "done", startedAt: runStart, finishedAt: Date.now(), generation },
    });
    return { links: output.links.length, domains: output.domains.length };
  } catch (err) {
    await db.backlinkMeta.put({
      id: projectId,
      lastRecompute: {
        status: "error",
        startedAt: runStart,
        finishedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
        generation,
      },
    });
    throw err;
  }
}

/**
 * Recompute the derived layer (linkEntity + domainEntity) for a project.
 * Serialized per project via the Web Locks API when available.
 */
export async function recomputeBacklinks(
  projectId: string,
  onProgress?: ProgressFn,
): Promise<{ links: number; domains: number }> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  const result = locks?.request
    ? ((await locks.request("ranklens:backlinks:recompute:" + projectId, () =>
        recomputeInner(projectId, onProgress),
      )) as { links: number; domains: number })
    : await recomputeInner(projectId, onProgress);
  // Every caller (import, verify, domain-metrics) funnels through here, so
  // this is the one place that keeps the companion's data-access API cache
  // fresh — fire-and-forget, best-effort (see companionSync.ts), never blocks
  // or fails the recompute itself.
  void pushBacklinksSnapshot(projectId);
  return result;
}

// --- High-level entry points ------------------------------------------------

/** Parse + commit in one call (the primary import entry point). */
export async function importBacklinkFiles(
  projectId: string,
  files: File[] | InputFile[],
  onProgress?: ProgressFn,
  manualMappings?: Record<string, BacklinkManualMapping>,
): Promise<BacklinkImportSummary> {
  const parsed = await parseBacklinkFiles(files, onProgress, manualMappings);
  return commitParsedBacklinks(projectId, parsed, onProgress);
}

/** Delete one raw import (+ its rows), then recompute the project's derived layer. */
export async function deleteBacklinkImport(importId: string): Promise<void> {
  const imp = await db.backlinkImport.get(importId);
  if (!imp) return;
  // Server backend: retire it there first (nothing is deleted on the server; reads skip it). If that fails, nothing is removed here.
  if ((await rowBackend()) === "server") await retireImport(importId, "server");
  await deleteImportAndRows(importId);
  await recomputeBacklinks(imp.projectId);
}
