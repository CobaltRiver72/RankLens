// The off-server backups (docs/DATA-PLAN.md §3), read-only:
//   backup_status   READ. The last set and its size, what is kept (and what is kept for good, and why), the last restore test, the
//                   space used against the cap, the size check, archives of deleted clients, and any alert.
// There is NO tool that changes the cap, runs a backup or removes a set: the cap is the owner's setting in the app (Imports → Backups).
import { authedFetch } from "../vaultSource.mjs";
import { guarded, json } from "../toolkit.mjs";

const gb = (n) => (n == null ? null : Math.round(n / 1e7) / 100);

export function registerBackupTools(server) {
  server.registerTool(
    "backup_status",
    {
      title: "Backup status",
      description:
        "Read-only. How RankLens's off-server backup stands: the last set made (when, size, which stores were in it, whether it was read back and matched), the sets kept in R2 (7 daily, 5 weekly, 13 monthly, plus every January 1st and each client's start day for good, with why), the last monthly restore test (a set brought back into a scratch folder, every database opened and its row counts matched), the space used against the cap, the monthly size check, archives made before a client was deleted, and any ALERT (a failed backup, a failed restore test, a size warning). Use it before saying data is safe, and when the user asks. It changes nothing.",
      inputSchema: {},
    },
    guarded(async () => {
      const res = await authedFetch("/api/backup/offsite");
      const s = await res.json().catch(() => null);
      if (!res.ok || !s?.ok) throw new Error(`Backup status: HTTP ${res.status}`);
      return json({
        source: "the server's backup record (GET /api/backup/offsite)",
        configured: s.configured,
        reason: s.reason ?? undefined,
        alerts: s.alerts ?? [],
        lastBackup: s.last ?? null,
        sets: (s.sets ?? []).map((x) => ({ date: x.date, mb: Math.round(x.bytes / 1e5) / 10, ...(x.keptForGood ? { keptForGood: x.keptForGood } : {}) })),
        retention: s.retention,
        space: { usedGb: gb(s.usedBytes), capGb: gb(s.capBytes), filesBucketUsedGb: gb(s.filesBucket?.usedBytes), filesBucketCapGb: gb(s.filesBucket?.capBytes), note: "R2 is free up to 10 GB across both buckets. The cap is the owner's setting in the app." },
        restoreTest: s.restoreTest ?? null,
        sizeCheck: s.sizeCheck ?? null,
        archives: s.archives ?? [],
      });
    }),
  );
}
