// ---------------------------------------------------------------------------
// Backlink diffing — compare two point-in-time imports of the SAME
// tool + reportType + targetScope to surface new / lost links & domains.
//
// Pure set-difference over the precomputed canonical keys (see canonical.ts):
// links match on linkKey (fallback sourceUrlKey), domains on sourceDomainKey.
// `latestImportDiff` picks the group with >=2 imports (preferring a crawler
// tool's backlinks report) and diffs its two most-recent snapshots.
//
// SEO COPY CAVEAT (enforced in the UI, not here): a row that disappears between
// exports has "dropped out of the export" — it is NOT a "lost link", for ANY
// tool. GSC samples churn; a crawler export differs by mode, filters and row
// caps, and one part of a split export is missing everything in the other. A
// loss is only what the tool itself reports: `ImportDiff.lostReported` counts
// the newer export's own lost flags. `ImportDiff.isGsc` picks the wording.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { rowsByImport } from "@/lib/backlinks/rowStore";
import type { BacklinkImport, BacklinkReportType, BacklinkRow, BacklinkTool } from "@/lib/backlinks/types";

export interface KeyDiff {
  added: string[];
  removed: string[];
}

/** Matching key for a link row: linkKey when present, else the source URL key. */
function linkKeyOf(row: BacklinkRow): string | undefined {
  return row.linkKey ?? row.sourceUrlKey;
}

/** added = in `cur` set but not `prev`; removed = in `prev` but not `cur`. */
function keyDiff(prevKeys: Set<string>, curKeys: Set<string>): KeyDiff {
  const added: string[] = [];
  const removed: string[] = [];
  for (const k of curKeys) if (!prevKeys.has(k)) added.push(k);
  for (const k of prevKeys) if (!curKeys.has(k)) removed.push(k);
  return { added, removed };
}

function keySet(rows: BacklinkRow[], keyOf: (r: BacklinkRow) => string | undefined): Set<string> {
  const set = new Set<string>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k) set.add(k);
  }
  return set;
}

/** Compare two imports' link rows by linkKey (fallback sourceUrlKey). */
export function diffRowsByLink(prev: BacklinkRow[], cur: BacklinkRow[]): KeyDiff {
  return keyDiff(keySet(prev, linkKeyOf), keySet(cur, linkKeyOf));
}

/** Compare two imports' rows by sourceDomainKey (deduped within each side first). */
export function diffRowsByDomain(prev: BacklinkRow[], cur: BacklinkRow[]): KeyDiff {
  return keyDiff(keySet(prev, (r) => r.sourceDomainKey), keySet(cur, (r) => r.sourceDomainKey));
}

export interface ImportDiff {
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  prevAsOf: string;
  curAsOf: string;
  links: KeyDiff;
  domains: KeyDiff;
  /** Links the NEWER export itself flags lost — the only "lost" this diff may claim. */
  lostReported: number;
  isGsc: boolean;
}

/** Mirrors importer.ts currentSet ordering: newer asOf wins, importedAt breaks ties. */
function isNewer(a: BacklinkImport, b: BacklinkImport): boolean {
  const da = Date.parse(a.asOf);
  const db_ = Date.parse(b.asOf);
  if (Number.isFinite(da) && Number.isFinite(db_) && da !== db_) return da > db_;
  return a.importedAt > b.importedAt;
}

/** Crawler backlinks reports are the most useful diff subject — prefer them. */
function isCrawlerBacklinks(reportType: BacklinkReportType): boolean {
  return reportType === "ahrefs_backlinks" || reportType === "semrush_backlinks";
}

/**
 * Diff the two most-recent imports of a single tool + reportType + targetScope
 * group that has at least two imports. Prefers a crawler backlinks group when
 * several qualify. Returns null when no group has >=2 imports.
 */
export async function latestImportDiff(projectId: string): Promise<ImportDiff | null> {
  const imports = await db.backlinkImport.where("projectId").equals(projectId).toArray();

  // Group by tool + reportType + targetScope.
  const groups = new Map<string, BacklinkImport[]>();
  for (const imp of imports) {
    const key = `${imp.tool}|${imp.reportType}|${imp.targetScope}`;
    const list = groups.get(key);
    if (list) list.push(imp);
    else groups.set(key, [imp]);
  }

  // Keep only groups with >=2 imports; prefer crawler backlinks, then most-recent snapshot.
  const qualifying = [...groups.values()].filter((g) => g.length >= 2);
  if (qualifying.length === 0) return null;

  qualifying.sort((a, b) => {
    const ca = isCrawlerBacklinks(a[0].reportType) ? 1 : 0;
    const cb = isCrawlerBacklinks(b[0].reportType) ? 1 : 0;
    if (ca !== cb) return cb - ca;
    // Tie-break: group whose newest import is more recent wins.
    const na = [...a].sort((x, y) => (isNewer(x, y) ? -1 : 1))[0];
    const nb = [...b].sort((x, y) => (isNewer(x, y) ? -1 : 1))[0];
    return isNewer(nb, na) ? 1 : -1;
  });

  const group = [...qualifying[0]].sort((a, b) => (isNewer(a, b) ? -1 : 1));
  const cur = group[0];
  const prev = group[1];

  const [prevRows, curRows] = await Promise.all([
    rowsByImport(prev.projectId, prev.id),
    rowsByImport(cur.projectId, cur.id),
  ]);

  return {
    tool: cur.tool,
    reportType: cur.reportType,
    prevAsOf: prev.asOf,
    curAsOf: cur.asOf,
    links: diffRowsByLink(prevRows, curRows),
    domains: diffRowsByDomain(prevRows, curRows),
    lostReported: keySet(
      curRows.filter((r) => r.lost === true),
      linkKeyOf,
    ).size,
    isGsc: cur.tool === "gsc",
  };
}
