// The site plan (docs/LINKMAP-API-CONTRACT.md §10): LinkMap's plan to keep, improve, merge or delete-with-301 a set of pages.
//   linkmap_site_plan   READ. The plan as the owner sees it: one card per page with the action, the target, the reason, LinkMap's evidence, the links
//                       to change, RankLens's own red check, and where it stands (pending / approved / rejected / done / verified). Plus the redirect
//                       list to copy. Approve and reject go through apply_linkmap_decision (the id is the card's `id`).
// (Asking for a plan: request_linkmap_score, kind site_plan.) RankLens never edits a site: an approved page becomes a Work Plan item.
import { z } from "zod";
import { approveBlock, decisionRow, decisionRowIdOf, workInputOf, workItemIdOf } from "../../src/lib/siteplan/plan.ts";
import { foldKey } from "../../src/lib/gsc/pageWindows.ts";
import { buildWorkItem } from "../../src/lib/work/model.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { assertWorkAllowed } from "../onboardingLock.mjs";
import { PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { lm, q } from "./linkmap.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

export const cardOut = (c) => ({
  id: c.key,
  page: c.url,
  action: c.action,
  ...(c.target ? { target: c.target } : {}),
  reason: c.reason,
  state: c.state,
  ...(c.changedSince ? { changedSince: `the plan changed after you ${c.changedSince} it: asking again` } : {}),
  ...(c.workItemId ? { workItemId: c.workItemId } : {}),
  red: c.risk.red,
  ...(c.risk.red ? { redReasons: c.risk.reasons } : {}),
  ...(c.warnings.length ? { warnings: c.warnings } : {}),
  evidence: c.evidence,
  inlinksToFix: c.inlinksToFix,
  estimate: c.estimate,
  ...(c.observation ? { linkmapCrawl: { state: c.observation.state, crawled: iso(c.observation.crawledAt), ...(c.observation.warning ? { warning: "LinkMap's crawl no longer sees this change; nothing was reopened. Tell the owner." } : {}) } } : {}),
  ...(c.verification ? { redirectCheck: { verdict: c.verification.verdict, detail: c.verification.detail, checked: iso(c.verification.checkedAt) } } : {}),
  scored: iso(c.scoredAt),
});

export async function loadSitePlan(p) {
  return lm("GET", `site-plan?client=${q(p.id)}`);
}

/** The score_page changes LinkMap has for a page (an `improve` item links to them). */
async function scoreChangesFor(p, urlKey) {
  try {
    const r = await lm("GET", `results?client=${q(p.id)}&kind=score_page`);
    const out = [];
    for (const res of r.results) {
      const page = res.payload?.page ?? `https://${res.subjectKey.split("|")[2] ?? ""}`;
      if (foldKey(page) !== urlKey) continue;
      for (const c of res.payload?.changes ?? []) if (c?.what) out.push({ what: String(c.what), why: c.why ? String(c.why) : undefined });
    }
    return out;
  } catch {
    return [];
  }
}

/** Approve or reject one card. Returns the tool's JSON. Called by apply_linkmap_decision for ids that start with "siteplan|". */
export async function applySitePlanDecision({ p, id, action, dryRun, acknowledgeRisk }) {
  if (action === "apply") throw new Error("A site plan page is approved with action 'add' (it becomes a Work Plan item) or rejected with 'dismiss'. Nothing is applied to a site.");
  const view = await loadSitePlan(p);
  const card = view.cards.find((c) => c.key === id);
  if (!card) throw new Error(`No current site plan page with id ${id} for ${p.name}. List them with linkmap_site_plan (a newer plan can retire one).`);
  const c = clock();
  if (action === "add") {
    await assertWorkAllowed(p, [workInputOf(card, []).kind]); // tracking first: an approved page becomes site work (a redirect, a technical fix, stays open)
    if (["approved", "done", "verified"].includes(card.state)) return json({ project: projectRef(p), wrote: false, summary: `Already approved (${card.state}).`, card: cardOut(card) });
    const block = approveBlock(card, !!acknowledgeRisk);
    if (block) {
      return json({ project: projectRef(p), wrote: false, ...(block.code === "red" && dryRun ? { dryRun: true } : {}), refused: block.code, summary: `${block.message}${block.code === "red" ? " Show the user the red reasons and, only on their explicit yes, pass acknowledgeRisk: true." : ""}`, card: cardOut(card) });
    }
    const changes = card.action === "improve" ? await scoreChangesFor(p, card.urlKey) : [];
    const out = await writeTables(
      ["workItem", "lmDecision"],
      (t) => {
        const existing = (t.workItem || []).find((w) => w.projectId === p.id && w.dedupeKey === card.key);
        const input = workInputOf(card, changes);
        const row = buildWorkItem({ ...input, projectId: p.id, createdBy: CLAUDE, status: existing ? (existing.status === "dropped" ? "planned" : existing.status) : "planned" }, existing?.id ?? workItemIdOf(p.id, card.key), c);
        const ops = [{ op: "put", table: "workItem", row: existing ? { ...existing, ...row, createdAt: existing.createdAt, createdBy: existing.createdBy, doneOn: existing.doneOn, status: row.status } : row }];
        ops.push({ op: "put", table: "lmDecision", row: decisionRow(p.id, card, "approved", CLAUDE, c.now) });
        return { ops };
      },
      { dryRun },
    );
    return json({ project: projectRef(p), ...writeReport(dryRun ? "Would approve it and add one Work Plan item." : "Approved: one Work Plan item.", out), card: cardOut({ ...card, state: "approved" }) });
  }
  // dismiss = reject
  if (card.state === "done" || card.state === "verified") throw new Error("The work for this page is already done, so it can't be rejected here.");
  const out = await writeTables(
    ["workItem", "lmDecision"],
    (t) => {
      const ops = [{ op: "put", table: "lmDecision", row: decisionRow(p.id, card, "rejected", CLAUDE, c.now) }];
      const w = (t.workItem || []).find((x) => x.projectId === p.id && x.dedupeKey === card.key);
      if (w && (w.status === "planned" || w.status === "doing")) ops.push({ op: "put", table: "workItem", row: { ...w, status: "dropped", updatedAt: c.now, updatedBy: CLAUDE } });
      return { ops };
    },
    { dryRun },
  );
  return json({ project: projectRef(p), ...writeReport(dryRun ? "Would reject it (a Work Plan item already added is dropped, never deleted)." : "Rejected: it stays hidden unless the plan changes.", out), card: cardOut({ ...card, state: "rejected" }) });
}

export function registerSitePlanTools(server) {
  server.registerTool(
    "linkmap_site_plan",
    {
      title: "LinkMap's site plan: which pages to keep, improve, merge or delete with a 301",
      description:
        "Read-only. The newest plan(s) LinkMap posted for the client, one card per page: the action (keep | improve | merge | delete_301), the target page, the reason, LinkMap's evidence (an estimate), the internal links to change (`inlinksToFix`), RankLens's OWN red check (`red`: the page has at least one non-spam referring domain, or 10+ clicks in the stored Search Console history, or RankLens can't tell), and where it stands: pending, approved, rejected, done (its Work Plan item is done) or verified (a live check found one 301 to the target answering 200). `redirectList` is one line per approved 301 (`from → to`) for whoever makes the redirects. Approve (action 'add') or reject (action 'dismiss') a page with apply_linkmap_decision, dryRun first and only on the owner's yes; a red page also needs acknowledgeRisk: true after the owner has seen why. Nothing here changes a site.",
      inputSchema: { project: PROJECT, include: z.enum(["actionable", "all"]).optional().describe("actionable (default): not 'keep'; all: every page.") },
    },
    guarded(async ({ project, include }) => {
      const p = await resolveProject(project);
      const v = await loadSitePlan(p);
      const cards = (include === "all" ? v.cards : v.cards.filter((c) => c.action !== "keep")).map(cardOut);
      return json({
        project: projectRef(p),
        sendToLinkmap: v.on,
        plans: v.plans.map((x) => ({ scored: iso(x.scoredAt), pages: x.pages, estimate: x.estimate })),
        waiting: v.pending,
        counts: v.cards.reduce((n, c) => ({ ...n, [c.state]: (n[c.state] ?? 0) + 1 }), {}),
        ...(v.cards.length ? {} : { note: v.on ? "No site plan yet. Ask for one with request_linkmap_score (kind site_plan)." : "Send to LinkMap is off for this client (the owner's switch in the app), so no plan can be requested." }),
        pages: cards,
        redirectList: v.redirectLines,
        estimateNote: "LinkMap's numbers are an estimate; the red check uses RankLens's own Search Console and backlink data.",
      });
    }),
  );
}
