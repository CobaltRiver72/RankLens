// Search volume and value per keyword (docs/LOCAL-AND-AI-PLAN.md, phase D): SERP Tracker's "Searches/mo" and "Worth/mo".
//   keyword_volumes       READ (or, with refresh + confirm, SPENDS). Each tracked keyword's searches a month in its own city, the Google Ads CPC, the area
//                         the number is for, and what #1 is worth a month (an estimate).
//   set_keyword_volumes   WRITE. The per-client "Keyword volumes" switch (OFF by default): one task per place a month, $0.06 each. Switching on SPENDS:
//                         without confirm: true it only shows the cost.
import { z } from "zod";
import { monthlyVolumesCost, normalizeVolumes, volumesCost } from "../../src/lib/volumes/volumes.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { market } from "./competitors.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteFirst, tokenFields } from "../paidConfirm.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);

export function registerVolumeTools(server) {
  server.registerTool(
    "keyword_volumes",
    {
      title: "Searches a month and what ranking is worth",
      description:
        "Each tracked keyword's Google Ads searches a month in ITS OWN city (not the whole country), the CPC, and what ranking #1 is worth a month: searches × 28% (the typical share of clicks at #1) × CPC. That last number is an ESTIMATE for ordering keywords by value, not a revenue forecast. A small city with no number falls back to its county and then its state, and each number says which area it is for (`area`, `areaLevel`). Sorted by worth. Numbers exist only once the client's switch (set_keyword_volumes) has run a task (the answer takes 1-3 hours). With `refresh: true` AND `confirm: true` it posts a new month's tasks now ($0.06 a place, plus up to two more for a place that falls back); without confirm it only shows the cost and a confirmToken (the server signs the price into it), which confirm: true must pass back or nothing is posted.",
      inputSchema: { project: PROJECT, refresh: z.boolean().optional().describe("Post a new set of tasks now (the switch must be on)."), confirm: z.boolean().optional().describe("Must be true, with refresh, to spend."), confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, refresh, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      let posted = null;
      if (refresh) {
        const dry = await market(`volumes/pull?client=${q(p)}`, { method: "POST" });
        if (!confirm || quoteFirst({ confirm, confirmToken }, dry)) return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `A refresh posts ${dry.cost.tasks} task(s) for ${dry.places.length} place(s): $${dry.cost.usd} (up to $${dry.cost.worstUsd} if a small city has no number and falls back to its county and state). Pass confirm: true and the confirmToken to post them.${confirm ? ` ${QUOTE_FIRST_NOTE}` : ""}`, places: dry.places, cost: dry.cost, pending: dry.pending, ...tokenFields(dry) });
        posted = await market(`volumes/pull?client=${q(p)}&confirm=1`, { method: "POST", headers: confirmHeaders(confirmToken) });
      }
      const r = await market(`volumes?client=${q(p)}`);
      const rows = [...r.volumes].sort((a, b) => (b.worth ?? -1) - (a.worth ?? -1) || (b.volume ?? -1) - (a.volume ?? -1));
      return json({
        project: projectRef(p),
        switchOn: r.on,
        lastUpdated: iso(r.lastAt),
        waitingForAnswers: r.pending,
        ...(posted ? { posted: { tasks: posted.posted ?? 0, costUsd: posted.costUsd ?? 0, note: "The answers come in 1-3 hours; read them with keyword_volumes then." } } : {}),
        ...(r.volumes.length ? {} : { note: r.on ? "The switch is on but nothing has been answered yet (a task takes 1-3 hours)." : "Keyword volumes is off for this client (set_keyword_volumes shows its cost). Nothing is stored." }),
        estimateNote: "worthPerMonthAtRank1 = searches × 28% × CPC: an estimate for ordering keywords, not a forecast.",
        keywords: rows.map((v) => ({ keyword: v.keyword, place: v.place || null, searchesPerMonth: v.volume, cpc: v.cpc, area: v.area, areaLevel: v.level, worthPerMonthAtRank1: v.worth, fetchedAt: iso(v.fetchedAt) })),
        keywordsWithNoPlace: r.noPlace,
      });
    }),
  );

  server.registerTool(
    "set_keyword_volumes",
    {
      title: "Switch a client's keyword volumes on or off",
      description:
        "The per-client \"Keyword volumes\" switch (OFF for every client until the user turns it on): once a month the server asks Google Ads' search volume for the client's tracked keywords, one task per PLACE they are checked in ($0.06 a task of up to 1,000 keywords; a place with no number falls back to its county and state, at most two more tasks). Switching on SPENDS: without confirm: true it returns only the cost (about $0.06 a month for a client with all keywords in one city). Off needs no confirm. Agree it with the user first.",
      inputSchema: { project: PROJECT, on: z.boolean(), once: z.boolean().optional().describe("true: read ONCE (each keyword is asked a single time, never refreshed monthly): a one-time cost, not a monthly one. This is how an onboarding profile switches it on. Google Ads gives one number for computer and phone together (no device split). Default false: monthly."), confirm: z.boolean().optional().describe("Must be true to switch on."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, on, once, confirm, dryRun }) => {
      const p0 = await resolveProject(project);
      const { tables } = await readTables(["project", "trackedKeyword"]);
      const p = (tables.project || []).find((x) => x.id === p0.id) ?? p0;
      const tracked = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      const cost = monthlyVolumesCost(tracked);
      if (on && (!confirm || dryRun)) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: once ? `${cost.keywords} keyword(s) in ${cost.places} place(s): ${cost.tasks} task(s) ONCE, $${cost.usd} one time (up to $${cost.worstUsd} if a small city falls back), then no monthly refresh. This spends money: pass confirm: true to switch it on.` : `${cost.keywords} keyword(s) in ${cost.places} place(s): ${cost.tasks} task(s) a month, $${cost.usd} (up to $${cost.worstUsd} if a small city falls back). This spends money: pass confirm: true to switch it on.`, once: !!once, cost });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, keywordVolumes: on ? { on: true, since: cur.keywordVolumes?.on ? cur.keywordVolumes.since ?? clock().now : clock().now, ...(once ? { once: true } : {}) } : { ...normalizeVolumes(cur.keywordVolumes), on: false }, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(on ? (once ? `Keyword volumes on, read once (${cost.tasks} task(s), about $${cost.usd} one time).` : `Keyword volumes on (${cost.tasks} task(s), about $${cost.usd} a month).`) : "Keyword volumes off.", out), cost, taskCost: volumesCost(1) });
    }),
  );
}
