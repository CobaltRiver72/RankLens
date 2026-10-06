// ---------------------------------------------------------------------------
// /api/ai/*: the AI Visibility screen's reads and its "run now" (signed-in only; docs/LOCAL-AND-AI-PLAN.md, Phase AI).
//
//   GET  /api/ai/settings?client=          the switch and settings as saved, the cost as set, measured prices, what is queued, the key
//   GET  /api/ai/overview?client=          score cards per platform, the trend, share of voice, what changed
//   GET  /api/ai/matrix?client=            prompts × platforms for the newest cycle: "named in 2 of 3", the rank, cited
//   GET  /api/ai/cell?client=&prompt=&platform=   one prompt on one platform: every run with its answer (the drawer)
//   POST /api/ai/suggest?client=           suggested prompts from the tracked keywords (writes nothing)
//   POST /api/ai/tick?client=              the normal pass now: read finished answers, queue what is due, post it (never more than the switch and schedule allow)
//   POST /api/ai/run?client=               body { promptIds?, platforms?, confirm? }: without confirm the cost only; with it, the runs
//
// The switch, the prompts and the aliases are small vault fields the browser writes. Nothing here changes them.
// ---------------------------------------------------------------------------

import { aiCost } from "../src/lib/ai/cost.ts";
import { generatePrompts } from "../src/lib/ai/prompts.ts";
import { PLATFORMS, platformOf } from "../src/lib/ai/platforms.ts";
import { changes, cellStats, latestCycle, platformScores, shareOfVoice, sourceLeaderboard, visibilityTrend } from "../src/lib/ai/metrics.ts";
import { DEFAULT_TRACKING } from "../src/lib/ai/types.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { isSandbox } from "./aiProviders.mjs";
import { readJsonBody } from "./v1Api.mjs";

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const DAY = 86_400_000;

/**
 * @param {{ store: any, scheduler: any, vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> }, sendJson: Function, env?: NodeJS.ProcessEnv, now?: () => number }} o
 */
export function createAiApi({ store, scheduler, vault, sendJson, env = process.env, now = Date.now }) {
  async function load(clientId) {
    if (!clientId) throw bad(400, "client-required", "?client=<project id> is required");
    const snap = await vault.read(["project", "trackedKeyword"]);
    const p = snap?.tables.project?.find((x) => x && x.id === clientId && !x.trashedAt && !x.deletedAt);
    if (!p) throw bad(404, "not-found", "No such client.");
    return { p, tables: snap.tables };
  }
  const trackingOf = (p) => ({ ...DEFAULT_TRACKING, ...(p.aiTracking ?? {}) });
  const measured = () => Object.fromEntries(Object.entries(store.measuredPrices()).map(([k, v]) => [k, v.usd]));
  const enabled = (p) => trackingOf(p).platforms.map(platformOf).filter(Boolean);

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
          status: store.status(p.id),
          scheduler: scheduler.status(),
          dataforseoKey: !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
          sandbox: isSandbox(env),
          spentThisMonth: store.spent(p.id, now() - 30 * DAY),
        }), true;
      }
      if (req.method === "GET" && path === "/api/ai/overview") {
        const { p } = await load(client);
        const rows = store.rows(p.id);
        const plats = enabled(p).map((x) => x.id);
        const cyc = latestCycle(rows);
        return sendJson(res, 200, {
          ok: true,
          platforms: platformScores(rows, plats),
          trend: visibilityTrend(rows),
          shareOfVoice: shareOfVoice(cyc.rows).slice(0, 8),
          changes: changes(rows).map((c) => ({ ...c, prompt: (p.aiPrompts ?? []).find((x) => x.id === c.promptId)?.text ?? c.promptId })),
          cycleAt: cyc.cycleAt,
          runs: rows.length,
          status: store.status(p.id),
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
        return sendJson(res, 200, { ok: true, prompts: p.aiPrompts ?? [], platforms: plats, cells, cycleAt: cyc.cycleAt }), true;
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
        if (b.confirm !== true) return sendJson(res, 200, { ok: true, dryRun: true, runs: cost.cycleRuns, costUsd: cost.cycleUsd, estimate: cost.estimate, needsPilot: cost.needsPilot }), true;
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
  return { handle };
}
