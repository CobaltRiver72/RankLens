// ---------------------------------------------------------------------------
// Links the operator adds by hand.
//
// Two cases this exists for, both real:
//
//   • GSC counted links from a domain but the export carries no URLs — its
//     top-linking-sites report is domain+count only — so the URL has to be
//     copied out of the Search Console UI.
//   • A link that is brand new. A profile, guest post or cloud link built this
//     week is in no tool's index yet, so no import will ever mention it, and
//     without a way to type it in it cannot be tracked at all until some crawler
//     catches up weeks later.
//
// Written as raw backlinkRows under one persistent per-project import, NOT onto
// linkEntity. linkEntity is derived and reconcile rebuilds it from the raw rows,
// so a hand-written entity would vanish on the next import. Going in at the raw
// layer means a manual link is reconciled like any other and every downstream
// feature works on it for free.
//
// ONE import per project, appended to — never a second. currentSet() in
// importer.ts keeps only the newest import per tool+reportType+scope, so a second
// manual import would silently REPLACE the first and quietly delete every link
// added before it.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { keysForUrl } from "./canonical";
import { recomputeBacklinks } from "./importer";
import { addRows, beginImport, commitImport, countByImport, ensureImportOnServer, rowBackend, rowsByImport } from "./rowStore";
import type { BacklinkImport, BacklinkRow } from "./types";

const MANUAL_SCOPE = "manual";

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, "0")}-${`${d.getDate()}`.padStart(2, "0")}`;
}

async function getOrCreateManualImport(projectId: string): Promise<BacklinkImport> {
  const existing = (await db.backlinkImport.where("projectId").equals(projectId).toArray()).find(
    (i) => i.tool === "manual" && i.reportType === "manual_links",
  );
  if (existing) return existing;
  const rec: BacklinkImport = {
    // A FIXED id, not uid(). Two adds racing here — two tabs, the drawer and the
    // import dialog, two browsers syncing through the vault — both found nothing
    // and each created an import; one of them then hid the other's links. With
    // one possible id the second add fails and is handed the first's record.
    id: `manual_${projectId}`,
    projectId,
    tool: "manual",
    reportType: "manual_links",
    asOf: today(),
    importedAt: Date.now(),
    label: "Added by hand",
    rowCount: 0,
    // Not a file, so there are no bytes to hash. A stable sentinel keeps the
    // duplicate-file check from ever matching this against a real import.
    contentHash: `manual:${projectId}`,
    targetScope: MANUAL_SCOPE,
    notes: "Links entered manually — from Search Console, or built too recently for any tool to know about.",
  };
  try {
    await db.backlinkImport.add(rec);
    return rec;
  } catch (err) {
    const won = await db.backlinkImport.get(rec.id);
    if (won) return won;
    throw err;
  }
}

/** One pasted line → the canonical keys a reconciled row needs. */
export function parseLinkLines(text: string): { urls: string[]; rejected: string[] } {
  const urls: string[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\r\n,;\s]+/)) {
    const t = raw.trim();
    if (!t) continue;
    const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
    const keys = keysForUrl(withScheme);
    // No canonical key means the app could never match this row to anything,
    // so it is rejected loudly rather than stored as an orphan.
    if (!keys || !keys.domainKey.includes(".")) {
      rejected.push(t);
      continue;
    }
    if (seen.has(keys.urlKey)) continue;
    seen.add(keys.urlKey);
    urls.push(withScheme);
  }
  return { urls, rejected };
}

/**
 * One pasted line → a link and, optionally, the page of the client's it points at.
 *
 * Separate from parseLinkLines because that one splits on commas and whitespace
 * alike, which is right for a bare list and fatal for pairs. Here a LINE is the
 * unit: "https://forum.example/thread, https://client.com/ceramic-coating" is
 * one link with a target, and a line with no second URL falls back to whatever
 * default the caller chose.
 *
 * This is the case no crawler can help with. A link you built yourself this
 * morning is in no index anywhere, so nothing can discover which page it points
 * at — but you know, at the moment you paste it, and that is the only moment
 * the knowledge is free.
 */
export function parseLinkPairs(
  text: string,
  defaultTarget?: string,
): { pairs: { url: string; target?: string }[]; rejected: string[] } {
  const pairs: { url: string; target?: string }[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();

  for (const line of text.split(/[\r\n]+/)) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/[,;\t]+|\s{2,}|\s+(?=https?:\/\/)/).map((x) => x.trim()).filter(Boolean);
    const rawUrl = parts[0];
    if (!rawUrl) continue;
    const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const keys = keysForUrl(withScheme);
    if (!keys || !keys.domainKey.includes(".")) {
      rejected.push(rawUrl);
      continue;
    }
    if (seen.has(keys.urlKey)) continue;
    seen.add(keys.urlKey);

    const rawTarget = parts[1] || defaultTarget;
    const target = rawTarget
      ? /^https?:\/\//i.test(rawTarget)
        ? rawTarget
        : `https://${rawTarget}`
      : undefined;
    pairs.push({ url: withScheme, target: target && keysForUrl(target) ? target : undefined });
  }
  return { pairs, rejected };
}

export interface AddManualResult {
  added: number;
  alreadyPresent: number;
  rejected: string[];
  links: number;
  domains: number;
}

/**
 * Add pasted links to the project, then rebuild the derived layer.
 *
 * `targetUrl` is optional and usually absent: copying a linking page out of
 * Search Console tells you where the link IS, not which of your pages it points
 * at. Rows without a target are stored at "sourcePage" granularity, exactly as
 * GSC's own sample-links report is, so they reconcile the same way instead of
 * needing a special case.
 */
/** The rows the manual import already holds (server mode: first makes sure the server has them all, so the count below is the whole list). */
async function existingRows(imp: BacklinkImport): Promise<BacklinkRow[]> {
  if ((await rowBackend()) === "server") await ensureImportOnServer(imp);
  return rowsByImport(imp.projectId, imp.id);
}

/** Add rows to the manual import and bring its record's count up to date (rows on the server in server mode, Dexie otherwise). */
async function appendRows(imp: BacklinkImport, rows: BacklinkRow[]): Promise<void> {
  if ((await rowBackend()) === "server") {
    const stored = await addRows(imp.id, rows, { mode: "server" });
    const rec: BacklinkImport = { ...imp, rowCount: stored, importedAt: Date.now(), asOf: today() };
    await beginImport(rec, "server");
    await commitImport(imp.id, stored, [], "server");
    await db.backlinkImport.update(imp.id, { rowCount: stored, importedAt: rec.importedAt, asOf: rec.asOf });
    return;
  }
  await db.transaction("rw", [db.backlinkImport, db.backlinkRow], async () => {
    await db.backlinkRow.bulkAdd(rows);
    await db.backlinkImport.update(imp.id, {
      // Counted inside the transaction: `existing` was read before it, and a
      // concurrent add would make that arithmetic wrong.
      rowCount: await db.backlinkRow.where("importId").equals(imp.id).count(),
      importedAt: Date.now(),
      asOf: today(),
    });
  });
}

/**
 * Add links that each carry their own target page.
 *
 * The single-target addManualLinks below is the special case of this where
 * every line got the same one; kept because most pastes out of Search Console
 * genuinely have no target to give.
 */
export async function addManualLinkPairs(
  projectId: string,
  pairs: readonly { url: string; target?: string }[],
  opts: { onProgress?: (pct: number, msg: string) => void } = {},
): Promise<AddManualResult> {
  const imp = await getOrCreateManualImport(projectId);
  const existing = await existingRows(imp);
  const have = new Set(existing.map((r) => r.sourceUrlKey).filter(Boolean) as string[]);

  const rows: BacklinkRow[] = [];
  let alreadyPresent = 0;

  for (const { url, target } of pairs) {
    const k = keysForUrl(url);
    if (!k) continue;
    if (have.has(k.urlKey)) {
      alreadyPresent += 1;
      continue;
    }
    have.add(k.urlKey);
    const tgt = target ? keysForUrl(target) : null;
    rows.push({
      id: uid(),
      importId: imp.id,
      projectId,
      // "link" granularity only when the target is known — that is what lets the
      // row join to a service page and be counted against it.
      granularity: tgt ? "link" : "sourcePage",
      sourceUrlRaw: url,
      sourceUrlKey: k.urlKey,
      sourceUrlLenient: k.lenient,
      sourceDomainKey: k.domainKey,
      sourceRegDomain: k.regDomain,
      ...(tgt ? { targetUrlRaw: target, targetUrlKey: tgt.urlKey, linkKey: `${k.urlKey} ${tgt.urlKey}` } : {}),
      firstSeen: today(),
    });
  }

  if (rows.length > 0) {
    await appendRows(imp, rows);
  }

  const { links, domains } = await recomputeBacklinks(projectId, opts.onProgress);
  return { added: rows.length, alreadyPresent, rejected: [], links, domains };
}

export async function addManualLinks(
  projectId: string,
  text: string,
  opts: { targetUrl?: string; onProgress?: (pct: number, msg: string) => void } = {},
): Promise<AddManualResult> {
  const { urls, rejected } = parseLinkLines(text);
  const imp = await getOrCreateManualImport(projectId);

  const existing = await existingRows(imp);
  const have = new Set(existing.map((r) => r.sourceUrlKey).filter(Boolean) as string[]);

  const tgt = opts.targetUrl ? keysForUrl(opts.targetUrl) : null;
  const rows: BacklinkRow[] = [];
  let alreadyPresent = 0;

  for (const url of urls) {
    const k = keysForUrl(url);
    if (!k) continue;
    if (have.has(k.urlKey)) {
      alreadyPresent += 1;
      continue;
    }
    have.add(k.urlKey);
    rows.push({
      id: uid(),
      importId: imp.id,
      projectId,
      granularity: tgt ? "link" : "sourcePage",
      sourceUrlRaw: url,
      sourceUrlKey: k.urlKey,
      sourceUrlLenient: k.lenient,
      sourceDomainKey: k.domainKey,
      sourceRegDomain: k.regDomain,
      ...(tgt ? { targetUrlRaw: opts.targetUrl, targetUrlKey: tgt.urlKey, linkKey: `${k.urlKey} ${tgt.urlKey}` } : {}),
      firstSeen: today(),
    });
  }

  if (rows.length > 0) {
    await appendRows(imp, rows);
  }

  // Reconcile even when nothing was added: cheap, and it keeps the caller from
  // having to know whether a refresh is needed.
  const { links, domains } = await recomputeBacklinks(projectId, opts.onProgress);
  return { added: rows.length, alreadyPresent, rejected, links, domains };
}

/** How many links this project has that came from hand entry. */
export async function manualLinkCount(projectId: string): Promise<number> {
  const imp = (await db.backlinkImport.where("projectId").equals(projectId).toArray()).find(
    (i) => i.tool === "manual" && i.reportType === "manual_links",
  );
  if (!imp) return 0;
  return countByImport(projectId, imp.id);
}
