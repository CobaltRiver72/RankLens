import {checkPackageLink} from '@/lib/packages/client';
// Reads and writes for the link plan in the app. The shape and rules are in
// model.ts (shared with the MCP); this is only the Dexie side. Nothing here
// deletes: a planned link that is not going ahead is "cancelled".

import { assertUnlocked } from "@/lib/onboarding/lockCache";
import { db, uid } from "@/lib/db";
import { linkBudgetId, linkPlanItemId, type LinkPlanItem, type LinkPlanStatus, type PlanAnchorType, type PlannedPlacement } from "./model";
import { vendorPriceFill } from "./fromVendor";
import { hasOwnListing, listingTargetUrl, matchOwnListing, ownListingOf, parseListingUrl, pointsToOf, type PointsTo } from "./gbpListing";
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

/**
 * The target of a link by what it points to: a Google listing link aims at the client's own saved listing (Client → Location), so it needs one saved and,
 * when an address is given, that address must be that listing; a website link or a link to both needs the website page.
 */
export async function targetFor(projectId: string, pointsTo: PointsTo, given?: string): Promise<string> {
  if (pointsTo === "website") {
    if (!given?.trim()) throw new Error("Pick the website page this link points to.");
    return given.trim();
  }
  if (pointsTo === "both" && !given?.trim()) throw new Error("Pick the website page this link points to as well.");
  const project = await db.project.get(projectId);
  const own = ownListingOf(project);
  if (!hasOwnListing(own)) throw new Error("This client has no Google listing saved: add its Maps link (or confirm its shop pin) in Client → Location first.");
  if (pointsTo === "both") return given!.trim();
  if (given?.trim()) {
    const g = parseListingUrl(given);
    if (!g.isListing) throw new Error("That is not a Google listing address.");
    if (!g.needsResolve && !matchOwnListing(g.ids, own.ids)) throw new Error("That Google listing is not this client's own saved listing.");
  }
  return listingTargetUrl(own)!;
}

export async function updateLinkPlanItem(id: string, patch: Partial<LinkPlanItem>): Promise<void> {
  const previous=await db.linkPlanItem.get(id);
  if(!previous)return;
  // Moving to another month, or to another work item: a real month, and a work item of this client's (null/undefined unlinks).
  if(patch.month!==undefined&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(patch.month))throw Error("A month looks like 2026-11.");
  if(patch.workItemId){const w=await db.workItem.get(patch.workItemId);if(!w||w.projectId!==previous.projectId)throw Error("That work item is not one of this client's.");}
  // What it points to: a listing link's target is the client's own saved listing.
  if(patch.pointsTo!==undefined&&patch.pointsTo!==pointsToOf(previous)||(patch.targetPage&&pointsToOf({...previous,...patch})!=="website")){
    const next=pointsToOf({...previous,...patch});
    if(pointsToOf(previous)==="listing"&&next!=="listing"&&!patch.targetPage)throw Error("This link pointed to the Google listing: pick the website page it should point to now.");
    patch={...patch,targetPage:await targetFor(previous.projectId,next,next==="listing"?patch.targetPage:patch.targetPage??previous.targetPage)};
  }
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
  /** What the link points to: a website page, the client's own Google listing, or both (FIX 16). Required: the form's first choice. */
  pointsTo: PointsTo;
  /** The website page (website, both). Leave out for a Google listing link: it is the client's saved listing. */
  targetPage?: string;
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
  const targetPage = await targetFor(input.projectId, input.pointsTo, input.targetPage);
  const vendor = input.vendorDomain
    ? await db.linkVendor.where("domain").equals(input.vendorDomain.trim().toLowerCase()).first().catch(() => undefined)
    : undefined;
  const fill = vendorPriceFill(vendor, { price: input.price, currency: input.currency });
  const item: LinkPlanItem = {
    id: linkPlanItemId(input.projectId, input.dedupeKey, uid),
    projectId: input.projectId,
    month: input.month,
    pointsTo: input.pointsTo,
    targetPage,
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
