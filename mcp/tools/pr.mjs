import {campaignMonthOf} from '../../src/lib/pr/campaignMonth.ts';
import {reconcileEvidence} from '../../src/lib/report/evidence.ts';
// Monthly PR — a client's press release as versions, its approval, and every
// place it was published (docs/ROUND-7-PLAN.md, Session C).
//
//   create_pr_release     a new release for a month, or the next version of a locked one
//   update_pr_release     edit a draft, record the fact check and distribution, mark sent/published
//   approve_pr_release    lock a version's copy (previews first; writes only with confirm)
//   add_syndication_urls  record published URLs in bulk, each with a 404 control test
//   list_pr_releases      versions, status, fact check, placements
//   pr_syndication_report total placements beside independent sources
//
// The copy lock and the agency-name / disavow rules are enforced on the server
// too (server/vaultGuards.mjs): these tools check first so the refusal is plain.
import { registerPublicationEvidenceTools } from "./publicationEvidence.mjs";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PR_LOCKED_FIELDS } from "../../src/lib/placement/types.ts";
import { prViolations } from "../../src/lib/placement/guards.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { releaseHtml, normalizeRichPatch } from "../../src/lib/pr/richCopy.ts";
import { textToHtml } from "../../src/lib/html/extract.ts";
import { BLOCKS, EDITS, applyChanges, copyView, knownFiles } from "./richBlocks.mjs";
import { advanceStatus, applyPrPatch, approveRelease, currentRelease, factCheckFrom, nextVersion, releaseDiff, releasesOfMonth, reviewForApproval, supersededBy } from "../../src/lib/pr/release.ts";
import { monthSyndicationReport, regroup, rowFromCheck, syndicationId, uncheckedRow } from "../../src/lib/pr/syndicationRows.ts";
import { parseUrlList } from "../../src/lib/pr/syndication.ts";
import { checkSyndicationBatch, makeCheckLink } from "../../server/syndication.mjs";
import { uploadFile } from "../filesSource.mjs";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { DAY, DEDUPE, DRY_RUN, EVIDENCE, MONTH, PROJECT, allProjects, fail, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { assertTrackingReady } from "../onboardingLock.mjs";
import { checkPlacement } from "./marketplace.mjs";

const MAX_URLS = 300;
const CHUNK = 25;
const DEFAULT_DEADLINE_S = 240;

/** The checks' network. Tests swap in a fake fetch and guard; nothing else sets this. */
export const checkNetwork = { fetchImpl: undefined, guard: undefined };
const netOpts = () => ({ ...(checkNetwork.fetchImpl ? { fetchImpl: checkNetwork.fetchImpl } : {}), ...(checkNetwork.guard ? { guard: checkNetwork.guard } : {}) });
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

const LINKS = z.array(z.object({ url: z.string().url().max(2000), anchor: z.string().min(1).max(300) })).max(10);
const IMAGES = z
  .array(
    z.object({
      path: z.string().describe("A local image file (png, jpg, webp, gif): it is stored in the file store; the release keeps only the reference."),
      alt: z.string().min(1).max(500).describe("Alt text. Required."),
      caption: z.string().max(500).optional(),
      source: z.string().max(500).optional(),
      license: z.string().max(300).optional(),
    }),
  )
  .max(10);
const BODY_HTML = z
  .string()
  .min(1)
  .max(200_000)
  .optional()
  .describe("The release as HTML, the editor's own copy: headings (h2, h3), paragraphs, bold, italic, lists, quotes, tables, links with rel, pictures, embeds. Cleaned the same way the app cleans it (scripts, styles, event handlers and any iframe but a Google Maps or YouTube embed are removed). The plain text, links and pictures are read from it. Use blocks to add links, pictures, the Business Profile map and the business details.");
const FACTS = z
  .array(z.object({ fact: z.string().min(1).max(500), pass: z.boolean(), evidenceUrl: z.string().max(2000).optional(), note: z.string().max(500).optional() }))
  .min(1)
  .max(60);

const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

/** Upload each image file to the file store and build the KitImage rows. */
async function storeImages(images) {
  const out = [];
  for (const im of images) {
    const type = TYPES[path.extname(im.path).toLowerCase()];
    if (!type) throw new Error(`${im.path}: images must be png, jpg, webp or gif.`);
    let bytes;
    try {
      bytes = fs.readFileSync(im.path);
    } catch {
      throw new Error(`Can't read ${im.path}.`);
    }
    const file = await uploadFile(bytes, type, path.basename(im.path));
    out.push({ file, alt: im.alt, ...(im.caption ? { caption: im.caption } : {}), ...(im.source ? { source: im.source } : {}), ...(im.license ? { license: im.license } : {}) });
  }
  return out;
}

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export const showRelease = (r, syndications = [], withCopy = false) => ({
  id: r.id,
  month: r.month,
  version: r.version,
  status: r.status,
  previousId: r.previousId ?? null,
  headline: r.headline,
  subheadline: r.subheadline ?? null,
  dateline: r.dateline ?? null,
  wordCount: String(r.body ?? "").split(/\s+/).filter(Boolean).length,
  links: r.links,
  images: (r.images ?? []).map((i) => ({ sha256: i.file?.sha256, alt: i.alt, caption: i.caption ?? null, source: i.source ?? null, license: i.license ?? null, size: i.size ?? null, align: i.align ?? null, featured: !!i.featured })),
  hasHtml: !!r.bodyHtml,
  targetKeyword: r.targetKeyword ?? null,
  focusService: r.focusService ?? null,
  focusCity: r.focusCity ?? null,
  // The copy itself, only when asked for (list_pr_releases with releaseId or copy: true): it can be long.
  ...(withCopy ? { body: r.body ?? "", bodyHtml: releaseHtml(r), boilerplate: r.boilerplate ?? null, contact: r.contact ?? null } : {}),
  locked: r.status !== "draft",
  factCheck: r.factCheck ? { checkedAt: iso(r.factCheck.checkedAt), result: r.factCheck.result, facts: r.factCheck.facts.length, failed: r.factCheck.facts.filter((f) => !f.pass).map((f) => f.fact) } : null,
  approvedAt: iso(r.approvedAt),
  approvedBy: r.approvedBy ?? null,
  approvedVia: r.approvedVia ?? null,
  distribution: r.distribution ?? null,
  findings: r.findings ?? [],
  placements: syndications.filter((s) => s.prReleaseId === r.id).length,
  createdBy: r.createdBy ?? "operator",
});

/** A placement as the tools show it. */
const placementOut = (r) => ({
  url: r.url,
  state: r.state,
  checkerState: r.checkerState,
  statusLabel: r.statusLabel,
  liveReason: r.liveReason ?? null,
  linkPresent: r.linkPresent,
  statusCode: r.statusCode,
  control: r.control,
  controlStatusCode: r.controlStatusCode,
  rel: r.rel,
  anchor: r.anchor,
  target: r.target,
  indexed: r.indexed, // "unknown" unless a check said otherwise
  network: r.network,
  firstSeenAt: iso(r.firstSeenAt),
  lastCheckedAt: iso(r.lastCheckedAt),
  lostAt: iso(r.lostAt),
});

const reportTotals = (sum) => ({
  totalPlacements: sum.totalPlacements,
  live: sum.live,
  liveUnverified: sum.liveUnverified,
  liveDofollow: sum.liveDofollow,
  linkMissing: sum.linkMissing,
  gone: sum.gone,
  unverified: sum.unverified,
  independentSources: sum.independentSources,
  independentLive: sum.independentLive,
  unassignedPlacements: sum.unassignedPlacements,
  unreliableHosts: sum.unreliableHosts,
});

const violationText = (vs) => vs.map((v) => v.message).join(" ");

export function registerPrTools(server) {
  registerPublicationEvidenceTools(server);
  // --- create ---------------------------------------------------------------
  server.registerTool(
    "create_pr_release",
    {
      title: "Create a press release (or its next version)",
      description:
        "TRACKING FIRST: refused with \"Tracking isn't ready for <client>: missing X, Y\" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app. Write a client's press release for a month as a DRAFT. With no release yet for the month, headline and body are required. When the month's release is already approved (or sent, or published) its copy is locked, so this starts the NEXT VERSION as a new draft: the copy carries over, pass only what changes. The new version needs its own fact check and its own approval; earlier versions are superseded when it is approved. A month that has a draft already is edited with update_pr_release. The agency's name and \"disavow\" are refused anywhere in the copy, links, alt text or captions.",
      inputSchema: {
        project: PROJECT,
        month: MONTH,
        headline: z.string().min(1).max(300).optional(),
        subheadline: z.string().max(500).optional(),
        dateline: z.string().max(200).optional(),
        body: z.string().min(1).max(60_000).optional().describe("The release as plain text. With bodyHtml the text is made from it; give one of them."),
        bodyHtml: BODY_HTML,
        blocks: BLOCKS,
        edits: EDITS,
        targetKeyword: z.string().max(200).optional(),
        focusService: z.string().max(200).optional(),
        focusCity: z.string().max(200).optional(),
        boilerplate: z.string().max(5000).optional(),
        contact: z.string().max(1000).optional(),
        links: LINKS.optional().describe("Links that belong with the release but are not in the text (the links in bodyHtml are read from it): url + anchor."),
        images: IMAGES.optional(),
        distributionService: z.string().max(200).optional().describe("The distribution service (e.g. EIN Presswire). Used to group its placements into one network."),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, month, images, distributionService, evidence, dedupeKey, dryRun, blocks, edits, ...copy }) => {
      const p = await resolveProject(project);
      await assertTrackingReady(p); // tracking first: no PR before the tracking that will measure it (docs/ONBOARDING-PLAN.md)
      let stored;
      let notes = [];
      const compute = (t) => {
        const rows = t.prRelease || [];
        const { now } = clock();
        const fixedId = dedupeKey ? `pr|claude|${p.id}|${dedupeKey}` : null;
        const prior = fixedId ? rows.find((r) => r.id === fixedId) : null;
        if (prior) return { ops: [{ op: "insert", table: "prRelease", row: prior }], result: { release: prior } };
        const versions = releasesOfMonth(rows, p.id, month);
        const latest = versions[versions.length - 1];
        const id = fixedId ?? `pr|${randomId()}`;
        const patch = clean({
          ...copy,
          ...(images ? { images: stored ?? images.map((i) => ({ file: { sha256: "(uploaded on write)" }, alt: i.alt })) } : {}),
          ...(distributionService ? { distribution: { service: distributionService } } : {}),
        });
        if (blocks || edits) {
          // The editor's helpers: the same builders the toolbar uses, from the client record.
          const start = copy.bodyHtml ?? (copy.body !== undefined ? textToHtml(copy.body) : latest ? releaseHtml(latest) : "");
          const r = applyChanges(start, { edits, blocks }, { client: t.project?.find((x) => x.id === p.id) ?? p, authors: (t.authorProfile || []).filter((a) => a.projectId === p.id), files: knownFiles(t, p.id) });
          patch.bodyHtml = r.html;
          delete patch.body;
          patch.images = [...(patch.images ?? latest?.images ?? []), ...r.images];
          notes = r.notes;
        }
        let row;
        if (!latest) {
          if (!copy.headline || !(copy.body || patch.bodyHtml?.trim())) throw new Error(`There is no release for ${month} yet: pass headline and body (or bodyHtml).`);
          // The text, links and pictures are read from the html, whoever wrote it.
          const rich = normalizeRichPatch(null, clean({ bodyHtml: patch.bodyHtml, body: copy.body, links: copy.links, images: patch.images }));
          if (patch.bodyHtml !== undefined && !rich.body?.trim()) throw new Error("The html has no text in it: a release needs a body.");
          row = clean({
            id,
            projectId: p.id,
            month,
            version: 1,
            status: "draft",
            headline: copy.headline,
            subheadline: copy.subheadline,
            dateline: copy.dateline,
            body: rich.body ?? copy.body,
            bodyHtml: rich.bodyHtml,
            boilerplate: copy.boilerplate,
            contact: copy.contact,
            links: rich.links ?? copy.links ?? [],
            images: rich.images ?? patch.images ?? [],
            targetKeyword: copy.targetKeyword,
            focusService: copy.focusService,
            focusCity: copy.focusCity,
            distribution: patch.distribution,
            evidence,
            dedupeKey,
            createdBy: CLAUDE,
            updatedBy: CLAUDE,
            createdAt: now,
            updatedAt: now,
          });
        } else if (latest.status === "draft") {
          throw new Error(`${month} already has a draft (version ${latest.version}, ${latest.id}). Edit it with update_pr_release.`);
        } else {
          row = clean({ ...nextVersion(latest, latest.version, patch, { id }, now, CLAUDE), evidence, dedupeKey });
        }
        const v = prViolations(row);
        if (v.length) throw new Error(`Refused: ${violationText(v)}`);
        return { ops: [{ op: "insert", table: "prRelease", row }], result: { release: row, changed: latest ? releaseDiff(latest, row) : null } };
      };
      // The copy is checked (a dry pass) before any image is uploaded: a refused release stores nothing.
      const TABLES = ["prRelease", "project", "authorProfile", "placementKit", "sitePage"];
      if (images?.length && !dryRun) {
        await writeTables(TABLES, compute, { dryRun: true });
        stored = await storeImages(images);
      }
      const out = await writeTables(TABLES, compute, { dryRun });
      const { release, changed } = out.result;
      const verb = out.changes[0]?.status === "exists" ? "Already there" : dryRun ? "Would create" : "Created";
      return json({
        project: projectRef(p),
        ...writeReport(`${verb}: ${p.name} ${month} version ${release.version} (draft).${changed ? ` Changes from version ${release.version - 1}: ${changed.join(", ") || "none"}.` : ""}${images?.length && dryRun ? " Images would be uploaded on write." : ""}${notes.length ? ` ${notes.join(" ")}` : ""}`, out),
        release: showRelease(release),
      });
    }),
  );

  // --- update ---------------------------------------------------------------
  server.registerTool(
    "update_pr_release",
    {
      title: "Update a press release",
      description:
        "Edit a DRAFT: every field (headline, subheadline, dateline, boilerplate, contact, target keyword, service and city focus), the whole copy (bodyHtml), or part of it without resending it: edits change or take off a link, change a picture, remove or replace a block; blocks add a link, picture, map, business details, quote, table and so on. Read the outline with its ids first (get_pr_release); every write answers with the updated outline and checks (copy). Any change to the copy drops its fact check, so run it again. Edit a DRAFT's copy record the FACT CHECK result (facts, each pass or fail with its evidence; result is pass only when every fact passes), record the distribution (service, cost, send date) and mark a release sent or published. Once approved, the copy is locked: make a new version with create_pr_release. Status only moves forward; there is no way back to draft. Marking it sent or published needs confirm: true and the user's yes quoted in evidence. Every passing fact needs an http(s) evidence URL. An empty string clears an optional text field (boilerplate, subheadline, dateline, contact).",
      inputSchema: {
        releaseId: z.string().min(1),
        headline: z.string().min(1).max(300).optional(),
        subheadline: z.string().max(500).optional(),
        dateline: z.string().max(200).optional(),
        body: z.string().min(1).max(60_000).optional().describe("Plain text. On a release written with bodyHtml, text that differs from what the html says REPLACES the html with plain paragraphs: send bodyHtml (or blocks) to keep the formatting."),
        bodyHtml: BODY_HTML,
        blocks: BLOCKS,
        edits: EDITS,
        targetKeyword: z.string().max(200).optional().describe("\"\" clears it."),
        focusService: z.string().max(200).optional(),
        focusCity: z.string().max(200).optional(),
        boilerplate: z.string().max(5000).optional(),
        contact: z.string().max(1000).optional(),
        links: LINKS.optional().describe("Links that belong with the release but are not in the text (the links in the html are read from it)."),
        images: IMAGES.optional(),
        facts: FACTS.optional().describe("The fact check: every fact in the release, checked, pass or fail. Stored with the release."),
        distribution: z
          .object({ service: z.string().max(200).optional(), cost: z.number().min(0).max(1_000_000).optional(), currency: z.string().length(3).optional(), sentAt: DAY.optional() })
          .optional()
          .describe("Service, cost and send date. Never card or bank details."),
        status: z.enum(["sent", "published"]).optional().describe("Marking a release sent or published is the operator's call: it needs confirm: true and evidence (the user's yes, quoted)."),
        confirm: z.boolean().optional().describe("true only after the user has said yes to the status change."),
        evidence: EVIDENCE.describe("What this is based on. For a status change: the user's yes, quoted."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ releaseId, images, facts, distribution, status, confirm, evidence, dryRun, blocks, edits, ...copy }) => {
      if (status && (!confirm || !evidence?.trim())) return fail(`Marking a release ${status} is the user's decision. Ask them, then pass confirm: true and evidence (their yes, quoted).`);
      let stored;
      let notes = [];
      const compute = (t) => {
        const cur = (t.prRelease || []).find((r) => r.id === releaseId);
        if (!cur) throw new Error(`No press release ${releaseId}. list_pr_releases shows the ids.`);
        const { now } = clock();
        const patch = clean({
          ...copy,
          ...(images ? { images: stored ?? images.map((i) => ({ file: { sha256: "(uploaded on write)" }, alt: i.alt })) } : {}),
          ...(facts ? { factCheck: factCheckFrom(facts, now) } : {}),
          ...(distribution ? { distribution } : {}),
        });
        if (blocks || edits) {
          // The editor's helpers, on the release as it is now (an approved release is refused below by its lock).
          const start = copy.bodyHtml ?? (copy.body !== undefined ? textToHtml(copy.body) : releaseHtml(cur));
          const r = applyChanges(start, { edits, blocks }, { client: t.project?.find((x) => x.id === cur.projectId), authors: (t.authorProfile || []).filter((a) => a.projectId === cur.projectId), files: knownFiles(t, cur.projectId) });
          patch.bodyHtml = r.html;
          delete patch.body;
          patch.images = [...(patch.images ?? cur.images ?? []), ...r.images];
          notes = r.notes;
        }
        if (!Object.keys(patch).length && !status) throw new Error("Nothing to change.");
        let row = applyPrPatch(cur, patch, now, CLAUDE);
        if (status) row = advanceStatus(row, status, now, CLAUDE, { via: "mcp", evidence });
        if (evidence && !status) row.evidence = evidence; // with a status change it is the user's yes, kept as sentEvidence / publishedEvidence
        const v = prViolations(row);
        if (v.length) throw new Error(`Refused: ${violationText(v)}`);
        return { ops: [{ op: "put", table: "prRelease", row }], result: { release: row, dropped: cur.factCheck && !row.factCheck } };
      };
      // The copy is checked (a dry pass) before any image is uploaded: a refused edit stores nothing.
      const TABLES = ["prRelease", "project", "authorProfile", "placementKit", "sitePage"];
      if (images?.length && !dryRun) {
        await writeTables(TABLES, compute, { dryRun: true });
        stored = await storeImages(images);
      }
      const out = await writeTables(TABLES, compute, { dryRun });
      const { release, dropped } = out.result;
      const view = await copyView({ kind: "release", html: releaseHtml(release), p: out.result.project ?? (await resolveProject(release.projectId)), tables: (await readTables(["sitePage", "prRelease", "placementKit"])).tables, images: release.images, factCheck: release.factCheck, selfId: release.id, month: release.month });
      return json({
        ...writeReport(`${dryRun ? "Would update" : "Updated"} version ${release.version} (${release.status}).${dropped ? " The copy changed, so its fact check was dropped: run it again." : ""}${notes.length ? ` ${notes.join(" ")}` : ""}`, out),
        release: showRelease(release),
        copy: view,
      });
    }),
  );

  // --- approve --------------------------------------------------------------
  server.registerTool(
    "approve_pr_release",
    {
      title: "Approve a press release version (locks its copy)",
      description:
        "TRACKING FIRST: refused like create_pr_release for a client whose tracking is not ready. Approve a draft. THE COPY IS LOCKED from then on, on the server, and any earlier draft or approved-but-unsent version of the month is superseded. Approval is the operator's decision: call WITHOUT confirm first to see what would lock and any warnings, tell the user, and only pass confirm: true, with their yes quoted in evidence, after they say yes. approvedBy is the person who approved it (the user), never Claude. A failed fact check blocks approval; no fact check at all is allowed and is recorded on the release as a warning.",
      inputSchema: {
        releaseId: z.string().min(1),
        approvedBy: z.string().min(1).max(200).describe("Who approved it: the user's name."),
        confirm: z.boolean().optional().describe("true only after the user has said yes. Without it, this is a preview and writes nothing."),
        evidence: EVIDENCE.describe("Required with confirm: the user's yes, quoted. Stored on the release with approvedVia \"mcp\"."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ releaseId, approvedBy, confirm, evidence, dryRun }) => {
      if (/^claude$/i.test(approvedBy.trim())) return fail("approvedBy must be the person who approved it, not Claude.");
      if (confirm && !evidence?.trim()) return fail("Approving needs the user's yes, quoted, as evidence. Ask them, then pass confirm: true and evidence.");
      {
        // Tracking first: the release's client must have its tracking ready (or be unlocked by Kalraj) before a release is approved.
        const rel = ((await readTables(["prRelease"])).tables.prRelease || []).find((r) => r.id === releaseId);
        const owner = rel ? (await allProjects()).find((x) => x.id === rel.projectId) : null;
        if (owner) await assertTrackingReady(owner);
      }
      if (!confirm) {
        const { tables } = await readTables(["prRelease"]);
        const cur = (tables.prRelease || []).find((r) => r.id === releaseId);
        if (!cur) return fail(`No press release ${releaseId}. list_pr_releases shows the ids.`);
        const review = reviewForApproval(cur);
        const { now } = clock();
        return json({
          preview: true,
          wrote: false,
          summary: review.ok
            ? `Would approve ${cur.month} version ${cur.version} as ${approvedBy}, and lock its copy. Nothing written: pass confirm: true after the user says yes.`
            : `Can't approve ${cur.month} version ${cur.version}: ${review.blockers.join(" ")}`,
          release: showRelease(cur),
          blockers: review.blockers,
          warnings: review.warnings,
          locksFields: PR_LOCKED_FIELDS,
          wouldSupersede: supersededBy(tables.prRelease || [], { ...cur, status: "approved" }, now, CLAUDE).map((v) => ({ id: v.id, version: v.version })),
        });
      }
      const out = await writeTables(["prRelease","workItem","syndication"], (t) => {
        const rows = t.prRelease || [];
        const cur = rows.find((r) => r.id === releaseId);
        if (!cur) throw new Error(`No press release ${releaseId}. list_pr_releases shows the ids.`);
        const { now } = clock();
        const approved = {...approveRelease(cur, approvedBy, now, CLAUDE, { via: "mcp", evidence }),campaignMonth:campaignMonthOf(cur,(t.workItem??[]).filter(w=>w.projectId===cur.projectId))};
        const old = supersededBy(rows, approved, now, CLAUDE);
        const work=reconcileEvidence({projectId:cur.projectId,work:t.workItem??[],linkPlan:[],prReleases:[approved],syndication:t.syndication??[],gbp:null,redirects:{},clock:clock()}).puts;
        return { ops: [...[approved, ...old].map((row) => ({ op: "put", table: "prRelease", row })),...work.map(row=>({op:'put',table:'workItem',row}))], result: { approved, superseded: old.map((v) => v.version) } };
      }, { dryRun });
      const { approved, superseded } = out.result;
      return json({
        ...writeReport(`${dryRun ? "Would approve" : "Approved"} ${approved.month} version ${approved.version} as ${approvedBy}; its copy is locked.${superseded.length ? ` Superseded: version ${superseded.join(", ")}.` : ""}`, out),
        release: showRelease(approved),
      });
    }),
  );

  // --- syndication ----------------------------------------------------------
  server.registerTool(
    "add_syndication_urls",
    {
      title: "Add where a press release was published",
      description:
        `Record the URLs a release was published at, in bulk (up to ${MAX_URLS}): pass urls and/or text (one per line). Each URL gets a 404 CONTROL TEST (an invented page in the same folder on the same host: does it say 404?) and is fetched for a link to the client. A host that answers 200 to anything can't show a page exists: a link there is "live-unverified", never live; no link there is "suspect-soft-404"; a page that lands where the invented page landed is gone. Unless organic:true, placements are taken to come through the release's distribution service (or distributionPartner); the SAME partner is ONE network whatever the dates, and placements with no partner that aren't organic count as ONE source until you say where they came from. The report shows independent sources beside total placements. The release must be approved or later. Re-adding a URL re-checks it and records the date a link was lost. URLs are checked and saved in chunks of ${CHUNK}; after deadlineSeconds (default ${DEFAULT_DEADLINE_S}) no new check starts, the rest are recorded UNCHECKED and listed in remainingUrls: call again with those. check:false records URLs without fetching. dryRun still fetches (reads only) and writes nothing.`,
      inputSchema: {
        project: PROJECT,
        releaseId: z.string().optional().describe("Which release. Default: the release for month, else the client's latest approved, sent or published one."),
        month: MONTH.optional(),
        urls: z.array(z.string().max(2000)).max(MAX_URLS).optional(),
        text: z.string().max(200_000).optional().describe("Pasted URLs, one per line (or separated by spaces or commas)."),
        distributionPartner: z.string().max(200).optional().describe("Who distributed these. Default: the release's distribution service."),
        organic: z.boolean().optional().describe("true: these were picked up on their own, not distributed by the release's service (no partner, so they are not grouped with its wave)."),
        publishedAt: DAY.optional().describe("The day they were published (used for the same-template-same-week grouping). Not the day we looked."),
        targetPage: z.string().max(2000).optional().describe("Only a link to this page counts. Default: any link to the client."),
        anchorText: z.string().max(300).optional(),
        check: z.boolean().optional().describe("Default true. false: record without fetching."),
        deadlineSeconds: z.number().int().min(10).max(540).optional().describe(`Stop starting new checks after this long (default ${DEFAULT_DEADLINE_S}).`),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, releaseId, month, urls = [], text = "", distributionPartner, organic, publishedAt, targetPage, anchorText, check = true, deadlineSeconds = DEFAULT_DEADLINE_S, evidence, dryRun }) => {
      const p = await resolveProject(project);
      const { urls: list, rejected, duplicates } = parseUrlList([...urls, text].join("\n"));
      if (!list.length) return fail("No usable URLs.", { rejected });
      if (list.length > MAX_URLS) return fail(`At most ${MAX_URLS} URLs per call (got ${list.length}). Split them.`);
      const clientDomain = projectDomain(p);
      if (check && !clientDomain) return fail(`${p.name} has no domain (set_project_domain), so there is no link to look for.`);

      // Which release? (a first read; each write reads again)
      const first = await readTables(["prRelease"]);
      const all = (first.tables.prRelease || []).filter((r) => r.projectId === p.id);
      const release = releaseId
        ? all.find((r) => r.id === releaseId)
        : month
          ? currentRelease(releasesOfMonth(all, p.id, month))
          : [...all].filter((r) => r.status !== "draft" && r.status !== "superseded").sort((a, b) => b.month.localeCompare(a.month) || b.version - a.version)[0];
      if (!release) return fail(releaseId ? `No press release ${releaseId} for ${p.name}.` : "No approved release to attach these to. Approve one first (approve_pr_release), or pass releaseId.");
      if (release.status === "draft" || release.status === "superseded") return fail(`${release.month} version ${release.version} is ${release.status}: placements attach to an approved, sent or published release.`);
      const when = publishedAt ? Date.parse(`${publishedAt}T12:00:00Z`) : undefined;
      const partner = organic ? undefined : (distributionPartner ?? release.distribution?.service);
      // Only a partner PASSED on this call changes an existing row; the release's
      // own service is the default for new rows only (a plain re-add must not
      // turn an organic pickup back into part of the wave).
      const explicitPartner = organic ? undefined : distributionPartner;
      const warnings = [];
      if (!partner && !organic) warnings.push("No distribution partner: this release has no distribution service and none was passed, and these aren't marked organic. They count as ONE source until you say where they came from (re-add with distributionPartner, or organic: true).");

      const deadlineAt = Date.now() + deadlineSeconds * 1000;
      const checkLink = check ? makeCheckLink(checkPlacement, netOpts()) : null;
      const controlCache = new Map();
      const byUrl = new Map();
      const agg = { dryRun: !!dryRun, wrote: false, conflictsRetried: 0, changes: [], refused: [] };
      let state = null; // the last compute's result (rows of the month after the write)
      let fresh = 0;

      const write = async (subset) => {
        const out = await writeTables(["prRelease", "syndication"], (t) => {
          const { now } = clock();
          const rel = (t.prRelease || []).find((r) => r.id === release.id) ?? release;
          const monthIds = new Set(releasesOfMonth((t.prRelease || []).filter((r) => r.projectId === p.id), p.id, rel.month).map((r) => r.id));
          const existing = new Map((t.syndication || []).filter((s) => monthIds.has(s.prReleaseId)).map((s) => [s.id, s]));
          const ctx = { projectId: p.id, prReleaseId: rel.id, actor: CLAUDE, now, evidence, distributionPartner: partner, organic, publishedAt: when };
          const changed = new Map();
          let isNew = 0;
          for (const url of subset) {
            const id = syndicationId(rel.id, url);
            const cur = existing.get(id);
            if (!cur) isNew++;
            const c = byUrl.get(url);
            const row = c && !c.skipped ? rowFromCheck(c, ctx, cur) : uncheckedRow(url, ctx, cur);
            // A re-add with a new partner or date updates those too.
            if (cur && (explicitPartner || organic || when)) Object.assign(row, clean({ distributionPartner: explicitPartner, organic: organic || undefined, publishedAt: when }));
            if (cur && organic) delete row.distributionPartner; // organic means no partner: the old one goes
            if (cur && explicitPartner && !organic) delete row.organic; // a partner named now means it was distributed
            if (JSON.stringify({ ...row, updatedAt: 0, updatedBy: 0 }) !== JSON.stringify({ ...(cur ?? {}), updatedAt: 0, updatedBy: 0 })) changed.set(id, row);
            existing.set(id, row);
          }
          // Network groups across the client's whole month, as the report groups them.
          for (const r of regroup([...existing.values()], now, CLAUDE)) {
            const base = changed.get(r.id);
            const row = base ? { ...base, networkGroup: r.networkGroup } : r;
            changed.set(r.id, row);
            existing.set(r.id, row);
          }
          return { ops: [...changed.values()].map((row) => ({ op: "put", table: "syndication", row })), result: { fresh: isNew, allRows: [...existing.values()], monthReleases: [...monthIds] } };
        }, { dryRun });
        agg.wrote ||= out.wrote;
        agg.conflictsRetried += out.conflictsRetried ?? 0;
        agg.changes.push(...out.changes);
        agg.refused.push(...(out.refused ?? []));
        fresh += out.result.fresh;
        state = out.result;
      };

      const skipped = [];
      const chunks = Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));
      for (const chunk of chunks) {
        if (checkLink && Date.now() <= deadlineAt) {
          const checked = await checkSyndicationBatch(chunk, { clientDomain, targetPage, anchorText, checkLink, deadlineAt, cache: controlCache, ...netOpts() });
          for (const c of checked) {
            byUrl.set(c.url, c);
            if (c.skipped) skipped.push(c.url);
          }
        } else if (checkLink) skipped.push(...chunk);
        if (!dryRun) await write(chunk); // each chunk is saved as soon as it is checked
      }
      if (dryRun) await write(list);

      const rel = (state && all.find((r) => r.id === release.id)) || release;
      const monthReleases = all.filter((r) => r.month === rel.month);
      const report = monthSyndicationReport(monthReleases.length ? monthReleases : [rel], state?.allRows ?? []);
      const inBatch = new Set(list.map((u) => syndicationId(rel.id, u)));
      const rowsOut = report.rows.filter((r) => inBatch.has(r.id));
      const counts = rowsOut.reduce((a, r) => ({ ...a, [r.state]: (a[r.state] ?? 0) + 1 }), {});
      const out = { ...agg, refused: agg.refused.length ? agg.refused : undefined };
      return json({
        project: projectRef(p),
        ...writeReport(
          `${dryRun ? "Would record" : "Recorded"} ${list.length} URL${list.length === 1 ? "" : "s"} for ${rel.month} version ${rel.version}: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}. ${report.summary.headline}${skipped.length ? ` ${skipped.length} not checked before the time limit: recorded unchecked, call again with remainingUrls.` : ""}`,
          out,
        ),
        release: { id: rel.id, month: rel.month, version: rel.version, status: rel.status },
        checked: !!checkLink,
        ...(skipped.length ? { remainingUrls: skipped } : {}),
        ...(rejected.length ? { rejected } : {}),
        ...(duplicates ? { duplicatesInInput: duplicates } : {}),
        warnings: [...warnings, ...report.summary.warnings],
        placements: rowsOut.map(placementOut),
        report: reportTotals(report.summary),
        newPlacements: fresh,
        alreadyRecorded: list.length - fresh,
      });
    }),
  );

  // --- reads ----------------------------------------------------------------
  server.registerTool(
    "get_pr_release",
    {
      title: "Read one press release in full",
      description:
        "One release, everything in one call: status, version and lock, headline, subheadline, dateline, the plain text (body), the editor's HTML (bodyHtml; a release written before the editor reads as paragraphs), boilerplate, media contact, target keyword and service / city focus, the fact check, the distribution, and the OUTLINE: every block of the text with an id (p1, h1, list1, table1, image1, gbp1, youtube1, directions1, nap1, about1, contact1, cta1, faq1, pullquote1…), every link with an id (link1…) and its anchor, target, rel, new tab and anchor type, and every picture (file id, alt text, caption, credit, licence, size, alignment, featured). Also the CHECKS the editor shows: word count, links against the usual limit of 3, alt text, picture size, a link to the client's site, phone and details block against the client record, anchor mix, similarity to earlier copy, fact check; with checkLinks: true the server also asks each link's address (free). The ids are the nth thing of its kind, in order: after a change they are renumbered, so read them from the answer of the last write. Change a draft with update_pr_release (fields, bodyHtml, edits, blocks).",
      inputSchema: { releaseId: z.string().min(1), checkLinks: z.boolean().optional().describe("Also ask each link's address (free, a few seconds).") },
    },
    guarded(async ({ releaseId, checkLinks }) => {
      const { tables } = await readTables(["prRelease", "syndication", "project", "sitePage", "placementKit"]);
      const r = (tables.prRelease || []).find((x) => x.id === releaseId);
      if (!r) throw new Error(`No press release ${releaseId}. list_pr_releases shows the ids.`);
      const p = await resolveProject(r.projectId);
      const view = await copyView({ kind: "release", html: releaseHtml(r), p, tables, images: r.images, factCheck: r.factCheck, selfId: r.id, month: r.month, checkLinks, withAnchors: true });
      return json({ project: projectRef(p), release: showRelease(r, tables.syndication || [], true), locked: r.status !== "draft", copy: view, how: r.status === "draft" ? "Edit with update_pr_release." : "This version is locked: start the next version with create_pr_release (it carries the copy over), then edit that." });
    }),
  );

  server.registerTool(
    "list_pr_releases",
    {
      title: "List press releases",
      description: "A client's press releases, version by version: status, headline, fact check, approval, distribution, the links and pictures (rel, alt text, caption, credit, size, featured), the target keyword and service / city focus, and how many placements each has. Newest month first. The copy itself (body text, bodyHtml, boilerplate, contact) is added when you pass releaseId or copy: true; bodyHtml is what the editor shows, and a release written before the editor reads as paragraphs of its text.",
      inputSchema: { project: PROJECT, month: MONTH.optional(), releaseId: z.string().optional().describe("One release, with its copy."), copy: z.boolean().optional().describe("Include every shown release's copy (long).") },
    },
    guarded(async ({ project, month, releaseId, copy }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["prRelease", "syndication"]);
      const rows = (tables.prRelease || []).filter((r) => r.projectId === p.id && (!month || r.month === month) && (!releaseId || r.id === releaseId)).sort((a, b) => b.month.localeCompare(a.month) || b.version - a.version);
      const syn = (tables.syndication || []).filter((s) => s.projectId === p.id);
      return json({ project: projectRef(p), total: rows.length, releases: rows.map((r) => showRelease(r, syn, !!(copy || releaseId))) });
    }),
  );

  server.registerTool(
    "pr_syndication_report",
    {
      title: "Press release placements: total vs independent",
      description:
        "Where a client's month of press release was published: TOTAL placements beside INDEPENDENT SOURCES (placements grouped into networks: same site; the same distribution partner, whatever the dates; the same page template in the same week; placements with no partner that aren't organic count as one source). Live publication includes saved owner confirmation or a checked client link; linkPresent and checkerState remain separate. A rate-limited control is inconclusive;  'live-unverified' = the link is there but the host answers 200 to anything (the control test), so it is not counted live; 'suspect-soft-404' = no link on such a host. Lists each placement with status code, control test, target, indexed status (\"unknown\" unless a check said otherwise), first seen, last checked and network, and warns about placements with no recorded partner.",
      inputSchema: { project: PROJECT, month: MONTH.optional().describe("Default: the client's latest month with placements.") },
    },
    guarded(async ({ project, month }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["prRelease", "syndication"]);
      const releases = (tables.prRelease || []).filter((r) => r.projectId === p.id);
      const syn = (tables.syndication || []).filter((s) => s.projectId === p.id);
      const target = month ?? [...new Set(syn.map((s) => releases.find((r) => r.id === s.prReleaseId)?.month).filter(Boolean))].sort().pop();
      if (!target) return json({ project: projectRef(p), summary: "No press release placements recorded yet.", placements: [] });
      const rel = releases.filter((r) => r.month === target);
      const rep = monthSyndicationReport(rel, syn);
      return json({
        project: projectRef(p),
        month: target,
        headline: rep.summary.headline,
        warnings: rep.summary.warnings,
        totals: reportTotals(rep.summary),
        unreliableHosts: rep.summary.unreliableHosts,
        networks: rep.summary.networks.filter((n) => n.size > 1).map((n) => ({ id: n.id, placements: n.size, live: n.live, domains: n.domains, why: n.reasons, distributionPartner: n.distributionPartner ?? null })),
        placements: rep.rows.map((r) => ({ ...placementOut(r), release: `v${r.releaseVersion}` })),
      });
    }),
  );
}
