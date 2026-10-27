// ---------------------------------------------------------------------------
// For the sidebar's sync hover: which backlink imports are on the server's own store and which are only in this browser. Read from
// GET /api/backlinks/state and this browser's own imports (a count per import by its index: no rows are read). Called only while the hover is
// open; it reads, never writes, and never throws (a store that does not answer reads as unreachable). The words are lib/vaultSyncInfo.ts.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { rowBackend } from "@/lib/backlinks/rowStore";
import { summarizeBacklinks, type BacklinkSync, type LocalImportState, type ServerImportState } from "@/lib/vaultSyncInfo";

export async function getBacklinkSync(): Promise<BacklinkSync> {
  const mode = await rowBackend();
  const local: LocalImportState[] = [];
  try {
    for (const imp of await db.backlinkImport.toArray()) local.push({ id: imp.id, label: imp.label || undefined, rows: await db.backlinkRow.where("importId").equals(imp.id).count() });
  } catch {
    /* an unreadable local store reads as nothing here */
  }
  if (mode !== "server") return summarizeBacklinks(local, null, "local");
  try {
    const res = await fetch("/api/backlinks/state", { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = (await res.json()) as { ok?: boolean; imports?: ServerImportState[] };
    if (!res.ok || body?.ok === false || !Array.isArray(body.imports)) return summarizeBacklinks(local, null, "server");
    return summarizeBacklinks(local, body.imports, "server");
  } catch {
    return summarizeBacklinks(local, null, "server");
  }
}
