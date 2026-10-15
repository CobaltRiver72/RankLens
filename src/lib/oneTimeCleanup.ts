// The one-time removal of six SERP checks that don't belong in a client's list (src/lib/serp/strayChecks.ts). Runs once per browser,
// after the vault's first pull: deleting them here leaves a tombstone, so every device drops them too. Not a feature; there is no
// way to delete checks from the app.
import { db } from "./db";
import { vaultSettled } from "./vault";
import { STRAY_CHECKS, isStrayCheck } from "./serp/strayChecks";

const DONE_KEY = "rl:cleanup:stray-checks-2026-10-14";

export async function runOneTimeCleanup(): Promise<void> {
  try {
    if (localStorage.getItem(DONE_KEY)) return;
  } catch {
    /* no storage: try anyway, deleting nothing twice */
  }
  const verdict = await vaultSettled(60_000);
  if (verdict !== "hydrated" && verdict !== "seeded") return; // not synced yet: the next load tries again
  try {
    const rows = await db.serpCheck.bulkGet(STRAY_CHECKS.map((c) => c.id));
    const ids = rows.filter((r) => isStrayCheck(r)).map((r) => r!.id);
    if (ids.length) await db.serpCheck.bulkDelete(ids);
    try {
      localStorage.setItem(DONE_KEY, String(Date.now()));
    } catch {
      /* fine */
    }
  } catch (e) {
    console.warn("[cleanup] the stray checks could not be removed this time", e);
  }
}
