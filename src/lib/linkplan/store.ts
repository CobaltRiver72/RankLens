import {checkPackageLink} from '@/lib/packages/client';
// Reads and writes for the link plan in the app. The shape and rules are in
// model.ts (shared with the MCP); this is only the Dexie side. Nothing here
// deletes: a planned link that is not going ahead is "cancelled".

import { assertUnlocked } from "@/lib/onboarding/lockCache";
import { db, uid } from "@/lib/db";
import { linkBudgetId, linkPlanItemId, type LinkPlanItem, type LinkPlanStatus, type PlanAnchorType, type PlannedPlacement } from "./model";
import { vendorPriceFill } from "./fromVendor";
import { isoDay, liveAtPatch, linkLiveAnnotation } from "@/lib/placement/results";
import type { Annotation } from "@/lib/db";

export async function setLinkBudget(projectId: string, month: string, amount: number, currency = "USD"): Promise<void> {
  const id = linkBudgetId(projectId, month);
  const now = Date.now();
  const cur = await db.linkBudget.get(id);
  await db.linkBudget.put({
    ...(cur ?? { id, projectId, month, createdAt: now, createdBy: "operator" }),
    amount,
    currency: cur?.currency ?? currency,
    updatedAt: now,
    updatedBy: "operator",
  });
}

export async function updateLinkPlanItem(id: string, patch: Partial<LinkPlanItem>): Promise<void> {
  const previous=await db.linkPlanItem.get(id);
  if(!previous)return;
  const packageBudget=await checkPackageLink({...previous,...patch});
  if(packageBudget.hardBlocked&&(patch.price!==undefined||patch.fees!==undefined||patch.month!==undefined||patch.currency!==undefined||patch.projectId!==undefined||patch.status==='ordered'))throw Error(packageBudget.warnings.join(' '));
  const now = Date.now();
  await db.transaction("rw", db.linkPlanItem, db.annotation, async () => {
    const cur = await db.linkPlanItem.get(id);
    if (!cur) return;
    // Its live date the first time it goes live, and that date on the client's
    // timeline (placement/results.ts) — the same as the MCP's tools do.
    const live = liveAtPatch(cur, { ...cur, ...patch }, isoDay(now));
    await db.linkPlanItem.update(id, { ...patch, ...live, updatedAt: now, updatedBy: "operator" });
    const ann = linkLiveAnnotation({ ...cur, ...patch, ...live }, "operator", now);
    if (ann && !(await db.annotation.get(ann.id))) await db.annotation.put(ann as Annotation);
  });
}

export interface NewPlanInput {
  projectId: string;
  month: string;
  targetPage: string;
  anchorType: PlanAnchorType;
  anchorText?: string;
  /** Where on the page the link is planned to sit (contract §15.2). */
  plannedPlacement?: PlannedPlacement;
  vendorDomain?: string;
  price?: number;
  /** The price's currency (3 letters). Default USD. */
  currency?: string;
  status?: LinkPlanStatus;
  /** Why it is planned (e.g. "What it takes"), kept on the item. */
  notes?: string;
  /** A stable key: the same planned link added twice is added once. */
  dedupeKey?: string;
}

export async function addLinkPlanItem(input: NewPlanInput): Promise<string> {
  // Tracking first: no planned link before the tracking that will measure it (docs/ONBOARDING-PLAN.md). Throws the lock's sentence.
  await assertUnlocked(input.projectId, true);
  const now = Date.now();
  if (input.dedupeKey) {
    const id = linkPlanItemId(input.projectId, input.dedupeKey, uid);
    if (await db.linkPlanItem.get(id)) return id; // already planned: never overwritten
  }
  const vendor = input.vendorDomain
    ? await db.linkVendor.where("domain").equals(input.vendorDomain.trim().toLowerCase()).first().catch(() => undefined)
    : undefined;
  const fill = vendorPriceFill(vendor, { price: input.price, currency: input.currency });
  const item: LinkPlanItem = {
    id: linkPlanItemId(input.projectId, input.dedupeKey, uid),
    projectId: input.projectId,
    month: input.month,
    targetPage: input.targetPage.trim(),
    anchorType: input.anchorType,
    anchorText: input.anchorText?.trim() || undefined,
    ...(input.plannedPlacement ? { plannedPlacement: input.plannedPlacement } : {}),
    vendorId: vendor?.id,
    vendorDomain: input.vendorDomain?.trim().toLowerCase() || undefined,
    price: fill.price,
    // The vendor's price comes in the vendor's currency; a typed price in the one typed with it.
    currency: fill.currency,
    status: input.status ?? "planned",
    ...(input.notes ? { notes: input.notes } : {}),
    createdBy: "operator",
    updatedBy: "operator",
    createdAt: now,
    updatedAt: now,
  };
  const packageBudget=await checkPackageLink(item);
  if(packageBudget.hardBlocked)throw Error(packageBudget.warnings.join(' '));
  await db.linkPlanItem.put(item);
  return item.id;
}
