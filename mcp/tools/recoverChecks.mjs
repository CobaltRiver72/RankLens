// Free recovery of lost Google checks.
//   recover_lost_checks   WRITE (a dry run first, then confirm: true). Google checks that were bought but whose answer was thrown away (stored as an
//                         errored "Task Not Found" check, task id kept, last 29 days): the answer is read again by its task id and stored as a good check
//                         at the time it was bought. FREE: it reads answers DataForSEO already holds; no task is posted. Runs on the server (server/recoverChecks.mjs),
//                         which holds the DataForSEO key. Nothing is deleted; running it twice stores nothing twice.
import { z } from "zod";
import { guarded, json } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";

export function registerRecoverChecksTools(server) {
  server.registerTool(
    "recover_lost_checks",
    {
      title: "Recover lost Google checks (free)",
      description:
        "FREE: reads answers DataForSEO already holds, no new tasks are posted and nothing is bought. Some scheduled Google checks (28-31 Oct 2026) were bought but their answers were thrown away: the check was stored as an errored 'Task Not Found' check with its task id kept. DataForSEO keeps a task's answer 30 days and reading it again by id costs nothing. Without confirm: true this is a DRY RUN: it says how many such checks there are (within the last 29 days) and for which clients, and reads nothing. With confirm: true it reads each answer and stores it as a good check in the history, stamped with the time of the original attempt. The errored row stays; the vault's latest check per keyword is not touched. An answer still not found is left for a later run; running it twice stores nothing twice. Reports { candidates, recovered, stillNotFound, alreadyRecovered, errors, byClient }.",
      inputSchema: { confirm: z.boolean().optional().describe("true: really read and store the answers (free). Without it only counts, and reads nothing.") },
    },
    guarded(async ({ confirm }) => {
      const res = await authedFetch(`/api/market/recover-checks${confirm ? "?confirm=1" : ""}`, { method: "POST" });
      const b = await res.json().catch(() => null);
      if (!res.ok || b?.ok === false) throw new Error(b?.message || `Recover lost checks: HTTP ${res.status}${b?.code ? ` (${b.code})` : ""}`);
      const { ok, dryRun, ...counts } = b;
      if (dryRun) {
        return json({
          dryRun: true,
          ...counts,
          report: `${counts.candidates} lost Google check(s) could be recovered${counts.alreadyRecovered ? ` (${counts.alreadyRecovered} more already have their answer)` : ""}. Free: reads answers DataForSEO already holds, no new tasks. Nothing was read or stored. Call again with confirm: true to recover them.`,
        });
      }
      const why = Object.entries(counts.byStatus ?? {}).map(([k, v]) => `${v.n} × ${k}`).join(", ");
      return json({
        ...counts,
        ...(why ? { whyNotRecovered: `DataForSEO answered: ${why}.${counts.probe?.length ? " byStatus lists sample task ids; probe asks every endpoint, tasks_ready and the key's account about 3 of them (read only)." : ""}` } : {}),
        report: `Read ${counts.candidates} lost check(s), free: ${counts.recovered} recovered and stored as good checks, ${counts.stillNotFound} still not found (left for a later run), ${counts.alreadyRecovered} already had their answer, ${counts.errors} error(s).${counts.error ? ` ${counts.error}` : ""}`,
      });
    }),
  );
}
