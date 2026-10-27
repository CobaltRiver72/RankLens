// The reconciled links and domains (linkEntity, domainEntity) are no longer in the vault: they are DERIVED from the backlink rows (reconcile.ts), 390 MB of an
// 828 MB vault. Each browser keeps its own in Dexie, as before, and this keeps them right:
//
//   - a client whose entities are missing here (a new device, cleared site data) gets them rebuilt from the rows (importer.recomputeBacklinks, which
//     reads the rows from the server's store);
//   - a client whose backlink data changed since this browser last built them (an import made on another device, a link check made there) is rebuilt;
//   - entities that are already here and were never recorded as built are trusted once (this browser's own, from before the move) and recorded.
//
// "Changed" is a signature per client: the store's write counter + the current imports + how many link checks exist. Stored per client in localStorage.
// One client at a time, in the background, after the row upload, and never throwing into the UI. A client being rebuilt shows its screens' empty
// state until it is done; nothing is lost meanwhile (the rows are in the store, and the import's own recompute also runs on every import).
import { db } from "@/lib/db";
import { vaultSettled } from "@/lib/vault";
import { currentSet, recomputeBacklinks } from "@/lib/backlinks/importer";
import { countByImport, serverRev } from "@/lib/backlinks/rowStore";
import { startBacklinkRowSync } from "@/lib/backlinks/rowSyncStart";

const KEY = "ranklens:entitySig:";

function readSig(projectId: string): string | null {
  try {
    return localStorage.getItem(KEY + projectId);
  } catch {
    return null;
  }
}
function writeSig(projectId: string, sig: string): void {
  try {
    localStorage.setItem(KEY + projectId, sig);
  } catch {
    /* private mode: rebuilt next load, harmless */
  }
}

/** What the entities of one client were built from (null: no server store, nothing to compare against). */
export async function entitySignature(projectId: string): Promise<string | null> {
  const rev = await serverRev(projectId);
  if (rev === null) return null;
  const imports = await db.backlinkImport.where("projectId").equals(projectId).toArray();
  const ids = currentSet(imports)
    .map((i) => i.id)
    .sort()
    .join(",");
  const checks = await db.verificationResult.where("projectId").equals(projectId).count();
  return `${rev}|${ids}|${checks}`;
}

export interface EntitySyncResult {
  rebuilt: number;
  trusted: number;
  failed: number;
  /** Clients whose rows are not in the store yet (the server is still moving them in): left for the next load, not built from nothing. */
  waiting: number;
}

/** Rebuild what is missing or out of date, one client at a time. */
export async function syncEntities(onProgress?: (msg: string) => void): Promise<EntitySyncResult> {
  const out: EntitySyncResult = { rebuilt: 0, trusted: 0, failed: 0, waiting: 0 };
  const projects = await db.project.toArray();
  for (const p of projects) {
    if (p.trashedAt) continue;
    const importCount = await db.backlinkImport.where("projectId").equals(p.id).count();
    if (!importCount) continue;
    const sig = await entitySignature(p.id);
    if (sig === null) return out; // no server store: this browser's entities are the only ones there are
    const have = await db.linkEntity.where("projectId").equals(p.id).count();
    const stored = readSig(p.id);
    if (stored === sig && have > 0) continue;
    if (stored === null && have > 0) {
      const meta = await db.backlinkMeta.get(p.id);
      const newestImport = Math.max(0, ...currentSet(await db.backlinkImport.where("projectId").equals(p.id).toArray()).map((i) => i.importedAt ?? 0));
      if (meta?.lastRecompute?.status === "done" && (meta.lastRecompute.finishedAt ?? 0) >= newestImport) {
        writeSig(p.id, sig); // this browser's own, built before the move: trusted once
        out.trusted++;
        continue;
      }
    }
    // Never build a client's entities from rows that are not there yet: an import that lists rows and has none stored is the server still moving them in.
    const current = currentSet(await db.backlinkImport.where("projectId").equals(p.id).toArray());
    let notThere = false;
    for (const imp of current) {
      if ((imp.rowCount ?? 0) > 0 && (await countByImport(p.id, imp.id)) === 0) {
        notThere = true;
        break;
      }
    }
    if (notThere) {
      out.waiting++;
      continue;
    }
    try {
      onProgress?.(`Rebuilding ${p.name}'s links…`);
      await recomputeBacklinks(p.id);
      writeSig(p.id, sig);
      out.rebuilt++;
    } catch (e) {
      out.failed++;
      console.warn(`[backlinks] could not rebuild ${p.name}'s links`, e);
    }
    await new Promise((r) => setTimeout(r, 250)); // the screens come first
  }
  return out;
}

let started = false;

/** Once per session, in the background, after the vault's first sync and the row upload. */
export async function startBacklinkEntitySync(): Promise<void> {
  if (started) return;
  started = true;
  try {
    const verdict = await vaultSettled(60_000);
    if (verdict !== "hydrated" && verdict !== "seeded") return;
    await startBacklinkRowSync();
    const r = await syncEntities();
    if (r.rebuilt || r.failed || r.waiting) console.info(`[backlinks] links rebuilt: ${r.rebuilt} client(s)${r.failed ? `, ${r.failed} failed` : ""}${r.waiting ? `, ${r.waiting} waiting for their rows to reach the server` : ""} (the rest next load)`);
  } catch (e) {
    console.warn("[backlinks] the link rebuild stopped", e);
  }
}
