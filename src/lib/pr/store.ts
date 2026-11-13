import {campaignMonthOf} from './campaignMonth';
import {reconcileEvidence} from '../report/evidence';
import {dayInZone} from '../ui/format';
// The app's side of the monthly PR: Dexie reads and writes, with the rules in
// release.ts / syndicationRows.ts (shared with the MCP) and the hard rules
// checked here first so a refusal is plain (the server enforces them too).
// Nothing is deleted. The browser cannot fetch other sites, so placements
// added here are recorded UNCHECKED; Claude's add_syndication_urls checks them.
import { db, uid } from "@/lib/db";
import type { PrRelease } from "@/lib/placement/types";
import { prViolations } from "@/lib/placement/guards";
import { normalizeRichPatch } from "./richCopy";
import { advanceStatus, applyPrPatch, approveRelease, factCheckFrom, nextVersion, releasesOfMonth, supersededBy, type FactCheck, type PrPatch } from "./release";
import { regroup, syndicationId, uncheckedRow, type SyndicationRecord } from "./syndicationRows";
import { parseUrlList } from "./syndication";

const ACTOR = "operator";

function assertAllowed(r: PrRelease) {
  const v = prViolations(r);
  if (v.length) throw new Error(v.map((x) => x.message).join(" "));
}

async function get(id: string): Promise<PrRelease> {
  const r = await db.prRelease.get(id);
  if (!r) throw new Error("That release is gone.");
  return r;
}

/** A new month's release, or the next version when the latest is locked. A month with a draft edits it instead. */
export async function createRelease(projectId: string, month: string, rawFields: PrPatch): Promise<string> {
  const fields = normalizeRichPatch(null, rawFields);
  return db.transaction("rw", db.prRelease, async () => {
    const versions = releasesOfMonth(await db.prRelease.where("projectId").equals(projectId).toArray(), projectId, month);
    const latest = versions[versions.length - 1];
    const now = Date.now();
    let row: PrRelease;
    if (!latest) {
      if (!fields.headline?.trim() || !fields.body?.trim()) throw new Error("A release needs a headline and a body.");
      row = {
        id: uid(),
        projectId,
        month,
        version: 1,
        status: "draft",
        headline: fields.headline.trim(),
        body: fields.body,
        ...(fields.bodyHtml ? { bodyHtml: fields.bodyHtml } : {}),
        ...(fields.targetKeyword ? { targetKeyword: fields.targetKeyword } : {}),
        ...(fields.focusService ? { focusService: fields.focusService } : {}),
        ...(fields.focusCity ? { focusCity: fields.focusCity } : {}),
        subheadline: fields.subheadline,
        dateline: fields.dateline,
        boilerplate: fields.boilerplate,
        contact: fields.contact,
        links: fields.links ?? [],
        images: fields.images ?? [],
        ...(fields.distribution ? { distribution: fields.distribution } : {}),
        createdBy: ACTOR,
        updatedBy: ACTOR,
        createdAt: now,
        updatedAt: now,
      };
    } else if (latest.status === "draft") {
      throw new Error(`${month} already has a draft (version ${latest.version}): edit that one.`);
    } else {
      row = nextVersion(latest, latest.version, fields, { id: uid() }, now, ACTOR);
    }
    assertAllowed(row);
    await db.prRelease.put(row);
    return row.id;
  });
}

export async function saveRelease(id: string, patch: PrPatch): Promise<void> {
  const next = applyPrPatch(await get(id), patch, Date.now(), ACTOR);
  assertAllowed(next);
  await db.prRelease.put(next);
}

export async function recordFactCheck(id: string, facts: FactCheck["facts"]): Promise<void> {
  if (!facts.length) throw new Error("Add at least one fact.");
  await saveRelease(id, { factCheck: factCheckFrom(facts, Date.now()) });
}

/** Approve: the copy locks, earlier unsent versions are superseded. `approvedBy` is the person approving. */
export async function approve(id: string, approvedBy: string): Promise<void> {
  if (!approvedBy.trim()) throw new Error("Say who approved it.");
  await db.transaction("rw", db.prRelease, db.workItem, db.syndication, async () => {
    const cur = await get(id);
    const now = Date.now();
    const work=await db.workItem.where('projectId').equals(cur.projectId).toArray();
    const approved = {...approveRelease(cur, approvedBy, now, ACTOR, { via: "app" }),campaignMonth:campaignMonthOf(cur,work)};
    const old = supersededBy(await db.prRelease.where("projectId").equals(cur.projectId).toArray(), approved, now, ACTOR);
    await db.prRelease.bulkPut([approved, ...old]);
    const puts=reconcileEvidence({projectId:cur.projectId,work,linkPlan:[],prReleases:[approved],syndication:await db.syndication.where('projectId').equals(cur.projectId).toArray(),gbp:null,redirects:{},clock:{now,today:dayInZone(now),month:dayInZone(now).slice(0,7)}}).puts;
    if(puts.length)await db.workItem.bulkPut(puts);
  });
}

export async function markStatus(id: string, to: "sent" | "published"): Promise<void> {
  await db.prRelease.put(advanceStatus(await get(id), to, Date.now(), ACTOR, { via: "app" }));
}

/** Record placements UNCHECKED. A partner is the release's service unless organic. Existing URLs are left alone. */
export async function addPlacements(release: PrRelease, text: string, o: { organic?: boolean; partner?: string; publishedAt?: string }): Promise<{ added: number; existing: number; rejected: string[]; noPartner: boolean }> {
  if (release.status === "draft" || release.status === "superseded") throw new Error(`Version ${release.version} is ${release.status}: placements attach to an approved, sent or published release.`);
  const { urls, rejected } = parseUrlList(text);
  if (!urls.length) throw new Error("No usable URLs.");
  const now = Date.now();
  const partner = o.organic ? undefined : o.partner?.trim() || release.distribution?.service;
  const when = o.publishedAt ? Date.parse(`${o.publishedAt}T12:00:00Z`) : undefined;
  return db.transaction("rw", db.syndication, db.prRelease, async () => {
    // Network groups are the month's, across its release versions: the report groups the same way.
    const monthReleases = releasesOfMonth(await db.prRelease.where("projectId").equals(release.projectId).toArray(), release.projectId, release.month);
    const ids = monthReleases.map((r) => r.id);
    const monthRows = ((await db.syndication.where("projectId").equals(release.projectId).toArray()) as SyndicationRecord[]).filter((r) => ids.includes(r.prReleaseId));
    const have = new Map(monthRows.map((r) => [r.id, r]));
    let added = 0;
    for (const url of urls) {
      const id = syndicationId(release.id, url);
      if (have.has(id)) continue;
      const row = uncheckedRow(url, { projectId: release.projectId, prReleaseId: release.id, actor: ACTOR, now, distributionPartner: partner, organic: o.organic, publishedAt: when });
      have.set(id, row);
      await db.syndication.put(row);
      added++;
    }
    await db.syndication.bulkPut(regroup([...have.values()], now, ACTOR));
    return { added, existing: urls.length - added, rejected: rejected.map((r) => r.text), noPartner: !partner && !o.organic };
  });
}
