import {firstAiLook} from './reportFirstLook.mjs';
import { monthWindow, validZone } from "../src/lib/report/clientZone.ts";
// ---------------------------------------------------------------------------
// /api/ai/*: the AI Visibility screen's reads and its "run now" (signed-in only; docs/LOCAL-AND-AI-PLAN.md, Phase AI).
//
//   GET  /api/ai/settings?client=          the switch and settings as saved, the cost as set, measured prices, what is queued, the key
//   GET  /api/ai/overview?client=          score cards per platform, the trend, share of voice, what changed
//   GET  /api/ai/matrix?client=            prompts × platforms for the newest cycle: "named in 2 of 3", the rank, cited
//   GET  /api/ai/cycles?client=[&from=&to=]   the AI rounds per tool: cycle id, dates, prompts asked / answered, answers, whether full (the report uses the newest full one)
//   GET  /api/ai/cell?client=&prompt=&platform=   one prompt on one platform: every run with its answer (the drawer)
//   POST /api/ai/suggest?client=           suggested prompts from the tracked keywords (writes nothing)
//   POST /api/ai/tick?client=              the normal pass now: read finished answers, queue what is due, post it (never more than the switch and schedule allow)
//   POST /api/ai/run?client=               body { promptIds?, platforms?, confirm? }: without confirm the cost only; with it, the runs
//   GET  /api/ai/competitors?client=       who the AIs recommend: each tracked competitor per platform, where they are named and you aren't
//   GET  /api/ai/sources?client=           the domains the AIs cite (listed or not is the app's to say), the client's cited pages, the fan-out searches
//   GET  /api/ai/portfolio                 one line per client for the Portfolio column
//   GET  /api/ai/mentions?client=          the newest monthly LLM Mentions pull (answers naming or citing the client's domain; domains cited for its topics)
//   POST /api/ai/mentions?client=          body { confirm? }: without confirm what it would do and its ceiling; with it, the pull now (needs the client's discovery switch ON)
//   GET  /api/ai/report?client=&month=     the AI visibility part of the monthly client report (null when no answer was read that month)
//   GET  /api/ai/report-keywords?client=&month=   the "AI answers for your main searches" part of the monthly client report (each tracked search against the month before)
//   POST /api/ai/pilot?client=             body { confirm? }: the 10-call price check for Claude and Perplexity; without confirm, what it would do and its ceiling
//   GET  /api/ai/keywords?client=          the keyword × platform board: each tracked keyword as typed, per platform (Google's AI Overview from the Google check, AI Mode, the chat assistants), named or not, the rank, the sources; and the switch with its cost
//   POST /api/ai/keywords/run?client=      body { confirm? }: without confirm the cost of asking every keyword now; with it, the runs (needs the client's keyword switch ON)
// And, for LinkMap: GET /api/v1/clients/:id/ai (docs/LINKMAP-API-CONTRACT.md §9).
//
// Brand checks (a prompt naming the client, or of kind "brand") are never counted: the AIs name the client when asked about it by name.
// Every number, share of voice, source, competitor count, report and LinkMap count leaves them out; the overview lists them on their own.
//
// The switch, the prompts and the aliases are small vault fields the browser writes. Nothing here changes them.
// ---------------------------------------------------------------------------

import { aiCost } from "../src/lib/ai/cost.ts";
import { generatePrompts } from "../src/lib/ai/prompts.ts";
import { PLATFORMS, platformOf } from "../src/lib/ai/platforms.ts";
import { changes, cellStats, citedPages, competitorBoard, fanOutBoard, latestCycle, platformScores, portfolioLine, sentimentBoard, shareOfVoice, sourceLeaderboard, visibilityTrend } from "../src/lib/ai/metrics.ts";
import { aiReportPart } from "../src/lib/ai/report.ts";
import { buildAiKeywordsPart } from "../src/lib/report/aiSearch.ts";
import { aiSnapshot } from "../src/lib/report/aiSnapshot.ts";
import { specFromQuery } from "./snapshotData.mjs";
import { clientIdentity, isBrandPrompt } from "../src/lib/ai/identity.ts";
import { guardPayload } from "./lmGuard.mjs";
import { DEFAULT_TRACKING } from "../src/lib/ai/types.ts";
import { KEYWORD_COLUMNS, OVERVIEW_KEPT_FROM, keywordsOn } from "../src/lib/ai/keywords.ts";
import { keywordBoardFor } from "./aiKeywords.mjs";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { bestAvailableCycles, newestFullCycles, summarizeCycles } from "../src/lib/ai/cycles.ts";
import { isSandbox } from "./aiProviders.mjs";
import { readJsonBody } from "./v1Api.mjs";
import { pageOf } from "./v1Paging.mjs";

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const DAY = 86_400_000;

/**
 * @param {{ store: any, scheduler: any, marketStore?: any, competitorNames?: (projectId: string) => Map<string, string>, vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> }, sendJson: Function, env?: NodeJS.ProcessEnv, now?: () => number }} o
 */
export function createAiApi({ store, scheduler, vault, sendJson, marketStore = null, competitorNames = null, paid = null, env = process.env, now = Date.now }) {
  async function load(clientId) {
    if (!clientId) throw bad(400, "client-required", "?client=<project id> is required");
    const snap = await vault.read(["project", "trackedKeyword"]);
    const p = snap?.tables.project?.find((x) => x && x.id === clientId && !x.trashedAt && !x.deletedAt);
    if (!p) throw bad(404, "not-found", "No such client.");
    return { p, tables: snap.tables };
  }
  // From Claude's MCP, a paid route's dry run carries a quote and the confirmed call needs the token it gave (server/paidConfirm.mjs). A person in the app is not gated.
  const quoted = (req, body, spec) => (paid ? paid.withQuote(req, body, spec) : body);
  const held = (req, res, spec) => {
    const h = paid?.gate(req, spec);
    return h ? (sendJson(res, h.status, h.body), true) : false;
  };
  const trackedOf = (tables, projectId) => (tables.trackedKeyword || []).filter((k) => k && k.projectId === projectId && k.status === "active");
  const trackingOf = (p) => ({ ...DEFAULT_TRACKING, ...(p.aiTracking ?? {}) });
  const measured = () => Object.fromEntries(Object.entries(store.measuredPrices()).map(([k, v]) => [k, v.usd]));
  const SOURCE_WINDOW = 120 * DAY;
  /** The client's brand checks (prompts naming it): their answers are shown on their own and never counted (src/lib/ai/identity.ts isBrandPrompt). */
  const brandIds = (p) => {
    const c = clientIdentity({ name: p.name, domain: projectDomain(p), aliases: p.aiAliases?.client });
    return new Set((p.aiPrompts ?? []).filter((x) => isBrandPrompt(x, c)).map((x) => x.id));
  };
  const counted = (p, rows) => {
    const b = brandIds(p);
    return rows.filter((r) => !b.has(r.promptId));
  };
  /** The rows every number is made of: the last four months, brand checks left out. */
  const rowsOf = (p) => counted(p, store.rows(p.id, { from: now() - SOURCE_WINDOW }));
  // Only the monthly report needs missing-answer evidence. Other AI metrics continue to read
  // completed answers alone, so a failed, empty or pending attempt never widens their denominator.
  const reportRowsOf = (p) => {
    const rows = rowsOf(p);
    const attempts = counted(p, store.questionAttempts?.(p.id, { from: now() - SOURCE_WINDOW, to: now() }) ?? []);
    return [...new Map([...attempts, ...rows].map((r) => [r.id, r])).values()];
  };

  /** The newest discovery pull as the screens and LinkMap read it: counts per platform, the questions, the topic domains. */
  function discoveryOut(d) {
    const domain = {};
    const questions = [];
    const topics = new Map();
    for (const r of d.rows) {
      if (r.kind === "domain") {
        domain[r.platform === "chat_gpt" ? "chatgpt" : r.platform] = { total: r.total ?? 0 };
        for (const it of r.items) if (it.question && questions.length < 30) questions.push({ platform: r.platform === "chat_gpt" ? "chatgpt" : r.platform, question: it.question, cited: !!it.cited });
      } else for (const it of r.items) topics.set(it.domain, (topics.get(it.domain) ?? 0) + (it.mentions ?? 0));
    }
    const topSources = [...topics.entries()].map(([dom, mentions]) => ({ domain: dom, mentions })).sort((a, b) => b.mentions - a.mentions || a.domain.localeCompare(b.domain)).slice(0, 30);
    return { pulledAt: new Date(d.pulledAt).toISOString(), domain, questions, topSources };
  }

  /** The AI endpoint for LinkMap: counts, cited pages, sources, fan-out, competitors. Every text passes the hard-rule guard. */
  function v1Payload(p) {
    const t = trackingOf(p);
    const rows = rowsOf(p);
    const cyc = latestCycle(rows);
    const allRows = store.rows(p.id, { from: now() - SOURCE_WINDOW });
    const allCyc = latestCycle(allRows);
    const brand = brandIds(p);
    const prompts = p.aiPrompts ?? [];
    const plats = [...new Set(cyc.rows.map((r) => r.platform))];
    const domain = projectDomain(p) ?? null;
    const rate = (x) => ({ hits: x.hits, of: x.of });
    const out = {
      tracking: { on: !!t.on, cadence: t.cadence, platforms: t.platforms },
      cycleAt: cyc.cycleAt ? new Date(cyc.cycleAt).toISOString() : null,
      runs: cyc.rows.length,
      platforms: plats.map((id) => {
        const st = cellStats(cyc.rows.filter((r) => r.platform === id));
        return { platform: id, label: platformOf(id)?.label ?? id, apiAnswer: platformOf(id)?.source === "api", named: rate(st.mentioned), cited: rate(st.cited), avgRank: st.avgRank };
      }),
      prompts: prompts
        .map((pr) => {
          const cells = {};
          for (const id of new Set(allCyc.rows.map((r) => r.platform))) {
            const mine = allCyc.rows.filter((r) => r.promptId === pr.id && r.platform === id);
            if (mine.length) {
              const st = cellStats(mine);
              cells[id] = { named: rate(st.mentioned), cited: rate(st.cited), avgRank: st.avgRank };
            }
          }
          return { id: pr.id, text: pr.text, kind: pr.kind, countsInVisibility: !brand.has(pr.id), cells };
        })
        .filter((x) => Object.keys(x.cells).length),
      citedPages: citedPages(rows).slice(0, 50),
      sources: sourceLeaderboard(rows, domain).slice(0, 50).map((x) => ({ domain: x.domain, citations: x.citations, promptsCiting: x.promptsCiting, clientCited: x.clientCited, ...(x.example ? { example: x.example } : {}) })),
      fanOut: fanOutBoard(rows).slice(0, 100),
      competitors: competitorBoard(rows).competitors.map((c) => ({ name: c.name, mentions: c.mentions, share: c.share })),
    };
    // AI-3 (contract §9): sentiment per platform when its switch is on; the monthly discovery when its switch is on and a pull has run.
    // Sentiment is about how the sentences naming the client read: brand checks included, as on the overview.
    const mood = t.sentiment ? sentimentBoard(allRows) : null;
    if (mood) for (const pl of out.platforms) if (mood[pl.platform]) pl.sentiment = mood[pl.platform];
    const disc = t.mentions ? store.mentions(p.id) : null;
    if (disc?.pulledAt) out.discovery = discoveryOut(disc);
    return guardPayload(out).payload;
  }
  /**
   * The answer text of the newest cycle's runs (contract §13.4, `?answers=1`): who each answer names, in order, and the stored markdown,
   * capped at 20,000 characters. Brand checks are included and flagged: "what AI says about competitors but not us" is the runs where a
   * competitor is named and the client isn't, outside brand checks. Every text passes the hard-rule guard.
   */
  function v1Answers(p, url, { promptId = null, platform = null } = {}) {
    const allRows = store.rows(p.id, { from: now() - SOURCE_WINDOW });
    const cyc = latestCycle(allRows);
    const brand = brandIds(p);
    const prompts = new Map((p.aiPrompts ?? []).map((x) => [x.id, x]));
    const CAP = 20_000;
    const runs = cyc.rows
      .filter((r) => (!promptId || r.promptId === promptId) && (!platform || r.platform === platform))
      .sort((a, b) => String(a.promptId).localeCompare(String(b.promptId)) || String(a.platform).localeCompare(String(b.platform)) || (a.sample ?? 0) - (b.sample ?? 0));
    // Paged like every list (an answer can be 20,000 characters): `cursor` and `limit` page the answers.
    const pg = pageOf(runs, url);
    const out = pg.items.map((r) => {
      const one = store.answer(r.id);
      const md = one?.answer?.markdown ?? "";
      const named = (r.named ?? []).map((n) => ({ name: n.name, who: n.who ?? null }));
      return {
        runId: r.id,
        promptId: r.promptId,
        prompt: prompts.get(r.promptId)?.text ?? one?.promptText ?? null,
        platform: r.platform,
        sample: r.sample ?? 1,
        answeredAt: r.at ? new Date(r.at).toISOString() : null,
        brandCheck: brand.has(r.promptId),
        named,
        clientNamed: named.some((n) => n.who === "client") || !!r.mentioned,
        text: md.slice(0, CAP),
        truncated: md.length > CAP,
      };
    });
    return { ...guardPayload({ answersCycleAt: cyc.cycleAt ? new Date(cyc.cycleAt).toISOString() : null, answersTotal: pg.total, answers: out }).payload, nextCursor: pg.nextCursor };
  }
  const enabled = (p) => trackingOf(p).platforms.map(platformOf).filter(Boolean);
  /**
   * The run state with what is stuck: `failing` lists the platforms whose posting failed as a whole (a network error, no funds), how many of
   * this client's runs wait on each, the error and when it is tried again. They stay queued; the screens and the MCP read this one object.
   */
  const statusOf = (p, base = store.status(p.id)) => ({ ...base, failing: scheduler.failing?.(p.id) ?? [] });

  async function handle(req, res, url) {
    const path = url.pathname;
    if (!path.startsWith("/api/ai/")) return false;
    try {
      const client = url.searchParams.get("client");
      if (req.method === "GET" && path === "/api/ai/settings") {
        const { p } = await load(client);
        const t = trackingOf(p);
        const prompts = p.aiPrompts ?? [];
        return sendJson(res, 200, {
          ok: true,
          tracking: t,
          cost: aiCost(t, prompts, measured()),
          measured: store.measuredPrices(),
          status: statusOf(p),
          scheduler: scheduler.status(),
          dataforseoKey: !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
          sandbox: isSandbox(env),
          spentThisMonth: store.spent(p.id, now() - 30 * DAY),
          keywords: await scheduler.keywordsPreview(p.id),
        }), true;
      }
      if (req.method === "GET" && path === "/api/ai/keywords") {
        const { p, tables } = await load(client);
        const d = keywordBoardFor({ project: p, tracked: trackedOf(tables, p.id), aiStore: store, marketStore, names: competitorNames ? competitorNames(p.id) : null, at: now() });
        return sendJson(res, 200, {
          ok: true,
          on: keywordsOn(p.aiTracking),
          board: d.board,
          columns: KEYWORD_COLUMNS,
          preview: await scheduler.keywordsPreview(p.id),
          status: statusOf(p, store.keywordStatus(p.id)),
          clientDomain: projectDomain(p) ?? null,
          // A Google check made before this day kept no AI Overview, so it says nothing about whether one was shown.
          overviewKeptFrom: new Date(OVERVIEW_KEPT_FROM).toISOString().slice(0, 10),
        }), true;
      }
      if (req.method === "POST" && path === "/api/ai/keywords/run") {
        const { p } = await load(client);
        if (!keywordsOn(p.aiTracking)) throw bad(409, "switch-off", "Keyword AI tracking is off for this client. Turn it on in AI Visibility → Settings first; nothing runs while it's off.");
        const b = await readJsonBody(req, 10_000);
        const plan = await scheduler.keywordsPreview(p.id);
        const gate = { route: "POST /api/ai/keywords/run", params: { client: p.id }, priceUsd: plan.cost.cycleUsd, summary: `${plan.cost.cycleRuns} keyword AI run(s)` };
        if (b.confirm !== true) return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, runs: plan.cost.cycleRuns, costUsd: plan.cost.cycleUsd, estimate: plan.cost.estimate, needsPilot: plan.needsPilot, platforms: plan.platforms, keywords: plan.keywords }, gate)), true;
        if (held(req, res, gate)) return true;
        const run = await scheduler.keywordsNow({ clientId: p.id });
        return sendJson(res, 200, { ok: true, run }), true;
      }
      if (req.method === "GET" && path === "/api/ai/overview") {
        const { p } = await load(client);
        const all = store.rows(p.id);
        const b = brandIds(p);
        const rows = all.filter((r) => !b.has(r.promptId));
        const plats = enabled(p).map((x) => x.id);
        const cyc = latestCycle(rows);
        const brandRows = all.filter((r) => b.has(r.promptId));
        return sendJson(res, 200, {
          ok: true,
          platforms: platformScores(rows, plats),
          trend: visibilityTrend(rows),
          shareOfVoice: shareOfVoice(cyc.rows).slice(0, 8),
          // How the sentences naming the client read: brand checks included (they are about the client).
          sentiment: sentimentBoard(all),
          changes: changes(rows).map((c) => ({ ...c, prompt: (p.aiPrompts ?? []).find((x) => x.id === c.promptId)?.text ?? c.promptId })),
          cycleAt: cyc.cycleAt,
          runs: all.length,
          counted: rows.length,
          // The brand checks, shown on their own: never in the numbers above.
          brand: { prompts: (p.aiPrompts ?? []).filter((x) => b.has(x.id)).map((x) => ({ id: x.id, text: x.text })), platforms: brandRows.length ? platformScores(brandRows, plats) : [] },
          status: statusOf(p),
        }), true;
      }
      if (req.method === "GET" && path === "/api/ai/matrix") {
        const { p } = await load(client);
        const rows = store.rows(p.id);
        const cyc = latestCycle(rows);
        const plats = enabled(p).map((x) => x.id);
        const cells = {};
        for (const pr of p.aiPrompts ?? []) {
          cells[pr.id] = {};
          for (const pl of plats) {
            const mine = cyc.rows.filter((r) => r.promptId === pr.id && r.platform === pl);
            // The daily extras of starred prompts: the latest day's runs, shown beside the cycle's.
            cells[pr.id][pl] = mine.length ? { ...cellStats(mine), runIds: mine.map((r) => r.id) } : null;
          }
        }
        return sendJson(res, 200, { ok: true, prompts: p.aiPrompts ?? [], platforms: plats, cells, cycleAt: cyc.cycleAt, brandPromptIds: [...brandIds(p)] }), true;
      }
      // The AI rounds (cycles) per tool with their dates, prompts, answers and whether each is full (src/lib/ai/cycles.ts). Reads only. from / to are ms (default: all).
      if (req.method === "GET" && path === "/api/ai/cycles") {
        const { p } = await load(client);
        const from = Number(url.searchParams.get("from")) || 0;
        const to = Number(url.searchParams.get("to")) || Date.now() + 1;
        const cycles = summarizeCycles(store.cycleRuns(p.id, { from, to }));
        return sendJson(res, 200, { ok: true, from, to, cycles, newestFull: newestFullCycles(cycles).map((c) => c.cycleId), bestAvailable: bestAvailableCycles(cycles).map((c) => c.cycleId) }), true;
      }
      if (req.method === "GET" && path === "/api/ai/cell") {
        const { p } = await load(client);
        const prompt = url.searchParams.get("prompt");
        const platform = url.searchParams.get("platform");
        if (!prompt || !platform || !platformOf(platform)) throw bad(400, "bad-request", "prompt and a known platform are required");
        const runs = store.cell(p.id, prompt, platform);
        const pl = platformOf(platform);
        return sendJson(res, 200, { ok: true, platform: { id: pl.id, label: pl.label, caveat: pl.caveat ?? null, source: pl.source }, prompt: (p.aiPrompts ?? []).find((x) => x.id === prompt) ?? null, runs, clientDomain: projectDomain(p) ?? null }), true;
      }
      if (req.method === "GET" && path === "/api/ai/competitors") {
        const { p } = await load(client);
        return sendJson(res, 200, { ok: true, ...competitorBoard(rowsOf(p)), prompts: (p.aiPrompts ?? []).map((x) => ({ id: x.id, text: x.text })) }), true;
      }
      if (req.method === "GET" && path === "/api/ai/sources") {
        const { p } = await load(client);
        const rows = rowsOf(p);
        const domain = projectDomain(p) ?? null;
        return sendJson(res, 200, { ok: true, clientDomain: domain, leaderboard: sourceLeaderboard(rows, domain).slice(0, 60), citedPages: citedPages(rows).slice(0, 30), fanOut: fanOutBoard(rows).slice(0, 60), runs: rows.length }), true;
      }
      if (req.method === "GET" && path === "/api/ai/portfolio") {
        const snap = await vault.read(["project"]);
        const clients = {};
        for (const p of snap?.tables.project ?? []) {
          if (!p || p.trashedAt || p.deletedAt) continue;
          const line = portfolioLine(rowsOf(p));
          clients[p.id] = { on: !!p.aiTracking?.on, ...line };
        }
        return sendJson(res, 200, { ok: true, clients }), true;
      }
      if (req.method === "GET" && path === "/api/ai/mentions") {
        const { p } = await load(client);
        const d = store.mentions(p.id);
        // `partial`: the pull stopped part way (some requests worked, one failed): what it got is shown, and `lastFailure` says why and that it is tried again.
        const att = store.attemptState(p.id, "mentions");
        const lastFailure = att.failsInRow > 0 ? { at: att.lastAt, error: att.lastError, failsInRow: att.failsInRow } : null;
        return sendJson(res, 200, { ok: true, on: !!p.aiTracking?.mentions, ...(d.pulledAt ? discoveryOut(d) : { pulledAt: null }), partial: !!d.partial, lastFailure, cost: aiCost({ ...DEFAULT_TRACKING, mentions: true }, [], {}).mentionsUsd }), true;
      }
      if (req.method === "POST" && path === "/api/ai/mentions") {
        const { p } = await load(client);
        if (!p.aiTracking?.mentions) throw bad(409, "switch-off", "Monthly discovery is off for this client. Turn it on in Settings first; nothing is asked while it's off.");
        const b = await readJsonBody(req, 10_000);
        const plan = await scheduler.mentionsPreview(p.id);
        const gate = { route: "POST /api/ai/mentions", params: { client: p.id }, priceUsd: plan.maxUsd, summary: `${plan.requests} discovery request(s)` };
        if (b.confirm !== true) return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, ...plan }, gate)), true;
        if (held(req, res, gate)) return true;
        const out = await scheduler.mentionsNow(p.id);
        return sendJson(res, 200, { ok: true, ...plan, run: out }), true;
      }
      // The "AI answers for your main searches" part of the monthly client report: each tracked search as of the month's end against the month before's end
      // (the AI store's keyword answers and the AI box each Google check kept). Nothing here spends; null when no counted search has an answer.
      if (req.method === "GET" && path === "/api/ai/report-keywords") {
        const { p, tables } = await load(client);
        const month = url.searchParams.get("month") ?? "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
        // FIX 21 item 1: the month as the client lives it (optional zone; without it UTC, as before)
        const zoneIn = url.searchParams.get("zone"), zone = validZone(zoneIn) ? zoneIn : null;
        const [y, m] = month.split("-").map(Number);
        const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
        const win = monthWindow(month, zone), winBefore = monthWindow(prev, zone);
        const base = { project: p, tracked: trackedOf(tables, p.id), aiStore: store, marketStore, names: competitorNames ? competitorNames(p.id) : null };
        const cur = keywordBoardFor({ ...base, at: Math.min(win.end, now()), since: win.start });
        const before = keywordBoardFor({ ...base, at: win.start - 1, since: winBefore.start });
        const part = buildAiKeywordsPart(cur.board, before.board, { month, clientKey: cur.client?.key });
        return sendJson(res, 200, { ok: true, on: keywordsOn(p.aiTracking), part: part ? guardPayload(part).payload : null }), true;
      }
      if(req.method==='GET' && path==='/api/ai/first-look'){
        const {p}=await load(client);
        return sendJson(res,200,{ok:true,basis:'first-readable-day-v1',readings:firstAiLook(counted(p,store.rows(p.id,{from:0,to:now()})))}),true;
      }
      if (req.method === "GET" && path === "/api/ai/report") {
        const { p } = await load(client);
        const month = url.searchParams.get("month") ?? "";
        if (!/^\d{4}-\d{2}$/.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
        // FIX 21 items 1 and 6: the client's own month (zone) and, when the report's choices name one, the AI cycle day. Both are optional: without them, UTC and each tool's newest full cycle.
        const zoneIn = url.searchParams.get("zone"), cycleIn = url.searchParams.get("cycle");
        const part = aiReportPart(reportRowsOf(p), (p.aiPrompts ?? []).map((x) => ({ id: x.id, text: x.text })), { month, clientDomain: projectDomain(p) ?? null, zone: validZone(zoneIn) ? zoneIn : null, cycleDay: /^\d{4}-\d{2}-\d{2}$/.test(cycleIn ?? "") ? cycleIn : null });
        return sendJson(res, 200, { ok: true, part: part ? guardPayload(part).payload : null }), true;
      }
      // The AI part of a frozen snapshot (baseline, monthly summary, "now"): the round that stands for the day, brand checks left out, and a few answers' own words.
      if (req.method === "GET" && path === "/api/ai/snapshot") {
        const { p } = await load(client);
        const spec = specFromQuery(url.searchParams);
        if (!spec) throw bad(400, "bad-request", "kind=start&day=yyyy-mm-dd, kind=month&month=yyyy-mm or kind=now is required");
        const prefer = (url.searchParams.get("prefer") ?? "").split(",").map((x) => x.split(":")).filter((x) => x.length === 2 && x[0] && x[1]).slice(0, 12).map(([promptId, platform]) => ({ promptId, platform }));
        const b = brandIds(p);
        const rows = store.rows(p.id).filter((r) => !b.has(r.promptId));
        const excerptOf = (runId) => {
          const a = store.answer(runId)?.answer;
          return a ? a.snippet || (a.markdown ? a.markdown.slice(0, 700) : null) : null;
        };
        const part = aiSnapshot(rows, (p.aiPrompts ?? []).map((x) => ({ id: x.id, text: x.text })), spec, excerptOf, prefer);
        return sendJson(res, 200, { ok: true, ai: part ? guardPayload(part).payload : null }), true;
      }
      if (req.method === "POST" && path === "/api/ai/pilot") {
        const { p } = await load(client);
        const b = await readJsonBody(req, 10_000);
        // The price is the dry run's estimate (nothing to buy when the prices are already measured or there is no prompt to ask).
        const pv = await scheduler.pilot({ clientId: p.id, confirm: false });
        const gate = { route: "POST /api/ai/pilot", params: { client: p.id }, priceUsd: pv?.done || pv?.blocked ? 0 : pv?.estimateUsd ?? 0, summary: `${pv?.calls ?? 0} price-check call(s)` };
        if (b.confirm !== true) return sendJson(res, 200, quoted(req, { ok: true, ...pv }, gate)), true;
        if (held(req, res, gate)) return true;
        const out = await scheduler.pilot({ clientId: p.id, confirm: true });
        return sendJson(res, 200, { ok: true, ...out }), true;
      }
      if (req.method === "POST" && path === "/api/ai/suggest") {
        const { p, tables } = await load(client);
        const kws = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
        const comps = [...new Set(kws.flatMap((k) => (k.competitors ?? []).map((c) => c.domain)))];
        const g = generatePrompts({ clientName: p.name, keywords: kws.map((k) => ({ query: k.query, location: k.location, tier: k.tier })), competitors: comps, point: !!p.homePoint, existing: p.aiPrompts ?? [] });
        const now0 = now();
        return sendJson(res, 200, { ok: true, prompts: g.prompts.map((x) => ({ ...x, createdAt: now0 })), notes: g.notes }), true;
      }
      if (req.method === "POST" && path === "/api/ai/tick") {
        // The scheduler's normal pass now (read finished answers, queue what is due, post): nothing beyond what the switch and the schedule already allow.
        const { p } = await load(client);
        // From Claude's MCP: a quote first, then the pass with the token the quote gave (server/paidConfirm.mjs). A person in the app is not gated.
        if (paid) {
          const pv = await scheduler.preview(p.id);
          // The pass buys the prompts' cycle, the keyword runs that are due AND every run already queued (it posts every client's queue): all of it is the price.
          const priceUsd = +((pv?.cost?.cycleUsd ?? 0) + (pv?.keywordDueUsd ?? 0) + (pv?.queuedUsd ?? 0)).toFixed(6);
          const held = paid.gate(req, { route: "POST /api/ai/tick", params: { client: p.id }, priceUsd, summary: `${pv?.due ?? 0} AI run(s) due${pv?.keywordDue ? `, ${pv.keywordDue} keyword run(s) due` : ""}${pv?.queuedRuns ? `, ${pv.queuedRuns} already queued` : ""}` });
          if (held) return sendJson(res, held.status, held.body), true;
        }
        return sendJson(res, 200, { ok: true, run: await scheduler.tick({ clientId: p.id }) }), true;
      }
      if (req.method === "POST" && path === "/api/ai/run") {
        const { p } = await load(client);
        const t = trackingOf(p);
        if (!t.on) throw bad(409, "switch-off", "AI tracking is off for this client. Turn it on in Settings first; nothing runs while it's off.");
        const b = await readJsonBody(req, 100_000);
        const promptIds = Array.isArray(b.promptIds) && b.promptIds.length ? b.promptIds.map(String) : null;
        const platforms = Array.isArray(b.platforms) && b.platforms.length ? b.platforms.filter((x) => platformOf(x)) : null;
        const prompts = (p.aiPrompts ?? []).filter((x) => !promptIds || promptIds.includes(x.id));
        const cost = aiCost({ ...t, platforms: t.platforms.filter((x) => !platforms || platforms.includes(x)), starredDaily: false }, prompts, measured());
        const gate = { route: "POST /api/ai/run", params: { client: p.id, promptIds: promptIds ? [...promptIds].sort() : null, platforms: platforms ? [...platforms].sort() : null }, priceUsd: cost.cycleUsd, summary: `${cost.cycleRuns} AI run(s)` };
        if (b.confirm !== true) return sendJson(res, 200, quoted(req, { ok: true, dryRun: true, runs: cost.cycleRuns, costUsd: cost.cycleUsd, estimate: cost.estimate, needsPilot: cost.needsPilot }, gate)), true;
        if (held(req, res, gate)) return true;
        const run = await scheduler.runNow({ clientId: p.id, promptIds, platforms });
        return sendJson(res, 200, { ok: true, run }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status === 500) console.error("[ranklens] ai api:", e?.stack || e);
      sendJson(res, status, { ok: false, code: e?.code ?? "ai", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }
  /** For LinkMap: GET /api/v1/clients/:id/ai (scope read). Answers for every client; empty lists when tracking is off or nothing has run. */
  const v1Routes = [
    {
      method: "GET",
      path: /^\/api\/v1\/clients\/([^/]+)\/ai$/,
      scope: "read",
      handler: async ({ res, url, params }) => {
        const snap = await vault.read(["project"]);
        const p = snap?.tables.project?.find((x) => x && (x.id === params[0] || x.apiClientId === params[0]) && !x.trashedAt && !x.deletedAt);
        if (!p) throw bad(404, "not-found", "No such client.");
        // Without answers=1 the body is exactly as before (§9); with it, the newest cycle's answers are added (§13.4).
        const q = (k) => url?.searchParams.get(k) || null;
        const answers = q("answers") === "1" ? v1Answers(p, url, { promptId: q("promptId"), platform: q("platform") }) : null;
        sendJson(res, 200, { ok: true, schemaVersion: 1, client: { id: p.id, name: p.name, domain: projectDomain(p) ?? null }, asOf: new Date(now()).toISOString(), ...v1Payload(p), ...(answers ?? {}) });
      },
    },
  ];
  return { handle, v1Routes };
}
