// AI visibility: what ChatGPT, Gemini, Google AI Overviews / AI Mode and Bing Copilot say about a client (docs/LOCAL-AND-AI-PLAN.md, Phase AI).
//   ai_prompts            READ. The saved prompts, the tracking switch and settings, the cost as set, what is queued.
//   suggest_ai_prompts    READ. Prompts generated from the tracked keywords (writes nothing; the user reviews and saves).
//   set_ai_prompts        WRITE (dryRun first). Replace the saved prompt list. Never switches tracking on; with tracking ON, more prompts cost more (confirm).
//   ai_visibility         READ. Scores per platform, trend, share of voice, what changed, and the prompts × platforms matrix.
//   ai_answer             READ. One prompt on one platform: every run's answer, who was named, the sources. A keyword run too (the keyword as typed).
//   ai_keyword_visibility READ. Each tracked keyword as typed across Google's AI Overview (from the Google check), AI Mode and the chat assistants.
//   run_ai_keyword_check  COSTS MONEY (dry run first). Ask every tracked keyword of AI Mode and the chat assistants now.
// Numbers are "named in N of M runs", never a percentage without its sample; Claude and Perplexity answers (when on) are API answers
// that may differ from the app. Nothing here sends anything by itself: the switch is the user's, in the app.
import { z } from "zod";
import { promptId, promptProblem } from "../../src/lib/ai/prompts.ts";
import { MAX_PROMPTS, MAX_STARRED, DEFAULT_TRACKING } from "../../src/lib/ai/types.ts";
import { aiCost, trackingForTier } from "../../src/lib/ai/cost.ts";
import { isPlatformId, platformOf } from "../../src/lib/ai/platforms.ts";
import { KEYWORD_PLATFORMS, isKeywordId, keywordCost, keywordPlatformsOf, keywordLine, keywordOfId } from "../../src/lib/ai/keywords.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteOf, tokenFields } from "../paidConfirm.mjs";

const q = encodeURIComponent;
async function ai(method, pathAndQuery, body, headers = {}) {
  const res = await authedFetch(`/api/ai/${pathAndQuery}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `AI visibility: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
  return out;
}
/**
 * A paid AI call, preview first. The server prices it itself and, to the MCP, signs the price into a confirmToken (the dry run carries it); the paid
 * call must send it back. `confirm: true` without the token gets the quote and runs nothing (quoteFirst); with nothing quoted (a price of nothing) it goes on.
 */
async function aiPaid(pathAndQuery, body, { confirm, confirmToken }) {
  if (confirm === true && confirmToken) return { out: await ai("POST", pathAndQuery, { ...body, confirm: true }, confirmHeaders(confirmToken)), quoteFirst: false };
  const dry = await ai("POST", pathAndQuery, { ...body, confirm: false });
  if (confirm !== true) return { out: dry, quoteFirst: false };
  if (quoteOf(dry)) return { out: dry, quoteFirst: true };
  return { out: await ai("POST", pathAndQuery, { ...body, confirm: true }), quoteFirst: false };
}
/** The client's prompts as saved NOW (the project list a tool resolves by name can be 3 s old). */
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
        "Write (dryRun: true first, show the user, run it only on their yes). Replaces the client's saved prompt list with the one given (at most 60; at most 5 starred = run daily; text at most 500 characters; never the agency's name or 'disavow'). It changes ONLY the list (and the aliases, when passed) and never switches AI tracking on or off. With tracking OFF it spends nothing (nothing is sent until the user switches tracking on in the app). With tracking ON more prompts mean more runs and a higher monthly cost: the dry run shows the monthly cost before and after, and the save needs confirm: true when it rises. Ids are made from the text, so the same prompt keeps its history, and a prompt kept from the old list keeps its other fields (platforms, keyword). Optional `aliases` (from build_ai_prompts) ADD names that count as the client and each competitor; nothing already saved is removed.",
      inputSchema: {
        project: PROJECT,
        prompts: z.array(z.object({ text: z.string().min(1).max(500), kind: KIND, starred: z.boolean().optional(), active: z.boolean().optional() })).max(MAX_PROMPTS),
        aliases: z
          .object({ client: z.array(z.string().min(1).max(120)).max(30).optional(), competitors: z.record(z.string(), z.array(z.string().min(1).max(120)).max(30)).optional() })
          .optional()
          .describe("Names that count as the client and as each competitor (by domain) in an AI answer, from build_ai_prompts. ADDED to the saved aliases (nothing already saved is removed). Omit to leave them."),
        dryRun: DRY_RUN,
        confirm: z.boolean().optional().describe("true: save even though, with tracking ON, the monthly cost rises (after the user's yes)."),
      },
    },
    guarded(async ({ project, prompts, aliases, dryRun, confirm }) => {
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
          // Aliases are added to, never replaced: a name already saved stays.
          const have = cur.aiAliases ?? {};
          const lcSet = (xs) => new Set((xs ?? []).map((x) => String(x).trim().toLowerCase()));
          const addTo = (list, more) => [...(list ?? []), ...(more ?? []).filter((x) => !lcSet(list).has(String(x).trim().toLowerCase())).map((x) => String(x).trim())];
          const merged = aliases
            ? { ...have, ...(aliases.client ? { client: addTo(have.client, aliases.client) } : {}), ...(aliases.competitors ? { competitors: Object.fromEntries([...new Set([...Object.keys(have.competitors ?? {}), ...Object.keys(aliases.competitors)])].map((d) => [d, addTo(have.competitors?.[d], aliases.competitors[d])])) } : {}) }
            : have;
          return { ops: [{ op: "put", table: "project", row: { ...cur, aiPrompts: rows, ...(aliases ? { aiAliases: merged } : {}), updatedBy: CLAUDE, updatedAt: c.now } }] };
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
        "Read-only. For the newest cycle: per platform, in how many answers the client was named ('named in 2 of 3 runs', with the date and the sample count, never a bare percentage), the share of voice against competitors, the trend over the last cycles, what was lost or gained since the cycle before, and the prompts × platforms matrix. Brand checks (prompts that name the client) are never counted: the AIs name a business when asked about it by name. They are listed under brandChecks and marked brandCheck: true in the matrix. Empty until the user switches AI tracking on and the first answers arrive. Claude and Perplexity cells (when on) are API answers that may differ from the app.",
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
        ...(o.brand?.prompts?.length ? { brandChecks: { note: "Prompts naming the client: not counted in the numbers above.", prompts: o.brand.prompts, platforms: o.brand.platforms } } : {}),
        ...(o.sentiment ? { sentiment: o.sentiment } : {}),
        status: o.status,
        ...(m ? { matrix: { platforms: m.platforms, prompts: m.prompts.map((x) => ({ id: x.id, text: x.text, ...((m.brandPromptIds ?? []).includes(x.id) ? { brandCheck: true } : {}) })), cells: m.cells } } : {}),
      });
    }),
  );

  server.registerTool(
    "ai_cycles",
    {
      title: "The AI rounds a client has, per tool",
      description:
        "Read-only (FIX 21). Every AI round (cycle) stored for a client in a period, per AI tool (ChatGPT, Gemini, AI Mode, Claude, Perplexity…): the cycle id, the dates (the cycle time, when its first run was queued, when its last answer arrived), how many prompts it asked and answered, how many runs and answers, how many runs are still waiting or failed, and whether the round is FULL (nothing waiting, nothing failed, and it asked as many prompts as that tool's biggest round in the period). notFullBecause says why not. kind is cycle (the scheduled round, the one a report reads), daily or manual; scope is prompts (the client's saved prompts) or keywords (its tracked keywords asked as typed). newestFull names the newest full scheduled round of each tool and scope: the one a monthly report should use; a tool with no full round has none there, and bestAvailable names its round with the most prompts answered instead (not full). Use it to check a report's AI tables against the round they came from (ai_visibility reads only the newest round). month (yyyy-mm, UTC) or from / to (yyyy-mm-dd, both included); default: the last 120 days.",
      inputSchema: {
        project: PROJECT,
        month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("yyyy-mm (UTC), e.g. 2026-10."),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("First day, yyyy-mm-dd (with `to`)."),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Last day, yyyy-mm-dd, included."),
        platform: z.string().optional().describe("Only this tool (chatgpt, gemini, …)."),
      },
    },
    guarded(async ({ project, month, from, to, platform }) => {
      const p = await resolveProject(project);
      let f;
      let t;
      if (month) {
        const [y, m] = month.split("-").map(Number);
        f = Date.UTC(y, m - 1, 1);
        t = Date.UTC(y, m, 1) - 1;
      } else if (from || to) {
        f = Date.parse(`${from ?? to}T00:00:00Z`);
        t = Date.parse(`${to ?? from}T23:59:59.999Z`);
      } else {
        t = Date.now();
        f = t - 120 * 86_400_000;
      }
      const r = await ai("GET", `cycles?client=${q(p.id)}&from=${f}&to=${t}`);
      const rows = r.cycles.filter((c) => !platform || c.platform === platform);
      const out = rows.map((c) => ({
        cycleId: c.cycleId,
        platform: c.platform,
        kind: c.kind,
        scope: c.scope,
        cycleAt: iso(c.cycleAt),
        firstRunAt: iso(c.firstRunAt),
        lastAnswerAt: iso(c.lastAnswerAt),
        promptsAsked: c.promptsAsked,
        promptsAnswered: c.promptsAnswered,
        runs: c.runs,
        answers: c.answers,
        waiting: c.waiting,
        failed: c.failed,
        full: c.full,
        ...(c.notFullBecause ? { notFullBecause: c.notFullBecause } : {}),
      }));
      return json({
        project: projectRef(p),
        range: { from: iso(f), to: iso(t) },
        cycles: out,
        newestFull: (r.newestFull ?? []).filter((id) => !platform || id.startsWith(`${platform}|`)),
        // A tool with no full round in the period has none in newestFull: bestAvailable is its round with the most prompts answered (NOT full: say so where it is used).
        bestAvailable: (r.bestAvailable ?? []).filter((id) => !platform || id.startsWith(`${platform}|`)),
        summary: `${out.length} round${out.length === 1 ? "" : "s"} across ${new Set(out.map((c) => c.platform)).size} tool${new Set(out.map((c) => c.platform)).size === 1 ? "" : "s"}; ${out.filter((c) => c.full).length} full, ${out.filter((c) => !c.full).length} not full.`,
      });
    }),
  );

  server.registerTool(
    "ai_answer",
    {
      title: "One AI answer in full",
      description:
        "Read-only. One prompt on one platform: every run for the newest cycles with the answer text, whether the client was named, at what rank, cited or not, which competitors were named, the sources, the model and where it was asked from, and the provider's check link. Platform ids: chatgpt, gemini, ai_overview, ai_mode, copilot (and claude, perplexity when on). It also reads a KEYWORD run (the keyword exactly as typed, asked of a platform): pass keyword: true and the keyword as `prompt` (or its id, which starts 'kw:'). Google's AI Overview on a keyword is read from the Google check, not run: see ai_keyword_visibility.",
      inputSchema: { project: PROJECT, prompt: z.string().describe("The prompt's id (from ai_prompts) or its exact text; with keyword: true, the tracked keyword."), platform: z.string(), keyword: z.boolean().optional().describe("true: `prompt` is a tracked keyword (a keyword run), not a saved prompt.") },
    },
    guarded(async ({ project, prompt, platform, keyword }) => {
      const p = await resolveProject(project);
      const hit = (await savedPrompts(p.id)).find((x) => x.id === prompt || x.text.trim().toLowerCase() === String(prompt).trim().toLowerCase());
      // A keyword run: its id is "kw:" + the keyword, or the keyword itself with `keyword: true`.
      const id = hit?.id ?? (keyword && !isKeywordId(prompt) ? `kw:${String(prompt).trim().replace(/\s+/g, " ").toLowerCase()}` : prompt);
      const out = await ai("GET", `cell?client=${q(p.id)}&prompt=${q(id)}&platform=${q(platform)}`);
      return json({ project: projectRef(p), platform: out.platform, prompt: out.prompt, ...(isKeywordId(id) ? { keyword: keywordOfId(id) } : {}), runs: out.runs.map((r) => ({ ...r, cycleAt: iso(r.cycleAt), doneAt: iso(r.doneAt) })) });
    }),
  );

  server.registerTool(
    "ai_sources",
    {
      title: "The sites the AIs cite for a client",
      description:
        "Read-only. The domains the AI answers cite most for the client's topics (last four months), each with how many times and for how many prompts, and whether the client's own site was among the cited pages there; the client's own pages the AIs cited; and the searches the AIs ran to build their answers (fan-out: content ideas). 'Listed' on other sites (a directory, a site that links to the client) is the app's to say: a source with clientCited false that the client is not on is a citation or link target. Claude never adds to the Link Plan from here: show the user, then use the Link Plan tools.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const s = await ai("GET", `sources?client=${q(p.id)}`);
      return json({ project: projectRef(p), clientDomain: s.clientDomain, answers: s.runs, sources: s.leaderboard, yourPagesCited: s.citedPages, searchesTheAIsRan: s.fanOut });
    }),
  );

  server.registerTool(
    "run_ai_check",
    {
      title: "Run a client's AI prompts now",
      description:
        "Costs money (DataForSEO, a few cents per client at Core): a dry run until confirm: true, so always call it first without confirm, show the user the number of runs and the cost, and run it only on their yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is sent. Needs AI tracking switched ON for the client (the user's switch, in the app) and a DataForSEO key on the server. Runs every prompt on every enabled platform (a new cycle), or just the promptIds / platforms given (manual runs). Answers arrive within minutes to an hour; read them with ai_visibility. The server's daily AI spend limit still applies.",
      inputSchema: {
        project: PROJECT,
        promptIds: z.array(z.string()).optional().describe("Only these prompts (ids from ai_prompts). Default: all."),
        platforms: z.array(z.string()).optional().describe("Only these platforms (chatgpt, gemini, ai_overview, ai_mode, copilot, claude, perplexity). Default: all enabled."),
        confirm: z.boolean().optional().describe("true: send the runs. Omit: only say what it would cost."),
        confirmToken: CONFIRM_TOKEN,
      },
    },
    guarded(async ({ project, promptIds, platforms, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const bad = (platforms ?? []).filter((x) => !isPlatformId(x));
      if (bad.length) throw new Error(`Unknown platform ${bad.join(", ")}.`);
      const { out, quoteFirst } = await aiPaid(`run?client=${q(p.id)}`, { promptIds, platforms }, { confirm, confirmToken });
      if (out.dryRun) {
        return json({ project: projectRef(p), dryRun: true, wouldSend: out.runs, costUsd: out.costUsd, estimate: out.estimate, needsPilot: out.needsPilot, ...tokenFields(out), summary: `Would send ${out.runs} runs for about $${out.costUsd}${out.estimate ? " (an estimate)" : ""}. Nothing was sent: pass confirm: true and the confirmToken after the user's yes.${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}` });
      }
      return json({ project: projectRef(p), sent: out.run.posted, queued: out.run.queued, costUsd: out.run.costUsd, stopped: out.run.stopped ?? null, error: out.run.error ?? null, refused: out.run.errors ?? 0, stillQueued: out.run.postFailed ?? 0, note: "The answers arrive within minutes to an hour. Read them with ai_visibility. A request that failed as a whole leaves its runs queued; the server tries them again by itself (ai_prompts → status.failing says when)." });
    }),
  );

  server.registerTool(
    "run_ai_pilot",
    {
      title: "Price Claude and Perplexity with ten real calls",
      description:
        "Costs money (about $0.20): a dry run until confirm: true. Claude and Perplexity answers are priced by tokens, so their price is measured, not guessed: ten real calls (five each, on the client's own prompts); the real cost of each then replaces the estimate and the two platforms can be switched on in Settings. Always call it first without confirm, show the user the number of calls and the estimate, and run it only on their explicit yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is sent. Needs at least one saved prompt (not the tracking switch). Their answers are labelled 'API answer'.",
      inputSchema: { project: PROJECT, confirm: z.boolean().optional(), confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const { out, quoteFirst } = await aiPaid(`pilot?client=${q(p.id)}`, {}, { confirm, confirmToken });
      if (out.done) return json({ project: projectRef(p), done: true, summary: "Both prices are already measured." });
      if (out.blocked) return json({ project: projectRef(p), blocked: out.blocked });
      if (out.dryRun) return json({ project: projectRef(p), dryRun: true, platforms: out.platforms, calls: out.calls, estimateUsd: out.estimateUsd, ...tokenFields(out), summary: `Would send ${out.calls} real calls (${out.platforms.join(" and ")}), about $${out.estimateUsd} by the estimate. Nothing was sent: pass confirm: true and the confirmToken after the user's yes.${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}` });
      return json({ project: projectRef(p), sent: out.run?.posted ?? 0, calls: out.calls, stopped: out.run?.stopped ?? null, error: out.run?.error ?? null, refused: out.run?.errors ?? 0, note: "The answers arrive within minutes to a few hours; then ai_prompts shows the measured prices." });
    }),
  );

  server.registerTool(
    "set_ai_tracking",
    {
      title: "Switch a client's AI tracking on or off, or change its tier",
      description:
        "Switching ON spends money from then on (weekly or monthly runs), so it is a dry run until confirm: true: call it first without confirm, show the user the cost per cycle and a month, and apply only on their yes. Switching OFF or changing nothing that raises the cost needs no confirm but applies at once: preview it with dryRun: true. Fields: on, tier (core | standard | full | custom; core is the recommended start), platforms (with tier custom), cadence (weekly | monthly), starredDaily, apiPromptLimit. Claude and Perplexity can't be added until their price has been measured (run_ai_pilot). It never changes the prompts.",
      inputSchema: {
        project: PROJECT,
        on: z.boolean().optional(),
        tier: z.enum(["core", "standard", "full", "custom"]).optional(),
        platforms: z.array(z.string()).optional(),
        cadence: z.enum(["weekly", "monthly"]).optional(),
        starredDaily: z.boolean().optional(),
        apiPromptLimit: z.number().int().min(1).max(100).optional(),
        mentions: z.boolean().optional().describe("Monthly LLM Mentions discovery (about $0.62 a month). Switching it ON costs money: confirm."),
        sentiment: z.boolean().optional().describe("Read the sentiment of each sentence that names the client (about $0.001 each). Switching it ON costs money: confirm."),
        keywords: z.boolean().optional().describe("Ask each tracked keyword, exactly as typed, of AI Mode and the chat assistants (its own cost per keyword per platform; independent of `on`). Switching it ON costs money: confirm. Google's AI Overview on each keyword is read from the Google check for free whether or not this is on."),
        keywordPlatforms: z.array(z.string()).optional().describe("Which platforms the keywords go to: any of ai_mode, chatgpt, gemini, copilot, claude, perplexity (default all six; claude and perplexity wait for run_ai_pilot)."),
        samples: z.record(z.string(), z.number().int().min(1).max(5)).optional().describe('Answers collected per prompt each cycle, by platform, e.g. { "chatgpt": 3 } (1-5; more samples = a steadier number and a higher cost: confirm when tracking is ON). Platforms not named keep theirs.'),
        confirm: z.boolean().optional(),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, on, tier, platforms, cadence, starredDaily, apiPromptLimit, mentions, sentiment, keywords, keywordPlatforms, samples, confirm, dryRun }) => {
      const p = await resolveProject(project);
      const settings = await ai("GET", `settings?client=${q(p.id)}`);
      const prompts = await savedPrompts(p.id);
      const cur = { ...DEFAULT_TRACKING, ...(settings.tracking ?? {}) };
      let next = tier ? trackingForTier(tier, { ...cur, ...(platforms ? { platforms } : {}) }) : { ...cur, ...(platforms ? { platforms, tier: "custom" } : {}) };
      next = { ...next, ...(on !== undefined ? { on } : {}), ...(cadence ? { cadence } : {}), ...(starredDaily !== undefined ? { starredDaily } : {}), ...(apiPromptLimit ? { apiPromptLimit } : {}), ...(mentions !== undefined ? { mentions } : {}), ...(sentiment !== undefined ? { sentiment } : {}), ...(keywords !== undefined ? { keywords } : {}), ...(keywordPlatforms ? { keywordPlatforms } : {}) };
      const badK = (keywordPlatforms ?? []).filter((x) => !KEYWORD_PLATFORMS.includes(x));
      if (badK.length) throw new Error(`${badK.join(", ")} can't take keywords (use: ${KEYWORD_PLATFORMS.join(", ")}).`);
      if (samples) {
        const badS = Object.keys(samples).filter((x) => !isPlatformId(x));
        if (badS.length) throw new Error(`Unknown platform ${badS.join(", ")} in samples.`);
        next = { ...next, samples: { ...(next.samples ?? {}), ...samples } };
      }
      const bad = next.platforms.filter((x) => !isPlatformId(x));
      if (bad.length) throw new Error(`Unknown platform ${bad.join(", ")}.`);
      const unpriced = next.platforms.filter((x) => platformOf(x)?.needsPilot && !settings.measured?.[x]);
      if (unpriced.length) throw new Error(`${unpriced.join(" and ")} can't be switched on until their price has been measured: run_ai_pilot (the user's yes first).`);
      const measured = Object.fromEntries(Object.entries(settings.measured ?? {}).map(([k, v]) => [k, v.usd]));
      const cost = aiCost(next, prompts, measured);
      const before = aiCost(cur, prompts, measured);
      // The keyword runs: priced with the platforms that will actually run (Claude and Perplexity wait for their price).
      const trackedKw = ((await readTables(["trackedKeyword"])).tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      const kwOf = (t) => keywordCost({ ...t, keywords: true, keywordPlatforms: keywordPlatformsOf(t).filter((id) => !platformOf(id)?.needsPilot || settings.measured?.[id]) }, trackedKw, measured);
      const kwNext = next.keywords ? kwOf(next) : null;
      const kwBefore = cur.keywords ? kwOf(cur) : null;
      const kwSpendsMore = !!kwNext && (!kwBefore || kwNext.monthlyUsd > kwBefore.monthlyUsd + 0.004);
      const spendsMore = (next.on && !cur.on) || ((next.on || next.mentions) && cost.monthlyUsd > before.monthlyUsd + 0.004) || kwSpendsMore;
      const summary = `${next.on ? "ON" : "OFF"}${next.mentions ? ", monthly discovery ON" : ""}${next.sentiment ? ", sentiment ON" : ""}${kwNext ? `, keyword AI ON (${kwNext.cycleRuns} runs per ${next.cadence === "weekly" ? "week" : "month"}, about $${kwNext.monthlyUsd.toFixed(2)} a month${kwNext.estimate ? ", an estimate" : ""})` : ""}: ${cost.cycleRuns} runs per ${next.cadence === "weekly" ? "week" : "month"}${next.starredDaily ? " plus the starred prompts daily" : ""}, about $${cost.monthlyUsd.toFixed(2)} a month${cost.estimate ? " (an estimate)" : ""}.`;
      if (spendsMore && confirm !== true) return json({ project: projectRef(p), dryRun: true, wouldBe: next, costAsSet: cost, summary: `Would switch tracking ${summary} Nothing was changed: pass confirm: true after the user's yes.` });
      const c = clock();
      const out = await writeTables(
        ["project"],
        (t) => {
          const row = (t.project || []).find((x) => x.id === p.id);
          if (!row) throw new Error("The client is gone.");
          return { ops: [{ op: "put", table: "project", row: { ...row, aiTracking: { ...next, ...(next.on && !cur.on ? { since: c.now } : {}) }, updatedBy: CLAUDE, updatedAt: c.now } }] };
        },
        { dryRun },
      );
      return json({ project: projectRef(p), ...writeReport(dryRun ? `Would set AI tracking to ${summary}` : `AI tracking is now ${summary}`, out), costAsSet: cost, ...(kwNext ? { keywordCostAsSet: kwNext } : {}) });
    }),
  );

  server.registerTool(
    "ai_keyword_visibility",
    {
      title: "How visible a client is in AI answers to its keywords",
      description:
        "Read-only. Each tracked keyword exactly as typed (\"ppf naples\"), across the places that answer it: Google's AI Overview on that search (read with the computer rank check of a keyword that shows one, $0.0006 more per check: no run of its own), AI Mode and the chat assistants (ChatGPT, Gemini, Copilot, Claude, Perplexity: the keyword switch, off until the user turns it on). Per keyword and platform: named or not, the position among the businesses named, whether the client's site is cited, when. 'named on 3 of 5' counts the platforms read, never a bare percentage. A keyword that names the client is a brand check and is not counted. googleAiOverview says 'shown', 'none' (Google showed no AI Overview on that search) or 'unread' (shown, but it loads late and the check did not read it: the scheduled computer check of a keyword whose last check showed a box now waits for it, so this is mostly a phone-only keyword or a box that was still loading); checks made before the box was kept say nothing. Different from ai_visibility, which is about the saved prompts (questions).",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const k = await ai("GET", `keywords?client=${q(p.id)}`);
      return json({
        project: projectRef(p),
        keywordSwitchOn: k.on,
        keywordsCounted: k.board.rows.filter((r) => !r.brand).length,
        namedOverall: k.board.named,
        googleAiOverviewKeptFrom: k.overviewKeptFrom,
        keywords: k.board.rows.map((r) => ({
          keyword: r.keyword,
          ...(r.brand ? { brandCheck: true } : {}),
          summary: keywordLine(r),
          named: r.named,
          cited: r.cited,
          googleAiOverview: r.overview ? { state: r.overview.state, at: iso(r.overview.at), checkId: r.overview.checkId } : null,
          platforms: Object.fromEntries(Object.entries(r.reads).map(([id, x]) => [id, { named: x.mentioned, rank: x.rank, siteCited: x.cited, at: iso(x.at), fromGoogleCheck: x.fromGoogleCheck, namedBusinesses: x.named.map((n) => n.name), sources: x.sources.slice(0, 8).map((s) => s.domain) }])),
        })),
        ...(k.on ? {} : { note: `Only Google's AI Overview is read (with the rank check, $0.0006 each). AI Mode and the chat assistants are off: switching them on costs about $${k.preview.cost.monthlyUsd.toFixed(2)} a month for ${k.preview.keywords} keywords${k.preview.cost.estimate ? " (an estimate)" : ""}; set_ai_tracking with keywords: true, after the user's yes.` }),
        status: k.status,
      });
    }),
  );

  server.registerTool(
    "run_ai_keyword_check",
    {
      title: "Ask every tracked keyword of AI Mode and the chat assistants now",
      description:
        "Costs money (DataForSEO, and the model providers for Claude and Perplexity): a dry run until confirm: true, so always call it first without confirm, show the user the number of runs and the cost, and run it only on their yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is sent. Needs the client's keyword switch ON (set_ai_tracking with keywords: true, after the user's yes). A new cycle: every tracked keyword exactly as typed on every keyword platform. Answers arrive within minutes to an hour; read them with ai_keyword_visibility. The server's daily AI spend limit still applies. Google's AI Overview is not run here: it comes free with each Google check.",
      inputSchema: { project: PROJECT, confirm: z.boolean().optional().describe("true: send the runs. Omit: only say what it would cost."), confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const { out, quoteFirst } = await aiPaid(`keywords/run?client=${q(p.id)}`, {}, { confirm, confirmToken });
      if (out.dryRun) return json({ project: projectRef(p), dryRun: true, wouldSend: out.runs, keywords: out.keywords, platforms: out.platforms, costUsd: out.costUsd, estimate: out.estimate, needsPilot: out.needsPilot, ...tokenFields(out), summary: `Would send ${out.runs} runs (${out.keywords} keywords on ${out.platforms.length} platforms) for about $${out.costUsd}${out.estimate ? " (an estimate)" : ""}. Nothing was sent: pass confirm: true and the confirmToken after the user's yes.${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}` });
      return json({ project: projectRef(p), sent: out.run.posted, queued: out.run.queued, costUsd: out.run.costUsd, stopped: out.run.stopped ?? null, error: out.run.error ?? null, refused: out.run.errors ?? 0, stillQueued: out.run.postFailed ?? 0, note: "The answers arrive within minutes to an hour. Read them with ai_keyword_visibility." });
    }),
  );

  server.registerTool(
    "ai_discovery",
    {
      title: "What the AI databases already say about a client",
      description:
        "Read-only. The newest monthly LLM Mentions pull (DataForSEO's database of Google AI Overview and ChatGPT answers, US / English, every question and not only the tracked prompts): how many answers name or cite the client's web address per platform, example questions, and the sites the AIs cite most for the client's topics. Empty unless the client's monthly discovery switch is ON (the user's switch, in the app) and a pull has run. Counts of answers in a database, not rankings.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const d = await ai("GET", `mentions?client=${q(p.id)}`);
      return json({ project: projectRef(p), discoveryOn: d.on, pulledAt: d.pulledAt, answersNamingOrCitingTheSite: d.domain ?? {}, questions: d.questions ?? [], sitesCitedForTheTopics: d.topSources ?? [], costPerMonthUsd: d.cost, ...(d.partial ? { partial: "The newest pull stopped part way: only the requests that worked are shown; the rest is asked again." } : {}), ...(d.lastFailure ? { lastFailure: d.lastFailure } : {}) });
    }),
  );

  server.registerTool(
    "run_ai_discovery",
    {
      title: "Run the LLM Mentions discovery for a client now",
      description:
        "Costs money (DataForSEO, at most about $0.62): a dry run until confirm: true, so always call it first without confirm, show the user the number of requests and the ceiling, and run it only on their yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is asked. Needs the client's monthly discovery switch ON (set_ai_tracking with mentions: true, after the user's yes). The server also runs it by itself once a month while the switch is on.",
      inputSchema: { project: PROJECT, confirm: z.boolean().optional(), confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const { out, quoteFirst } = await aiPaid(`mentions?client=${q(p.id)}`, {}, { confirm, confirmToken });
      if (out.dryRun) return json({ project: projectRef(p), dryRun: true, requests: out.requests, maxCostUsd: out.maxUsd, domain: out.domain, topics: out.topics, ...tokenFields(out), summary: out.domain ? `Would ask DataForSEO ${out.requests} times (${out.domain} on Google and ChatGPT, then the sites cited for ${out.topics.length} topic${out.topics.length === 1 ? "" : "s"}), at most $${out.maxUsd}. Nothing was asked: pass confirm: true and the confirmToken after the user's yes.${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}` : "This client has no web address to look up." });
      return json({ project: projectRef(p), pulled: out.run?.pulled ?? 0, costUsd: out.run?.costUsd ?? null, stopped: out.run?.stopped ?? null, skipped: out.run?.skipped ?? null, error: out.run?.error ?? null, ...(out.run?.partial ? { partial: true } : {}) });
    }),
  );
}
