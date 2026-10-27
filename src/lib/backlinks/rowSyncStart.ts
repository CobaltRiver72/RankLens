// Once per session, in the background: send the backlink rows this browser still holds in Dexie to the server's backlink store
// (rowStore.syncLocalRowsToServer). It waits for the vault's first sync (that is what brings this browser the import records), never
// blocks the app, and never throws into the UI.
import { vaultSettled } from "@/lib/vault";
import { syncLocalRowsToServer } from "@/lib/backlinks/rowStore";

let run: Promise<void> | null = null;

/** The same run for every caller: the entity rebuild (entitySync.ts) waits for it. */
export function startBacklinkRowSync(): Promise<void> {
  if (run) return run;
  run = (async () => {
    try {
      const verdict = await vaultSettled(60_000);
      // No vault, or not synced yet: the Dexie import list may be incomplete. The next load tries again.
      if (verdict !== "hydrated" && verdict !== "seeded") return;
      const r = await syncLocalRowsToServer();
      if (r.imports || r.failed) console.info(`[backlinks] rows sent to the server: ${r.imports} imports, ${r.rows} rows${r.failed ? `, ${r.failed} failed (retried next load)` : ""}`);
    } catch (e) {
      console.warn("[backlinks] the row upload stopped", e);
    }
  })();
  return run;
}
