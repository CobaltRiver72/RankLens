// ---------------------------------------------------------------------------
// Backlinks restore — the v2 "ranklens-export" round-trip (raw layer only).
//
// exportData.ts writes the RAW backlink tables (backlinkImports / backlinkRows /
// verificationResults / linkActions) and INTENTIONALLY omits the derived
// linkEntity / domainEntity tables — they recompute from the raw layer. This
// module is the inverse: it re-inserts the raw tables under a (possibly new)
// projectId and then calls recomputeBacklinks() to rebuild the derived layer.
//
// Everything is re-id'd with uid() so a restore can never collide with existing
// records, and importId foreign keys are remapped consistently. VerificationResult
// / LinkAction carry no importId — they key off the stable canonical subjectKey
// (sourceUrlKey / domainKey), so recompute re-links them automatically.
//
// A pre-v2 export (no backlink tables) is a no-op: returns { imports: 0, rows: 0 }.
// All field access is guarded; a malformed export yields whatever subset parses.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { recomputeBacklinks } from "@/lib/backlinks/importer";
import { addRows, beginImport, commitImport, rowBackend } from "@/lib/backlinks/rowStore";
import type {
  BacklinkImport,
  BacklinkRow,
  VerificationResult,
  LinkAction,
} from "@/lib/backlinks/types";

const CHUNK = 2000;

async function bulkInsert<T>(table: { bulkAdd: (items: T[]) => Promise<unknown> }, items: T[]): Promise<void> {
  for (let i = 0; i < items.length; i += CHUNK) {
    await table.bulkAdd(items.slice(i, i + CHUNK));
  }
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Restore the raw backlink layer from a parsed "ranklens-export" object (version
 * 1 or 2) under `projectId`, then recompute the derived layer. Returns the count
 * of imports and rows inserted. No-op (0/0) for exports without backlink data.
 */
export async function restoreBacklinksFromExport(
  projectId: string,
  data: unknown,
): Promise<{ imports: number; rows: number }> {
  if (!isRecord(data)) return { imports: 0, rows: 0 };

  const rawImports = asArray(data.backlinkImports).filter(isRecord);
  const rawRows = asArray(data.backlinkRows).filter(isRecord);
  const rawVerifications = asArray(data.verificationResults).filter(isRecord);
  const rawActions = asArray(data.linkActions).filter(isRecord);

  if (!rawImports.length && !rawRows.length && !rawVerifications.length && !rawActions.length) {
    return { imports: 0, rows: 0 };
  }

  // old importId → new importId, so BacklinkRow.importId FKs stay consistent.
  const importIdMap = new Map<string, string>();

  const imports: BacklinkImport[] = rawImports.map((imp) => {
    const oldId = typeof imp.id === "string" ? imp.id : "";
    const newId = uid();
    if (oldId) importIdMap.set(oldId, newId);
    return { ...(imp as unknown as BacklinkImport), id: newId, projectId };
  });

  const rows: BacklinkRow[] = [];
  for (const row of rawRows) {
    const oldImportId = typeof row.importId === "string" ? row.importId : "";
    const newImportId = importIdMap.get(oldImportId);
    // Drop orphan rows whose import didn't come along — they can't be reconciled.
    if (!newImportId) continue;
    rows.push({ ...(row as unknown as BacklinkRow), id: uid(), importId: newImportId, projectId });
  }

  const verifications: VerificationResult[] = rawVerifications.map((v) => ({
    ...(v as unknown as VerificationResult),
    id: uid(),
    projectId,
  }));

  const actions: LinkAction[] = rawActions.map((a) => ({
    ...(a as unknown as LinkAction),
    id: uid(),
    projectId,
  }));

  if ((await rowBackend()) === "server") {
    // The rows go to the server's backlink store, import by import (record, rows, commit); the small records stay in Dexie.
    const byImport = new Map<string, BacklinkRow[]>();
    for (const r of rows) {
      const list = byImport.get(r.importId) ?? [];
      list.push(r);
      byImport.set(r.importId, list);
    }
    for (const imp of imports) {
      const mine = byImport.get(imp.id) ?? [];
      await beginImport(imp, "server");
      await addRows(imp.id, mine, { mode: "server" });
      await commitImport(imp.id, mine.length, [], "server");
    }
    await bulkInsert(db.backlinkImport, imports);
  } else {
    await bulkInsert(db.backlinkImport, imports);
    await bulkInsert(db.backlinkRow, rows);
  }
  await bulkInsert(db.verificationResult, verifications);
  await bulkInsert(db.linkAction, actions);

  // Rebuild the derived layer (linkEntity + domainEntity) from the restored raw set.
  await recomputeBacklinks(projectId);

  return { imports: imports.length, rows: rows.length };
}
