// The job list, read-only (docs/JOBS.md):
//   jobs   READ. The open jobs (queued, running) and the most recent ended ones: kind, client, month, state, who asked and where, how old.
// There is NO tool that starts, stops or changes a job: "stop that" is said in Slack by the person who asked (or an owner), and the work itself is
// started by the app, Slack or the schedule. This only reads.
import { authedFetch } from "../vaultSource.mjs";
import { guarded, json } from "../toolkit.mjs";
import { z } from "zod";

export function registerJobsTool(server) {
  server.registerTool(
    "jobs",
    {
      title: "Open and recent jobs",
      description:
        "Read-only. RankLens's one job list for long-running work: report PDFs, report builds (one client and month) and build-all. Returns the OPEN jobs (queued or running, with how many are ahead of a queued one, who asked, where from: a Slack thread, the app or the schedule, and how long it has been going) and the most recent ended ones (done, failed, cancelled or timed_out, with the one-line reason). Use it to answer 'is the report still being made?', 'why did that PDF not arrive?' or 'what is RankLens busy with?'. Other work (scans, syncs, LinkMap, paid provider tasks) is not in this list. It changes nothing and cannot stop a job.",
      inputSchema: {
        recent: z.number().int().min(0).max(100).optional().describe("How many recently ended jobs to include (default 20)."),
        kind: z.enum(["pdf", "report_build", "build_all"]).optional().describe("Only this kind of job."),
      },
    },
    guarded(async ({ recent, kind }) => {
      const qs = new URLSearchParams({ recent: String(recent ?? 20), ...(kind ? { kind } : {}) });
      const res = await authedFetch(`/api/reports/jobs?${qs}`);
      const b = await res.json().catch(() => null);
      if (!res.ok || !b?.ok) throw new Error(`Jobs: HTTP ${res.status}`);
      return json({
        source: "the server's job list (GET /api/reports/jobs), read now",
        busy: b.open.length > 0,
        counts: { open: b.open.length, queued: b.open.filter((j) => j.state === "queued").length, running: b.open.filter((j) => j.state === "running").length },
        open: b.open,
        recent: b.recent,
        ...(b.note ? { note: b.note } : {}),
      });
    }),
  );
}
