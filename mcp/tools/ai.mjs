// AI visibility: what ChatGPT, Gemini, Google AI Overviews / AI Mode and Bing Copilot say about a client (docs/LOCAL-AND-AI-PLAN.md, Phase AI).
//   ai_prompts            READ. The saved prompts, the tracking switch and settings, the cost as set, what is queued.
//   suggest_ai_prompts    READ. Prompts generated from the tracked keywords (writes nothing; the user reviews and saves).
//   set_ai_prompts        WRITE (dryRun first). Replace the saved prompt list. Never switches tracking on; with tracking ON, more prompts cost more (confirm).
//   ai_visibility         READ. Scores per platform, trend, share of voice, what changed, and the prompts × platforms matrix.
//   ai_answer             READ. One prompt on one platform: every run's answer, who was named, the sources.
// Numbers are "named in N of M runs", never a percentage without its sample; Claude and Perplexity answers (when on) are API answers
// that may differ from the app. Nothing here sends anything by itself: the switch is the user's, in the app.
import { z } from "zod";
import { promptId, promptProblem } from "../../src/lib/ai/prompts.ts";
import { MAX_PROMPTS, MAX_STARRED, DEFAULT_TRACKING } from "../../src/lib/ai/types.ts";
import { aiCost } from "../../src/lib/ai/cost.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";

const q = encodeURIComponent;
async function ai(method, pathAndQuery, body) {
  const res = await authedFetch(`/api/ai/${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `AI visibility: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
  return out;
}
/** The client's prompts as saved NOW (the project list a tool resolves by name is cached for 30 s). */
async function savedPrompts(id) {
  const row = ((await readTables(["project"])).tables.project || []).find((x) => x.id === id);
  return row?.aiPrompts ?? [];
}
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const KIND = z.enum(["commercial", "question", "brand", "compare", "near-me"]);

export function registerAiTools(server) {
  server.registerTool(
    "ai_prompts",
    {
      title: "A client's AI-visibility prompts and settings",
      description:
        "Read-only. The prompts saved for a client (what is asked of each AI), whether AI tracking is switched ON (the user's switch, in the app: OFF means nothing is sent and nothing is spent), the tier, platforms, samples and cadence, what that costs a month as set (an estimate where the model provider prices it), what is queued and the last error. Platforms the data provider does not offer (Grok, Meta AI, DeepSeek, Copilot chat) are never faked.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const s = await ai("GET", `settings?client=${q(p.id)}`);
      return json({
        project: projectRef(p),
        trackingOn: !!s.tracking.on,
        tracking: s.tracking,
        prompts: (await savedPrompts(p.id)).map((x) => ({ id: x.id, text: x.text, kind: x.kind, starred: !!x.starred, active: x.active !== false })),
        costAsSet: s.cost,
        measuredPrices: s.measured,
        status: s.status,
        spentLast30Days: s.spentThisMonth,
        dataforseoKey: s.dataforseoKey,
        sandbox: s.sandbox,
      });
    }),
  );

  server.registerTool(
    "suggest_ai_prompts",
    {
      title: "Suggest AI prompts from the tracked keywords",
      description:
        "Read-only. Prompts generated from the client's tracked keywords (service + city questions, commercial searches, brand, compare, and 'near me' only where a point is saved), not already saved. Nothing is saved or sent: show them to the user, who reviews and edits; then save the chosen ones with set_ai_prompts.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const s = await ai("POST", `suggest?client=${q(p.id)}`);
      const have = new Set((await savedPrompts(p.id)).map((x) => x.id));
      return json({ project: projectRef(p), prompts: s.prompts.filter((x) => !have.has(x.id)).map((x) => ({ id: x.id, text: x.text, kind: x.kind })), notes: s.notes });
    }),
  );

  server.registerTool(
    "set_ai_prompts",
    {
      title: "Save a client's AI-visibility prompts",
      description:
        "Write (dryRun: true first, show the user, run it only on their yes). Replaces the client's saved prompt list with the one given (at most 60; at most 5 starred = run daily; text at most 500 characters; never the agency's name or 'disavow'). It changes ONLY the list and never switches AI tracking on or off. With tracking OFF it spends nothing (nothing is sent until the user switches tracking on in the app). With tracking ON more prompts mean more runs and a higher monthly cost: the dry run shows the monthly cost before and after, and the save needs confirm: true when it rises. Ids are made from the text, so the same prompt keeps its history, and a prompt kept from the old list keeps its other fields (platforms, keyword).",
      inputSchema: {
        project: PROJECT,
        prompts: z.array(z.object({ text: z.string().min(1).max(500), kind: KIND, starred: z.boolean().optional(), active: z.boolean().optional() })).max(MAX_PROMPTS),
        dryRun: DRY_RUN,
        confirm: z.boolean().optional().describe("true: save even though, with tracking ON, the monthly cost rises (after the user's yes)."),
      },
    },
    guarded(async ({ project, prompts, dryRun, confirm }) => {
      const p = await resolveProject(project);
      const old = await savedPrompts(p.id);
      const seen = new Set();
      const rows = [];
      const c = clock();
      for (const x of prompts) {
        const bad = promptProblem(x);
        if (bad) throw new Error(`"${x.text.slice(0, 60)}": ${bad} Nothing was written.`);
        // The same prompt is found by its id, else by its text; it keeps its id (so its history) and what this tool doesn't set (its platforms, its keyword).
        const prev = old.find((o) => o.id === promptId(x.text)) ?? old.find((o) => o.text.trim().toLowerCase() === x.text.trim().toLowerCase());
        const id = prev?.id ?? promptId(x.text);
        if (seen.has(id)) continue;
        seen.add(id);
        rows.push({ ...(prev ?? {}), id, text: x.text.trim(), kind: x.kind, starred: !!x.starred, active: x.active !== false, createdAt: prev?.createdAt ?? c.now });
      }
      if (rows.filter((r) => r.starred).length > MAX_STARRED) throw new Error(`At most ${MAX_STARRED} prompts can be starred (run daily). Nothing was written.`);
      // What the list costs before and after, as the tracking is set now.
      const settings = await ai("GET", `settings?client=${q(p.id)}`);
      const tracking = { ...DEFAULT_TRACKING, ...(settings.tracking ?? {}) };
      const measured = Object.fromEntries(Object.entries(settings.measured ?? {}).map(([k, v]) => [k, v.usd]));
      const before = aiCost(tracking, old, measured);
      const after = aiCost(tracking, rows, measured);
      const addedUsd = +(after.monthlyUsd - before.monthlyUsd).toFixed(4);
      const needsConfirm = !!tracking.on && addedUsd > 0.004 && confirm !== true;
      const costChange = { trackingOn: !!tracking.on, monthlyBeforeUsd: +before.monthlyUsd.toFixed(4), monthlyAfterUsd: +after.monthlyUsd.toFixed(4), addedMonthlyUsd: addedUsd, estimate: after.estimate };
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          return { ops: [{ op: "put", table: "project", row: { ...cur, aiPrompts: rows, updatedBy: CLAUDE, updatedAt: c.now } }] };
        },
        { dryRun: dryRun || needsConfirm },
      );
      const money = `$${costChange.monthlyBeforeUsd.toFixed(2)} → $${costChange.monthlyAfterUsd.toFixed(2)} a month${costChange.estimate ? " (an estimate)" : ""}`;
      const say = dryRun
        ? `Would save ${rows.length} prompts. ${tracking.on ? `Tracking is ON: ${money}.${needsConfirm ? " Saving needs confirm: true, after the user's yes." : ""}` : "Tracking is off: nothing is sent or spent."}`
        : needsConfirm
          ? `Tracking is ON and this raises the cost (${money}). Nothing was saved: pass confirm: true after the user's yes.`
          : `Saved ${rows.length} prompts. AI tracking was not changed${tracking.on ? ` (it is ON: ${money})` : ""}.`;
      return json({ project: projectRef(p), costChange, ...(needsConfirm ? { needsConfirm: true } : {}), ...writeReport(say, out), prompts: rows.map((r) => ({ id: r.id, text: r.text, kind: r.kind, starred: r.starred, active: r.active })) });
    }),
  );

  server.registerTool(
    "ai_visibility",
    {
      title: "How visible a client is in AI answers",
      description:
        "Read-only. For the newest cycle: per platform, in how many answers the client was named ('named in 2 of 3 runs', with the date and the sample count, never a bare percentage), the share of voice against competitors, the trend over the last cycles, what was lost or gained since the cycle before, and the prompts × platforms matrix. Empty until the user switches AI tracking on and the first answers arrive. Claude and Perplexity cells (when on) are API answers that may differ from the app.",
      inputSchema: { project: PROJECT, matrix: z.boolean().optional().describe("Include the prompts × platforms matrix (default true).") },
    },
    guarded(async ({ project, matrix }) => {
      const p = await resolveProject(project);
      const [o, m] = await Promise.all([ai("GET", `overview?client=${q(p.id)}`), matrix === false ? null : ai("GET", `matrix?client=${q(p.id)}`)]);
      return json({
        project: projectRef(p),
        cycleAt: iso(o.cycleAt),
        runs: o.runs,
        platforms: o.platforms,
        shareOfVoice: o.shareOfVoice,
        trend: o.trend.map((t) => ({ ...t, cycleAt: iso(t.cycleAt) })),
        changes: o.changes,
        status: o.status,
        ...(m ? { matrix: { platforms: m.platforms, prompts: m.prompts.map((x) => ({ id: x.id, text: x.text })), cells: m.cells } } : {}),
      });
    }),
  );

  server.registerTool(
    "ai_answer",
    {
      title: "One AI answer in full",
      description:
        "Read-only. One prompt on one platform: every run for the newest cycles with the answer text, whether the client was named, at what rank, cited or not, which competitors were named, the sources, the model and where it was asked from, and the provider's check link. Platform ids: chatgpt, gemini, ai_overview, ai_mode, copilot (and claude, perplexity when on).",
      inputSchema: { project: PROJECT, prompt: z.string().describe("The prompt's id (from ai_prompts) or its exact text."), platform: z.string() },
    },
    guarded(async ({ project, prompt, platform }) => {
      const p = await resolveProject(project);
      const hit = (await savedPrompts(p.id)).find((x) => x.id === prompt || x.text.trim().toLowerCase() === String(prompt).trim().toLowerCase());
      const out = await ai("GET", `cell?client=${q(p.id)}&prompt=${q(hit?.id ?? prompt)}&platform=${q(platform)}`);
      return json({ project: projectRef(p), platform: out.platform, prompt: out.prompt, runs: out.runs.map((r) => ({ ...r, cycleAt: iso(r.cycleAt), doneAt: iso(r.doneAt) })) });
    }),
  );
}
