// Report extras (docs/LOCAL-AND-AI-PLAN.md, phase R):
//   local_finder_ranks         READ. Where the shop stands in Google's "More places" list (the Local Finder) per keyword, from the stored checks.
//   set_local_finder           WRITE. The per-client "Local Finder rank" switch (OFF by default): $0.0006 per 10 results, on the Google schedule
//                              or a cadence of its own.
//                              Switching on SPENDS: without confirm: true it only shows the cost.
//   serp_screenshots           READ. The pictures of Google's results already taken, with links.
//   save_serp_screenshot       WRITE, SPENDS $0.004. A picture of one keyword's latest stored search, copied to file storage. Dry run until confirm.
//   set_report_screenshots     WRITE. The per-client "Report screenshots" switch (OFF by default): up to N keywords' pictures a month for the client report.
// (Local Services Ads need no tool: serp_snapshot lists them, free.)
import { z } from "zod";
import { finderMonthlyCost, normalizeFinderSchedule } from "../../src/lib/rank/finderSchedule.ts";
import { monthlyShotsCost, normalizeReportShots } from "../../src/lib/shots/shots.ts";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { finderPositionOf } from "../../src/lib/market/competitorsView.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { confirmedHome } from "../../src/lib/serp/point.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { LIST_CADENCE, listCadenceText, market } from "./competitors.mjs";
import { CONFIRM_TOKEN, QUOTE_FIRST_NOTE, confirmHeaders, quoteFirst, tokenFields } from "../paidConfirm.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const q = (p) => encodeURIComponent(p.id);

async function freshProject(project) {
  const p = await resolveProject(project);
  const { tables } = await readTables(["project", "trackedKeyword"]);
  return { p: (tables.project || []).find((x) => x.id === p.id) ?? p, tables };
}

export function registerReportExtraTools(server) {
  server.registerTool(
    "local_finder_ranks",
    {
      title: "Where the shop stands in Google's \"More places\" list",
      description:
        "Read-only. For each tracked keyword with a stored Local Finder check, the shop's rank in Google's \"More places\" list (the list behind the 3-pack; its order differs from the map's and from the pack's), the change since the check before, and the top businesses. Exists only for clients whose Local Finder switch (set_local_finder) is on and has run.",
      inputSchema: { project: PROJECT, keyword: z.string().optional().describe("One tracked keyword (default: all)."), top: z.number().int().min(1).max(20).optional().describe("Businesses to list per keyword (default 5).") },
    },
    guarded(async ({ project, keyword, top }) => {
      const { p } = await freshProject(project);
      const r = await market(`latest?client=${q(p)}&items=30&kind=finder`);
      const own = projectDomain(p);
      const names = [p.business?.gmbName, p.name].filter(Boolean);
      const cid = confirmedHome(p)?.cid ?? null;
      const rows = (r.checks || []).filter((c) => !keyword || c.keyword === rosterKey(keyword));
      return json({
        project: projectRef(p),
        switchOn: !!p.finderSchedule?.on,
        ...(rows.length ? {} : { note: p.finderSchedule?.on ? "The switch is on but no Local Finder check is stored yet (the next scheduled run makes one)." : "Local Finder checks are off for this client (set_local_finder shows the cost). Nothing is stored." }),
        keywords: rows.map((c) => {
          const now = own || names.length || cid ? finderPositionOf(c.items, own ?? "", names, cid) : null;
          const before = c.previous ? finderPositionOf(c.previous.items, own ?? "", names, cid) : null;
          return {
            keyword: c.keyword,
            location: c.location,
            checkedAt: iso(c.checkedAt),
            rank: now ?? `not in the top ${c.depth}`,
            ...(c.previous ? { rankBefore: before ?? `not in the top ${c.previous.depth}` } : {}),
            top: [...c.items].filter((i) => i.type === "finder").sort((a, b) => (a.rankGroup ?? 99) - (b.rankGroup ?? 99)).slice(0, top ?? 5).map((i) => ({ rank: i.rankGroup, name: i.title ?? i.domain ?? null, rating: i.ratingValue ?? null, reviews: i.ratingVotes ?? null })),
          };
        }),
      });
    }),
  );

  server.registerTool(
    "set_local_finder",
    {
      title: "Switch a client's Local Finder rank checks on or off, and how often",
      description:
        "The per-client \"Local Finder rank\" switch (OFF for every client until the user turns it on): where the shop stands in Google's \"More places\" list, per keyword. By default (cadence \"same\") on the same schedule as the client's Google checks, so that must be on; with a cadence of its own (daily / weekly / biweekly / monthly) it runs that often whether the Google checks are on or not. $0.0006 per 10 results on the standard queue: 20 results = $0.0012 a check. Switching on, or a change that costs more, SPENDS: without confirm: true it only returns the cost over 30 days. Off, or a change that costs less, needs no confirm. Agree it with the user first.",
      inputSchema: {
        project: PROJECT,
        on: z.boolean(),
        depth: z.number().int().min(10).max(100).optional().describe("Businesses read per check (default 20). Omit to keep the saved one."),
        cadence: LIST_CADENCE,
        confirm: z.boolean().optional().describe("Must be true to switch on, or to save a change that costs more."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, on, depth, cadence, confirm, dryRun }) => {
      const { p, tables } = await freshProject(project);
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      const was = p.finderSchedule ?? {};
      const own = cadence === undefined ? was.cadence : cadence === "same" ? undefined : cadence;
      const sched = normalizeFinderSchedule({ ...was, on, depth: depth ?? was.depth, cadence: own });
      const before = finderMonthlyCost(p, roster);
      const cost = finderMonthlyCost({ ...p, finderSchedule: { ...sched, on: true } }, roster);
      const needsGoogle = on && !sched.cadence && (!p.rankSchedule || p.rankSchedule.cadence === "off");
      const spendsMore = on && (!was.on || cost.usd > before.usd + 1e-9);
      const how = listCadenceText(sched.cadence, p.rankSchedule);
      if (needsGoogle || (spendsMore && (!confirm || dryRun))) {
        return json({
          project: projectRef(p),
          dryRun: true,
          wrote: false,
          summary: needsGoogle
            ? `${p.name}'s Google checks are off, and Local Finder checks follow that schedule: switch them on first (set_rank_schedule), or give the Local Finder a cadence of its own (cadence: "weekly", "biweekly", ...).`
            : `Local Finder checks for ${p.name}, ${how}: ${cost.keywords} keyword(s) at $${cost.perCheck} a check, about $${cost.usd} over 30 days (now $${before.usd}).${spendsMore ? " This spends money: pass confirm: true to switch them on." : ""}`,
          cadence: sched.cadence ?? "same",
          costOver30Days: cost,
        });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, finderSchedule: sched, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(on ? `Local Finder checks on, ${how} (about $${cost.usd} over 30 days).` : "Local Finder checks off.", out), cadence: sched.cadence ?? "same", costOver30Days: cost });
    }),
  );

  server.registerTool(
    "serp_screenshots",
    {
      title: "Pictures of Google's results already taken",
      description: "Read-only. The screenshots kept for a client (newest first): the keyword, where and when it was searched, when the picture was taken, and a link that opens it (sign in to RankLens first). Taken with save_serp_screenshot, the monthly report set (set_report_screenshots) or the SERP detail in the app.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const r = await market(`shots?client=${q(p)}`);
      return json({ project: projectRef(p), count: r.shots.length, pictures: r.shots.map((s) => ({ keyword: s.keyword, location: s.location, device: s.device, searchedAt: iso(s.checkedAt), pictureTakenAt: iso(s.shotAt), source: s.source, open: s.url, sha256: s.sha256 })) });
    }),
  );

  server.registerTool(
    "save_serp_screenshot",
    {
      title: "Take a picture of a keyword's Google results",
      description:
        "SPENDS $0.004. A picture of the latest stored Google check for a tracked keyword, copied to RankLens's file storage so the client report can show how the page looked. DataForSEO keeps a search for 30 days, so the check must be newer than 29 days and have a task id (checks made before 8 Oct 2026 do not). Without confirm: true it is a dry run that shows the cost, whether the picture can be taken and a confirmToken (the server signs the price into it); confirm: true must pass that token back, or no picture is taken. A check already photographed is returned and costs nothing.",
      inputSchema: { project: PROJECT, keyword: z.string(), confirm: z.boolean().optional().describe("Must be true to spend $0.004."), confirmToken: CONFIRM_TOKEN, dryRun: DRY_RUN },
    },
    guarded(async ({ project, keyword, confirm, confirmToken, dryRun }) => {
      const p = await resolveProject(project);
      const latest = await market(`latest?client=${q(p)}&items=0`);
      const check = (latest.checks || []).filter((c) => c.keyword === rosterKey(keyword)).sort((a, b) => b.checkedAt - a.checkedAt)[0];
      if (!check) return json({ project: projectRef(p), keyword, wrote: false, summary: `No stored Google check for "${keyword}" yet (run_serp_check, or switch the schedule on).` });
      const dry = await market(`shots/take?client=${q(p)}&check=${encodeURIComponent(check.id)}`, { method: "POST" }).catch((e) => ({ refused: String(e?.message || e) }));
      if (dry.refused) return json({ project: projectRef(p), keyword, dryRun: true, wrote: false, summary: dry.refused });
      if (dry.shot) return json({ project: projectRef(p), keyword, wrote: false, summary: "That search already has a picture (nothing spent).", picture: { open: dry.shot.url, searchedAt: iso(dry.shot.checkedAt) } });
      if (!confirm || dryRun || quoteFirst({ confirm, confirmToken }, dry)) return json({ project: projectRef(p), keyword, dryRun: true, wrote: false, summary: `A picture of the ${new Date(check.checkedAt).toISOString().slice(0, 10)} search for "${keyword}" costs $${dry.costUsd}. Pass confirm: true and the confirmToken to take it.${confirm && !dryRun ? ` ${QUOTE_FIRST_NOTE}` : ""}`, costUsd: dry.costUsd, ...tokenFields(dry) });
      const done = await market(`shots/take?client=${q(p)}&check=${encodeURIComponent(check.id)}&confirm=1`, { method: "POST", headers: confirmHeaders(confirmToken) });
      return json({ project: projectRef(p), keyword, wrote: true, summary: `Picture saved ($${done.costUsd}).`, picture: { open: done.shot.url, searchedAt: iso(done.shot.checkedAt) } });
    }),
  );

  server.registerTool(
    "set_report_screenshots",
    {
      title: "Switch a client's monthly report screenshots on or off",
      description:
        "The per-client \"Report screenshots\" switch (OFF for every client until the user turns it on): every 28 days the server takes a picture of Google's results for the client's most important tracked keywords (money keywords first, then the most valuable), up to `max` (default 6), $0.004 each, kept in file storage for the client report; plus $0.004 for the first picture of each keyword added while it is on (its \"before\" picture, taken after its first check). Switching on SPENDS: without confirm: true it returns only the monthly cost. Off needs no confirm. Agree it with the user first.",
      inputSchema: { project: PROJECT, on: z.boolean(), max: z.number().int().min(1).max(20).optional().describe("Keywords photographed per month (default 6)."), confirm: z.boolean().optional().describe("Must be true to switch on."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, on, max, confirm, dryRun }) => {
      const { p, tables } = await freshProject(project);
      const roster = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status === "active");
      const cfg = normalizeReportShots({ on, max: max ?? p.reportShots?.max });
      const cost = monthlyShotsCost(cfg, roster.length);
      if (on && (!confirm || dryRun)) {
        return json({ project: projectRef(p), dryRun: true, wrote: false, summary: `Up to ${cost.pictures} picture(s) a month for ${p.name}: about $${cost.usd} a month ($${cost.perPicture} each). This spends money: pass confirm: true to switch it on.`, cost });
      }
      const out = await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        if (!cur) throw new Error(`${p.name} was not found.`);
        return { ops: [{ op: "put", table: "project", row: { ...cur, reportShots: on ? { ...cfg, since: cur.reportShots?.on ? cur.reportShots.since ?? clock().now : clock().now } : { ...cfg, on: false }, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      }, { dryRun });
      return json({ project: projectRef(p), ...writeReport(on ? `Report screenshots on (up to ${cost.pictures} a month, about $${cost.usd}).` : "Report screenshots off.", out), cost });
    }),
  );
}
