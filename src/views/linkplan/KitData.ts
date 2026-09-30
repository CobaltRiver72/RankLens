// The app's side of the placement kit: reads what the checks need from the
// browser database and writes kits and author profiles back. The rules and the
// builders are in lib/placement (shared with the MCP and the server); nothing
// here decides anything. Nothing is deleted: an author is archived, a kit moves
// on in status.

import { db, type LinkPlanItem } from "@/lib/db";
import { fileUrl, uploadFile } from "@/lib/files/files";
import { projectDomain } from "@/lib/projectDomain";
import { runPlacementChecks, storageBlocks, type ClientFacts, type PlacementCheckInput, type PlacementCheckResult } from "@/lib/placement/checks";
import { authorProfileId, buildAuthorProfile, buildKit, kitId, patchKit, readiness, sentVersionFor, withChecks, type AuthorInput, type KitInput, type KitPatch } from "@/lib/placement/kit";
import type { AuthorProfile, FileRef, PlacementKit } from "@/lib/placement/types";

const OPERATOR = "operator";
/** Statuses from which a link counts as ordered (server/vaultGuards): the kit must be clean before any of these. */
const ORDERED = new Set(["ordered", "live", "verified", "wrong-target", "lost"]);

export { fileUrl, uploadFile };

/** Everything the checks need that lives in tables (the anchor counts come from the backlink hooks). */
export async function loadCheckInput(projectId: string, item: LinkPlanItem, kit: PlacementKit): Promise<Omit<PlacementCheckInput, "anchors">> {
  const [project, profiles, kits, releases, planItems, pages] = await Promise.all([
    db.project.get(projectId),
    db.authorProfile.where("projectId").equals(projectId).toArray(),
    db.placementKit.toArray(),
    db.prRelease.toArray(),
    db.linkPlanItem.toArray(),
    db.sitePage.where("projectId").equals(projectId).toArray(),
  ]);
  const projects = new Map((await db.project.toArray()).map((p) => [p.id, p.name]));
  const plan = new Map(planItems.map((i) => [i.id, i]));
  const client: ClientFacts = {
    domain: project ? (projectDomain(project) ?? undefined) : undefined,
    name: project?.name,
    client: project?.client,
    brandTerms: project?.brandTerms,
    serviceTerms: project?.serviceTerms,
    cities: project?.cities,
    business: project?.business,
    owner: project?.owner,
  };
  return {
    kit,
    profiles,
    planItem: { id: item.id, month: item.month, targetPage: item.targetPage, anchorType: item.anchorType, anchorText: item.anchorText, vendorId: item.vendorId, vendorDomain: item.vendorDomain },
    client,
    knownPages: pages.length ? pages.map((p) => p.url) : undefined,
    others: [
      ...kits.map((k) => {
        const i = plan.get(k.linkPlanItemId);
        return { id: k.id, kind: "kit" as const, projectId: k.projectId, vendorId: i?.vendorId, vendorDomain: i?.vendorDomain, label: `${projects.get(k.projectId) ?? k.projectId}${i?.vendorDomain ? ` / ${i.vendorDomain}` : ""}`, text: k.copyText };
      }),
      ...releases.map((r) => ({ id: r.id, kind: "release" as const, projectId: r.projectId, label: `${projects.get(r.projectId) ?? r.projectId} / ${r.month} v${r.version}`, text: `${r.headline}\n${r.body}` })),
    ],
  };
}

export function check(input: PlacementCheckInput): PlacementCheckResult {
  return runPlacementChecks(input);
}

/** A new kit for a planned link, from what the plan already says. */
export function blankKit(item: LinkPlanItem): PlacementKit {
  return buildKit(
    { projectId: item.projectId, linkPlanItemId: item.id, title: "", copyHtml: "", anchorText: item.anchorText ?? "", anchorType: item.anchorType, targetUrl: item.targetPage },
    Date.now(),
    OPERATOR,
  );
}

export interface SaveOutcome {
  kit?: PlacementKit;
  /** Why it was not saved: the rules the server would refuse. */
  refused?: string[];
}

/**
 * Save a kit (create or edit), with its checks stored. Refuses what the server
 * refuses, so a bad kit never enters the browser database to be retried forever.
 */
export async function saveKit(base: PlacementKit | undefined, input: KitInput, patch: KitPatch, ctx: (kit: PlacementKit) => Promise<PlacementCheckInput>): Promise<SaveOutcome> {
  const now = Date.now();
  const next = base ? patchKit(base, patch, now, OPERATOR) : buildKit(input, now, OPERATOR);
  const res = runPlacementChecks(await ctx(next));
  const blocked = storageBlocks(res);
  if (blocked.length) return { refused: blocked.map((b) => b.message) };
  const saved = withChecks(next, res, now);
  await db.placementKit.put(saved);
  return { kit: saved };
}

/** Mark a kit ready, or sent (which freezes the Sent version). Hard blocks stop both; warnings never do. */
export async function advanceKit(kit: PlacementKit, status: "ready" | "sent", ctx: (kit: PlacementKit) => Promise<PlacementCheckInput>): Promise<{ kit?: PlacementKit; refused?: string[] }> {
  const now = Date.now();
  const res = runPlacementChecks(await ctx(kit));
  const ready = readiness(kit, res);
  if (!ready.ok) return { refused: ready.reasons };
  let next: PlacementKit = withChecks(kit, res, now);
  next = { ...next, status, updatedBy: OPERATOR };
  if (status === "sent") {
    const v = sentVersionFor(next, now, OPERATOR);
    next.sentVersionId = v.id;
    await db.placementVersion.put(v);
  }
  await db.placementKit.put(next);
  return { kit: next };
}

/** Back to draft (after an edit elsewhere, or to rework it). A sent kit is a record and stays sent. */
export async function reopenKit(kit: PlacementKit): Promise<void> {
  if (kit.status === "sent") return;
  await db.placementKit.update(kit.id, { status: "draft", updatedAt: Date.now(), updatedBy: OPERATOR });
}

/**
 * Whether a planned link may move to `status`. Ordering needs a clean kit (the
 * server enforces the same rule on the write); returns the reason it can't.
 */
export async function orderBlockReason(item: LinkPlanItem, status: string): Promise<string | null> {
  if (!ORDERED.has(status) || ORDERED.has(item.status)) return null;
  const kit = await db.placementKit.get(kitId(item.id));
  if (!kit) return null;
  const profiles = await db.authorProfile.where("projectId").equals(item.projectId).toArray();
  const res = runPlacementChecks({ kit, profiles });
  return res.blocks.length ? `Can't order yet: ${res.blocks.map((b) => b.message).join(" ")}` : null;
}

// ---- author profiles ---------------------------------------------------------

export async function saveAuthor(input: AuthorInput, cur?: AuthorProfile): Promise<AuthorProfile> {
  const row = buildAuthorProfile(input, cur, Date.now(), OPERATOR);
  if (!cur) {
    const clash = await db.authorProfile.get(row.id);
    if (clash) throw new Error(`${clash.name} is already saved for this client.`);
  }
  await db.authorProfile.put(row);
  return row;
}

export async function setAuthorArchived(p: AuthorProfile, archived: boolean): Promise<void> {
  await db.authorProfile.update(p.id, { archived: archived || undefined, updatedAt: Date.now(), updatedBy: OPERATOR });
}

export { authorProfileId };
export type { FileRef };
