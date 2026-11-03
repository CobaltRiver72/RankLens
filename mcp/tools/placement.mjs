// Round 7 (Session B): placement kits and the client's author profiles.
//
// A kit is everything that goes out for one planned link: the article, the link,
// the images and the author. The pre-order checks (src/lib/placement/checks.ts,
// the same module the app runs) are stored with it. Warnings are shown and never
// stop an order; three rules are hard blocks, and the server refuses them on
// every write as well (server/vaultGuards.mjs): the agency's name anywhere in
// what goes out, an author who isn't one of the client's saved profiles, and
// "disavow".
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { networkOf, pageId, runPlacementChecks, checksSummary, storageBlocks } from "../../src/lib/placement/checks.ts";
import { BLOCKS, EDITS, applyBlocks, applyChanges, copyView, knownFiles } from "./richBlocks.mjs";
import { kitExtraLinks, mergeImages } from "../../src/lib/pr/richCopy.ts";
import { authorProfileId, buildAuthorProfile, buildKit, copyBoth, kitId, patchKit, pickableProfiles, placementPeers, planPressure, readiness, sentVersionFor, withChecks } from "../../src/lib/placement/kit.ts";
import { profileViolations } from "../../src/lib/placement/guards.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { loadFromVault } from "../vaultSource.mjs";
import { anchorClassifier, linksWithQuarantine } from "../anchors.mjs";
import { uploadFile } from "../filesSource.mjs";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { assertTrackingReady } from "../onboardingLock.mjs";
import { DEDUPE, DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const ANCHOR_TYPE = z.enum(["branded", "partial", "exact", "naked", "generic"]);

const FILE_REF = z
  .object({ key: z.string(), sha256: z.string(), contentType: z.string(), size: z.number(), createdAt: z.number(), name: z.string().optional() })
  .describe("A file already in the store (the ref from an earlier upload).");

const IMAGE = z.object({
  path: z.string().optional().describe("A local image file (png, jpeg, webp, gif; ≤ 10 MB) to store in the file store. Or pass `file`."),
  file: FILE_REF.optional(),
  alt: z.string().min(1).max(500).describe("Alt text. Never contains the agency's name."),
  caption: z.string().max(500).optional(),
  source: z.string().max(500).optional(),
  license: z.string().max(200).optional(),
});

const EXTRA_LINK = z.object({ url: z.string().max(2000), anchor: z.string().max(300), rel: z.string().max(100).optional() });

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

// --- views ---------------------------------------------------------------------

export function showCheck(res) {
  return {
    summary: checksSummary(res),
    canOrder: res.canOrder,
    blocks: res.blocks,
    warnings: res.warnings,
    passed: res.passed,
    notChecked: res.notChecked,
  };
}

export const showKit = (k) => ({
  id: k.id,
  linkPlanItemId: k.linkPlanItemId,
  status: k.status,
  title: k.title,
  wordCount: k.wordCount,
  link: k.link,
  extraLinks: k.extraLinks ?? [],
  authorProfileId: k.authorProfileId ?? null,
  byline: k.byline ?? null,
  images: (k.images ?? []).map((i) => ({ sha256: i.file.sha256, alt: i.alt, caption: i.caption ?? null, source: i.source ?? null, license: i.license ?? null, size: i.size ?? null, align: i.align ?? null, featured: !!i.featured })),
  metaTitle: k.metaTitle ?? null,
  metaDescription: k.metaDescription ?? null,
  wordCountTarget: k.wordCountTarget ?? null,
  sentVersionId: k.sentVersionId ?? null,
  checkedAt: iso(k.checkedAt),
  findings: (k.findings ?? []).map((f) => ({ check: f.check, level: f.level, message: f.message })),
  copyText: k.copyText,
  createdBy: k.createdBy ?? "operator",
  updatedAt: iso(k.updatedAt),
});

export const showProfile = (p, kits = 0) => ({
  id: p.id,
  name: p.name,
  bio: p.bio,
  headshot: p.headshot ? { sha256: p.headshot.sha256, contentType: p.headshot.contentType } : null,
  socials: p.socials,
  evidence: p.evidence ?? null,
  archived: !!p.archived,
  kits,
  createdBy: p.createdBy ?? "operator",
  updatedAt: iso(p.updatedAt),
});

// --- context for the checks -------------------------------------------------------

/** The client's backlink picture for one page: who links now, who links exact, and which exact links were first seen in `month`. */
export async function pageAnchorStats(p, targetPage, month) {
  const exp = (await loadFromVault()).find((x) => x.project.id === p.id);
  if (!exp) return null;
  const [{ links }, cls] = await Promise.all([linksWithQuarantine(exp), anchorClassifier(exp)]);
  const key = pageId(targetPage);
  const current = links.filter((l) => !l.quarantined && l.linkLive !== "lost" && pageId(l.targetUrlKey) === key);
  const referring = new Set(current.map((l) => pageId(l.sourceDomainKey).split("/")[0]));
  const exactLinks = current.filter((l) => cls.classify(l.anchor ?? "") === "exact");
  const referringExact = new Set(exactLinks.map((l) => pageId(l.sourceDomainKey).split("/")[0]));
  const exactFirstSeenThisMonth = new Set(exactLinks.filter((l) => String(l.firstSeen ?? "").slice(0, 7) === month).map((l) => pageId(l.displayUrl || l.sourceUrlKey)));
  const imported = new Set(current.map((l) => pageId(l.displayUrl || l.sourceUrlKey)));
  return { referringDomains: referring.size, exactDomains: referringExact.size, imported, referring, referringExact, exactFirstSeenThisMonth };
}

async function sitePagesFor(p) {
  try {
    const { tables } = await readTables(["sitePage"]);
    return (tables.sitePage || []).filter((s) => s.projectId === p.id).map((s) => s.url);
  } catch {
    return undefined;
  }
}

/** Every other kit and release in the vault, for the reuse check. */
function otherCopies(t, projects) {
  const name = new Map(projects.map((p) => [p.id, p.name]));
  const plan = new Map((t.linkPlanItem || []).map((i) => [i.id, i]));
  const out = [];
  for (const k of t.placementKit || []) {
    const i = plan.get(k.linkPlanItemId);
    out.push({ id: k.id, kind: "kit", projectId: k.projectId, vendorId: i?.vendorId, vendorDomain: i?.vendorDomain, label: `${name.get(k.projectId) ?? k.projectId}${i?.vendorDomain ? ` / ${i.vendorDomain}` : ""}`, text: k.copyText || "" });
  }
  for (const r of t.prRelease || []) {
    out.push({ id: r.id, kind: "release", projectId: r.projectId, label: `${name.get(r.projectId) ?? r.projectId} / ${r.month} v${r.version}`, text: `${r.headline || ""}\n${r.body || ""}` });
  }
  return out;
}

const planFacts = (i) => (i ? { id: i.id, month: i.month, targetPage: i.targetPage, anchorType: i.anchorType, anchorText: i.anchorText, vendorId: i.vendorId, vendorDomain: i.vendorDomain } : undefined);

/** Everything the checks need that isn't in the tables: fetched once, before the (retried) write. */
export async function checkContext(p, kit, item) {
  const needsStats = (kit.link.anchorType ?? item?.anchorType) === "exact";
  const [stats, knownPages] = await Promise.all([needsStats ? pageAnchorStats(p, kit.link.targetUrl, item?.month).catch(() => null) : null, sitePagesFor(p)]);
  return { stats, knownPages };
}

export function runChecks({ p, kit, t, projects, ctx }) {
  const item = (t.linkPlanItem || []).find((i) => i.id === kit.linkPlanItemId);
  const profiles = (t.authorProfile || []).filter((a) => a.projectId === p.id);
  const tags = new Map((t.linkVendor || []).map((v) => [v.id, v.tags]));
  let anchors;
  if (ctx.stats && item) {
    const pressure = planPressure(t.linkPlanItem || [], item, ctx.stats);
    anchors = { referringDomains: ctx.stats.referringDomains, exactDomains: ctx.stats.exactDomains, ...pressure };
  }
  const plan = planFacts(item);
  if (plan) plan.network = networkOf({ vendorDomain: item.vendorDomain, tags: item.vendorId ? tags.get(item.vendorId) : undefined });
  return runPlacementChecks({
    kit,
    profiles,
    planItem: plan,
    client: { domain: projectDomain(p) ?? undefined, name: p.name, client: p.client, brandTerms: p.brandTerms, serviceTerms: p.serviceTerms, cities: p.cities, business: p.business, owner: p.owner },
    anchors,
    knownPages: ctx.knownPages,
    others: otherCopies(t, projects),
    peers: placementPeers((t.linkPlanItem || []).filter((i) => i.projectId === p.id), tags),
  });
}

/** A profile by id, or by name among the client's saved ones. */
function findProfile(profiles, projectId, q) {
  const mine = profiles.filter((a) => a.projectId === projectId);
  const hit = mine.find((a) => a.id === q) ?? mine.filter((a) => a.name.toLowerCase() === String(q).trim().toLowerCase())[0];
  if (!hit) throw new Error(`"${q}" is not one of this client's saved author profiles${mine.length ? ` (${mine.map((a) => a.name).join(", ")})` : " (it has none yet: use upsert_author_profile)"}. Authors are never invented.`);
  if (hit.archived) throw new Error(`${hit.name} is archived. Un-archive the profile to use it.`);
  return hit;
}

async function storeImages(images, dryRun) {
  const out = [];
  for (const im of images ?? []) {
    let file = im.file;
    if (!file) {
      if (!im.path) throw new Error("Each image needs `path` (a local file) or `file` (a stored file).");
      const type = TYPES[path.extname(im.path).toLowerCase()];
      if (!type) throw new Error(`${im.path}: only png, jpeg, webp and gif images.`);
      if (dryRun) file = { key: "(would be stored)", sha256: "0".repeat(64), contentType: type, size: 0, createdAt: Date.now(), name: path.basename(im.path) };
      else file = await uploadFile(await readFile(im.path), type, path.basename(im.path));
    }
    out.push({ file, alt: im.alt, ...(im.caption ? { caption: im.caption } : {}), ...(im.source ? { source: im.source } : {}), ...(im.license ? { license: im.license } : {}) });
  }
  return out;
}

/** The hard rules are refused in the tool too, with the rule's words; the server refuses them again. */
export function assertNoBlocks(res, what) {
  // Keeping a kit ready or sent needs every block cleared; storing one needs only the server's rules.
  const hard = /^(create|save)/.test(what) ? storageBlocks(res) : res.blocks;
  if (hard.length) throw new Error(`Can't ${what}: ${hard.map((b) => b.message).join(" ")} Nothing was written.`);
}

export function registerPlacementTools(server) {
  server.registerTool(
    "create_placement_kit",
    {
      title: "Create a placement kit",
      description:
        "TRACKING FIRST: refused with \"Tracking isn't ready for <client>: missing X, Y\" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app. Write the kit for one planned link: the article (HTML or text), the anchor and target (default: the plan item's), images with alt text, and the author, which must be one of the client's saved profiles (list_author_profiles / upsert_author_profile) so every placement shows the same name and bio. One kit per planned link. The pre-order checks run and are stored with it: warnings (anchor mix, target page, business facts, fact statement, reused copy) are shown and never stop an order; the agency's name, an unsaved author or disavow anywhere is refused. Idempotent: a planned link that already has a kit returns it (use update_placement_kit).",
      inputSchema: {
        project: PROJECT,
        linkPlanItemId: z.string().describe("The planned link (from link_plan)."),
        title: z.string().min(1).max(300),
        copyHtml: z.string().max(200_000).optional().describe("The article as HTML, with the link in it: the editor's own copy (headings, paragraphs, lists, quotes, tables, links with rel, pictures, embeds), cleaned the same way the app cleans it. Give this or copyText. Add links, pictures, the Business Profile map and the business details with blocks."),
        copyText: z.string().max(200_000).optional(),
        blocks: BLOCKS,
        metaTitle: z.string().max(200).optional().describe("For a guest post that asks for a meta title."),
        metaDescription: z.string().max(400).optional(),
        wordCountTarget: z.number().int().min(50).max(10_000).optional().describe("The length the vendor asked for, in words."),
        anchorText: z.string().max(300).optional().describe("Default: the planned anchor."),
        anchorType: ANCHOR_TYPE.optional().describe("Default: the planned anchor type."),
        targetUrl: z.string().max(2000).optional().describe("Default: the planned target page."),
        author: z.string().optional().describe("Saved author profile: id or exact name."),
        byline: z.string().max(200).optional().describe("Only when it differs from the profile's name; it must still be that person."),
        images: z.array(IMAGE).max(20).optional(),
        extraLinks: z.array(EXTRA_LINK).max(20).optional(),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, linkPlanItemId, dryRun, author, images, blocks, ...a }) => {
      const p = await resolveProject(project);
      await assertTrackingReady(p);
      const projects = (await readTables(["project"])).tables.project || [];
      const names = ["placementKit", "placementVersion", "authorProfile", "prRelease", "linkPlanItem", "linkVendor"];
      const { tables: t0 } = await readTables(names);
      const item0 = (t0.linkPlanItem || []).find((i) => i.id === linkPlanItemId && i.projectId === p.id);
      if (!item0) throw new Error(`No planned link ${linkPlanItemId} for ${p.name}. Plan it first (create_link_plan_item).`);
      const prior0 = (t0.placementKit || []).find((k) => k.id === kitId(linkPlanItemId));
      if (prior0) {
        const profs = (t0.authorProfile || []).filter((x) => x.projectId === p.id);
        return json({ project: projectRef(p), summary: "This planned link already has a kit (update_placement_kit changes it).", kit: showKit(prior0), checks: showCheck(runPlacementChecks({ kit: prior0, profiles: profs })) });
      }
      if (!a.copyHtml && !a.copyText && !blocks) throw new Error("Give the article: copyHtml or copyText.");
      // Placeholders first: nothing goes to the file store until the hard-block check has passed.
      const placeholders = await storeImages(images, true);
      const { now } = clock();
      let profile;
      if (author) profile = findProfile(t0.authorProfile || [], p.id, author);
      // The editor's helpers, from the client record, before the kit is built.
      let startHtml = a.copyHtml;
      let blockImages = [];
      let blockNotes = [];
      if (blocks) {
        const author0 = author ? findProfile(t0.authorProfile || [], p.id, author) : undefined;
        const r = applyBlocks(a.copyHtml ?? copyBoth(undefined, a.copyText).copyHtml, blocks, { client: p, authors: (t0.authorProfile || []).filter((x) => x.projectId === p.id), files: knownFiles(t0, p.id), kitAuthor: author0 });
        startHtml = r.html;
        blockImages = r.images;
        blockNotes = r.notes;
      }
      const kitUrl = a.targetUrl ?? item0.targetPage;
      const kit = buildKit(
        {
          projectId: p.id,
          linkPlanItemId,
          title: a.title,
          copyHtml: startHtml,
          copyText: blocks ? undefined : a.copyText,
          metaTitle: a.metaTitle,
          metaDescription: a.metaDescription,
          wordCountTarget: a.wordCountTarget,
          anchorText: a.anchorText ?? item0.anchorText ?? "",
          anchorType: a.anchorType ?? item0.anchorType,
          targetUrl: a.targetUrl ?? item0.targetPage,
          authorProfileId: profile?.id,
          byline: a.byline,
          images: blocks ? mergeImages(startHtml, [...placeholders, ...blockImages], [], "") : placeholders,
          extraLinks: blocks ? kitExtraLinks(startHtml, kitUrl, a.extraLinks ?? [], "") : a.extraLinks,
          evidence: a.evidence,
          dedupeKey: a.dedupeKey,
        },
        now,
        CLAUDE,
      );
      if (!kit.link.anchorText) throw new Error("The plan has no anchor text: pass anchorText.");
      const ctx = await checkContext(p, kit, item0);
      if (!dryRun) assertNoBlocks(runChecks({ p, kit, t: t0, projects, ctx }), "create this kit");
      if (!dryRun && images?.length) kit.images = await storeImages(images, false);
      let checks;
      const out = await writeTables(
        names,
        (t) => {
          const res = runChecks({ p, kit, t, projects, ctx });
          checks = res;
          if (!dryRun) assertNoBlocks(res, "create this kit");
          return { ops: [{ op: "insert", table: "placementKit", row: withChecks(kit, res, now) }] };
        },
        { dryRun },
      );
      return json({
        project: projectRef(p),
        ...writeReport(`${dryRun ? "Would create the kit." : out.changes[0].status === "exists" ? "Already there." : "Kit created."}${blockNotes.length ? ` ${blockNotes.join(" ")}` : ""}`, out),
        kit: showKit(out.changes[0].after),
        checks: showCheck(checks),
      });
    }),
  );

  server.registerTool(
    "update_placement_kit",
    {
      title: "Update a placement kit",
      description:
        "Change a kit's article (copyHtml, or edits: change or take off a link, change a picture, remove or replace a block; or blocks: add a link, picture, map, business details, quote, table…), link, images, author or byline, meta title and description and word count target, re-run the checks, or move it on: status \"ready\" (needs no hard block) or \"sent\" (what goes to the vendor is frozen as the Sent version; a sent kit can't be edited). Any edit re-runs the checks and puts the kit back to draft. Warnings never stop status ready or sent; hard blocks do. With no changes it just re-checks (dryRun: true shows the result without saving).",
      inputSchema: {
        id: z.string().describe("The kit id (kit|<linkPlanItemId>) or the planned link's id."),
        title: z.string().min(1).max(300).optional(),
        copyHtml: z.string().max(200_000).optional().describe("The article as HTML (cleaned the way the app cleans it)."),
        copyText: z.string().max(200_000).optional(),
        blocks: BLOCKS,
        edits: EDITS,
        metaTitle: z.string().max(200).nullable().optional().describe("null or \"\" clears it."),
        metaDescription: z.string().max(400).nullable().optional(),
        wordCountTarget: z.number().int().min(50).max(10_000).nullable().optional(),
        anchorText: z.string().max(300).optional(),
        anchorType: ANCHOR_TYPE.optional(),
        targetUrl: z.string().max(2000).optional(),
        author: z.string().nullable().optional().describe("Saved author profile (id or exact name); null removes the author."),
        byline: z.string().max(200).nullable().optional().describe("null clears it (the profile's name is used)."),
        images: z.array(IMAGE).max(20).optional().describe("Replaces the kit's images."),
        extraLinks: z.array(EXTRA_LINK).max(20).optional(),
        status: z.enum(["draft", "ready", "sent"]).optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ id, dryRun, author, images, status, blocks, edits, ...patch }) => {
      const names = ["placementKit", "placementVersion", "authorProfile", "prRelease", "linkPlanItem", "linkVendor"];
      const { tables: t0 } = await readTables(names);
      const kit0 = (t0.placementKit || []).find((k) => k.id === id || k.linkPlanItemId === id);
      if (!kit0) throw new Error(`No kit ${id}. Create it with create_placement_kit.`);
      const p = await resolveProject(kit0.projectId);
      const projects = (await readTables(["project"])).tables.project || [];
      const placeholders = images ? await storeImages(images, true) : undefined;
      const { now } = clock();
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      let checks;
      let ctx;
      let result;
      let blockNotes = [];
      const profs0 = (t0.authorProfile || []).filter((x) => x.projectId === kit0.projectId);
      // The editor's helpers, on the article as it is now, from the client record.
      const blockPatch = (kit, t, profs, base) => {
        if (!blocks && !edits) return {};
        const authorId = author === undefined ? kit.authorProfileId : author === null ? undefined : findProfile(profs, kit.projectId, author).id;
        const r = applyChanges(clean.copyHtml ?? kit.copyHtml, { edits, blocks }, { client: p, authors: profs, files: knownFiles(t, kit.projectId), kitAuthor: profs.find((x) => x.id === authorId) });
        blockNotes = r.notes;
        return {
          copyHtml: r.html,
          copyText: undefined,
          images: mergeImages(r.html, [...(base ?? kit.images), ...r.images], [], kit.copyHtml),
          extraLinks: kitExtraLinks(r.html, clean.targetUrl ?? kit.link.targetUrl, clean.extraLinks ?? kit.extraLinks ?? [], kit.copyHtml),
        };
      };
      // The checks' outside data depends on the post-edit target; compute it from the patch first.
      const preview = patchKit(kit0, { ...clean, ...(placeholders ? { images: placeholders } : {}), ...blockPatch(kit0, t0, profs0, placeholders) }, now, CLAUDE);
      ctx = await checkContext(p, preview, (t0.linkPlanItem || []).find((i) => i.id === kit0.linkPlanItemId));
      // Nothing is uploaded until the edit has passed the hard rules.
      if (!dryRun && (Object.keys(clean).length || placeholders || blocks || edits)) {
        const pre = author === undefined ? preview : { ...preview, authorProfileId: author === null ? undefined : findProfile(profs0, kit0.projectId, author).id };
        assertNoBlocks(runChecks({ p, kit: pre, t: t0, projects, ctx }), "save this kit");
      }
      const imgs = placeholders && !dryRun ? await storeImages(images, false) : placeholders;
      const out = await writeTables(
        names,
        (t) => {
          const cur = (t.placementKit || []).find((k) => k.id === kit0.id);
          if (!cur) throw new Error(`Kit ${kit0.id} is gone.`);
          const profs = (t.authorProfile || []).filter((x) => x.projectId === cur.projectId);
          const kitPatch = { ...clean, ...(imgs ? { images: imgs } : {}), ...blockPatch(cur, t, profs, imgs) };
          if (author !== undefined) kitPatch.authorProfileId = author === null ? null : findProfile(profs, cur.projectId, author).id;
          const edited = Object.keys(kitPatch).length > 0;
          let next = edited ? patchKit(cur, kitPatch, now, CLAUDE) : { ...cur };
          const res = runChecks({ p, kit: next, t, projects, ctx });
          checks = res;
          next = withChecks(next, res, now);
          if (!dryRun && storageBlocks(res).length) assertNoBlocks(res, "save this kit");
          const ops = [];
          if (status && status !== next.status) {
            if (status === "draft") next.status = "draft";
            else {
              const ready = readiness(next, res);
              if (!ready.ok && !dryRun) throw new Error(`Can't mark this kit ${status}: ${ready.reasons.join(" ")} Nothing was written.`);
              if (!ready.ok) result = { notReady: ready.reasons };
              if (status === "sent") {
                if (!next.checkedAt) throw new Error("Check the kit before sending it.");
                const v = sentVersionFor(next, now, CLAUDE, profs.find((x) => x.id === next.authorProfileId));
                next.sentVersionId = v.id;
                ops.push({ op: "insert", table: "placementVersion", row: v });
              }
              next.status = status;
            }
          }
          if (!dryRun && status && status !== "draft") assertNoBlocks(res, `mark this kit ${status}`);
          // A kit that was not touched and did not change status needs no write, but a re-check is saved.
          ops.push({ op: "put", table: "placementKit", row: next });
          return { ops, result };
        },
        { dryRun },
      );
      const after = out.changes.find((c) => c.table === "placementKit").after;
      const view = await copyView({ kind: "article", html: after.copyHtml, p, tables: (await readTables(["sitePage", "prRelease", "placementKit"])).tables, images: after.images, mainTarget: after.link.targetUrl, wordTarget: after.wordCountTarget, selfId: after.id });
      return json({
        project: projectRef(p),
        ...writeReport(`${dryRun ? "Would update the kit." : `Kit is ${after.status}.`}${blockNotes.length ? ` ${blockNotes.join(" ")}` : ""}`, out),
        ...(out.result ? out.result : {}),
        kit: showKit(after),
        copy: view,
        checks: showCheck(checks),
      });
    }),
  );

  server.registerTool(
    "list_author_profiles",
    {
      title: "List author profiles",
      description: "A client's saved author profiles: the real people its placements are written as (name, bio, headshot, confirmed social profiles with their evidence), and how many kits use each. Placements pick from this list, so the same person always shows the same name and bio.",
      inputSchema: { project: PROJECT, includeArchived: z.boolean().optional() },
    },
    guarded(async ({ project, includeArchived }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["authorProfile", "placementKit"]);
      const mine = (tables.authorProfile || []).filter((a) => a.projectId === p.id && (includeArchived || !a.archived));
      const used = new Map();
      for (const k of tables.placementKit || []) if (k.projectId === p.id && k.authorProfileId) used.set(k.authorProfileId, (used.get(k.authorProfileId) ?? 0) + 1);
      const profiles = (includeArchived ? mine.sort((a, b) => a.name.localeCompare(b.name)) : pickableProfiles(mine, p.id)).map((a) => showProfile(a, used.get(a.id) ?? 0));
      return json({ project: projectRef(p), count: profiles.length, profiles, note: profiles.length ? undefined : "No saved authors yet. Add the real person with upsert_author_profile; placements can't be ordered without one." });
    }),
  );

  server.registerTool(
    "upsert_author_profile",
    {
      title: "Save an author profile",
      description:
        "Create or update one of a client's author profiles: a REAL person the client has confirmed (usually the owner or an expert), with a bio used word for word on every placement. NEVER invent a person, a bio or a social profile: only save someone the user has confirmed is real and is the client's owner or expert, and say where they confirmed it (profileEvidence, required when creating). A social profile needs evidence that it is the person's own (e.g. the client's site links to it). Match by id, or by name (same name = same profile). Profiles are archived, not deleted. Can't contain the agency's name.",
      inputSchema: {
        project: PROJECT,
        id: z.string().optional().describe("Edit this profile (lets you rename). Omit to match by name."),
        name: z.string().min(1).max(200),
        bio: z.string().max(4000).optional().describe("Required for a new profile."),
        headshot: z.object({ path: z.string().optional(), file: FILE_REF.optional() }).nullable().optional().describe("A local image (path) or a stored file; null removes it."),
        socials: z.array(z.object({ url: z.string().max(2000), network: z.string().max(50).optional(), evidence: z.string().min(3).max(1000) })).max(10).optional().describe("Replaces the list. Each needs evidence."),
        profileEvidence: z.string().min(3).max(2000).optional().describe("Where the user confirmed this person is real and is the client's owner or expert (the intake form, the About page, the user's word in chat). Required when creating a profile."),
        archived: z.boolean().optional(),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, id, name, bio, headshot, socials, profileEvidence, archived, evidence, dedupeKey, dryRun }) => {
      const p = await resolveProject(project);
      // Refuse before anything is uploaded: the agency name (or disavow) in a profile never reaches the file store.
      const bad = profileViolations({ name, bio: bio ?? "", socials: (socials ?? []).map((x) => ({ url: x.url, evidence: x.evidence })) });
      if (bad.length) throw new Error(`Can't save this author: ${bad.map((b) => b.message).join(" ")} Nothing was written.`);
      // The requirements that need no upload are checked first, so a refused save stores no file.
      const existing = ((await readTables(["authorProfile"])).tables.authorProfile || []).filter((a) => a.projectId === p.id);
      const known = id ? existing.find((a) => a.id === id) : existing.find((a) => a.id === authorProfileId(p.id, name) || a.name.toLowerCase() === name.trim().toLowerCase());
      if (id && !known) throw new Error(`No author profile ${id} for ${p.name}.`);
      if (!known && bio === undefined) throw new Error("A new author profile needs a bio.");
      if (!known && !profileEvidence?.trim()) throw new Error("A new author profile needs profileEvidence: where the user confirmed this person is real and is the client's owner or expert. Authors are never invented.");
      let shot = headshot;
      if (headshot && !headshot.file) {
        if (!headshot.path) throw new Error("headshot needs `path` or `file`.");
        const [f] = await storeImages([{ path: headshot.path, alt: "headshot" }], dryRun);
        shot = f.file;
      } else if (headshot) shot = headshot.file;
      const { now } = clock();
      const out = await writeTables(
        ["authorProfile"],
        (t) => {
          const mine = (t.authorProfile || []).filter((a) => a.projectId === p.id);
          const cur = id ? mine.find((a) => a.id === id) : mine.find((a) => a.id === authorProfileId(p.id, name) || a.name.toLowerCase() === name.trim().toLowerCase());
          if (id && !cur) throw new Error(`No author profile ${id} for ${p.name}.`);
          if (!cur && !profileEvidence?.trim()) throw new Error("A new author profile needs profileEvidence (see above).");
          const row = buildAuthorProfile({ projectId: p.id, name, bio: bio ?? cur?.bio ?? "", headshot: shot, socials, evidence: profileEvidence, archived }, cur, now, CLAUDE, { evidence, dedupeKey });
          if (!cur && mine.some((a) => a.id === row.id)) throw new Error("A profile with that name already exists.");
          return { ops: [{ op: cur ? "put" : "insert", table: "authorProfile", row }] };
        },
        { dryRun },
      );
      const ch = out.changes[0];
      return json({ project: projectRef(p), ...writeReport(dryRun ? `Would ${ch.status === "insert" ? "add" : "update"} ${ch.after.name}.` : `${ch.after.name} is saved.`, out), profile: showProfile(ch.after) });
    }),
  );
}
