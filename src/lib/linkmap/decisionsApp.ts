// The app's side of Decisions (lib/linkmap/decisions.ts): reads the client's results, and writes ONLY when called from a click.
// The rules (keys, mapping, the work item) are the shared file's; the MCP applies the same ones.

import { assertWorkUnlocked } from "@/lib/onboarding/lockCache";
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type LinkPlanItem } from "@/lib/db";
import { lmResults } from "@/lib/linkmap/client";
import { addProblem, applyPlan, decisionRowId, decisionsFromResults, stateOf, valueProblem, workInputOf, workItemIdOf, type Decision } from "@/lib/linkmap/decisions";
import { projectDomain } from "@/lib/projectDomain";
import { buildWorkItem } from "@/lib/work/model";
import { monthKey, todayIso } from "@/lib/work/store";
import { loadCheckInput, saveKit } from "@/views/linkplan/KitData";
import { updateLinkPlanItem } from "@/lib/linkplan/store";

const BOUGHT = new Set(["ordered", "live", "verified", "wrong-target", "lost"]);

/** The client's decisions with where each stands; read again every 30 s while on screen (LinkMap works in the background). */
export function useDecisions(projectId: string) {
  const [all, setAll] = React.useState<Decision[]>([]);
  const [on, setOn] = React.useState<boolean | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const domain = project ? (projectDomain(project) ?? undefined) : undefined;
  const rows = useLiveQuery(() => db.lmDecision.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const items = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const load = React.useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([lmResults<unknown>(projectId, "score_placement"), lmResults<unknown>(projectId, "score_page"), lmResults<unknown>(projectId, "gbp_decide")]);
      setAll(decisionsFromResults(projectId, [...a.results, ...b.results, ...c.results], { domain }));
      setOn(a.on);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId, domain]);
  React.useEffect(() => {
    setAll([]);
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);
  const itemById = React.useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const states = React.useMemo(() => all.map((d) => ({ d, ...stateOf(d, rows, work), plan: applyPlan(d, itemById.get(d.itemId ?? "")) })), [all, rows, work, itemById]);
  return { states, on, error, reload: load, itemById };
}

/**
 * Add to the Work Plan: one item, the same id and dedupe key whoever adds it, so twice adds nothing. A page-role card needs the owner's
 * `choice` (one of its pages); a backlink-redirect the site plan already covers adds nothing (one redirect, one work item).
 */
export async function addDecisionToWorkPlan(d: Decision, item?: Pick<LinkPlanItem, "targetPage">, choice?: string): Promise<{ added: boolean; id: string }> {
  if (d.stale) throw new Error("This was scored on content that has since changed. Score it again first.");
  const need = addProblem(d, choice);
  if (need) throw new Error(need);
  const id = workItemIdOf(d.projectId, d.key);
  const work = await db.workItem.where("projectId").equals(d.projectId).toArray();
  const existing = work.find((w) => w.dedupeKey === d.key);
  if (existing) return { added: false, id: existing.id };
  const rows = await db.lmDecision.where("projectId").equals(d.projectId).toArray();
  const st = stateOf(d, rows, work);
  if (st.coveredBy === "site-plan") return { added: false, id: st.workItemId ?? "" };
  if (await db.lmDecision.get(decisionRowId(d.projectId, d.key))) throw new Error("This was dismissed or applied already.");
  const input = workInputOf(d, { pageUrl: item?.targetPage }, { choice });
  await assertWorkUnlocked(d.projectId, [input.kind]); // tracking first
  const row = buildWorkItem({ ...input, projectId: d.projectId }, id, { now: Date.now(), today: todayIso(), month: monthKey(new Date()) });
  await db.workItem.put(row);
  return { added: true, id };
}

export async function dismissDecision(d: Decision): Promise<void> {
  const id = decisionRowId(d.projectId, d.key);
  if (await db.lmDecision.get(id)) return;
  await db.lmDecision.put({ id, projectId: d.projectId, key: d.key, state: "dismissed", at: Date.now(), by: "operator" });
}

/** Why a suggestion can't be applied right now, or null. Same rules as the MCP's apply. */
export function applyBlock(d: Decision, item: LinkPlanItem | undefined, kitSent: boolean, domain?: string): string | null {
  if (d.kind !== "suggestion" || !d.apply.length) return "This one doesn't map to a field. Add it to the Work Plan instead.";
  if (!item) return "The planned link no longer exists.";
  if (BOUGHT.has(item.status)) return `This link is already ${item.status}: what was ordered is a record. Add it to the Work Plan instead.`;
  if (kitSent) return "This link's kit was already sent to the vendor: what was sent is a record. Add it to the Work Plan instead.";
  if (d.stale) return "Out of date: the link changed since it was scored. Score it again first.";
  if (!d.current) return "Can't tell whether the link changed since it was scored (no record of what was scored). Score it again first.";
  for (const c of d.apply) {
    const bad = valueProblem(c.field, c.value, domain);
    if (bad) return bad;
  }
  if (!applyPlan(d, item).length) return "It already says that: nothing would change.";
  return null;
}

/** Apply to the planned link and its kit (after the kit's own checks: a hard block refuses the whole thing). */
export async function applyDecision(d: Decision): Promise<{ refused?: string[] }> {
  const item = d.itemId ? await db.linkPlanItem.get(d.itemId) : undefined;
  const kit = item ? await db.placementKit.where("linkPlanItemId").equals(item.id).first() : undefined;
  const project = await db.project.get(d.projectId);
  const block = applyBlock(d, item, kit?.status === "sent", project ? (projectDomain(project) ?? undefined) : undefined);
  if (block) return { refused: [block] };
  if (await db.lmDecision.get(decisionRowId(d.projectId, d.key))) return { refused: ["This was dismissed or applied already."] };
  const plan = applyPlan(d, item);
  const itemPatch = Object.fromEntries(plan.map((p) => [p.field, p.to])) as Partial<LinkPlanItem>;
  if (kit && item) {
    const kitPatch = Object.fromEntries(plan.map((p) => [p.field === "targetPage" ? "targetUrl" : p.field, p.to]));
    const merged = { ...item, ...itemPatch } as LinkPlanItem;
    const out = await saveKit(kit, {} as never, kitPatch, async (k) => ({ ...(await loadCheckInput(item.projectId, merged, k)), kit: k }));
    if (out.refused?.length) return { refused: out.refused };
  }
  await updateLinkPlanItem(item!.id, itemPatch);
  await db.lmDecision.put({ id: decisionRowId(d.projectId, d.key), projectId: d.projectId, key: d.key, state: "applied", at: Date.now(), by: "operator" });
  return {};
}
