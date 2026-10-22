// Decisions: LinkMap's suggestions and page changes, turned into work the user approves (docs/LINKMAP-API-CONTRACT.md §8).
//   linkmap_decisions        READ. The client's pending suggestions and page changes (newest first), each with its stable id,
//                            what applying it would change, and where it stands.
//   apply_linkmap_decision   WRITE (dryRun first). One decision, one action: add it to the Work Plan, apply it (anchor, anchor type,
//                            target page on the planned link and its kit, after the kit's checks), or dismiss it for good.
// The rules are src/lib/linkmap/decisions.ts, the same file the app uses.
import { z } from "zod";
import { addProblem, applyPlan, decisionRowId, decisionsFromResults, pendingDecisions, stateOf, valueProblem, workInputOf, workItemIdOf } from "../../src/lib/linkmap/decisions.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { buildWorkItem } from "../../src/lib/work/model.ts";
import { patchKit, withChecks } from "../../src/lib/placement/kit.ts";
import { storageBlocks } from "../../src/lib/placement/checks.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { assertWorkAllowed } from "../onboardingLock.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { lm, q } from "./linkmap.mjs";
import { assertNoBlocks, checkContext, runChecks } from "./placement.mjs";
import { applySitePlanDecision } from "./sitePlan.mjs";

/** Order statuses from which a link counts as bought (applying then would rewrite a record, not a plan). */
const BOUGHT = new Set(["ordered", "live", "verified", "wrong-target", "lost"]);

async function loadDecisions(p) {
  const [a, b, c] = await Promise.all([lm("GET", `results?client=${q(p.id)}&kind=score_placement`), lm("GET", `results?client=${q(p.id)}&kind=score_page`), lm("GET", `results?client=${q(p.id)}&kind=gbp_decide`)]);
  const all = decisionsFromResults(p.id, [...a.results, ...b.results, ...c.results], { domain: projectDomain(p) ?? undefined });
  return { all, on: a.on };
}

const show = (d, state, plan) => ({
  id: d.key,
  kind: d.kind,
  what: d.what,
  why: d.why || null,
  ...(d.kind === "page-change" ? { page: d.pageUrl, keyword: d.keyword ?? null, changeType: d.changeType ?? null, evidence: d.evidence } : d.kind === "gbp" ? { keyword: d.keyword ?? null, changeType: d.changeType ?? null, answer: d.answer, given: d.evidence, ownerOnly: true, note: "A business-profile decision (Jev, via LinkMap). OWNER ONLY: show it to the user; it is added to the Work Plan or dismissed by the owner in the app. RankLens never changes a Google Business Profile." } : { itemId: d.itemId, stage: d.stage }),
  ...(d.subject ? { subject: d.subject } : {}),
  // page-role: the owner picks one of these pages (apply_linkmap_decision add with choice); nothing is preselected.
  ...(d.options ? { options: d.options } : {}),
  ...(d.redirect ? { redirect: d.redirect } : {}),
  // An AI draft of the fix: shown, copied into the work item's notes on add, never applied to the site.
  ...(d.draft ? { draft: d.draft } : {}),
  ...(state.coveredBy ? { coveredBy: state.coveredBy } : {}),
  scored: new Date(d.scoredAt).toISOString(),
  outOfDate: d.stale,
  // Unknown whether the record changed since it was scored (no hash was stored): can be added, never applied.
  currentUnknown: !d.stale && !d.current,
  state: state.state,
  ...(state.workItemId ? { workItemId: state.workItemId } : {}),
  canApply: state.state === "pending" && d.kind === "suggestion" && d.current && plan.length > 0,
  wouldChange: plan.map((x) => ({ field: x.field, from: x.from || null, to: x.to })),
});

export function registerLinkmapDecisionTools(server) {
  server.registerTool(
    "linkmap_decisions",
    {
      title: "LinkMap suggestions waiting for a decision",
      description:
        "Read-only. The client's pending LinkMap suggestions (from score_placement) and page changes (from score_page), newest first, each with a stable `id`, why, the evidence pages, and for a suggestion that maps to a kit/Link Plan field exactly what applying it would change (`wouldChange`). `state` is pending, added (a Work Plan item exists), applied or dismissed; by default only pending ones are listed. A result that is out of date (the record changed since it was scored) is listed but can't be applied or added: ask for a fresh score. Suggestions are estimates until 'Did it work?' has calibrated them. Nothing is changed: use apply_linkmap_decision once the user decides.",
      inputSchema: { project: PROJECT, include: z.enum(["pending", "all"]).optional().describe("pending (default) or all, with what was added, applied or dismissed.") },
    },
    guarded(async ({ project, include }) => {
      const p = await resolveProject(project);
      const [{ all, on }, t] = await Promise.all([loadDecisions(p), readTables(["workItem", "lmDecision", "linkPlanItem"]).then((r) => r.tables)]);
      const rows = (t.lmDecision || []).filter((r) => r.projectId === p.id);
      const work = (t.workItem || []).filter((w) => w.projectId === p.id);
      const items = new Map((t.linkPlanItem || []).filter((i) => i.projectId === p.id).map((i) => [i.id, i]));
      const list = (include === "all" ? all : pendingDecisions(all, rows, work)).map((d) => show(d, stateOf(d, rows, work), applyPlan(d, items.get(d.itemId))));
      return json({ project: projectRef(p), sendToLinkmap: on, count: list.length, decisions: list });
    }),
  );

  server.registerTool(
    "apply_linkmap_decision",
    {
      title: "Act on one LinkMap decision",
      description:
        "Write (dryRun: true first, show the user, then run it only on their yes). One decision from linkmap_decisions: 'add' puts it in the client's Work Plan (one work item with the reason, evidence pages, page and keyword, marked from LinkMap; adding twice adds nothing); 'apply' (suggestions that map to a field) sets the planned link's anchor text / anchor type / target page and the same on its kit, after the kit's checks; any hard block, a link already ordered or later, or a kit already sent refuses it, and nothing is written; 'dismiss' hides it for good. An out-of-date result can't be added or applied. Suggestions are estimates.",
      inputSchema: { project: PROJECT, id: z.string().describe("The decision id from linkmap_decisions, or a site plan page's id from linkmap_site_plan (starts with siteplan|): 'add' approves it (one Work Plan item), 'dismiss' rejects it."), action: z.enum(["add", "apply", "dismiss"]), choice: z.string().max(2000).optional().describe("A page-role decision only: the page the OWNER chose to rank (one of its options). Ask the user; never pick it yourself."), acknowledgeRisk: z.boolean().optional().describe("Site plan pages only: true, after the owner has seen why it is red (clicks or backlinks to lose), to approve a red page."), dryRun: DRY_RUN },
    },
    guarded(async ({ project, id, action, choice, acknowledgeRisk, dryRun }) => {
      const p = await resolveProject(project);
      if (id.startsWith("siteplan|")) return applySitePlanDecision({ p, id, action, dryRun, acknowledgeRisk });
      const { all } = await loadDecisions(p);
      const d = all.find((x) => x.key === id);
      if (!d) throw new Error(`No current LinkMap decision with id ${id} for ${p.name}. List them with linkmap_decisions (a re-score can retire one).`);
      if (d.ownerOnly) throw new Error("This is an owner-only decision (a Google Business Profile change): only the owner adds it to the Work Plan or dismisses it, in the app. Nothing was written.");
      const c = clock();
      const decided = (t) => stateOf(d, (t.lmDecision || []).filter((r) => r.projectId === p.id), (t.workItem || []).filter((w) => w.projectId === p.id));

      if (action === "dismiss") {
        const out = await writeTables(
          ["lmDecision"],
          (t) => ({ ops: [{ op: "insert", table: "lmDecision", row: { id: decisionRowId(p.id, d.key), projectId: p.id, key: d.key, state: "dismissed", at: c.now, by: CLAUDE } }] }),
          { dryRun },
        );
        return json({ project: projectRef(p), ...writeReport(out.changes[0]?.status === "exists" ? "Already decided." : dryRun ? "Would dismiss it." : "Dismissed: it stays hidden.", out) });
      }

      // Already decided: say so first (an applied suggestion's result goes out of date by its own change).
      {
        const pre = decided((await readTables(["workItem", "lmDecision"])).tables).state;
        if (pre === "dismissed" || pre === "applied") throw new Error(`This was already ${pre}${pre === "dismissed" ? "; it stays hidden" : ""}. Nothing was written.`);
      }

      if (d.stale) throw new Error("This result is out of date: the record changed since LinkMap scored it. Ask for a fresh score (request_linkmap_score) first.");

      if (action === "add") {
        await assertWorkAllowed(p, [workInputOf(d, {}, { choice }).kind]); // tracking first: site, Business Profile and link work is locked, a technical fix is not
        const need = addProblem(d, choice);
        if (need) throw new Error(`${need} Nothing was written.`);
        const out = await writeTables(
          ["workItem", "lmDecision", "linkPlanItem"],
          (t) => {
            const st = decided(t);
            if (st.state === "dismissed") throw new Error("This was dismissed; it stays hidden. Nothing was written.");
            if (st.state === "applied") throw new Error("This was already applied to the planned link. Nothing was written.");
            if (st.state === "added") return { ops: [] , result: { workItemId: st.workItemId } };
            const item = (t.linkPlanItem || []).find((i) => i.id === d.itemId);
            const input = workInputOf(d, { pageUrl: item?.targetPage }, { choice });
            const row = buildWorkItem({ ...input, projectId: p.id, createdBy: CLAUDE }, workItemIdOf(p.id, d.key), c);
            return { ops: [{ op: "insert", table: "workItem", row }] };
          },
          { dryRun },
        );
        const ch = out.changes[0];
        if (!ch && decided((await readTables(["workItem", "lmDecision"])).tables).coveredBy) return json({ project: projectRef(p), summary: "The site plan's redirect for this address already covers it: one redirect, one work item. Nothing was written." });
        return json({ project: projectRef(p), ...writeReport(!ch ? "Already in the Work Plan." : ch.status === "exists" ? "Already in the Work Plan." : dryRun ? "Would add 1 work item." : "Added 1 work item to the Work Plan.", out), item: ch?.after ? { id: ch.after.id, title: ch.after.title, kind: ch.after.kind, page: ch.after.subjectValue ?? null, keyword: ch.after.keyword ?? null, reason: ch.after.reason ?? null, evidenceUrls: ch.after.evidenceUrls ?? [], source: ch.after.source } : null });
      }

      // apply
      if (d.kind !== "suggestion" || !d.apply.length) throw new Error("This one doesn't map to a kit or Link Plan field. Add it to the Work Plan instead.");
      const names = ["linkPlanItem", "placementKit", "placementVersion", "authorProfile", "prRelease", "linkVendor", "lmDecision", "workItem"];
      const { tables: t0 } = await readTables(names);
      const item0 = (t0.linkPlanItem || []).find((i) => i.id === d.itemId && i.projectId === p.id);
      if (!item0) throw new Error(`The planned link ${d.itemId} no longer exists.`);
      if (BOUGHT.has(item0.status)) throw new Error(`This link is already ${item0.status}: what was ordered is a record, so a suggestion isn't applied to it. Add it to the Work Plan instead.`);
      const kit0 = (t0.placementKit || []).find((k) => k.linkPlanItemId === item0.id);
      if (kit0?.status === "sent") throw new Error("This link's kit has already been sent to the vendor. What was sent is a record: add the suggestion to the Work Plan instead.");
      if (!d.current) throw new Error("Can't tell whether the link changed since LinkMap scored it (no record of what was scored). Ask for a fresh score (request_linkmap_score) first; it can still be added to the Work Plan.");
      for (const c of d.apply) {
        const bad = valueProblem(c.field, c.value, projectDomain(p) ?? undefined);
        if (bad) throw new Error(`${bad} Nothing was written.`);
      }
      const plan = applyPlan(d, item0);
      if (!plan.length) throw new Error("It already says that: nothing would change.");
      const projects = (await readTables(["project"])).tables.project || [];
      const itemPatch = Object.fromEntries(plan.map((x) => [x.field, x.to]));
      const kitPatch = Object.fromEntries(plan.map((x) => [x.field === "targetPage" ? "targetUrl" : x.field, x.to]));
      const ctx = kit0 ? await checkContext(p, patchKit(kit0, kitPatch, c.now, CLAUDE), { ...item0, ...itemPatch }) : null;
      let checks = null;
      const out = await writeTables(
        names,
        (t) => {
          const st = decided(t).state;
          if (st === "dismissed" || st === "applied") throw new Error(`This was already ${st}${st === "dismissed" ? "; it stays hidden" : ""}. Nothing was written.`);
          const item = (t.linkPlanItem || []).find((i) => i.id === item0.id);
          if (!item || BOUGHT.has(item.status)) throw new Error("The planned link changed while this was prepared. Nothing was written; look again.");
          const nextItem = { ...item, ...itemPatch, updatedBy: CLAUDE, updatedAt: c.now };
          const ops = [];
          const kit = (t.placementKit || []).find((k) => k.linkPlanItemId === item.id);
          if (kit) {
            if (kit.status === "sent") throw new Error("The kit was sent while this was prepared. Nothing was written.");
            let next = patchKit(kit, kitPatch, c.now, CLAUDE);
            const res = runChecks({ p, kit: next, t: { ...t, linkPlanItem: (t.linkPlanItem || []).map((i) => (i.id === item.id ? nextItem : i)) }, projects, ctx });
            checks = res;
            if (storageBlocks(res).length) assertNoBlocks(res, "save this kit");
            next = withChecks(next, res, c.now);
            ops.push({ op: "put", table: "placementKit", row: next });
          }
          ops.push({ op: "put", table: "linkPlanItem", row: nextItem });
          ops.push({ op: "insert", table: "lmDecision", row: { id: decisionRowId(p.id, d.key), projectId: p.id, key: d.key, state: "applied", at: c.now, by: CLAUDE } });
          return { ops };
        },
        { dryRun },
      );
      return json({
        project: projectRef(p),
        ...writeReport(dryRun ? "Would change the planned link and its kit as listed." : "Applied to the planned link and its kit.", out),
        changes: plan.map((x) => ({ field: x.field, from: x.from || null, to: x.to })),
        kit: kit0 ? "also changed (checks re-run; a ready kit goes back to draft)" : "none: this link has no kit yet",
        ...(checks ? { warnings: (checks.findings ?? []).filter((f) => f.level === "warning").map((f) => f.message) } : {}),
      });
    }),
  );
}
