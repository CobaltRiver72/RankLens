// What the Slack bot did (docs/SLACK-BOT.md, "Bot v2"):
//   slack_trace   READ. For the last answers the bot gave in Slack: who asked, the question (first 200 characters), every tool the bot called (name, short
//                 arguments, outcome, milliseconds, and the proof an action returned: what changed, before → after, the job) and the answer (first 200
//                 characters, how it ended). Newest first, the last 90 days.
// The trace is written by the bot as it works (server/slackStore.mjs: insert-only, nothing is ever updated or deleted). This tool only reads it: it cannot
// change a trace, ask the bot anything or run anything.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { guarded, json } from "../toolkit.mjs";

export function registerSlackTraceTool(server) {
  server.registerTool(
    "slack_trace",
    {
      title: "What the Slack bot did",
      description:
        "Read-only. An audit of the team's Slack bot: for its last answers (newest first, the last 90 days), who asked (asker), the question (first 200 characters), EVERY tool the bot called (name, short arguments, outcome such as 'done, nothing changed' or 'error', how long it took in ms, and for an action the proof it returned: client, month, changed true/false, build time and count before → after, the PDF job id) and the answer it gave (first 200 characters, and how it ended: answered, claim-blocked, capped, error, timeout, trace, refused). Use it to check what the bot really did when someone doubts an answer, to see which tools it uses, or to find a thread's steps (channel + threadTs). It changes nothing: a trace is never edited or deleted.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional().describe("How many answers (default 20)."),
        asker: z.string().max(120).optional().describe("Only this person's questions: a name (part of it) or a Slack member id."),
        tool: z.string().max(80).optional().describe("Only answers that called this tool (for example refresh_report, report_pdf, log_request)."),
        channel: z.string().max(40).optional().describe("Only this Slack channel id."),
        threadTs: z.string().max(40).optional().describe("Only this thread (with channel)."),
        days: z.number().int().min(1).max(90).optional().describe("How far back (default and most 90)."),
      },
    },
    guarded(async ({ limit, asker, tool, channel, threadTs, days }) => {
      const qs = new URLSearchParams({ limit: String(limit ?? 20) });
      for (const [k, v] of Object.entries({ asker, tool, channel, threadTs, days })) if (v !== undefined) qs.set(k, String(v));
      const res = await authedFetch(`/api/slack/trace?${qs}`);
      const b = await res.json().catch(() => null);
      if (!res.ok || !b?.ok) throw new Error(b?.message || `Slack trace: HTTP ${res.status}${b?.code ? ` (${b.code})` : ""}`);
      const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
      return json({
        source: "the Slack bot's trace (RankLens server), read now",
        windowDays: b.windowDays,
        total: b.total,
        shown: b.traces.length,
        answers: b.traces.map((t) => ({
          id: t.id,
          at: iso(t.at),
          asker: t.asker.name,
          askerIsOwner: t.asker.isOwner,
          channel: t.channel,
          threadTs: t.threadTs,
          question: t.question,
          model: t.model,
          tools: t.tools.map((c) => ({ name: c.name, args: c.args, outcome: c.outcome, detail: c.detail, ms: c.ms, at: iso(c.at), ...(c.proof ? { proof: c.proof } : {}) })),
          answer: t.answer ? { text: t.answer.text, outcome: t.answer.outcome, at: iso(t.answer.at) } : null,
        })),
      });
    }),
  );
}
