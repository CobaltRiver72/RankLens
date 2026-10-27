// Reports and fleet rollups (docs/MCP-PARITY-PLAN.md §11).
//   set_report_headline / revert_report_headline   WRITE (dryRun first). The owner's headline lines on a DRAFT report, and back to the built ones.
//   build_all_reports      WRITE (dryRun first). Draft last month's report for every client that has none (existing reports are never touched).
//   ai_portfolio           READ.  AI visibility on one line per client.
//   ai_competitors         READ.  Who the AIs name besides the client, and the prompts where a competitor is ahead.
//   ai_tick                WRITE (preview first, confirm). The AI scheduler's normal pass for one client now (spends only what its switch already allows).
//   gbp_history            READ.  A business's daily rating / reviews / photos.
//   opportunities          READ.  Keyword or page opportunities with the app's presets (quick wins, low CTR, zero-click, branded, near-me, decaying), CTR gap and change vs the period before.
// Approving a report and its private link stay the owner's click.
import { z } from "zod";
import { lineProblem } from "../../src/lib/report/evidence.ts";
import { opportunityEngine } from "../engine.mjs";
import { DRY_RUN, MONTH, PROJECT, allProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { excludedQueriesFor, excluderFor, gsc, gscClientForProject, makeEnricher } from "../gscSource.mjs";
import { market } from "./competitors.mjs";
import { spendSnapshot } from "./health.mjs";
import { CONFIRM_TOKEN, NEEDS_TOKEN, QUOTE_HEADERS, confirmHeaders, quoteOf } from "../paidConfirm.mjs";

const q = encodeURIComponent;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const DAY = 86_400_000;
const dayOf = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / DAY);
const fromDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);

async function api(method, pathAndQuery, body, headers = {}) {
  const res = await authedFetch(pathAndQuery, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || out?.ok === false) {
    const e = new Error(out?.message || `HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
    e.code = out?.code;
    throw e;
  }
  return out;
}
const lastMonth = () => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

export function registerReportAdminTools(server) {
  // --- report headline -------------------------------------------------------------------------
  server.registerTool(
    "set_report_headline",
    {
      title: "Edit a draft report's headline",
      description:
        "Write (dryRun: true first, show the user). Replaces the 1-5 headline lines of a client's DRAFT monthly report with yours (each line is checked against the same hard rules as every report line: no agency name, no invented numbers or promises; the app's rule decides). Refused for a report that has not been built or that the owner has approved (approved reports are locked). The built headline is kept, so revert_report_headline puts it back. Approving the report and sharing it stay the owner's click; nothing is sent.",
      inputSchema: { project: PROJECT, month: MONTH.optional().describe("The report month (default: last month)."), lines: z.array(z.string().min(1).max(400)).min(1).max(5), dryRun: DRY_RUN },
    },
    guarded(async ({ project, month, lines, dryRun }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const { report: cur } = await api("GET", `/api/reports/one?client=${q(p.id)}&month=${q(m)}`);
      if (!cur) throw new Error(`No report is built for ${p.name} for ${m}. Build one first (build_client_report).`);
      if (cur.status === "approved") throw new Error(`The ${m} report for ${p.name} is approved and locked.`);
      const clean = lines.map((l) => l.trim());
      for (const l of clean) {
        const why = lineProblem(l);
        if (why) throw new Error(`"${l.slice(0, 80)}": ${why} Nothing was written.`);
      }
      const before = cur.report?.headline ?? [];
      const change = { field: "headline", before, after: clean };
      if (JSON.stringify(before) === JSON.stringify(clean)) return json({ project: projectRef(p), month: m, ...writeReport("Nothing to change: the headline already says this.", { dryRun: !!dryRun, wrote: false, changes: [] }) });
      if (dryRun) return json({ project: projectRef(p), month: m, ...writeReport(`Would replace the ${m} headline (${before.length} → ${clean.length} line${clean.length === 1 ? "" : "s"}).`, { dryRun: true, wrote: false, changes: [change] }) });
      const r = await api("POST", `/api/reports/headline?client=${q(p.id)}&month=${q(m)}`, { lines: clean });
      return json({ project: projectRef(p), month: m, ...writeReport(`Headline replaced for ${m}. The report is still a draft: the owner reviews and approves it.`, { dryRun: false, wrote: true, changes: [change] }), headline: r.report?.report?.headline ?? clean });
    }),
  );

  server.registerTool(
    "revert_report_headline",
    {
      title: "Put a draft report's built headline back",
      description: "Write (dryRun: true first). Removes an edited headline from a DRAFT report so it shows the one RankLens built. Refused when the report is approved (locked), not built, or has no edited headline.",
      inputSchema: { project: PROJECT, month: MONTH.optional().describe("Default: last month."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, month, dryRun }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const { report: cur } = await api("GET", `/api/reports/one?client=${q(p.id)}&month=${q(m)}`);
      if (!cur) throw new Error(`No report is built for ${p.name} for ${m}.`);
      if (cur.status === "approved") throw new Error(`The ${m} report for ${p.name} is approved and locked.`);
      if (!cur.headlineEdited && !cur.report?.builtHeadline) return json({ project: projectRef(p), month: m, ...writeReport("Nothing to change: the headline is the built one.", { dryRun: !!dryRun, wrote: false, changes: [] }) });
      const change = { field: "headline", before: cur.report?.headline ?? [], after: cur.report?.builtHeadline ?? "(the built headline)" };
      if (dryRun) return json({ project: projectRef(p), month: m, ...writeReport(`Would put the built ${m} headline back.`, { dryRun: true, wrote: false, changes: [change] }) });
      const r = await api("POST", `/api/reports/headline?client=${q(p.id)}&month=${q(m)}`, { lines: [] });
      return json({ project: projectRef(p), month: m, ...writeReport(`The built ${m} headline is back.`, { dryRun: false, wrote: true, changes: [change] }), headline: r.report?.report?.headline ?? [] });
    }),
  );

  server.registerTool(
    "build_all_reports",
    {
      title: "Draft last month's report for every client that has none",
      description:
        "Write (dryRun: true first). The same pass the server runs by itself on the 4th: builds a DRAFT of last month's report for every active client that has no report for it. A report that exists (draft or approved) is never touched. Costs nothing, sends nothing; the owner reviews and approves each draft. dryRun lists who would get one.",
      inputSchema: { dryRun: DRY_RUN },
    },
    guarded(async ({ dryRun }) => {
      const m = lastMonth();
      const list = await api("GET", `/api/reports?month=${q(m)}`);
      const missing = list.reports.filter((r) => r.status === "none");
      if (dryRun || !missing.length) {
        return json({ month: m, clients: list.reports.length, withoutReport: missing.map((r) => r.name), ...writeReport(missing.length ? `Would build ${missing.length} draft(s) for ${m}.` : `Nothing to build: every client already has a ${m} report.`, { dryRun: !!dryRun, wrote: false, changes: [] }) });
      }
      const r = await api("POST", "/api/reports/build-all");
      return json({ month: r.run.month ?? m, ...writeReport(`Built ${r.run.built} draft(s), ${r.run.skipped} already had one, ${r.run.failed} failed.`, { dryRun: false, wrote: r.run.built > 0, changes: [r.run] }), run: r.run, next: "The owner reviews each draft in the Reports screen. Nothing was sent." });
    }),
  );

  // --- AI rollups ------------------------------------------------------------------------------
  server.registerTool(
    "ai_portfolio",
    {
      title: "AI visibility, every client on one line",
      description: "Read-only. For every active client: is AI tracking on, and its newest-cycle line (how often the AIs named the client, 'named in N of M runs', the cycle date). Clients whose tracking is off show only that. Source: the server's AI answer store, read now.",
      inputSchema: {},
    },
    guarded(async () => {
      const [{ clients }, projects] = await Promise.all([api("GET", "/api/ai/portfolio"), allProjects()]);
      const rows = projects.filter((x) => !x.trashedAt).map((x) => ({ project: x.name, id: x.id, ...(clients[x.id] ?? { on: false }) }));
      rows.sort((a, b) => Number(b.on) - Number(a.on) || a.project.localeCompare(b.project));
      return json({ source: "the server's AI answer store, read now", trackingOn: rows.filter((r) => r.on).length, clients: rows });
    }),
  );

  server.registerTool(
    "ai_competitors",
    {
      title: "Who the AIs name besides the client",
      description: "Read-only. For the newest cycle: each tracked competitor's share of the answers, per platform ('named in N of M runs'), the prompts where a competitor is named in most runs and the client is not (they are ahead there), and the other businesses the AIs named that nobody tracks. Empty until AI tracking has run.",
      inputSchema: { project: PROJECT },
    },
    guarded(async ({ project }) => {
      const p = await resolveProject(project);
      const { ok, ...board } = await api("GET", `/api/ai/competitors?client=${q(p.id)}`);
      return json({ project: projectRef(p), source: "the server's AI answer store, newest cycle", ...board });
    }),
  );

  server.registerTool(
    "ai_tick",
    {
      title: "Run the AI scheduler's pass for a client now",
      description:
        "SPENDS only what the client's AI tracking switch and schedule already allow (it reads finished answers, queues what is due and posts it), so without confirm: true it only previews: whether tracking is ON, what is queued, the cost as set and today's AI spend left. Refused while AI tracking is OFF for the client: this never switches it on. Goes through the server's spend guard.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN, confirm: z.boolean().optional().describe("true: run the pass, after the user has seen the preview and said yes."), confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, dryRun, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const s = await api("GET", `/api/ai/settings?client=${q(p.id)}`);
      if (!s.tracking?.on) throw new Error(`AI tracking is off for ${p.name}. The user switches it on in the app (it shows the cost); this never does.`);
      const spend = await spendSnapshot();
      const view = { project: projectRef(p), status: s.status, costAsSet: s.cost, spendToday: { aiUsedUsd: spend.ai.usedUsd, aiCeilingUsd: spend.ai.ceilingUsd, aiLeftUsd: spend.ai.leftUsd, dataforseoLeftUsd: spend.dataforseo.leftUsd } };
      if (!confirm || dryRun || !confirmToken) {
        // The server's signed quote for this pass (it runs nothing): the confirmed call has to carry it back (server/paidConfirm.mjs).
        const quote = quoteOf(await api("POST", `/api/ai/tick?client=${q(p.id)}`, undefined, QUOTE_HEADERS).catch(() => null));
        return json({ ...view, ...(quote ? { confirmToken: quote.confirmToken, confirmTokenExpiresAt: quote.expiresAt } : {}), ...(confirm && !dryRun && !confirmToken ? { tokenNote: NEEDS_TOKEN } : {}), needsConfirm: !dryRun, ...writeReport(`${dryRun ? "Would" : "Nothing sent. This would"} run the AI scheduler's pass for ${p.name}: ${s.status?.queued ?? 0} run(s) are queued, the plan costs about $${(s.cost?.monthlyUsd ?? 0).toFixed(2)} a month as set; ${spend.ai.leftUsd >= 0 ? `$${spend.ai.leftUsd.toFixed(2)}` : "$0"} of today's AI ceiling is left.${dryRun ? "" : " Pass confirm: true after the user's yes."}`, { dryRun: true, wrote: false, changes: [] }) });
      }
      const r = await api("POST", `/api/ai/tick?client=${q(p.id)}`, undefined, confirmHeaders(confirmToken));
      return json({ ...view, ...writeReport("The AI scheduler's pass ran.", { dryRun: false, wrote: true, changes: [r.run ?? {}] }), run: r.run ?? null });
    }),
  );

  // --- Google Business Profile history ----------------------------------------------------------
  server.registerTool(
    "gbp_history",
    {
      title: "A business profile's daily history",
      description: "Read-only. One business's daily profile snapshots, oldest first: rating, review count, photo count, claimed, category. Default: the client's own listing; pass cid for a competitor (gbp_compare lists them). Exists only for the days GBP tracking (set_gbp_tracking) has read the profile: the result says which days.",
      inputSchema: { project: PROJECT, cid: z.string().optional(), limit: z.number().int().min(1).max(400).optional().describe("Most recent N days (default 120).") },
    },
    guarded(async ({ project, cid, limit = 120 }) => {
      const p = await resolveProject(project);
      let id = cid;
      if (!id) {
        const g = await market(`gbp/compare?client=${q(p.id)}`);
        id = g.table.you?.cid;
        if (!id) throw new Error("The client's own listing isn't in the stored map checks yet, so there is no cid: pass cid (see gbp_compare) or run map checks first.");
      }
      const h = await market(`gbp/history?client=${q(p.id)}&cid=${q(id)}`);
      const snaps = h.snapshots.slice(-limit);
      return json({
        project: projectRef(p),
        cid: id,
        source: "daily GBP profile snapshots in the market store",
        days: snaps.length,
        ...(snaps.length ? { from: snaps[0].day, to: snaps.at(-1).day } : { note: "No profile snapshots are stored for this business: GBP tracking is off or has not read it yet (set_gbp_tracking)." }),
        history: snaps.map((s) => ({ day: s.day, rating: s.profile.rating ?? null, reviews: s.profile.reviews ?? null, photos: s.profile.totalPhotos ?? null, claimed: s.profile.isClaimed ?? null, category: s.profile.category ?? null })),
      });
    }),
  );

  // --- opportunities -----------------------------------------------------------------------------
  const PRESETS = {
    quickwins: (r) => r.striking && r.opportunityScore >= 5,
    lowctr: (r) => r.position <= 10 && r.impressions >= 100 && r.ctr < r.expectedCtr * 0.6,
    zeroclick: (r) => r.impressions >= 100 && (r.clicks === 0 || r.ctr < 0.003),
    branded: (r) => !!r.branded,
    nearme: (r) => r.intent === "local" || !!r.geo,
    decaying: (r) => (r.deltaClicks ?? 0) < 0,
    all: () => true,
  };
  const SORT = {
    score: (r) => -r.opportunityScore,
    ctrgap: (r) => -(r.ctrGap * r.impressions),
    clicks: (r) => -r.clicks,
    impressions: (r) => -r.impressions,
    decline: (r) => r.deltaClicks ?? 0,
  };
  server.registerTool(
    "opportunities",
    {
      title: "Keyword or page opportunities, as the app scores them",
      description:
        "Read-only. The app's Keywords / Pages opportunity views for one client: each row's clicks, impressions, CTR, position, the expected CTR at that position, the CTR gap, the extra clicks a month from reaching the target position (opportunityScore, 'clicks/mo'), and the change against the period just before (deltaClicks, deltaPosition; a row that was in the earlier period and is gone entirely counts as lost). level: keywords | pages. preset: quickwins | lowctr | zeroclick | branded | nearme | decaying | all (branded and nearme are keywords only). sort: score | ctrgap | clicks | impressions | decline. URL exclusions are applied. Source: the lifetime Search Console store; the client must be connected and synced.",
      inputSchema: {
        project: PROJECT,
        level: z.enum(["keywords", "pages"]).optional(),
        preset: z.enum(["quickwins", "lowctr", "zeroclick", "branded", "nearme", "decaying", "all"]).optional(),
        sort: z.enum(["score", "ctrgap", "clicks", "impressions", "decline"]).optional(),
        start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        compare: z.boolean().optional().describe("Include the change against the period of the same length just before (default true; decaying needs it)."),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
      },
    },
    guarded(async ({ project, level = "keywords", preset = "quickwins", sort, start, end, compare = true, limit = 50 }) => {
      const p = await resolveProject(project);
      const c = await gscClientForProject(p.id);
      if (!c) throw new Error(`${p.name} has no synced Search Console data (only the user connects it).`);
      if (level === "pages" && (preset === "branded" || preset === "nearme")) throw new Error(`${preset} is a keyword preset.`);
      if (preset === "decaying" && !compare) throw new Error("decaying needs compare (the change against the period before).");
      const LIMIT = 50000;
      const key = level === "keywords" ? "query" : "page";
      const read = (s, e) => (level === "keywords" ? gsc.queries(c, s, e, { limit: LIMIT, order: "impressions" }) : gsc.pages(c, s, e, { limit: LIMIT, order: "impressions" }));
      const cur = await read(start, end);
      const range = cur.range;
      const days = dayOf(range.end) - dayOf(range.start) + 1;
      const prevEnd = fromDay(dayOf(range.start) - 1);
      const prevStart = fromDay(dayOf(range.start) - days);
      const ex = excluderFor(c);
      const hiddenQ = level === "keywords" && ex ? await excludedQueriesFor(c, range.start, range.end) : new Set();
      const visible = (r) => (level === "keywords" ? !hiddenQ.has(r.query) : !(ex && ex(r.page)));
      const rows = (cur.rows ?? []).filter(visible);
      const enrich = level === "keywords" ? await makeEnricher(c) : (r) => r;
      let prevRows = [];
      let prevTruncated = false;
      if (compare) {
        const prev = await read(prevStart, prevEnd);
        prevRows = (prev.rows ?? []).filter(visible);
        prevTruncated = (prev.rows?.length ?? 0) >= LIMIT;
      }
      const prevBy = new Map(prevRows.map((r) => [r[key], r]));
      const perMonth = 30 / days;
      const { computeOpp } = await opportunityEngine();
      const scored = rows.map((r) => {
        const o = computeOpp(r, perMonth);
        const prev = prevBy.get(r[key]);
        const base = { ...enrich(r), ...o };
        if (!compare) return base;
        return prev ? { ...base, prevClicks: prev.clicks, prevPosition: prev.position, deltaClicks: r.clicks - prev.clicks, deltaPosition: r.position && prev.position ? +(r.position - prev.position).toFixed(2) : undefined } : base;
      });
      // Rows the earlier period had clicks for and this one has none of: the heaviest decay (only trusted when this period's list is complete).
      if (compare && (cur.rows?.length ?? 0) < LIMIT) {
        const have = new Set(rows.map((r) => r[key]));
        for (const pr of prevRows) {
          if (pr.clicks > 0 && !have.has(pr[key])) scored.push({ [key]: pr[key], clicks: 0, impressions: 0, ctr: 0, position: 0, expectedCtr: 0, ctrGap: 0, targetPos: 3, opportunityScore: 0, striking: false, prevClicks: pr.clicks, prevPosition: pr.position, deltaClicks: -pr.clicks, lost: true });
        }
      }
      const by = SORT[sort ?? { decaying: "decline", lowctr: "ctrgap", zeroclick: "impressions", branded: "clicks" }[preset] ?? "score"];
      const pick = scored.filter(PRESETS[preset]).sort((a, b) => by(a) - by(b));
      const out = pick.slice(0, limit).map((r) => ({
        [level === "keywords" ? "keyword" : "page"]: r[key],
        clicks: r.clicks,
        impressions: r.impressions,
        ctrPct: +(r.ctr * 100).toFixed(2),
        position: r.position ? +r.position.toFixed(1) : null,
        expectedCtrPct: +(r.expectedCtr * 100).toFixed(2),
        ctrGapPts: +(r.ctrGap * 100).toFixed(2),
        targetPosition: r.targetPos,
        extraClicksPerMonth: Math.round(r.opportunityScore * 10) / 10,
        ...(level === "keywords" ? { branded: !!r.branded, intent: r.intent ?? null, place: r.geo ?? null } : {}),
        ...(compare ? { prevClicks: r.prevClicks ?? null, deltaClicks: r.deltaClicks ?? null, deltaPosition: r.deltaPosition ?? null, ...(r.lost ? { lost: true } : {}) } : {}),
      }));
      return json({
        project: projectRef(p),
        source: `Search Console store, property ${c.gscProperty}`,
        level,
        preset,
        range: `${range.start} → ${range.end}`,
        ...(compare ? { comparedWith: `${prevStart} → ${prevEnd}`, ...(prevTruncated ? { note: "The earlier period has more rows than were read, so 'lost' rows may be missing." } : {}) } : {}),
        scoreIs: `extra clicks a month from reaching the target position, scaled from a ${days}-day window`,
        matched: pick.length,
        returned: out.length,
        rows: out,
      });
    }),
  );
}
