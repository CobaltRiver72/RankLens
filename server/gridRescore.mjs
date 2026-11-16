// Re-score stored map grid scans for the right "you" (FIX 21; src/lib/grid/rescore.ts). FREE: it reads the stored points and rewrites the client's rank at each;
// nothing is asked of Google or DataForSEO and no scan is added or removed. The ranks a scan had are kept in grid_rescore_log, so a re-score can be undone.
//
//   rescoreScans(store, { client, who, scanIds?, keyword?, dryRun, by })
//     who: { cid?, placeId?, domain? }, the client's listing id first, then its website.
//     Imported scans (BrightLocal…) are left alone: they hold no businesses per point, only the printed numbers.
//     A scan set aside, still running, or with no finished points is not listed.
import { rescorePoints } from "../src/lib/grid/rescore.ts";
import { isImportedSource } from "../src/lib/grid/import.ts";

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const nums = (m) => ({ points: m.points, shareTop3: m.shareTop3, foundAt: m.foundAt, avgRank: m.avgRank, avgTotalRank: m.avgTotalRank });

export function rescoreScans(store, { client, who, scanIds = null, keyword = null, dryRun = true, by = "claude", at = Date.now() } = {}) {
  const only = scanIds ? new Set(scanIds.map(String)) : null;
  const scans = store
    .scansOf(client, { keyword, limit: 1000 })
    .filter((s) => !isImportedSource(s.source) && (s.status === "done" || s.status === "partial") && (!only || only.has(s.id)));
  const rows = [];
  let skippedNoMatch = 0;
  for (const s of scans) {
    const { points, businesses } = store.scanPoints(s.id);
    const r = rescorePoints(points, businesses, who);
    if (!r.matchedBy) {
      skippedNoMatch++;
      rows.push({ scanId: s.id, keyword: s.keyword, day: iso(s.startedAt)?.slice(0, 10), grid: `${s.size}×${s.size}`, matchedBy: null, changed: false, note: "No business in this scan matches the client's listing id or website, so there is nothing to re-score." });
      continue;
    }
    const changed = r.changes.length > 0;
    const row = {
      scanId: s.id,
      keyword: s.keyword,
      day: iso(s.startedAt)?.slice(0, 10),
      grid: `${s.size}×${s.size}`,
      matchedBy: r.matchedBy,
      ownKeys: r.ownKeys,
      listingWebsite: r.listingWebsite,
      before: nums(r.before),
      after: nums(r.after),
      pointsChanged: r.changes.length,
      changed,
    };
    rows.push(row);
    if (!dryRun && changed) {
      store.rescoreScan(client, s.id, r.points.map((p) => ({ row: p.row, col: p.col, rank: p.rank })), { by, at, matchedBy: r.matchedBy, ownKeys: r.ownKeys, beforeMetrics: nums(r.before), afterMetrics: nums(r.after) });
    }
  }
  return {
    dryRun: !!dryRun,
    scansRead: scans.length,
    scansChanged: rows.filter((x) => x.changed).length,
    skippedNoMatch,
    scans: rows,
  };
}
