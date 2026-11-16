// The small gaps (docs/MCP-PARITY-PLAN.md §13).
//   update_annotation          WRITE (dryRun first). Move a launch date, reword or re-kind an annotation.
//   list_serp_checks           READ.  Every stored Google check (organic, map pack or Local Finder) in a period, to pick one by id.
//   screenshot_of_check        WRITE (preview first, confirm). A picture of one chosen (older) stored check.            SPENDS $0.004
//   upload_file                WRITE (dryRun first). Put an image or PDF from this computer in the file store; returns its reference.
//   file_link                  READ.  A 5-minute link that opens a stored file.
//   storage_usage              READ.  How much room the file store, the Search Console store, the market store and the vault use.
//   offsite_backup_status      READ.  The daily off-server copy: configured, last run, what it holds, the space used against the cap.
// Also in this section, in their own tools: list_issues takes createdBy and text; review_serp_change takes annotationId.
// Not built here, on purpose: removing an annotation, cancelling or archiving a PR release, archiving a kit and removing a syndication.
// The app has no archive state for any of them (it hard-deletes, or never removes), so a soft state written from here would still show
// in every screen; those need an app-side state first.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { rosterKey } from "../../src/lib/rank/types.ts";
import { asideNote } from "../../src/lib/serp/aside.ts";
import { CLAUDE, clock, writeTables } from "../vaultWrite.mjs";
import { DAY, DRY_RUN, EVIDENCE, PROJECT, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { fileLink, uploadFile } from "../filesSource.mjs";
import { ANNOTATION_KINDS, showAnnotation } from "./annotations.mjs";
import { parseKeywords } from "../../src/lib/timeline/changeKinds.ts";
import { market } from "./competitors.mjs";
import { spendSnapshot } from "./health.mjs";
import { CONFIRM_TOKEN, confirmHeaders, quoteFirst, tokenFields } from "../paidConfirm.mjs";

const q = encodeURIComponent;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const AGENCY = /shop[^\p{L}\p{N}]{0,3}positioner/iu;

async function get(pathAndQuery) {
  const res = await authedFetch(pathAndQuery);
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.ok === false) throw new Error(body?.message || `${pathAndQuery.split("?")[0]}: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".pdf": "application/pdf" };
const MAX_UPLOAD = 10 * 1024 * 1024;
// Never read these off this computer, whatever the file is called: credentials, keys and dot-folders.
const SECRETISH = /(^|\/)(\.[^/]+|node_modules|\.ssh|\.aws|\.gnupg|Library\/Keychains)(\/|$)|(^|\/)(id_(rsa|ed25519|ecdsa)|[^/]*\.(pem|key|p12|pfx|env|kdbx))$/i;

const mb = (n) => (typeof n === "number" ? +(n / 1e6).toFixed(2) : null);

/**
 * Who was first in a stored check: the first ORGANIC result for a Google check (a check's first rows used to be the 3-business local pack, so "first" named
 * a map pack business), else the first row (a map pack or Local Finder check is a list of businesses).
 */
export const firstResultOf = (c) => {
  const it = (c.items ?? []).find((x) => x.type === "organic") ?? c.items?.[0];
  return it?.domain ?? it?.title ?? null;
};

export function registerSmallGapTools(server) {
  server.registerTool(
    "update_annotation",
    {
      title: "Change an annotation",
      description:
        "Write (dryRun: true first). Edit an annotation on a client's timeline: move its date (a launch that slipped), reword its label, change its kind, the page it concerns or the keywords it was meant to move (a note naming keywords is read for those keywords only; one with a page, for that page; one with neither, for the whole client: use this to fix a note's scope). Only the fields given change. The annotation is found by id (from list_annotations). Removing one is not possible from here: the app has no archive state for annotations.",
      inputSchema: {
        project: PROJECT,
        annotationId: z.string().min(1),
        date: DAY.optional(),
        label: z.string().min(1).max(300).optional(),
        kind: z.enum(ANNOTATION_KINDS).optional(),
        url: z.string().max(2000).nullable().optional().describe("null clears."),
        keywords: z.array(z.string().min(1).max(120)).max(20).nullable().optional().describe("The keywords the change was meant to move (replaces the list); null clears."),
        evidence: EVIDENCE,
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, annotationId, date, label, kind, url, keywords, evidence, dryRun }) => {
      const p = await resolveProject(project);
      if (date === undefined && label === undefined && kind === undefined && url === undefined && keywords === undefined) throw new Error("Give date, label, kind, url or keywords.");
      const kwList = keywords ? parseKeywords(keywords) : keywords;
      if (kwList && (AGENCY.test(kwList.join(" ")) || /disavow/i.test(kwList.join(" ")))) throw new Error("A keyword breaks a RankLens rule (the agency name and disavow never go in a client's record). Nothing was written.");
      if (label && (AGENCY.test(label) || /disavow/i.test(label))) throw new Error("That label breaks a RankLens rule (the agency name and disavow never go in a client's record). Nothing was written.");
      const c = clock();
      let log = [];
      let after;
      const out = await writeTables(
        ["annotation"],
        (t) => {
          const cur = (t.annotation || []).find((a) => a.id === annotationId && a.projectId === p.id);
          if (!cur) throw new Error(`No annotation ${annotationId} on ${p.name}.`);
          const next = { ...cur };
          log = [];
          const set = (field, value) => {
            if ((cur[field] ?? null) === (value ?? null)) return;
            log.push({ field, before: cur[field] ?? null, after: value ?? null });
            if (value === null || value === undefined) delete next[field];
            else next[field] = value;
          };
          if (date !== undefined) set("date", date);
          if (label !== undefined) set("label", label.trim());
          if (kind !== undefined) set("kind", kind);
          if (url !== undefined) set("url", url ? url.trim() : null);
          if (kwList !== undefined) {
            const was = JSON.stringify(cur.keywords ?? null);
            const now = kwList && kwList.length ? kwList : null;
            if (was !== JSON.stringify(now)) {
              log.push({ field: "keywords", before: cur.keywords ?? null, after: now });
              if (now) next.keywords = now;
              else delete next.keywords;
            }
          }
          after = next;
          if (!log.length) return { ops: [] };
          Object.assign(next, { updatedAt: c.now, updatedBy: CLAUDE, ...(evidence ? { evidence } : {}) });
          return { ops: [{ op: "put", table: "annotation", row: next }] };
        },
        { dryRun },
      );
      const say = !log.length ? "Nothing to change: the annotation already says this." : `${dryRun ? "Would change" : "Changed"} ${log.map((x) => x.field).join(", ")} on the annotation.`;
      return json({ project: projectRef(p), annotation: showAnnotation(after), ...writeReport(say, { ...out, changes: log }) });
    }),
  );

  server.registerTool(
    "list_serp_checks",
    {
      title: "Every stored Google check in a period",
      description:
        "Read-only. The good Google checks stored for a client, newest last: id, keyword, location, device, depth, when it was checked and who was first, for the period (default 30 days). kind: organic (default), maps (the map pack's top 10) or finder (Local Finder). Filter by keyword. Use the id with screenshot_of_check, or to see what a past day looked like. Checks set aside as suspect are not listed (serp_snapshot / serp_changes explain them).",
      inputSchema: {
        project: PROJECT,
        keyword: z.string().optional(),
        kind: z.enum(["organic", "maps", "finder"]).optional(),
        days: z.number().int().min(1).max(365).optional().describe("Default 30."),
        limit: z.number().int().min(1).max(500).optional().describe("Most recent N (default 100)."),
        includeSetAside: z.boolean().optional().describe("Also list checks that were SET ASIDE (kept but left out of every number: a broken check). Default false; the answer says how many were left out. Each listed one carries setAside: { at, reason, by }."),
      },
    },
    guarded(async ({ project, keyword, kind = "organic", days = 30, limit = 100, includeSetAside = false }) => {
      const p = await resolveProject(project);
      // The server answers the OLDEST 5,000 checks of the period; past that, a shorter period is read so the newest are never the ones dropped.
      const CAP = 5000;
      const read = (d) => market(`checks?client=${q(p.id)}&kind=${kind}&days=${d}&items=4${keyword ? `&keyword=${q(rosterKey(keyword))}` : ""}${includeSetAside ? "&includeSetAside=1" : ""}`);
      let span = days;
      let r = await read(span);
      while ((r.checks?.length ?? 0) >= CAP && span > 1) {
        span = Math.max(1, Math.floor(span / 2));
        r = await read(span);
      }
      const rows = (r.checks ?? []).sort((a, b) => a.checkedAt - b.checkedAt).slice(-limit);
      return json({
        project: projectRef(p),
        source: "the market store's stored checks",
        kind,
        period: `last ${span} days`,
        ...(span < days ? { note: `More than ${CAP} checks in the last ${days} days: only the last ${span} days were read.` } : {}),
        total: r.checks?.length ?? 0,
        returned: rows.length,
        ...asideNote(r.setAsideCount ?? 0, includeSetAside),
        checks: rows.map((c) => ({ id: c.id, keyword: c.keyword, location: c.location, device: c.device, depth: c.depth, checkedAt: iso(c.checkedAt), first: firstResultOf(c), ...(c.asideAt != null ? { setAside: { at: iso(c.asideAt), reason: c.asideReason ?? null, by: c.asideBy ?? null } } : {}) })),
      });
    }),
  );

  server.registerTool(
    "screenshot_of_check",
    {
      title: "Take a picture of a chosen stored Google check",
      description:
        "SPENDS $0.004, so without confirm: true it only previews (the cost, today's DataForSEO spend left, or why no picture can be taken). A picture of one stored check you pick by id (list_serp_checks), not only the latest: copied to file storage for the client report. DataForSEO keeps a search for 30 days, so the check must be newer than 29 days and have a task id. A check already photographed is returned and costs nothing. The preview carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or no picture is taken. For the latest check of a keyword, save_serp_screenshot does the same.",
      inputSchema: { project: PROJECT, checkId: z.string().min(3).max(400), dryRun: DRY_RUN, confirm: z.boolean().optional().describe("true: spend $0.004, after the user's yes."), confirmToken: CONFIRM_TOKEN },
    },
    guarded(async ({ project, checkId, dryRun, confirm, confirmToken }) => {
      const p = await resolveProject(project);
      const pre = await market(`shots/take?client=${q(p.id)}&check=${q(checkId)}`, { method: "POST" }).catch((e) => ({ refused: String(e?.message || e) }));
      if (pre.refused) return json({ project: projectRef(p), checkId, ...writeReport(`No picture can be taken: ${pre.refused}`, { dryRun: true, wrote: false, changes: [] }) });
      if (pre.shot) return json({ project: projectRef(p), checkId, ...writeReport("That search already has a picture (nothing spent).", { dryRun: !!dryRun, wrote: false, changes: [] }), picture: { open: pre.shot.url, searchedAt: iso(pre.shot.checkedAt) } });
      const spend = await spendSnapshot();
      const left = spend.dataforseo.leftUsd;
      if (!confirm || dryRun || quoteFirst({ confirm, confirmToken }, pre)) {
        return json({ project: projectRef(p), checkId, costUsd: pre.costUsd, ...tokenFields(pre), spendToday: { usedUsd: spend.dataforseo.usedUsd, ceilingUsd: spend.dataforseo.ceilingUsd, leftUsd: left }, needsConfirm: !dryRun, ...writeReport(`${dryRun ? "Would take" : "Nothing spent. This would take"} a picture of that search for $${pre.costUsd}. $${left.toFixed(2)} of today's DataForSEO ceiling is left.${dryRun ? "" : " Pass confirm: true after the user's yes."}`, { dryRun: true, wrote: false, changes: [] }) });
      }
      if (pre.costUsd > left) throw new Error(`A picture costs $${pre.costUsd} and only $${left.toFixed(4)} is left of today's ceiling. Nothing was spent.`);
      const done = await market(`shots/take?client=${q(p.id)}&check=${q(checkId)}&confirm=1`, { method: "POST", headers: confirmHeaders(confirmToken) });
      return json({ project: projectRef(p), checkId, ...writeReport(`Picture saved ($${done.costUsd}).`, { dryRun: false, wrote: true, changes: [{ checkId, costUsd: done.costUsd }] }), picture: { open: done.shot.url, searchedAt: iso(done.shot.checkedAt) } });
    }),
  );

  server.registerTool(
    "upload_file",
    {
      title: "Put an image or PDF in the file store",
      description:
        "Write (dryRun: true first). Reads one file from THIS computer (an absolute path to a PNG, JPEG, WebP, GIF or PDF up to 10 MB) and stores it in RankLens's file storage, which counts against the storage cap. Returns its reference (sha256, size, type) for a record to keep, and file_link opens it. The same bytes are stored once. Refused: any other type, a file over 10 MB, and anything in a hidden or credential folder (.ssh, .aws, node_modules, key and .env files). dryRun reads the file and says what would be stored without sending it.",
      inputSchema: { path: z.string().min(2).max(1000).describe("Absolute path on this computer."), name: z.string().max(200).optional().describe("A display name (default: the file name)."), dryRun: DRY_RUN },
    },
    guarded(async ({ path: p0, name, dryRun }) => {
      if (!path.isAbsolute(p0)) throw new Error("Pass an absolute path.");
      const real = fs.realpathSync(p0);
      if (SECRETISH.test(real) || SECRETISH.test(p0)) throw new Error("That path is in a hidden or credential location; it is not read.");
      const st = fs.statSync(real);
      if (!st.isFile()) throw new Error("That is not a file.");
      const type = TYPES[path.extname(real).toLowerCase()];
      if (!type) throw new Error("Only PNG, JPEG, WebP, GIF and PDF files are stored.");
      if (st.size > MAX_UPLOAD) throw new Error(`${(st.size / 1e6).toFixed(1)} MB is over the 10 MB limit.`);
      const bytes = fs.readFileSync(real);
      const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      const info = { name: name ?? path.basename(real), type, bytes: bytes.length, sha256 };
      const usage = await get("/api/files/usage").catch(() => null);
      if (dryRun) return json({ ...writeReport(`Would store ${info.name} (${type}, ${mb(bytes.length)} MB).`, { dryRun: true, wrote: false, changes: [info] }), fileStore: usage && usage.configured !== false ? { usedMB: mb(usage.usedBytes), capMB: mb(usage.capBytes) } : { configured: false, reason: usage?.reason ?? "unknown" } });
      const ref = await uploadFile(bytes, type, info.name);
      return json({ ...writeReport(`Stored ${info.name}.`, { dryRun: false, wrote: true, changes: [info] }), ref, next: "file_link gives a 5-minute link that opens it." });
    }),
  );

  server.registerTool(
    "file_link",
    {
      title: "A link that opens a stored file",
      description: "Read-only. A signed link (about 5 minutes) to a file in RankLens's file storage, by its sha256 (from upload_file, a placement kit, a screenshot or a report). The bytes are not returned; open the link.",
      inputSchema: { sha256: z.string().regex(/^[0-9a-f]{64}$/, "64 hex characters") },
    },
    guarded(async ({ sha256 }) => json({ sha256, ...(await fileLink(sha256)), note: "The link works for about 5 minutes." })),
  );

  server.registerTool(
    "storage_usage",
    {
      title: "How much room RankLens's stores use",
      description: "Read-only. Sizes, read now: the file store (used against its cap), the Search Console store, the market store (checks stored, first and last), and the vault with its backups. Use before storing a lot, or to see which store is growing.",
      inputSchema: {},
    },
    guarded(async () => {
      const [files, gsc, mkt, bak] = await Promise.all([get("/api/files/usage").catch((e) => ({ error: String(e.message) })), get("/api/gsc/status").catch(() => null), get("/api/market/status").catch(() => null), get("/__vault/backups").catch(() => null)]);
      const backups = bak?.backups ?? [];
      const newest = [...backups].sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
      const m = mkt?.store ?? mkt;
      return json({
        source: "the server, read now",
        fileStore: files.error ? { error: files.error } : files.configured === false ? { configured: false, reason: files.reason } : { usedMB: mb(files.usedBytes), files: files.files, capMB: mb(files.capBytes), usedPct: files.capBytes ? Math.round((files.usedBytes / files.capBytes) * 100) : null },
        searchConsoleStore: gsc?.available ? { sizeMB: mb(gsc.sizeBytes) } : { available: false },
        marketStore: m && typeof m.checks === "number" ? { sizeMB: mb(m.bytes), checks: m.checks, firstCheck: iso(m.first), lastCheck: iso(m.last) } : { available: false },
        vault: { backups: backups.length, newestBackup: newest ? { name: newest.name, at: iso(newest.mtimeMs), sizeMB: mb(newest.bytes) } : null },
      });
    }),
  );

  server.registerTool(
    "offsite_backup_status",
    {
      title: "The daily off-server backup",
      description: "Read-only. The off-server copy of RankLens's data (the daily set in its own storage bucket): whether it is set up, the bucket and its cap, whether a run is going now, the last run and what it holds. Starting a run, verifying or restoring stay in the app.",
      inputSchema: {},
    },
    guarded(async () => {
      const { ok, ...s } = await get("/api/backup/offsite");
      return json({ source: "the server's off-server backup, read now", ...s, capMB: mb(s.capBytes) });
    }),
  );
}
