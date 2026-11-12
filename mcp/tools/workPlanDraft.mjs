import {packageCall} from './clientPackages.mjs';
// Draft a client's monthly Work Plan (roadmap §3.4; src/lib/work/plan.ts).
//   draft_monthly_plan   READ-ONLY. Proposes next month's work items, each with the reason and the numbers
//                        behind it (pages losing clicks, striking-distance keywords, good rankings that don't
//                        get clicks, open issues with no work item, drop alerts, the monthly report). It writes
//                        nothing: each proposal comes with a `create` block that bulk_create_work_items takes
//                        once the user approves it.
import { z } from "zod";
import { addDays, isoDay } from "../../src/lib/placement/results.ts";
import { draftPlan, needsPage } from "../../src/lib/work/plan.ts";
import { nextMonthOf } from "../../src/lib/report/monthly.ts";
import { gsc, gscClientForProject, makeEnricher, excluderFor, excludedQueriesFor } from "../gscSource.mjs";
import { readTables } from "../vaultWrite.mjs";
import { usableRange } from "../../src/lib/gsc/coverage.ts";
import { PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";

const MONTH = z.string().regex(/^\d{4}-\d{2}$/, "yyyy-mm");

export function registerWorkPlanDraftTools(server) {
  server.registerTool(
    "draft_monthly_plan",
    {
      title: "Draft a client's monthly Work Plan",
      description:
        "Read-only: proposes next month's Work Plan for a client, each item with the reason and the numbers behind it. It reads the last 28 settled days of Search Console against the 28 before, the open issues, and the drop alerts, and proposes: refresh a page that lost 25%+ of its clicks (with the before/after), push striking-distance keywords (positions 4-15, brand searches left out) to page 1 on the page that ranks, rewrite the title and description where a keyword ranks well but gets under half the typical clicks, fix open high/critical issues that no work item is fixing, investigate a drop alert, and the monthly report. It skips anything already planned, being done, drafted before, or done in the last 45 days (give it time to show: see work_results), and says why. Nothing is written: show the user the draft; once they approve (all or some), pass the chosen items' `create` blocks to bulk_create_work_items (use dryRun first). Never invents a number: with no Search Console data, only issues, alerts and the report can be drafted.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The month the plan is for (default: next month)."),
        maxItems: z.number().int().min(1).max(30).optional().describe("Most items in the draft (default 12)."),
      },
    },
    guarded(async ({ project, month, maxItems }) => {
      const p = await resolveProject(project);
      const today = isoDay(Date.now());
      const planMonth = month ?? nextMonthOf(today.slice(0, 7));
      const client = await gscClientForProject(p.id);
      const { tables } = await readTables(["workItem", "issue", "linkPlanItem", "linkBudget"]);
      const work = (tables.workItem || []).filter((w) => w.projectId === p.id);
      const issues = (tables.issue || []).filter((i) => i.projectId === p.id);

      // The last 28 days the stored, synced history covers against the 28 before them
      // (lib/gsc/coverage.ts): a stopped or half-downloaded client gives no Search Console proposals.
      const range = usableRange(client, today);
      const end = range.ok ? range.to : addDays(today, -3);
      const start = addDays(end, -27);
      const prevEnd = addDays(start, -1);
      const prevStart = addDays(prevEnd, -27);
      const usable = range.ok && prevStart >= range.from;
      let pagesNow = [];
      let pagesPrev = [];
      let queriesNow = [];
      let alerts = [];
      if (client && usable) {
        const ex = excluderFor(client);
        const keep = (r) => !(ex && ex(r.page));
        pagesNow = ((await gsc.pages(client, start, end, { limit: 500 })).rows || []).filter(keep);
        pagesPrev = ((await gsc.pages(client, prevStart, prevEnd, { limit: 500 })).rows || []).filter(keep);
        const enrich = await makeEnricher(client);
        const hidden = await excludedQueriesFor(client, start, end);
        queriesNow = ((await gsc.queries(client, start, end, { limit: 1000, order: "impressions" })).rows || [])
          .filter((r) => !hidden.has(r.query))
          .map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position, branded: !!enrich(r).branded }));
        // Which page ranks for each keyword that could become a draft: striking distance or ranking well
        // enough that its click-through rate matters (the same test the draft uses), most impressions first.
        // The rest are marked as not looked up, so "no page" is never guessed for them.
        const candidates = queriesNow.filter(needsPage).slice(0, 30);
        for (const q of queriesNow) q.lookedUp = candidates.includes(q) || !needsPage(q);
        for (const q of candidates) {
          const qp = (await gsc.queryPages(client, start, end, { query: q.query })).rows || [];
          // Never an excluded page (the app's clientSearchData pageFor): a hidden spam URL is no target.
          const top = qp.filter((r) => keep({ page: r.page ?? r.url })).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)[0];
          if (top) q.page = top.page ?? top.url;
        }
        const a = await gsc.alerts({ client }).catch(() => null);
        alerts = (a?.alerts || []).filter((x) => x.projectId === p.id || x.clientId === client.clientId).map((x) => ({ kind: x.kind, severity: x.severity, title: x.title, detail: x.detail }));
      }
      const budgetRow = (tables.linkBudget || []).find((b) => b.projectId === p.id && b.month === planMonth);
      const committed = (tables.linkPlanItem || [])
        .filter((i) => i.projectId === p.id && i.month === planMonth && ["ordered", "live", "verified", "wrong-target", "lost"].includes(i.status))
        .reduce((n, i) => n + (i.price ?? 0) + (i.fees ?? 0), 0);

      const clientPackage=await packageCall("/api/client-package?"+new URLSearchParams({client:p.id,month:planMonth}));
      const packageDraft=await packageCall("/api/client-package/plan?"+new URLSearchParams({client:p.id,month:planMonth}));
      const plan = draftPlan({
        month: planMonth,
        today,
        periodLabel: `${start} to ${end} vs the 28 days before (${prevStart} to ${prevEnd})`,
        pagesNow,
        pagesPrev,
        queriesNow,
        issues,
        work,
        alerts,
        linkBudget: budgetRow ? { amount: budgetRow.amount, committed, currency: (budgetRow.currency || "USD").toUpperCase() } : null,
        maxItems,
        clientPackage,
      });

      return json({
        project: projectRef(p),
        clientPackage,packageDraft,
        month: planMonth,
        searchConsole: client && usable ? { connected: true, period: { start, end }, previous: { start: prevStart, end: prevEnd } } : { connected: !!client, note: `${range.ok ? "The stored history doesn't cover the 56 days compared." : range.reason} Only issues, alerts and the monthly report can be drafted.` },
        drafts: packageDraft.drafts.map(d=>({...d,...(d.existingId?{}:{create:{project:p.id,kind:d.kind,title:d.line,subjectKind:'site',plannedFor:planMonth,notes:`Package proposal: ${d.quantity} ${d.unit}.`,dedupeKey:d.dedupeKey}})})),
        diagnosticIdeasCount: plan.drafts.length,
        diagnosticIdeas: plan.drafts,
        skipped: plan.skipped,
        notes: plan.notes,
        read: plan.read,
        next: packageDraft.drafts.length ? "Package drafts are proposals from saved allowances. Existing tasks are identified; nothing has been written." : clientPackage.state==='set'?"No quantified package proposals are available; review the scope and existing work.":"Set the client package before drafting its monthly work.",
      });
    }),
  );
}
