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
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PR_LOCKED_FIELDS } from "../../src/lib/placement/types.ts";
import { prViolations } from "../../src/lib/placement/guards.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { groupIntoNetworks } from "../../src/lib/pr/networks.ts";
import { advanceStatus, applyPrPatch, approveRelease, currentRelease, factCheckFrom, nextVersion, releaseDiff, releasesOfMonth, reviewForApproval, supersededBy } from "../../src/lib/pr/release.ts";
import { monthSyndicationReport, rowFromCheck, syndicationId, toReportRow, uncheckedRow } from "../../src/lib/pr/syndicationRows.ts";
import { parseUrlList } from "../../src/lib/pr/syndication.ts";
import { checkSyndicationBatch, makeCheckLink } from "../../server/syndication.mjs";
import { uploadFile } from "../filesSource.mjs";
import { CLAUDE, clock, randomId, readTables, writeTables } from "../vaultWrite.mjs";
import { DAY, DEDUPE, DRY_RUN, EVIDENCE, MONTH, PROJECT, fail, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { checkPlacement } from "./marketplace.mjs";

const MAX_URLS = 300;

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

export const showRelease = (r, syndications = []) => ({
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
  images: (r.images ?? []).map((i) => ({ sha256: i.file?.sha256, alt: i.alt, caption: i.caption ?? null })),
  locked: r.status !== "draft",
  factCheck: r.factCheck ? { checkedAt: iso(r.factCheck.checkedAt), result: r.factCheck.result, facts: r.factCheck.facts.length, failed: r.factCheck.facts.filter((f) => !f.pass).map((f) => f.fact) } : null,
  approvedAt: iso(r.approvedAt),
  approvedBy: r.approvedBy ?? null,
  distribution: r.distribution ?? null,
  findings: r.findings ?? [],
  placements: syndications.filter((s) => s.prReleaseId === r.id).length,
  createdBy: r.createdBy ?? "operator",
});

const violationText = (vs) => vs.map((v) => v.message).join(" ");

export function registerPrTools(server) {
  // --- create ---------------------------------------------------------------
  server.registerTool(
    "create_pr_release",
    {
      title: "Create a press release (or its next version)",
      description:
        "Write a client's press release for a month as a DRAFT. With no release yet for the month, headline and body are required. When the month's release is already approved (or sent, or published) its copy is locked, so this starts the NEXT VERSION as a new draft: the copy carries over, pass only what changes. The new version needs its own fact check and its own approval; earlier versions are superseded when it is approved. A month that has a draft already is edited with update_pr_release. The agency's name and \"disavow\" are refused anywhere in the copy, links, alt text or captions.",
      inputSchema: {
        project: PROJECT,
        month: MONTH,
        headline: z.string().min(1).max(300).optional(),
        subheadline: z.string().max(500).optional(),
        dateline: z.string().max(200).optional(),
        body: z.string().min(1).max(60_000).optional(),
        boilerplate: z.string().max(5000).optional(),
        contact: z.string().max(1000).optional(),
        links: LINKS.optional().describe("The links in the release: url + anchor."),
        images: IMAGES.optional(),
        distributionService: z.string().max(200).optional().describe("The distribution service (e.g. EIN Presswire). Used to group its placements into one network."),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, month, images, distributionService, evidence, dedupeKey, dryRun, ...copy }) => {
      const p = await resolveProject(project);
      const stored = images?.length && !dryRun ? await storeImages(images) : undefined;
      const out = await writeTables(["prRelease"], (t) => {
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
        let row;
        if (!latest) {
          if (!copy.headline || !copy.body) throw new Error(`There is no release for ${month} yet: pass headline and body.`);
          row = clean({
            id,
            projectId: p.id,
            month,
            version: 1,
            status: "draft",
            headline: copy.headline,
            subheadline: copy.subheadline,
            dateline: copy.dateline,
            body: copy.body,
            boilerplate: copy.boilerplate,
            contact: copy.contact,
            links: copy.links ?? [],
            images: patch.images ?? [],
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
      }, { dryRun });
      const { release, changed } = out.result;
      const verb = out.changes[0]?.status === "exists" ? "Already there" : dryRun ? "Would create" : "Created";
      return json({
        project: projectRef(p),
        ...writeReport(`${verb}: ${p.name} ${month} version ${release.version} (draft).${changed ? ` Changes from version ${release.version - 1}: ${changed.join(", ") || "none"}.` : ""}${images?.length && dryRun ? " Images would be uploaded on write." : ""}`, out),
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
        "Edit a DRAFT's copy (any change to the copy drops its fact check, so run it again), record the FACT CHECK result (facts, each pass or fail with its evidence; result is pass only when every fact passes), record the distribution (service, cost, send date) and mark a release sent or published. Once approved, the copy is locked: make a new version with create_pr_release. Status only moves forward; there is no way back to draft.",
      inputSchema: {
        releaseId: z.string().min(1),
        headline: z.string().min(1).max(300).optional(),
        subheadline: z.string().max(500).optional(),
        dateline: z.string().max(200).optional(),
        body: z.string().min(1).max(60_000).optional(),
        boilerplate: z.string().max(5000).optional(),
        contact: z.string().max(1000).optional(),
        links: LINKS.optional(),
        images: IMAGES.optional(),
        facts: FACTS.optional().describe("The fact check: every fact in the release, checked, pass or fail. Stored with the release."),
        distribution: z
          .object({ service: z.string().max(200).optional(), cost: z.number().min(0).max(1_000_000).optional(), currency: z.string().length(3).optional(), sentAt: DAY.optional() })
          .optional()
          .describe("Service, cost and send date. Never card or bank details."),
        status: z.enum(["sent", "published"]).optional(),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ releaseId, images, facts, distribution, status, evidence, dryRun, ...copy }) => {
      const stored = images?.length && !dryRun ? await storeImages(images) : undefined;
      const out = await writeTables(["prRelease"], (t) => {
        const cur = (t.prRelease || []).find((r) => r.id === releaseId);
        if (!cur) throw new Error(`No press release ${releaseId}. list_pr_releases shows the ids.`);
        const { now } = clock();
        const patch = clean({
          ...copy,
          ...(images ? { images: stored ?? images.map((i) => ({ file: { sha256: "(uploaded on write)" }, alt: i.alt })) } : {}),
          ...(facts ? { factCheck: factCheckFrom(facts, now) } : {}),
          ...(distribution ? { distribution } : {}),
        });
        if (!Object.keys(patch).length && !status) throw new Error("Nothing to change.");
        let row = applyPrPatch(cur, patch, now, CLAUDE);
        if (status) row = advanceStatus(row, status, now, CLAUDE);
        if (evidence) row.evidence = evidence;
        const v = prViolations(row);
        if (v.length) throw new Error(`Refused: ${violationText(v)}`);
        return { ops: [{ op: "put", table: "prRelease", row }], result: { release: row, dropped: cur.factCheck && !row.factCheck } };
      }, { dryRun });
      const { release, dropped } = out.result;
      return json({
        ...writeReport(`${dryRun ? "Would update" : "Updated"} version ${release.version} (${release.status}).${dropped ? " The copy changed, so its fact check was dropped: run it again." : ""}`, out),
        release: showRelease(release),
      });
    }),
  );

  // --- approve --------------------------------------------------------------
  server.registerTool(
    "approve_pr_release",
    {
      title: "Approve a press release version (locks its copy)",
      description:
        "Approve a draft. THE COPY IS LOCKED from then on, on the server, and any earlier draft or approved-but-unsent version of the month is superseded. Approval is the operator's decision: call WITHOUT confirm first to see what would lock and any warnings, tell the user, and only pass confirm: true after they say yes. approvedBy is the person who approved it (the user), never Claude. A failed fact check blocks approval; no fact check at all is allowed and is recorded on the release as a warning.",
      inputSchema: {
        releaseId: z.string().min(1),
        approvedBy: z.string().min(1).max(200).describe("Who approved it: the user's name."),
        confirm: z.boolean().optional().describe("true only after the user has said yes. Without it, this is a preview and writes nothing."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ releaseId, approvedBy, confirm, dryRun }) => {
      if (/^claude$/i.test(approvedBy.trim())) return fail("approvedBy must be the person who approved it, not Claude.");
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
      const out = await writeTables(["prRelease"], (t) => {
        const rows = t.prRelease || [];
        const cur = rows.find((r) => r.id === releaseId);
        if (!cur) throw new Error(`No press release ${releaseId}. list_pr_releases shows the ids.`);
        const { now } = clock();
        const approved = approveRelease(cur, approvedBy, now, CLAUDE);
        const old = supersededBy(rows, approved, now, CLAUDE);
        return { ops: [approved, ...old].map((row) => ({ op: "put", table: "prRelease", row })), result: { approved, superseded: old.map((v) => v.version) } };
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
        `Record the URLs a release was published at, in bulk (up to ${MAX_URLS}): pass urls and/or text (one per line). Each URL gets a 404 CONTROL TEST on its host (an invented page: does the host say 404?) and is fetched for a link to the client. A host that answers 200 to anything is marked unverifiable: a 200 there proves nothing, and a page with no link there is "suspect-soft-404", never live. Unless organic:true, placements are taken to come through the release's distribution service (or distributionPartner). They are grouped into NETWORKS (same site; same distribution partner or same page template within a week) so the report shows independent sources beside total placements. The release must be approved or later. Re-adding a URL re-checks it and records the date a link was lost. check:false records URLs without fetching anything. dryRun still fetches (reads only) and writes nothing.`,
      inputSchema: {
        project: PROJECT,
        releaseId: z.string().optional().describe("Which release. Default: the release for month, else the client's latest approved, sent or published one."),
        month: MONTH.optional(),
        urls: z.array(z.string().max(2000)).max(MAX_URLS).optional(),
        text: z.string().max(200_000).optional().describe("Pasted URLs, one per line (or separated by spaces or commas)."),
        distributionPartner: z.string().max(200).optional().describe("Who distributed these. Default: the release's distribution service."),
        organic: z.boolean().optional().describe("true: these were picked up on their own, not distributed by the release's service (no partner, so they are not grouped with its wave)."),
        publishedAt: DAY.optional().describe("The day they were published, for the same-week grouping. Default: the day they were first seen."),
        targetPage: z.string().max(2000).optional().describe("Only a link to this page counts. Default: any link to the client."),
        anchorText: z.string().max(300).optional(),
        check: z.boolean().optional().describe("Default true. false: record without fetching."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, releaseId, month, urls = [], text = "", distributionPartner, organic, publishedAt, targetPage, anchorText, check = true, evidence, dryRun }) => {
      const p = await resolveProject(project);
      const { urls: list, rejected, duplicates } = parseUrlList([...urls, text].join("\n"));
      if (!list.length) return fail("No usable URLs.", { rejected });
      if (list.length > MAX_URLS) return fail(`At most ${MAX_URLS} URLs per call (got ${list.length}). Split them.`);
      const clientDomain = projectDomain(p);
      if (check && !clientDomain) return fail(`${p.name} has no domain (set_project_domain), so there is no link to look for.`);

      // Which release? (a first read; the write reads again)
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

      const checked = check
        ? await checkSyndicationBatch(list, { clientDomain, targetPage, anchorText, checkLink: makeCheckLink(checkPlacement, netOpts()), ...netOpts() })
        : null;
      const byUrl = new Map((checked ?? []).map((c) => [c.url, c]));

      const out = await writeTables(["prRelease", "syndication"], (t) => {
        const { now } = clock();
        const rel = (t.prRelease || []).find((r) => r.id === release.id) ?? release;
        const existing = new Map((t.syndication || []).filter((s) => s.prReleaseId === rel.id).map((s) => [s.id, s]));
        const partner = organic ? undefined : (distributionPartner ?? rel.distribution?.service);
        const ctx = { projectId: p.id, prReleaseId: rel.id, actor: CLAUDE, now, evidence, distributionPartner: partner, publishedAt: when };
        const changed = new Map();
        const touched = [];
        const fresh = list.filter((u) => !existing.has(syndicationId(rel.id, u))).length;
        for (const url of list) {
          const id = syndicationId(rel.id, url);
          const cur = existing.get(id);
          const row = byUrl.has(url) ? rowFromCheck(byUrl.get(url), ctx, cur) : uncheckedRow(url, ctx, cur);
          // A re-add with a new partner or date updates those too.
          if (cur && (partner || when)) Object.assign(row, clean({ distributionPartner: partner, publishedAt: when }));
          touched.push(id);
          if (JSON.stringify({ ...row, updatedAt: 0, updatedBy: 0 }) !== JSON.stringify({ ...(cur ?? {}), updatedAt: 0, updatedBy: 0 })) changed.set(id, row);
          existing.set(id, row);
        }
        // Network groups across every placement of this release.
        const rows = [...existing.values()];
        const g = groupIntoNetworks(rows.map((r) => toReportRow(r)));
        for (const r of rows) {
          const net = g.networkOf[r.id];
          if (r.networkGroup !== net) {
            const withNet = { ...(changed.get(r.id) ?? r), networkGroup: net, ...(changed.has(r.id) ? {} : { updatedAt: now, updatedBy: CLAUDE }) };
            changed.set(r.id, withNet);
            existing.set(r.id, withNet);
          }
        }
        return {
          ops: [...changed.values()].map((row) => ({ op: "put", table: "syndication", row })),
          result: { touched, fresh, allRows: [...existing.values()], release: rel },
        };
      }, { dryRun });

      const { touched, fresh, allRows, release: rel } = out.result;
      const monthReleases = releasesOfMonth(all, p.id, rel.month);
      const report = monthSyndicationReport(monthReleases.length ? monthReleases : [rel], allRows);
      const inBatch = new Set(touched);
      const rowsOut = report.rows.filter((r) => inBatch.has(r.id));
      const counts = rowsOut.reduce((a, r) => ({ ...a, [r.state]: (a[r.state] ?? 0) + 1 }), {});
      return json({
        project: projectRef(p),
        ...writeReport(
          `${dryRun ? "Would record" : "Recorded"} ${list.length} URL${list.length === 1 ? "" : "s"} for ${rel.month} version ${rel.version}: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}. ${report.summary.headline}`,
          out,
        ),
        release: { id: rel.id, month: rel.month, version: rel.version, status: rel.status },
        checked: !!checked,
        ...(rejected.length ? { rejected } : {}),
        ...(duplicates ? { duplicatesInInput: duplicates } : {}),
        placements: rowsOut.map((r) => ({ url: r.url, state: r.state, control: r.control, statusCode: r.statusCode, rel: r.rel, anchor: r.anchor, target: r.target, network: r.network, lostAt: iso(r.lostAt) })),
        report: { total: report.summary.totalPlacements, live: report.summary.live, independentSources: report.summary.independentSources, independentLive: report.summary.independentLive, unreliableHosts: report.summary.unreliableHosts },
        newPlacements: fresh,
        alreadyRecorded: list.length - fresh,
      });
    }),
  );

  // --- reads ----------------------------------------------------------------
  server.registerTool(
    "list_pr_releases",
    {
      title: "List press releases",
      description: "A client's press releases, version by version: status, headline, fact check, approval, distribution and how many placements each has. Newest month first.",
      inputSchema: { project: PROJECT, month: MONTH.optional() },
    },
    guarded(async ({ project, month }) => {
      const p = await resolveProject(project);
      const { tables } = await readTables(["prRelease", "syndication"]);
      const rows = (tables.prRelease || []).filter((r) => r.projectId === p.id && (!month || r.month === month)).sort((a, b) => b.month.localeCompare(a.month) || b.version - a.version);
      const syn = (tables.syndication || []).filter((s) => s.projectId === p.id);
      return json({ project: projectRef(p), total: rows.length, releases: rows.map((r) => showRelease(r, syn)) });
    }),
  );

  server.registerTool(
    "pr_syndication_report",
    {
      title: "Press release placements: total vs independent",
      description:
        "Where a client's month of press release was published: TOTAL placements beside INDEPENDENT SOURCES (placements grouped into networks: same site, or same distribution partner or page template within a week). Live = the page is up and carries the link; 'suspect-soft-404' = no link on a host that answers 200 to anything (the control test), so not counted live. Lists each placement with its control-test result and network, and the hosts whose status codes can't be trusted.",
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
        totals: {
          totalPlacements: rep.summary.totalPlacements,
          live: rep.summary.live,
          liveDofollow: rep.summary.liveDofollow,
          linkMissing: rep.summary.linkMissing,
          gone: rep.summary.gone,
          unverified: rep.summary.unverified,
          independentSources: rep.summary.independentSources,
          independentLive: rep.summary.independentLive,
        },
        unreliableHosts: rep.summary.unreliableHosts,
        networks: rep.summary.networks.filter((n) => n.size > 1).map((n) => ({ id: n.id, placements: n.size, live: n.live, domains: n.domains, why: n.reasons, distributionPartner: n.distributionPartner ?? null })),
        placements: rep.rows.map((r) => ({ url: r.url, state: r.state, control: r.control, statusCode: r.statusCode, rel: r.rel, anchor: r.anchor, target: r.target, network: r.network, release: `v${r.releaseVersion}`, lastCheckedAt: iso(r.lastCheckedAt), lostAt: iso(r.lostAt) })),
      });
    }),
  );
}
