// "Run now" actions (docs/MCP-PARITY-PLAN.md §5): the buttons the app has next to a schedule, as tools.
//   run_due_checks             organic + map pack + Local Finder for one client (POST /api/market/run).        SPENDS (DataForSEO)
//   gbp_read_now               Google Business Profile read for the client and its main competitors.            SPENDS
//   area_pull_now              the monthly "all shops nearby" pull.                                              SPENDS
//   take_screenshot_set        the monthly set of Google results screenshots.                                    SPENDS
//   placement_recheck / _status  re-check live placements now / the monitor's state.                              up to $0.002 a placement (index check)
//   evidence_run_now           "Test now": mark work done where the evidence says so.                            free, writes Work Log
//   linkmap_job                cancel or retry a LinkMap job.                                                    free
//   linkmap_scan_now           queue LinkMap jobs for records changed since the switch was turned on.            free
//   linkmap_verify_redirects   trace every approved 301 on the client's site plan.                               free
// Every paid one answers with a PREVIEW (the runs, the cost, today's spend and what is left) until confirm: true, then goes through
// the server's spend guard. A paid feature that is switched off for a client stays off: nothing here switches anything on.
import { z } from "zod";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { pointsToCounts, pointsToOf } from "../../src/lib/linkplan/gbpListing.ts";
import { readTables } from "../vaultWrite.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { CONFIRM_TOKEN, NEEDS_TOKEN, QUOTE_FIRST_NOTE, QUOTE_HEADERS, confirmHeaders, quoteOf } from "../paidConfirm.mjs";
import { spendSnapshot } from "./health.mjs";

const q = encodeURIComponent;

/** One call to the server, parsed. A refusal keeps the server's own words. */
async function call(method, pathAndQuery, headers = {}) {
  const res = await authedFetch(pathAndQuery, { method, headers });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) {
    const e = new Error(body?.message || body?.reason || body?.error || `HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
    e.code = body?.code;
    e.status = res.status;
    throw e;
  }
  return body;
}

const usd = (n) => `$${(+n || 0).toFixed(4).replace(/0{1,2}$/, "")}`;

const CONFIRM = z.boolean().optional().describe("true: really run it, after the user has seen the preview and said yes. Without it nothing is sent or spent.");

/**
 * The shared shape of a paid run: preview first, then (with confirm) the run. `preview()` must cost nothing.
 * @returns the JSON the tool answers with
 */
async function paidRun({ p, what, preview, costOf, run, confirm, dryRun, extra = {}, needsToken = false, confirmToken }) {
  const raw = await preview();
  // A route that quotes in its own dry run (the server's answer carries `quote`): the token moves up into the preview, and confirm: true without it answers with the quote and runs nothing.
  const qt = quoteOf(raw);
  const { quote: _quote, ...rawRest } = raw ?? {};
  const pv = qt ? { ...rawRest, confirmToken: qt.confirmToken, confirmTokenExpiresAt: qt.expiresAt } : raw;
  const quoteFirst = !!confirm && !dryRun && !!qt && !confirmToken;
  const cost = +costOf(pv) || 0;
  const spend = await spendSnapshot();
  const left = spend.dataforseo.leftUsd;
  const over = cost > left;
  const today = `Today: ${usd(spend.dataforseo.usedUsd)} of ${usd(spend.dataforseo.ceilingUsd)} DataForSEO used, ${usd(left)} left.`;
  const view = { project: projectRef(p), preview: pv, estimatedCostUsd: cost, spendToday: { usedUsd: spend.dataforseo.usedUsd, ceilingUsd: spend.dataforseo.ceilingUsd, leftUsd: left, keySet: spend.dataforseo.keySet }, ...extra };
  if (!confirm || dryRun || quoteFirst) {
    return {
      ...view,
      needsConfirm: !dryRun,
      ...writeReport(
        `${dryRun ? "Would" : "Nothing sent or spent. This would"} ${what} for up to ${usd(cost)}. ${today}${over ? " That is more than is left: the server's spend guard would refuse it." : ""}${dryRun ? "" : ` Pass confirm: true${qt ? " and the confirmToken" : ""} after the user's yes.`}${quoteFirst ? ` ${QUOTE_FIRST_NOTE}` : ""}`,
        { dryRun: true, wrote: false, changes: [] },
      ),
    };
  }
  if (needsToken) throw new Error(NEEDS_TOKEN);
  if (!spend.dataforseo.keySet) throw new Error("There is no DataForSEO key on the server (the user saves it in the app), so nothing can run.");
  if (over) throw new Error(`This would cost up to ${usd(cost)} and only ${usd(left)} is left of today's ${usd(spend.dataforseo.ceilingUsd)} DataForSEO ceiling. Nothing was run.`);
  const out = await run();
  // A run that spent nothing and counted nothing did nothing (nothing was due): it must not read as done.
  const sum = out.summary ?? out ?? {};
  const idle = Number(sum.costUsd) === 0 && !["checked", "mapsChecked", "taken", "read", "found", "businesses"].some((k) => Number(sum[k]) > 0);
  return { ...view, ...writeReport(idle ? `Nothing ran: nothing was due to ${what}.` : `Ran: ${what}.`, { dryRun: false, wrote: !idle, changes: [sum] }), result: out };
}

export function registerRunNowTools(server) {
  // --- rank checks ---------------------------------------------------------------------------------
  server.registerTool(
    "run_due_checks",
    {
      title: "Run a client's scheduled Google checks now",
      description:
        "SPENDS DataForSEO money, so without confirm: true it only previews: how many keywords are due (organic, map pack, Local Finder), the cost, today's spend and what is left. Then confirm: true runs them through the server's spend guard; the preview carries a confirmToken (the server signs this price into it) that confirm: true must pass back. Only what the client's schedule covers: a rank schedule, map pack or Local Finder switch that is OFF stays off (this never switches anything on; the user does that in the app, which shows the monthly cost). force: true checks every scheduled keyword now, due or not. The run may also read Google Business Profile and report screenshots if they are due and switched on (not in this estimate). For checking specific keywords outside the schedule use run_serp_check.",
      inputSchema: { project: PROJECT, force: z.boolean().optional().describe("true: every scheduled keyword now, not only the due ones."), dryRun: DRY_RUN, confirm: CONFIRM, confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, force, dryRun, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const row = ((await readTables(["project"])).tables.project || []).find((x) => x.id === p.id) ?? p;
      const sched = { rankSchedule: row.rankSchedule?.cadence ?? "off", mapsSchedule: !!row.mapsSchedule?.on, finderSchedule: !!row.finderSchedule?.on };
      const f = force ? "&force=1" : "";
      const out = await paidRun({
        p,
        what: `check ${force ? "every scheduled" : "the due"} keywords on Google`,
        preview: async () => {
          const b = await call("GET", `/api/market/preview?client=${q(p.id)}${f}`);
          const { ok, ...rest } = b;
          // The server's own quote for this run (it never runs anything): the token the confirmed call must carry.
          const qt = quoteOf(await call("POST", `/api/market/run?client=${q(p.id)}${f}`, QUOTE_HEADERS).catch(() => null));
          return qt ? { ...rest, confirmToken: qt.confirmToken, confirmTokenExpiresAt: qt.expiresAt } : rest;
        },
        costOf: (pv) => pv.costUsd,
        run: async () => {
          // The run goes on in the background on the server (a long request was cut off by the proxy); follow its progress for up to
          // 4 minutes, then report where it is. Every posted check is written down, so nothing paid for is lost if this stops watching.
          const b = await call("POST", `/api/market/run?client=${q(p.id)}${f}`, confirmHeaders(confirmToken));
          if (b.run) {
            const r = b.run;
            return { summary: { due: r.due, checked: r.checked, failed: r.failed, costUsd: r.costUsd, stopped: r.stopped ?? null }, run: r };
          }
          let pr = b.progress ?? {};
          const until = Date.now() + 4 * 60_000;
          // Done, or nothing of this client's in a run (nothing was due, or a scheduled pass took it): stop following.
          const settled = (x) => x.done || (!x.running && !x.total);
          while (Date.now() < until && !settled(pr)) {
            await new Promise((r) => setTimeout(r, 5000));
            pr = (await call("GET", `/api/market/run/progress?client=${q(p.id)}`).catch(() => ({ progress: pr }))).progress ?? pr;
          }
          return {
            summary: { due: pr.total ?? 0, posted: pr.posted ?? 0, answered: pr.answered ?? 0, failed: pr.failed ?? 0, done: settled(pr) },
            note: settled(pr) ? (pr.total ? "Finished." : "Nothing of this client's was checked in the run (nothing due, or the scheduled pass was already running).") : "Still running on the server: every check is paid and written down; the rest arrive within minutes (read them with list_serp_checks or list_tracked_keywords).",
          };
        },
        confirm,
        dryRun,
        needsToken: !confirmToken,
        extra: { switches: sched },
      });
      if (out.preview && !out.preview.due && !out.preview.mapsDue && !out.preview.finderDue && !confirm) out.note = sched.rankSchedule === "off" ? "Nothing is due: this client's rank schedule is off (the user switches it on in the app)." : "Nothing is due right now. Pass force: true to check every scheduled keyword anyway.";
      return json(out);
    }),
  );

  // --- Google Business Profile ----------------------------------------------------------------------
  server.registerTool(
    "gbp_read_now",
    {
      title: "Read Google Business Profiles now",
      description:
        "SPENDS DataForSEO money, so without confirm: true it only previews (businesses, what is due, the cost, today's spend left). Reads the client's profile and its main competitors' (reviews and posts as the client's GBP tracking is set). Refused when GBP tracking is OFF for the client: this never switches it on (the user does, in the app, which shows the monthly cost). Goes through the server's spend guard. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, or nothing runs.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN, confirm: CONFIRM, confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, dryRun, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      return json(
        await paidRun({
          p,
          what: "read the Google Business Profiles",
          preview: async () => {
            const { ok, dryRun: _d, ...rest } = await call("POST", `/api/market/gbp/run?client=${q(p.id)}`);
            return rest;
          },
          costOf: (pv) => pv.costUsd,
          run: async () => {
            const b = await call("POST", `/api/market/gbp/run?client=${q(p.id)}&confirm=1`, confirmHeaders(confirmToken));
            return { summary: b.run ?? null, run: b.run ?? null };
          },
          confirm,
          dryRun,
          confirmToken,
        }),
      );
    }),
  );

  // --- nearby shops ---------------------------------------------------------------------------------
  server.registerTool(
    "area_pull_now",
    {
      title: "Pull 'all shops nearby' now",
      description:
        "SPENDS DataForSEO money, so without confirm: true it only previews (the categories searched, the radius, the most it can cost, when it last ran, today's spend left). Searches every business in the client's categories around the shop. Refused when the 'All shops nearby' switch is OFF for the client or the shop has no confirmed pin: this never switches anything on. Goes through the server's spend guard. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, or nothing runs.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN, confirm: CONFIRM, confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, dryRun, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      return json(
        await paidRun({
          p,
          what: "pull every shop nearby",
          preview: async () => {
            const { ok, dryRun: _d, ...rest } = await call("POST", `/api/market/area/pull?client=${q(p.id)}`);
            return rest;
          },
          costOf: (pv) => pv.costMaxUsd,
          run: async () => {
            const b = await call("POST", `/api/market/area/pull?client=${q(p.id)}&confirm=1`, confirmHeaders(confirmToken));
            const { ok, ...rest } = b;
            return { summary: rest, ...rest };
          },
          confirm,
          dryRun,
          confirmToken,
        }),
      );
    }),
  );

  // --- screenshots -----------------------------------------------------------------------------------
  server.registerTool(
    "take_screenshot_set",
    {
      title: "Take the monthly Google results screenshots now",
      description:
        "SPENDS DataForSEO money, so without confirm: true it only previews (how many pictures, the cost, today's spend left). Takes the client's monthly set of Google results screenshots for the report and keeps them in file storage. Refused when 'Report screenshots' is OFF for the client: this never switches it on. One picture of one stored check is save_serp_screenshot. Goes through the server's spend guard. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, or nothing runs.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN, confirm: CONFIRM, confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, dryRun, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      return json(
        await paidRun({
          p,
          what: "take the screenshot set",
          preview: async () => {
            const { ok, dryRun: _d, ...rest } = await call("POST", `/api/market/shots/set?client=${q(p.id)}`);
            return rest;
          },
          costOf: (pv) => pv.costUsd,
          run: async () => {
            const b = await call("POST", `/api/market/shots/set?client=${q(p.id)}&confirm=1`, confirmHeaders(confirmToken));
            const { ok, ...rest } = b;
            return { summary: rest, ...rest };
          },
          confirm,
          dryRun,
          confirmToken,
        }),
      );
    }),
  );

  // --- placement monitor -----------------------------------------------------------------------------
  server.registerTool(
    "placement_status",
    {
      title: "Placement monitor status",
      description: "Read-only. The weekly re-check of live paid links and PR placements: when it last ran and what it found, when it next looks, how many misses await a second look, and whether the index check and page snapshots are available. Source: the server's placement monitor, read now.",
      inputSchema: {},
    },
    guarded(async () => json({ source: "the server's placement monitor, read now", ...(await call("GET", "/api/placement/status")) })),
  );

  const CHECKED = new Set(["live", "verified", "wrong-target", "lost"]);
  const INDEX_COST = 0.002;
  server.registerTool(
    "placement_recheck",
    {
      title: "Re-check live placements now",
      description:
        "Fetches the page each live paid link or PR placement sits on and records whether the link is still there, its anchor and target, and (for a found link not checked in the last 30 days) asks Google whether the page is indexed: about $0.002 each through the spend guard. Pass exactly one of: id (one Link Plan item or syndication), project (every placement of one client), or all: true (every client's: needs confirm). Without confirm: true it only previews: the placements it would re-check, the most it can cost, today's spend left. Index checks the day's ceiling cannot cover are skipped (the placement shows 'unknown'); the page fetches are free and always happen. A miss is raised only after a second look, as in the weekly pass.",
      inputSchema: {
        id: z.string().optional().describe("One Link Plan item id or syndication id."),
        project: PROJECT.optional().describe("Every placement of this client."),
        all: z.boolean().optional().describe("Every placement of every client."),
        dryRun: DRY_RUN,
        confirm: CONFIRM,
      },
    },
    guarded(async ({ id, project, all, dryRun, confirm }) => {
      if ([!!id, !!project, !!all].filter(Boolean).length !== 1) throw new Error("Pass exactly one of id, project or all: true.");
      const { tables } = await readTables(["project", "linkPlanItem", "syndication"]);
      const projects = new Map((tables.project || []).map((x) => [x.id, x]));
      const now = Date.now();
      const targets = [];
      for (const it of tables.linkPlanItem || []) {
        if (!it?.liveUrl || !CHECKED.has(it.status)) continue;
        const pr = projects.get(it.projectId);
        if (!pr || pr.trashedAt || !projectDomain(pr)) continue;
        targets.push({ id: it.id, kind: "link plan item", pointsTo: pointsToOf(it), projectId: it.projectId, client: pr.name, url: it.liveUrl, indexable: it.status === "verified" || !!it.lastCheck?.found, indexedAt: it.indexed?.checkedAt ?? 0, indexedStatus: it.indexed?.status });
      }
      for (const s of tables.syndication || []) {
        if (!s?.url) continue;
        const pr = projects.get(s.projectId);
        if (!pr || pr.trashedAt || !projectDomain(pr)) continue;
        targets.push({ id: s.id, kind: "syndication", projectId: s.projectId, client: pr.name, url: s.url, indexable: !!s.linkPresent && !s.lostAt, indexedAt: s.indexed?.checkedAt ?? 0, indexedStatus: s.indexed?.status });
      }
      let chosen;
      let p = null;
      if (id) {
        chosen = targets.filter((t) => t.id === id);
        if (!chosen.length) throw new Error("That is not a placement the monitor watches: it needs a live URL and a live, verified, wrong-target or lost status (or a syndication URL).");
      } else if (project) {
        p = await resolveProject(project);
        chosen = targets.filter((t) => t.projectId === p.id);
      } else chosen = targets;
      if (project && chosen.length > 60) throw new Error(`${chosen.length} placements: too many for one call. Pass an id for each, or all: true.`);
      const stale = (t) => t.indexable && (!t.indexedAt || now - t.indexedAt >= (t.indexedStatus === "unknown" ? 7 : 30) * 86_400_000);
      const maxIndex = chosen.filter(stale).length;
      const cost = +(maxIndex * INDEX_COST).toFixed(4);
      const spend = await spendSnapshot();
      const left = spend.dataforseo.leftUsd;
      const over = cost > left;
      const view = {
        ...(p ? { project: projectRef(p) } : {}),
        placements: chosen.length,
        // FIX 16: the Link Plan links among them by what they point to (PR placements are not counted here).
        byPointsTo: pointsToCounts(chosen.filter((t) => t.kind === "link plan item")),
        byClient: Object.entries(chosen.reduce((m, t) => ((m[t.client] = (m[t.client] ?? 0) + 1), m), {})).map(([client, n]) => ({ client, n })),
        sample: chosen.slice(0, 8).map((t) => ({ id: t.id, kind: t.kind, client: t.client, url: t.url })),
        pageFetches: chosen.length,
        indexChecksAtMost: maxIndex,
        estimatedCostUsd: cost,
        spendToday: { usedUsd: spend.dataforseo.usedUsd, ceilingUsd: spend.dataforseo.ceilingUsd, leftUsd: left },
      };
      if (!chosen.length) return json({ ...view, ...writeReport("Nothing to re-check: no live placements match.", { dryRun: !!dryRun, wrote: false, changes: [] }) });
      if (!confirm || dryRun) {
        return json({
          ...view,
          needsConfirm: !dryRun,
          ...writeReport(`${dryRun ? "Would" : "Nothing fetched or spent. This would"} re-check ${chosen.length} placement(s): ${chosen.length} page fetches (free) and up to ${maxIndex} index checks (${usd(cost)}). Today: ${usd(left)} left of the DataForSEO ceiling.${over ? " That is more than is left: the guard will skip the index checks it cannot cover." : ""}${dryRun ? "" : " Pass confirm: true after the user's yes."}`, { dryRun: true, wrote: false, changes: [] }),
        });
      }
      const runs = [];
      if (all) runs.push(await call("POST", "/api/placement/recheck?all=1"));
      else for (const t of chosen) runs.push(await call("POST", `/api/placement/recheck?id=${q(t.id)}`));
      const sum = (k) => runs.reduce((n, r) => n + (r.run?.[k] ?? r[k] ?? 0), 0);
      const result = { checked: sum("checked"), unreachable: sum("unreachable"), held: sum("held"), changed: sum("changed"), alerts: sum("alerts"), indexed: sum("indexed") };
      const did = Object.values(result).some((n) => n > 0);
      return json({ ...view, ...writeReport(did ? `Re-checked ${chosen.length} placement(s).` : "Nothing was re-checked (the monitor found nothing to do).", { dryRun: false, wrote: did, changes: [result] }), result, next: "placement_status shows the monitor's state; alerts shows anything it raised." });
    }),
  );

  // --- evidence --------------------------------------------------------------------------------------
  server.registerTool(
    "evidence_run_now",
    {
      title: "Mark work done where the evidence says so (Test now)",
      description:
        "Free; sends nothing. Runs the same pass the app's 'Test now' button runs for one client: reads what RankLens has seen (verified links, live press copies, the Google Business Profile change log, the owner's review replies), tests the redirects the owner asked it to prove, and writes ONLY what the evidence says: a new Work Log item, or an open one marked done with the day it was seen and what was seen. dryRun explains what it would look at without running it (the pass cannot be previewed item by item). The server also runs it every few hours.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun }) => {
      const p = await resolveProject(project);
      if (dryRun) {
        const { tables } = await readTables(["workItem"]);
        const open = (tables.workItem || []).filter((w) => w.projectId === p.id && w.status !== "done" && w.status !== "dropped");
        const redirects = open.filter((w) => w.check?.kind === "redirect");
        return json({ project: projectRef(p), ...writeReport(`Would read the evidence for ${p.name} and test ${redirects.length} redirect(s) the owner asked it to prove; it could mark any of ${open.length} open work item(s) done and add Work Log items. Free; nothing is sent.`, { dryRun: true, wrote: false, changes: [] }), openWorkItems: open.length, redirectChecks: redirects.map((w) => ({ id: w.id, from: w.check.from, to: w.check.to })) });
      }
      const b = await call("POST", `/api/evidence/run?client=${q(p.id)}`);
      const r = b.run ?? {};
      return json({ project: projectRef(p), ...writeReport(`Evidence pass finished: ${r.created ?? 0} Work Log item(s) added, ${r.marked ?? 0} marked done, ${r.redirectsTested ?? 0} redirect(s) tested.`, { dryRun: false, wrote: (r.created ?? 0) + (r.marked ?? 0) > 0, changes: [r] }), run: r });
    }),
  );

  // --- LinkMap ---------------------------------------------------------------------------------------
  server.registerTool(
    "linkmap_job",
    {
      title: "Cancel or retry a LinkMap job",
      description:
        "Write (dryRun: true first). cancel: a queued or claimed job is stopped (it cannot be undone, but it can be retried). retry: a failed or cancelled job goes back in the queue (refused when a newer job for the same subject is already queued). Free. Find job ids with linkmap_results or the app's queue panel.",
      inputSchema: { project: PROJECT, jobId: z.string().min(1), action: z.enum(["cancel", "retry"]), dryRun: DRY_RUN },
    },
    guarded(async ({ project, jobId, action, dryRun }) => {
      const p = await resolveProject(project);
      const queue = await call("GET", `/api/linkmap/queue?client=${q(p.id)}`);
      const job = (queue.jobs ?? []).find((j) => j.id === jobId);
      if (!job) throw new Error(`No job ${jobId} in ${p.name}'s LinkMap queue.`);
      const okFrom = action === "cancel" ? ["queued", "claimed"] : ["failed", "cancelled"];
      if (!okFrom.includes(job.status)) throw new Error(`A ${job.status} job can't be ${action === "cancel" ? "cancelled" : "retried"}.`);
      const to = action === "cancel" ? "cancelled" : "queued";
      if (dryRun) return json({ project: projectRef(p), job: { id: job.id, kind: job.kind, status: job.status }, ...writeReport(`Would ${action} the ${job.kind ?? ""} job (${job.status} → ${to}).`, { dryRun: true, wrote: false, changes: [{ id: job.id, before: job.status, after: to }] }) });
      const r = await call("POST", `/api/linkmap/jobs/${q(jobId)}/${action}?client=${q(p.id)}`);
      return json({ project: projectRef(p), job: r.job, ...writeReport(`Job ${action === "cancel" ? "cancelled" : "queued again"}.`, { dryRun: false, wrote: true, changes: [{ id: job.id, before: job.status, after: r.job?.status ?? to }] }) });
    }),
  );

  server.registerTool(
    "linkmap_scan_now",
    {
      title: "Queue LinkMap jobs for changed records now",
      description:
        "Write (dryRun: true first). Looks for Link Plan items and pages changed since this client's 'Send to LinkMap' switch was turned on and queues jobs for them (the server also does this on its own). Free. Refused while the switch is OFF for the client: this never turns it on. The result says how many jobs were queued and how many already existed.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun }) => {
      const p = await resolveProject(project);
      const queue = await call("GET", `/api/linkmap/queue?client=${q(p.id)}`);
      if (!queue.on) throw new Error(`Send to LinkMap is off for ${p.name}. The user switches it on in the app; nothing is queued while it is off.`);
      if (dryRun) return json({ project: projectRef(p), queue: queue.counts, since: queue.since ? new Date(queue.since).toISOString() : null, ...writeReport(`Would look for records changed since ${queue.since ? new Date(queue.since).toISOString().slice(0, 10) : "the switch was turned on"} and queue jobs for them (already queued ones are not repeated).`, { dryRun: true, wrote: false, changes: [] }) });
      const r = await call("POST", `/api/linkmap/scan?client=${q(p.id)}`);
      return json({ project: projectRef(p), ...writeReport(`Scan done: ${r.queued ?? 0} job(s) queued, ${r.deduped ?? 0} already there.`, { dryRun: false, wrote: (r.queued ?? 0) > 0, changes: [{ queued: r.queued ?? 0, deduped: r.deduped ?? 0 }] }) });
    }),
  );

  server.registerTool(
    "linkmap_verify_redirects",
    {
      title: "Check the site plan's redirects are really live",
      description:
        "Write (dryRun: true first). A free plain-HTTP trace of every approved, done or verified 301 on the client's site plan (up to the server's cap): does the old address answer one permanent redirect to the target, which answers 200? The verdicts are stored so each card can say 'verified'. Sends no key and costs nothing. Refused while a check for this client is already running.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun }) => {
      const p = await resolveProject(project);
      if (dryRun) {
        const v = await call("GET", `/api/linkmap/site-plan?client=${q(p.id)}`);
        const todo = (v.cards ?? []).filter((c) => c.target && ["approved", "done", "verified"].includes(c.state) && !(c.warnings ?? []).length);
        return json({ project: projectRef(p), redirectsToTrace: todo.length, sample: todo.slice(0, 8).map((c) => ({ from: c.url, to: c.target, state: c.state })), ...writeReport(`Would trace ${todo.length} redirect(s) on ${p.name}'s site plan. Free.`, { dryRun: true, wrote: false, changes: [] }) });
      }
      const r = await call("POST", `/api/linkmap/site-plan/verify?client=${q(p.id)}`);
      const tally = {};
      for (const x of r.results ?? []) tally[x.verdict] = (tally[x.verdict] ?? 0) + 1;
      return json({ project: projectRef(p), checked: r.checked, verdicts: tally, results: (r.results ?? []).slice(0, 50), ...writeReport(`Traced ${r.checked} redirect(s).`, { dryRun: false, wrote: r.checked > 0, changes: [tally] }) });
    }),
  );
}
